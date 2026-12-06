import { useSyncExternalStore } from "react";

/** Where the leader (which-key) panel opens. Default bottom right (owner). */
export type LeaderPanelPlacement = "bottom-right" | "bottom-left" | "bottom-center" | "top-right";

export const LEADER_PANEL_PLACEMENTS: readonly { id: LeaderPanelPlacement; label: string; short: string }[] = [
  { id: "bottom-right", label: "Bottom right", short: "↘" },
  { id: "bottom-left", label: "Bottom left", short: "↙" },
  { id: "bottom-center", label: "Bottom centre", short: "↓" },
  { id: "top-right", label: "Top right", short: "↗" },
];

const KEY = "cowboy:leader-panel-placement";
const listeners = new Set<() => void>();

function read(): LeaderPanelPlacement {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    if (LEADER_PANEL_PLACEMENTS.some((p) => p.id === v)) return v as LeaderPanelPlacement;
  } catch {
    /* private mode */
  }
  return "bottom-right";
}

let current = read();

export function setLeaderPanelPlacement(next: LeaderPanelPlacement): void {
  current = next;
  try {
    globalThis.localStorage?.setItem(KEY, next);
  } catch {
    /* in-memory only */
  }
  for (const l of listeners) l();
}

export function getLeaderPanelPlacement(): LeaderPanelPlacement {
  return current;
}

export function useLeaderPanelPlacement(): LeaderPanelPlacement {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
