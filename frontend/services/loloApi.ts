/**
 * services/loloApi.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * API service layer for the Lolo Pat AI Companion.
 *
 * All network calls to the Flask backend go through this file.
 * No other file should directly call fetch() for LOLO endpoints.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { fetch as expoFetch } from 'expo/fetch';
import type {
  ChatRequest,
  ChatResponse,
  GetMemoriesResponse,
  DeleteMemoryResponse,
} from '../types/lolo';

// ─── Base URL Resolution ──────────────────────────────────────────────────────

/**
 * Resolves the API base URL for the current platform.
 *
 * Priority:
 *  1. EXPO_PUBLIC_API_URL env var (set in frontend/.env)
 *  2. Expo LAN host (same Wi-Fi as dev machine) — great for Android
 *  3. 10.0.2.2 for Android Emulator
 *  4. localhost fallback for web
 */
function resolveBaseUrl(): string {
  const hostUri =
    Constants.expoConfig?.hostUri ||
    (Constants as any).manifest2?.extra?.expoClient?.hostUri ||
    '';

  const lanHost = hostUri.split(':')[0];
  const hasLanHost = /^\d{1,3}(\.\d{1,3}){3}$/.test(lanHost);

  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  const browserHost = Platform.OS === 'web' && typeof window !== 'undefined'
    ? window.location.hostname
    : '';
  const hasBrowserHost = !!browserHost && browserHost !== 'localhost' && browserHost !== '127.0.0.1';

  if (envUrl) {
    // A browser on another device cannot reach the development machine through its own localhost.
    if (envUrl.includes('localhost') || envUrl.includes('127.0.0.1')) {
      if (!__DEV__) return 'https://aurea-advanced-unified-records-and.onrender.com';
      if (hasBrowserHost) {
        return envUrl
          .replace('localhost', browserHost)
          .replace('127.0.0.1', browserHost);
      }
      if (hasLanHost) {
        return envUrl
          .replace('localhost', lanHost)
          .replace('127.0.0.1', lanHost);
      }
      if (Platform.OS === 'android') {
        return envUrl
          .replace('localhost', '10.0.2.2')
          .replace('127.0.0.1', '10.0.2.2');
      }
    }
    return envUrl;
  }

  if (!__DEV__) return 'https://aurea-advanced-unified-records-and.onrender.com';
  if (hasBrowserHost) return `http://${browserHost}:5000`;
  if (hasLanHost) return `http://${lanHost}:5000`;
  if (Platform.OS === 'android') return 'http://10.0.2.2:5000';
  return 'http://localhost:5000';
}

export const API_BASE_URL = resolveBaseUrl();

// ─── Generic Request Helper ───────────────────────────────────────────────────

async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${API_BASE_URL}${path}`;

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      `Cannot reach AUREA server at ${API_BASE_URL}. ` +
        `Make sure the backend is running and your phone is on the same Wi-Fi.`
    );
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message =
      data?.error || data?.message || `Request failed (${response.status})`;
    throw new Error(message);
  }

  return data as T;
}

// ─── LOLO PAT Endpoints ────────────────────────────────────────────────────

/**
 * POST /api/lolo/chat
 *
 * Sends a message to Lolo Pat and receives an AI response with emotion.
 *
 * @example
 * const res = await sendLoloMessage({
 *   userId: 1,
 *   message: "Kumusta Lolo!",
 *   language: "fil",
 * });
 * console.log(res.message);  // "Magandang araw po!"
 * console.log(res.emotion);  // "happy"
 */
export async function sendLoloMessage(
  payload: ChatRequest
): Promise<ChatResponse> {
  return apiRequest<ChatResponse>('/api/lolo/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export type LoloChatStreamEvent =
  | { type: 'started'; conversationId: string }
  | { type: 'token'; text: string }
  | {
      type: 'complete';
      success: boolean;
      message: string;
      emotion: ChatResponse['emotion'];
      conversationId: string;
      action?: string | null;
      source?: string;
    }
  | { type: 'error'; error: string };

/**
 * POST /api/lolo/chat/stream
 *
 * Delivers Groq text as server-sent events so clients can begin TTS before
 * the complete response is ready.
 */
export async function streamLoloMessage(
  payload: ChatRequest,
  onEvent: (event: LoloChatStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const startedAt = Date.now();
  console.log('[LATENCY] frontend_request_initiated=0ms');

  const response = await expoFetch(`${API_BASE_URL}/api/lolo/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  console.log(
    `[LATENCY] frontend_response_headers=${Date.now() - startedAt}ms`
  );
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Request failed (${response.status})`);
  }
  if (!response.body) {
    throw new Error('The streaming response body is unavailable.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let firstTokenReceived = false;

  const consumeBlock = (block: string) => {
    for (const line of block.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const event = JSON.parse(line.slice(5).trim()) as LoloChatStreamEvent;
      if (event.type === 'token' && !firstTokenReceived) {
        firstTokenReceived = true;
        console.log(
          `[LATENCY] frontend_first_token=${Date.now() - startedAt}ms`
        );
      }
      if (event.type === 'error') {
        throw new Error(event.error);
      }
      onEvent(event);
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        consumeBlock(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }
      if (done) break;
    }
    if (buffer.trim()) consumeBlock(buffer);
  } finally {
    reader.releaseLock();
  }

  console.log(`[LATENCY] frontend_stream_total=${Date.now() - startedAt}ms`);
}

/**
 * GET /api/lolo/health
 *
 * Checks if the LOLO PAT backend is online and AI is configured.
 * Used by the companion UI to show connection status.
 */
export async function checkLoloHealth(): Promise<{
  status: string;
  ai: { geminiConfigured: boolean; mode: string; model: string };
  features: Record<string, boolean>;
}> {
  return apiRequest('/api/lolo/health');
}

/**
 * GET /api/lolo/memory?userId=:id
 *
 * Fetches all long-term memories for a user.
 * (Available after Phase 6)
 */
export async function getLoloMemories(
  userId: number
): Promise<GetMemoriesResponse> {
  return apiRequest<GetMemoriesResponse>(
    `/api/lolo/memory?userId=${userId}`
  );
}

/**
 * DELETE /api/lolo/memory/:id
 *
 * Deletes a specific memory by ID.
 * (Available after Phase 6)
 */
export async function deleteLoloMemory(
  memoryId: string
): Promise<DeleteMemoryResponse> {
  return apiRequest<DeleteMemoryResponse>(`/api/lolo/memory/${memoryId}`, {
    method: 'DELETE',
  });
}

/**
 * POST /api/lolo/speech/tts
 *
 * Requests server-side TTS processing, normalization, and lip-sync visemes track.
 */
interface LoloTTSResult {
  success: boolean;
  audioBase64?: string;
  error?: string;
  text: string;
  language: string;
  speechRate: number;
  speechPitch: number;
  durationMs: number;
  visemes: { timeMs: number; visemeId: number; amplitude: number; phoneme: string }[];
  voiceName: string;
  speechText?: string;
  wordBoundaries?: { wordIndex: number; text: string; startSec: number; endSec: number }[];
}

export async function requestLoloTTS(payload: {
  text: string;
  language?: string;
  speechRate?: number;
  speechPitch?: number;
}, signal?: AbortSignal): Promise<LoloTTSResult> {
  const startedAt = Date.now();
  const result = await apiRequest<LoloTTSResult>('/api/lolo/speech/tts', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
  console.log(`[LATENCY] frontend_tts_transfer=${Date.now() - startedAt}ms`);
  return result;
}

/**
 * GET /api/lolo/speech/info
 *
 * Gets backend speech configuration, default pitch/rate, and supported languages.
 */
export async function getLoloSpeechInfo(): Promise<{
  success: boolean;
  defaultLanguage: string;
  supportedLanguages: string[];
  defaultRate: number;
  defaultPitch: number;
  features: Record<string, boolean>;
}> {
  return apiRequest('/api/lolo/speech/info');
}

/**
 * POST /api/lolo/speech/stt
 *
 * Sends base64-encoded audio to backend for Filipino/Tagalog and English speech recognition.
 */
export async function sendLoloAudioSTT(payload: {
  audio: string;
  mimeType?: string;
  language?: string;
}): Promise<{
  success: boolean;
  text: string;
  confidence: number;
  language: string;
  source?: string;
}> {
  return apiRequest('/api/lolo/speech/stt', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}


