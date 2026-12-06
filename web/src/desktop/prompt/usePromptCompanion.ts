import { useCallback, useEffect, useRef, useState } from "react";
import { DESKTOP_TOGGLE_EMPTY_DRAFTS_EVENT } from "../promptBuffer";
import type { useDesktopWorkspace } from "../DesktopWorkspaceController";

export type CompanionTab = "plan" | "queued" | "draft";
export function usePromptCompanion(
  workspace: ReturnType<typeof useDesktopWorkspace>,
  hasPlan: boolean,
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
    const event = () => toggle("draft");
    globalThis.addEventListener(DESKTOP_TOGGLE_EMPTY_DRAFTS_EVENT, event);
    return () => globalThis.removeEventListener(DESKTOP_TOGGLE_EMPTY_DRAFTS_EVENT, event);
  }, [toggle]);
  useEffect(() => {
    if (!hasPlan && tab === "plan") setTab(null);
  }, [hasPlan, tab]);
  return { tab, setTab, toggle };
}
