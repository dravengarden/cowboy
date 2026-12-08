import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { QueuedMessage } from "../../store/types";
import type { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { exclusiveLayerOpen } from "../commands/desktopKeyOwnership";
import { desktopCompositionActive } from "../commands/keyIntent";
import {
  captureCompanionReturn,
  type CompanionReturnPoint,
  type CompanionTab,
  type PendingCompanionTab,
  restoreCompanionReturn,
} from "./promptCompanionModel";

export type { CompanionTab } from "./promptCompanionModel";

interface Navigation {
  tab: CompanionTab | null;
  focus: boolean;
  point?: CompanionReturnPoint;
}

function available(tab: CompanionTab | null, hasPlan: boolean): boolean {
  return tab !== "plan" || hasPlan;
}

interface RestoredRow {
  point: CompanionReturnPoint;
  id: string;
  rows: readonly QueuedMessage[];
}

function restoreRow(
  root: HTMLDivElement | null,
  point: CompanionReturnPoint,
  rows: readonly QueuedMessage[],
): RestoredRow | null {
  const alias = point.rowCmid ? rows.find((row) => row.cmid === point.rowCmid)?.id : undefined;
  const id = restoreCompanionReturn(root, point, alias);
  return id ? { point, id, rows } : null;
}

export function usePromptCompanion(
  workspace: ReturnType<typeof useDesktopWorkspace>,
  root: RefObject<HTMLDivElement | null>,
  hasPlan: boolean,
  queue: readonly QueuedMessage[],
  drafts: readonly QueuedMessage[],
) {
  const [navigation, setNavigation] = useState<Navigation>({ tab: null, focus: false });
  const editReturn = useRef<CompanionReturnPoint | null>(null);
  const restoredRow = useRef<RestoredRow | null>(null);
  const tab = available(navigation.tab, hasPlan) ? navigation.tab : null;
  const live = useRef({ workspace, tab, hasPlan, queue, drafts });
  live.current = { workspace, tab, hasPlan, queue, drafts };
  const setTab = useCallback((next: CompanionTab | null, point?: CompanionReturnPoint) => {
    restoredRow.current = null;
    setNavigation({ tab: next, focus: true, ...(point && { point }) });
  }, []);
  const returnToCompose = useCallback(() => {
    editReturn.current = null;
    setTab(null);
  }, [setTab]);
  const toggle = useCallback(
    (kind: CompanionTab): void => {
      const current = live.current;
      if (desktopCompositionActive() || !available(kind, current.hasPlan)) return;
      setTab(current.tab === kind ? null : kind);
    },
    [setTab],
  );
  const rememberEdit = useCallback(
    (kind: PendingCompanionTab, row: QueuedMessage): void => {
      restoredRow.current = null;
      editReturn.current = captureCompanionReturn(root.current, kind, row.id, row.cmid);
    },
    [root],
  );
  const returnFromEdit = useCallback(() => {
    const point = editReturn.current;
    editReturn.current = null;
    const current = live.current;
    if (point && (point.tab === "queued" ? current.queue : current.drafts).length > 0)
      setTab(point.tab, point);
    else setTab(null);
  }, [setTab]);

  useLayoutEffect(() => {
    if (!navigation.focus) return;
    const current = live.current;
    if (navigation.point && current.tab === navigation.point.tab) {
      const rows = current.tab === "queued" ? current.queue : current.drafts;
      restoredRow.current = restoreRow(root.current, navigation.point, rows);
      if (restoredRow.current) return;
      // The last row can settle between closing the editor and revealing
      // the list. Return to Compose if the originating row has no survivor.
      setTab(null);
      return;
    }
    current.workspace.focusRegion(current.tab ? `prompt.${current.tab}` : "prompt.composer");
  }, [navigation, root, setTab]);
  useLayoutEffect(() => {
    const previous = restoredRow.current;
    if (!previous) return;
    const rows = previous.point.tab === "queued" ? queue : drafts;
    // A returned row can leave the *displayed* list without leaving the
    // raw queue (the outgoing head has moved to Conversation).
    const selector = `[data-desktop-region="prompt.${previous.point.tab}"] [data-desktop-item="${CSS.escape(previous.id)}"]`;
    const remainsVisible = Boolean(root.current?.querySelector(selector));
    if (rows === previous.rows && remainsVisible) return;
    const active = document.activeElement;
    const focusedId = active?.closest<HTMLElement>("[data-desktop-item]")?.dataset.desktopItem;
    if (
      tab !== previous.point.tab ||
      root.current?.dataset.desktopPromptState !== "browse" ||
      workspace.focusedRegion !== `prompt.${tab}` ||
      (active !== document.body && focusedId !== previous.id)
    ) {
      restoredRow.current = null;
      return;
    }
    if (remainsVisible) {
      previous.rows = rows;
      return;
    }
    restoredRow.current = restoreRow(root.current, previous.point, rows);
    if (!restoredRow.current) setTab(null);
  });
  useLayoutEffect(() => {
    // Removing the last displayed row while browsing does not close the
    // companion. Queue can also become empty when its head goes outgoing.
    if (
      (tab === "queued" || tab === "draft") &&
      workspace.focusedRegion === `prompt.${tab}` &&
      document.activeElement === document.body &&
      root.current?.dataset.desktopPromptState === "browse" &&
      root.current.getClientRects().length > 0 &&
      !root.current.querySelector(`[data-desktop-region="prompt.${tab}"] [data-desktop-item]`) &&
      !exclusiveLayerOpen()
    )
      workspace.focusRegion(`prompt.${tab}`);
  });
  useLayoutEffect(() => {
    if (tab === navigation.tab) return;
    // A plan can be dismissed. Drafts and Queue remain available when empty.
    // Don't steal focus from another pane or an edit.
    setNavigation({
      tab: null,
      focus: workspace.focusedRegion === `prompt.${navigation.tab}`,
    });
  }, [tab, navigation.tab, workspace.focusedRegion]);

  return { tab, setTab, toggle, returnToCompose, rememberEdit, returnFromEdit };
}
