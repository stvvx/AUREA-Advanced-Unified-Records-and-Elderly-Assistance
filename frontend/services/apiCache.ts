import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL } from './loloApi';

const STORAGE_PREFIX = '@aurea_http_cache_v1:';
const MAX_MEMORY_ENTRIES = 120;

type CachePolicy = { ttlMs: number; staleMs: number; persist: boolean };
type StoredResponse = {
  body: string;
  status: number;
  statusText: string;
  headers: [string, string][];
  savedAt: number;
  freshUntil: number;
  staleUntil: number;
};

const memoryCache = new Map<string, StoredResponse>();
const inFlight = new Map<string, Promise<Response>>();
let originalFetch: typeof fetch | null = null;
let privateCacheGeneration = 0;

function hash(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ (code + index), 0x85ebca6b);
  }
  return `${(first >>> 0).toString(36)}${(second >>> 0).toString(36)}-${value.length}`;
}

function cachePolicy(pathname: string): CachePolicy | null {
  if (/^\/api\/(auth|chat|notifications)(\/|$)/i.test(pathname)) return null;
  if (/^\/api\/movie-center\/(reservations|.*\/seats)(\/|$)/i.test(pathname)) return null;

  if (pathname === '/api/population/pateros') return { ttlMs: 6 * 60 * 60_000, staleMs: 7 * 24 * 60 * 60_000, persist: true };
  if (pathname === '/api/health-centers') return { ttlMs: 60 * 60_000, staleMs: 6 * 60 * 60_000, persist: true };
  if (pathname === '/api/announcements') return { ttlMs: 60_000, staleMs: 5 * 60_000, persist: true };

  // Other API reads receive a short memory window to collapse repeated screen loads.
  if (pathname.startsWith('/api/')) return { ttlMs: 5_000, staleMs: 0, persist: false };
  return null;
}

function responseFromEntry(entry: StoredResponse, cacheState: 'hit' | 'stale'): Response {
  const headers = new Headers(entry.headers);
  headers.set('X-AUREA-Cache', cacheState);
  return new Response(entry.body, {
    status: entry.status,
    statusText: entry.statusText,
    headers,
  });
}

function remember(key: string, entry: StoredResponse) {
  memoryCache.delete(key);
  memoryCache.set(key, entry);
  while (memoryCache.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (!oldestKey) break;
    memoryCache.delete(oldestKey);
  }
}

async function readPersistent(key: string): Promise<StoredResponse | null> {
  try {
    const raw = await AsyncStorage.getItem(`${STORAGE_PREFIX}${hash(key)}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredResponse;
    if (!parsed || typeof parsed.body !== 'string' || !Array.isArray(parsed.headers) || !Number.isFinite(parsed.staleUntil)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writePersistent(key: string, entry: StoredResponse) {
  try {
    await AsyncStorage.setItem(`${STORAGE_PREFIX}${hash(key)}`, JSON.stringify(entry));
  } catch {
    // The in-memory cache remains useful when device storage is unavailable.
  }
}

function requestHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  const inherited = typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined;
  return new Headers(init?.headers ?? inherited);
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (typeof URL !== 'undefined' && input instanceof URL) return input.toString();
  return input.url;
}

function sessionScope(headers: Headers): string {
  const authorization = headers.get('Authorization') || '';
  return authorization ? `private:${hash(authorization)}` : 'public';
}

function makeCacheKey(url: string, headers: Headers): string {
  const acceptLanguage = headers.get('Accept-Language') || '';
  return `${url}\n${sessionScope(headers)}\n${acceptLanguage}`;
}

function canUseCache(url: string, method: string, init: RequestInit | undefined, headers: Headers) {
  if (method !== 'GET') return null;
  if (init?.cache === 'no-store' || init?.cache === 'reload') return null;
  if (headers.has('Range') || /no-cache|no-store/i.test(headers.get('Cache-Control') || '')) return null;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== new URL(API_BASE_URL).origin) return null;
    return cachePolicy(parsed.pathname);
  } catch {
    return null;
  }
}

function shouldInvalidateAfterMutation(url: string): boolean {
  try {
    const target = new URL(url);
    if (target.origin !== new URL(API_BASE_URL).origin) return false;
    return !/^\/api\/(auth|chat|notifications)(\/|$)/i.test(target.pathname);
  } catch {
    return false;
  }
}

async function cacheableFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const fetcher = originalFetch;
  if (!fetcher) return fetch(input, init);

  const url = requestUrl(input);
  const inputMethod = typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET';
  const method = String(init?.method || inputMethod).toUpperCase();
  const headers = requestHeaders(input, init);
  const request = typeof Request !== 'undefined' && input instanceof Request ? input : null;
  const signal = init?.signal || request?.signal;
  if (signal?.aborted) return fetcher(input, init);
  if (request?.cache === 'no-store' || request?.cache === 'reload') return fetcher(input, init);
  const policy = canUseCache(url, method, init, headers);

  if (!policy) {
    const response = await fetcher(input, init);
    if (method !== 'GET' && method !== 'HEAD' && response.ok && shouldInvalidateAfterMutation(url)) {
      await invalidateApiCache();
    }
    return response;
  }

  const key = makeCacheKey(url, headers);
  const isPublic = sessionScope(headers) === 'public';
  const effectivePolicy = { ...policy, staleMs: isPublic ? policy.staleMs : 0, persist: policy.persist && isPublic };
  const storageKey = `${sessionScope(headers)}:${key}`;
  let entry = memoryCache.get(storageKey) || null;
  if (!entry && effectivePolicy.persist) {
    entry = await readPersistent(key);
    if (entry && entry.staleUntil > Date.now()) remember(storageKey, entry);
  }
  const now = Date.now();
  if (entry && entry.freshUntil > now) return responseFromEntry(entry, 'hit');

  const hasAbortSignal = Boolean(signal);
  if (!hasAbortSignal) {
    const existing = inFlight.get(storageKey);
    if (existing) return (await existing).clone();
  }

  const networkRequest = (async () => {
    const privateGenerationAtStart = privateCacheGeneration;
    try {
      const response = await fetcher(input, init);
      const contentType = response.headers.get('Content-Type') || '';
      if (response.ok && /application\/(?:[\w.+-]*\+)?json/i.test(contentType)) {
        try {
          const body = await response.clone().text();
          // Keep the device cache bounded when a large response slips through.
          if (body.length <= 1_000_000) {
            const savedAt = Date.now();
            const entryToSave: StoredResponse = {
              body,
              status: response.status,
              statusText: response.statusText,
              headers: [...response.headers.entries()],
              savedAt,
              freshUntil: savedAt + effectivePolicy.ttlMs,
              staleUntil: savedAt + effectivePolicy.ttlMs + effectivePolicy.staleMs,
            };
            if (isPublic || privateGenerationAtStart === privateCacheGeneration) remember(storageKey, entryToSave);
            if (effectivePolicy.persist) void writePersistent(key, entryToSave);
          }
        } catch {
          // Return the original response if a platform cannot clone or read it.
        }
      }
      return response;
    } catch (error) {
      if (entry && effectivePolicy.staleMs > 0 && entry.staleUntil > Date.now()) return responseFromEntry(entry, 'stale');
      throw error;
    }
  })();

  if (!hasAbortSignal) inFlight.set(storageKey, networkRequest);
  try {
    return await networkRequest;
  } finally {
    if (inFlight.get(storageKey) === networkRequest) inFlight.delete(storageKey);
  }
}

export function installApiCache() {
  if (originalFetch) return;
  originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = cacheableFetch as typeof fetch;
}

export async function invalidateApiCache() {
  memoryCache.clear();
  inFlight.clear();
  try {
    const keys = await AsyncStorage.getAllKeys();
    const cacheKeys = keys.filter((key) => key.startsWith(STORAGE_PREFIX));
    if (cacheKeys.length) await AsyncStorage.multiRemove(cacheKeys);
  } catch {
    // A failed storage invalidation must not block a successful API mutation.
  }
}

export function clearSessionApiCache() {
  // Protected entries only exist in memory. Public reference data can remain cached.
  privateCacheGeneration += 1;
  for (const key of memoryCache.keys()) {
    if (key.startsWith('private:')) memoryCache.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (key.startsWith('private:')) inFlight.delete(key);
  }
}

