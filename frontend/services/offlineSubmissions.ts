import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { Alert, Platform } from 'react-native';

const STORAGE_KEY = '@aurea_offline_submissions';
const SUBMISSION_TIMEOUT_MS = 30_000;

type QueuedSubmission = {
  id: string;
  userId: number;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  bodyFileUri?: string;
  createdAt: string;
  needsAttention?: boolean;
  lastSyncError?: string;
};

type QueueableResponse<T> =
  | { queued: true; id: string; data: T }
  | { queued: false; data: T };
export type OfflineSubmissionResult = {
  url: string;
  userId: number;
  synced: boolean;
  message?: string;
};

let networkOffline = false;
let queueWrite: Promise<void> = Promise.resolve();
let activeSync: Promise<void> | null = null;
const syncListeners = new Set<(result: OfflineSubmissionResult) => void>();

export function setOfflineSubmissionNetworkState(offline: boolean) {
  networkOffline = offline;
}

export function isNetworkUnavailable(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return error instanceof TypeError
    || /fetch failed|load failed|network request failed|networkerror|network is unreachable|no internet|offline|connectexception|failed to connect|connection refused|timed out/.test(message);
}

export function subscribeToOfflineSubmissionSync(
  listener: (result: OfflineSubmissionResult) => void,
): () => void {
  syncListeners.add(listener);
  return () => syncListeners.delete(listener);
}

async function readQueue(): Promise<QueuedSubmission[]> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('Offline submissions could not be read from this device.');
  }
  return parsed as QueuedSubmission[];
}

export async function getQueuedSubmission<T>(
  url: string,
  userId: number,
): Promise<{
  id: string;
  body: T;
  createdAt: string;
  needsAttention: boolean;
  lastSyncError?: string;
} | null> {
  const submissions = await getQueuedSubmissions<T>(url, userId);
  return submissions[submissions.length - 1] ?? null;
}

export async function getQueuedSubmissions<T>(
  url: string,
  userId: number,
): Promise<{
  id: string;
  body: T;
  createdAt: string;
  needsAttention: boolean;
  lastSyncError?: string;
}[]> {
  await queueWrite;
  const queue = await readQueue();
  const submissions = queue.filter((item) => item.url === url && item.userId === userId);
  return Promise.all(submissions.map(async (submission) => {
    const body = submission.bodyFileUri
      ? await FileSystem.readAsStringAsync(submission.bodyFileUri)
      : submission.body;
    if (typeof body !== 'string') {
      throw new Error('Saved submission has no request body.');
    }
    return {
      id: submission.id,
      body: JSON.parse(body) as T,
      createdAt: submission.createdAt,
      needsAttention: Boolean(submission.needsAttention),
      lastSyncError: submission.lastSyncError,
    };
  }));
}

async function updateQueue(
  update: (current: QueuedSubmission[]) => QueuedSubmission[],
): Promise<void> {
  const operation = queueWrite.then(async () => {
    const current = await readQueue();
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(update(current)));
  });
  queueWrite = operation.catch(() => undefined);
  await operation;
}

function requestHeaders(headers: HeadersInit | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    result[key] = value;
  });
  return result;
}

async function enqueueSubmission(
  url: string,
  init: RequestInit,
  userId: number,
): Promise<string> {
  if (typeof init.body !== 'string') {
    throw new Error('This form cannot be saved for offline syncing.');
  }
  await queueWrite;
  const queuedSubmissions = await readQueue();
  let existing: QueuedSubmission | undefined;
  for (const item of queuedSubmissions) {
    if (
      item.userId !== userId
      || item.url !== url
      || item.method !== (init.method ?? 'POST')
      || item.needsAttention
    ) continue;
    let savedBody: string | undefined;
    try {
      savedBody = item.bodyFileUri
        ? await FileSystem.readAsStringAsync(item.bodyFileUri)
        : item.body;
    } catch (error) {
      console.warn(`[OFFLINE SYNC] Could not read queued submission ${item.id}:`, error);
    }
    if (savedBody === init.body) {
      existing = item;
      break;
    }
  }
  if (existing) return existing.id;
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const bodyFileUri = Platform.OS !== 'web' && FileSystem.documentDirectory
    ? `${FileSystem.documentDirectory}offline-submission-${id}.json`
    : undefined;
  try {
    if (bodyFileUri) {
      await FileSystem.writeAsStringAsync(bodyFileUri, init.body);
    }
    await updateQueue((current) => [
      ...current,
      {
        id,
        userId,
        url,
        method: init.method ?? 'POST',
        headers: requestHeaders(init.headers),
        ...(bodyFileUri ? { bodyFileUri } : { body: init.body as string }),
        createdAt: new Date().toISOString(),
      },
    ]);
  } catch (error) {
    if (bodyFileUri) {
      await FileSystem.deleteAsync(bodyFileUri, { idempotent: true }).catch((cleanupError: unknown) => {
        console.warn('[OFFLINE SYNC] Could not clean up an incomplete saved submission:', cleanupError);
      });
    }
    throw error;
  }
  return id;
}

export async function submitWithOfflineQueue<T>(
  url: string,
  init: RequestInit,
  userId: number,
  createQueuedResponse: (id: string) => T,
): Promise<QueueableResponse<T>> {
  const queue = async (): Promise<QueueableResponse<T>> => {
    const id = await enqueueSubmission(url, init, userId);
    return { queued: true, id, data: createQueuedResponse(id) };
  };

  if (networkOffline) return queue();

  let response: Response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SUBMISSION_TIMEOUT_MS);
  try {
    response = await fetch(url, {
      ...init,
      signal: init.signal ?? controller.signal,
    });
  } catch (error) {
    const externallyAborted = Boolean(init.signal?.aborted);
    const timedOut = !externallyAborted && error instanceof Error && error.name === 'AbortError';
    if (isNetworkUnavailable(error) || timedOut || networkOffline) {
      return queue();
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  if (response.status >= 500) return queue();

  const data = await response.json().catch(() => ({})) as T & {
    message?: string;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.message || data.error || 'Hindi ma-submit ang application. Subukan ulit.');
  }
  return { queued: false, data };
}

export function syncOfflineSubmissions(userId: number, token: string): Promise<void> {
  if (networkOffline) return Promise.resolve();
  if (activeSync) return activeSync;

  activeSync = (async () => {
    await queueWrite;
    const queue = await readQueue();
    for (const submission of queue) {
      if (submission.userId !== userId || submission.needsAttention) continue;
      try {
        const body = submission.bodyFileUri
          ? await FileSystem.readAsStringAsync(submission.bodyFileUri)
          : submission.body;
        if (typeof body !== 'string') {
          throw new Error('Saved submission has no request body.');
        }
        const headers = {
          ...submission.headers,
          authorization: `Bearer ${token}`,
        };
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), SUBMISSION_TIMEOUT_MS);
        let response: Response;
        try {
          response = await fetch(submission.url, {
            method: submission.method,
            headers,
            body,
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
        }
        if (response.ok) {
          await updateQueue((current) => current.filter((item) => item.id !== submission.id));
          if (submission.bodyFileUri) {
            await FileSystem.deleteAsync(submission.bodyFileUri, { idempotent: true }).catch((error: unknown) => {
              console.warn(`[OFFLINE SYNC] Could not remove synced request data ${submission.id}:`, error);
            });
          }
          notifySyncListeners({ url: submission.url, userId: submission.userId, synced: true });
          continue;
        }
        if (
          response.status < 500
          && response.status !== 401
          && response.status !== 408
          && response.status !== 429
        ) {
          const errorData = await response.json().catch(() => ({})) as {
            message?: string;
            error?: string;
          };
          const message = errorData.message || errorData.error || 'Hindi matanggap ng server ang application.';
          await updateQueue((current) => current.map((item) => (
            item.id === submission.id
              ? { ...item, needsAttention: true, lastSyncError: message }
              : item
          )));
          console.error(`[OFFLINE SYNC] Submission ${submission.id} needs attention (HTTP ${response.status}).`);
          Alert.alert(
            'Hindi na-sync ang application',
            `${message} Naka-save pa rin ito sa device.`,
          );
          notifySyncListeners({
            url: submission.url,
            userId: submission.userId,
            synced: false,
            message,
          });
        }
        break;
      } catch (error) {
        console.warn(
          `[OFFLINE SYNC] Could not sync submission ${submission.id}:`,
          error instanceof Error ? error.message : String(error),
        );
        break;
      }
    }
  })().finally(() => {
    activeSync = null;
  });
  return activeSync;
}

function notifySyncListeners(result: OfflineSubmissionResult) {
  for (const listener of syncListeners) {
    try {
      listener(result);
    } catch (error) {
      console.warn('[OFFLINE SYNC] A submission sync listener failed:', error);
    }
  }
}
