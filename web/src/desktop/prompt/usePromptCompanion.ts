import { useCallback, useEffect, useRef, useState } from "react";
import type { useDesktopWorkspace } from "../DesktopWorkspaceController";

export type CompanionTab = "plan" | "queued" | "draft";
export function usePromptCompanion(
  workspace: ReturnType<typeof useDesktopWorkspace>,
  hasPlan: boolean,
  hasDrafts: boolean,
) {
  const [tab, setTab] = useState<CompanionTab | null>(null);
  const live = useRef({ workspace, tab });
  live.current = { workspace, tab };
  const toggle = useCallback((kind: CompanionTab): void => {
    const next = live.current.tab === kind ? null : kind;
    setTab(next);
    requestAnimationFrame(() =>
      live.current.workspace.focusRegion(next ? `prompt.${next}` : "prompt.composer"),
    );
  }, []);
  useEffect(() => {
    if ((!hasPlan && tab === "plan") || (!hasDrafts && tab === "draft")) setTab(null);
  }, [hasPlan, hasDrafts, tab]);
  return { tab, setTab, toggle };
}
