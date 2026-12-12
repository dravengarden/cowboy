import { MIB, RecoverablePayloadCache, retainedPayloadBytes } from "../clientResources/payloadBudget";
import {
  type CodeDiffScope,
  type CodeDocument,
  fetchCodeDiff,
} from "./codeApi.ts";

export type DiffResult = CodeDocument & { added: number; removed: number };

const MAX_ENTRIES = 12;
const MAX_AGE_MS = 30_000;
const MAX_INACTIVE_DIFF_BYTES = 8 * MIB;
const ENTRY_METADATA_BYTES = 64;

interface CacheEntry {
  promise: Promise<DiffResult>;
  touchedAt: number;
}

const cache = new RecoverablePayloadCache<CacheEntry>(MAX_ENTRIES);

function cacheKey(
  sessionId: string,
  path: string,
  context: number,
  showWhitespace: boolean,
  scope: CodeDiffScope,
  comparison?: string,
  changeFingerprint?: string,
): string {
  return JSON.stringify([
    sessionId,
    path,
    context,
    showWhitespace,
    scope,
    comparison,
    changeFingerprint,
  ]);
}

function prune(now: number): void {
  for (const key of cache.keys()) {
    const entry = cache.peek(key);
    if (entry && now - entry.touchedAt > MAX_AGE_MS) cache.delete(key);
  }
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    void promise.then(resolve, reject).finally(() =>
      signal.removeEventListener("abort", abort)
    );
  });
}

export function loadCodeDiff(
  sessionId: string,
  path: string,
  context: number,
  showWhitespace: boolean,
  scope: CodeDiffScope,
  comparison?: string,
  signal?: AbortSignal,
  changeFingerprint?: string,
): Promise<DiffResult> {
  const now = Date.now();
  prune(now);
  const key = cacheKey(
    sessionId,
    path,
    context,
    showWhitespace,
    scope,
    comparison,
    changeFingerprint,
  );
  let entry = cache.get(key);
  if (!entry) {
    const owner: CacheEntry = {
      touchedAt: now,
      promise: fetchCodeDiff(
        sessionId,
        path,
        context,
        showWhitespace,
        scope,
        comparison,
        undefined,
        changeFingerprint,
      ).then(
        (result) => {
          if (cache.peek(key) === owner) {
            const bytes = retainedPayloadBytes(result, MAX_INACTIVE_DIFF_BYTES);
            if (bytes <= MAX_INACTIVE_DIFF_BYTES) {
              cache.set(key, owner, bytes + ENTRY_METADATA_BYTES);
            } else {
              cache.delete(key);
            }
          }
          return result;
        },
        (error) => {
          if (cache.peek(key) === owner) cache.delete(key);
          throw error;
        },
      ),
    };
    entry = owner;
    cache.set(key, owner, ENTRY_METADATA_BYTES);
  } else {
    entry.touchedAt = now;
  }
  return abortable(entry.promise, signal);
}

export function invalidateDiffCache(sessionId?: string): void {
  if (!sessionId) {
    cache.clear();
    return;
  }
  for (const key of cache.keys()) {
    if (key.startsWith(`[${JSON.stringify(sessionId)},`)) cache.delete(key);
  }
}

export function diffCacheSizeForTest(): number {
  return cache.size;
}
