import { useSyncExternalStore } from "react";

/**
 * After answering a request in another session reached with `␣AG` (L78):
 * return to where you were (default) or stay in that session.
 */
export type AttentionReturn = "return" | "stay";

export const ATTENTION_RETURN_OPTIONS: readonly { id: AttentionReturn; label: string }[] = [
  { id: "return", label: "Return" },
  { id: "stay", label: "Stay" },
];

const KEY = "cowboy:attention-return";
const listeners = new Set<() => void>();

function read(): AttentionReturn {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    if (ATTENTION_RETURN_OPTIONS.some((p) => p.id === v)) return v as AttentionReturn;
  } catch {
    /* private mode */
  }
  return "return";
}

let current = read();

export function setAttentionReturn(next: AttentionReturn): void {
  current = next;
  try {
    globalThis.localStorage?.setItem(KEY, next);
  } catch {
    /* in-memory only */
  }
  for (const l of listeners) l();
}

export function getAttentionReturn(): AttentionReturn {
  return current;
}

export function useAttentionReturn(): AttentionReturn {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
