import { desktopPickLabels } from "../commands/sessionJump";
import type { DesktopTab } from "../workspaceTabs";

/** Allocate one prefix-free pool across folder targets and tab gaps. */
export function navigatorMoveTargets(
  folders: readonly (string | null)[],
  tabs: readonly DesktopTab[],
  includeGaps: boolean,
) {
  const gapCount = includeGaps ? tabs.length + 1 : 0;
  const labels = desktopPickLabels(folders.length + gapCount);
  const folderTargets = folders.flatMap((folder, index) => {
    const label = labels[index];
    return label ? [{ folder, label }] : [];
  });
  const tabTargets = Array.from({ length: gapCount }, (_, gap) => ({
    gap,
    label: labels[folders.length + gap],
    before: tabs[gap]?.key ?? null,
  })).flatMap((target) => (target.label ? [{ ...target, label: target.label }] : []));
  return { labels, folderTargets, tabTargets };
}
