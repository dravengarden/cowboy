import { useSyncExternalStore } from "react";
import { createStageStore, stageStorage } from "../stage/deviceLocalStore";

export type AttentionReturn = "return" | "stay";
export const ATTENTION_RETURN_OPTIONS = [
  { id: "return", label: "Return" },
  { id: "stay", label: "Stay" },
] as const;

const RETURN_KEY = "cowboy:attention-return";

function initialReturn(): AttentionReturn {
  try {
    return stageStorage()?.getItem(RETURN_KEY) === "stay" ? "stay" : "return";
  } catch {
    return "return";
  }
}

const preference = createStageStore<AttentionReturn>(initialReturn());

export const getAttentionReturn = preference.get;

/** Device-local Editor & Keys preference. Works without localStorage too. */
export function setAttentionReturn(value: AttentionReturn): void {
  preference.update(() => value);
  try {
    stageStorage()?.setItem(RETURN_KEY, value);
  } catch {
    // The preference remains live for this window.
  }
}

export function useAttentionReturn(): AttentionReturn {
  return useSyncExternalStore(preference.subscribe, preference.get, preference.get);
}
