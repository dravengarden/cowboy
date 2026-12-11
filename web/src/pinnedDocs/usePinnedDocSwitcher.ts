import { useEffect, useRef, useState } from "react";
import { fetchSpecIndex, type SpecChangeSummary } from "../api/specReviewApi";
import { useOptionalStage } from "../desktop/tiling/stageContext";
import { useSessionPinnedDocs, pinDocument } from "./library";
import { activeSessionDocs, preferredPin } from "./model";
import { documentNotice } from "../documents/DocumentNotifications";
import { showSessionReviewInPlace } from "../desktop/tiling/usePinnedStageRoutes";
import { pinnedReviewTab, sessionAvailable } from "../desktop/tiling/stageModel";
import { productSessionSignal } from "../productSessionEnd";
import { desktopCompositionActive } from "../desktop/commands/keyIntent";

export type ReviewPick =
  | { sessionId: string; docId: string }
  | { sessionId: string; changeId: string; path?: string };

function useUnpinnedSpec(sessionId: string | undefined, changeId: string | undefined) {
  const [result, setResult] = useState<{
    sessionId: string;
    changeId: string;
    spec?: SpecChangeSummary;
  }>();
  useEffect(() => {
    if (!sessionId || !changeId) return;
    const abort = new AbortController();
    void fetchSpecIndex(sessionId, abort.signal)
      .then((index) => {
        if (!abort.signal.aborted) {
          const spec = [...index.worktree_changes, ...index.active_changes].find(
            (candidate) => candidate.id === changeId,
          );
          setResult({ sessionId, changeId, ...(spec ? { spec } : {}) });
        }
      })
      .catch(() => {});
    return () => abort.abort();
  }, [sessionId, changeId]);
  return result?.sessionId === sessionId && result?.changeId === changeId
    ? result?.spec
    : undefined;
}

export function usePinnedDocSwitcher(sessionIdOverride?: string) {
  const stage = useOptionalStage();
  const sessionId = sessionIdOverride ?? stage?.focusedTab?.surface.sessionId ?? stage?.root?.id;
  const pins = useSessionPinnedDocs(sessionId);
  const docs = activeSessionDocs(pins);
  const preferred = preferredPin(pins);
  const changeId = pins.active_spec_id && !preferred ? pins.active_spec_id : undefined;
  const spec = useUnpinnedSpec(sessionId, changeId);
  const live = useRef(stage);
  live.current = stage;
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const open = async (pick: ReviewPick) => {
    if (
      desktopCompositionActive() ||
      pending.current ||
      !live.current?.root ||
      !sessionAvailable(live.current.sessions.get(pick.sessionId))
    )
      return;
    const root = live.current.rootKey;
    pending.current = true;
    setBusy(true);
    try {
      const docId =
        "docId" in pick
          ? pick.docId
          : (
              await pinDocument(pick.sessionId, {
                source_kind: "vasco_spec",
                change_id: pick.changeId,
                ...(pick.path ? { path: pick.path } : {}),
              })
            ).doc.id;
      if (live.current?.rootKey === root && !productSessionSignal().aborted)
        showSessionReviewInPlace(live.current, pick.sessionId, pinnedReviewTab(docId, pick.sessionId));
    } catch (error) {
      documentNotice(error instanceof Error ? error.message : String(error));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const pick =
    sessionId &&
    (preferred
      ? { sessionId, docId: preferred.id }
      : changeId
        ? { sessionId, changeId, ...(spec?.path ? { path: spec.path } : {}) }
        : undefined);
  return { sessionId, pins, docs, preferred, changeId, spec, pick: pick || undefined, open, busy };
}
