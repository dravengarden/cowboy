import { type DesktopTabs, keepDesktopTab, moveDesktopTab, withDesktopTab } from "../workspaceTabs";

/** A gap is a position before the tab at that index (length means the end).
 * Retain unrelated preview tabs and honor the pinned/unpinned partition. */
export function moveToTabGap(state: DesktopTabs, key: string, gap: number): DesktopTabs {
  if (!Number.isInteger(gap) || gap < 0 || gap > state.tabs.length) return state;
  const from = state.tabs.findIndex((tab) => tab.key === key);
  const preview = state.tabs.find((tab) => tab.preview);
  let next = state;
  if (from < 0) {
    if (preview) next = keepDesktopTab(next, preview.key);
    next = withDesktopTab(next, key);
  }
  next = keepDesktopTab(next, key);
  return moveDesktopTab(next, key, gap - (from >= 0 && from < gap ? 1 : 0));
}
