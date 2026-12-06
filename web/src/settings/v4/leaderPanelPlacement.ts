import { useSyncExternalStore } from "react";

export const LEADER_PANEL_PLACEMENTS = [
  "bottom-right",
  "bottom-left",
  "bottom-center",
  "top-right",
] as const;
export type LeaderPanelPlacement = (typeof LEADER_PANEL_PLACEMENTS)[number];
const KEY = "cowboy:leader-panel-placement";
function read(): LeaderPanelPlacement {
  try {
    const value = localStorage.getItem(KEY);
    return LEADER_PANEL_PLACEMENTS.find((item) => item === value) ?? "bottom-right";
  } catch {
    return "bottom-right";
  }
}
let current = read();
const listeners = new Set<() => void>();
export function setLeaderPanelPlacement(value: LeaderPanelPlacement) {
  current = value;
  try {
    localStorage.setItem(KEY, value);
  } catch {
    /* memory preference */
  }
  for (const notify of listeners) notify();
}
export function useLeaderPanelPlacement() {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    () => current,
    () => current,
  );
}
