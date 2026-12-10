import type { LineageHop } from "../ancestorHistory";
import { shortcutKey } from "../desktop/commands/imeShortcut";
import { popupListChordMotion } from "../desktop/commands/menuNavigation";
import { isHopPeekable, type SwitcherEntry } from "./LineageTreeViews";

export function canOpenBranch(entry: SwitcherEntry | undefined): boolean {
  return !!entry && (entry.section === "current" || entry.openable || isHopPeekable(entry.hop));
}

type BranchModalAction =
  | { kind: "move"; index: number }
  | { kind: "open"; entry: SwitcherEntry }
  | { kind: "peek"; hop: LineageHop }
  | { kind: "fork" | "close" | "consume" };

/** The same modal-local keymap drives the cursor and the visible keycaps. */
export function branchModalAction(
  event: KeyboardEvent,
  entries: readonly SwitcherEntry[],
  activeIndex: number,
  go = { current: null as number | null },
  halfPage = 8,
): BranchModalAction | null {
  if (event.defaultPrevented) return null;
  const alias = popupListChordMotion(event, go);
  const bare = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  const key = alias ?? (bare ? shortcutKey(event) : null);
  if (alias === "g") return { kind: "consume" };
  if (key === "Home" || key === "End") {
    return entries.length ? { kind: "move", index: key === "Home" ? 0 : entries.length - 1 } : null;
  }
  if (key === "ArrowDown" || key === "ArrowUp" || key === "halfDown" || key === "halfUp") {
    if (!entries.length) return null;
    const delta =
      key === "halfDown" ? halfPage : key === "halfUp" ? -halfPage : key === "ArrowDown" ? 1 : -1;
    return { kind: "move", index: Math.max(0, Math.min(entries.length - 1, activeIndex + delta)) };
  }
  if (event.repeat) return null;
  const chosen = entries[activeIndex];
  if (key === "Enter" && chosen && canOpenBranch(chosen)) return { kind: "open", entry: chosen };
  if (key === "p" && isHopPeekable(chosen?.hop)) return { kind: "peek", hop: chosen.hop };
  if (key === "f") return { kind: "fork" };
  if (key === "Escape") return { kind: "close" };
  return null;
}
