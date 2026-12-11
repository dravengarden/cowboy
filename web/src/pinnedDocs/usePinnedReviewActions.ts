import { useRef, useState } from "react";
import type { PinnedDocDetail } from "../api/pinnedDocsApi";
import { updatePinnedDoc, removePinnedDoc, knownPinnedDoc } from "./library";
import { usePinnedDocDetail } from "./usePinnedDocDetail";
import { useStageSession } from "../desktop/tiling/stageFleet";
import { useDesktopStage } from "../desktop/tiling/stageContext";
import { openStageRef, movePinnedDocInStage } from "../desktop/tiling/usePinnedStageRoutes";
import { pinnedReviewTab, sessionAvailable, writableSession } from "../desktop/tiling/stageModel";
import { useOptionalDesktopWorkspace } from "../desktop/DesktopWorkspaceController";
import { docInTrash, docPath, reviewSnapshotOf } from "./model";
import { approvalRefreshMatches, queuePinnedApproval } from "./approval";
import { rt } from "../store/state";
import { currentSessions, notify, useStoreSelector } from "../store";
import { documentNotice } from "../documents/DocumentNotifications";
import { draftRepository } from "../documents/store";
import { appendDraftText } from "../draftStore";
import { desktopCompositionActive } from "../desktop/commands/keyIntent";
import type { ReadingMode } from "../desktop/docReview/annotations";

function approvalOptionsFor(detail: PinnedDocDetail) {
  if (detail.review_projection === undefined) return {};
  return {
    serverTargetId: detail.review_projection?.approval_target_session_id ?? null,
    serverReason: detail.review_projection?.approval_target_reason ?? null,
    delegated: detail.review_projection?.delegated ?? false,
  };
}

export function usePinnedReviewActions(id: string, close?: () => void) {
  const read = usePinnedDocDetail(id);
  const stage = useDesktopStage();
  const workspace = useOptionalDesktopWorkspace();
  const folders = useStoreSelector((state) => state.trashFolders);
  const [notes, setNotes] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [mutating, setMutating] = useState(false);
  const mutation = useRef(false);
  const detail = read.detail;
  const doc = detail?.doc;
  const trashed = !!doc && docInTrash(doc, folders);
  const origin = useStageSession(stage.fleet, doc?.session_id);
  const run = (action: () => Promise<unknown>) => {
    if (mutation.current || read.busy) return;
    mutation.current = true;
    setMutating(true);
    void action()
      .catch((error: unknown) =>
        documentNotice(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => {
        mutation.current = false;
        setMutating(false);
      });
  };
  const reload = () => run(read.reload);
  const toggle = () => {
    if (!doc || trashed || !doc.session_id) return;
    run(async () => {
      await updatePinnedDoc(id, { status: doc.status === "active" ? "unpinned" : "active" });
    });
  };
  const remove = () =>
    run(async () => {
      await removePinnedDoc(id);
      setConfirmRemove(false);
      close?.();
    });
  const restore = () => {
    if (!doc?.draft_id || detail?.state !== "deleted_draft") return;
    run(async () => {
      const draft = draftRepository().document(doc.draft_id!);
      await draft.hydrate();
      await draft.change({ type: "restore" });
      await draft.whenSynced();
      await read.reload();
    });
  };
  const quickApprove = async (prompt: string, operationId: string) => {
    const before: PinnedDocDetail | undefined = detail;
    const sessionId = before?.doc.session_id;
    if (!before || !sessionId || trashed || mutating || read.busy)
      throw new Error("Originating document is unavailable.");
    const next = await read.reload();
    if (
      !next ||
      !approvalRefreshMatches(before, next) ||
      docInTrash(next.doc, rt.state.trashFolders)
    )
      throw new Error(
        "Document changed during approval refresh. Review the refreshed snapshot before approving.",
      );
    const result = await queuePinnedApproval(sessionId, prompt, operationId, approvalOptionsFor(next));
    notify(
      result.delegated
        ? "Approval relay queued in the Planner session."
        : "Approval queued in the originating session.",
      "info",
    );
  };
  function stageNotes(sessionId: string) {
    if (!notes || desktopCompositionActive()) return;
    if (!writableSession(currentSessions().find((session) => session.id === sessionId))) {
      notify("This notes target is no longer writable.", "warning");
      return;
    }
    appendDraftText(sessionId, notes);
    setNotes(null);
    if (stage.prompt.bound?.sessionId === sessionId) {
      stage.revealPrompt();
      requestAnimationFrame(() => workspace?.focusRegion("prompt.composer"));
    } else stage.nav.pick(sessionId);
  }
  const openSession = (mode: ReadingMode) => {
    if (doc?.session_id && sessionAvailable(origin))
      void stage.nav
        .openWithSession(doc.session_id, pinnedReviewTab(doc.id, doc.session_id, mode))
        .catch((error: Error) => documentNotice(error.message));
  };
  return {
    ...read,
    doc,
    trashed,
    origin,
    mutating,
    notes,
    setNotes,
    stageNotes,
    confirmRemove,
    setConfirmRemove,
    remove,
    reload,
    toggle,
    restore,
    quickApprove,
    openSession,
    move: () => movePinnedDocInStage(stage, id),
    openPath: (path: string) => {
      if (!doc?.session_id || !sessionAvailable(origin)) return;
      if (stage.root) openStageRef(stage, doc.session_id, { kind: "file", path });
      else
        void stage.nav
          .openWithSession(doc.session_id, {
            id: `doc:${doc.session_id}:${path}`,
            surface: { kind: "doc", sessionId: doc.session_id, itemId: path },
          })
          .catch((error: Error) => documentNotice(error.message));
    },
    props: detail
      ? {
          ...reviewSnapshotOf(detail),
          kind: detail.doc.source_kind,
          docPath: docPath(detail.doc),
          sessionId: detail.doc.session_id,
          originatingSessionStatus: detail.originating_session_status,
          refreshGeneration: read.generation,
          diskChanged: detail.disk_changed,
          refreshPending: read.busy || mutating,
          ...(read.error ? { status: "unavailable" as const, error: read.error } : {}),
          ...(detail.previous_text !== null ? { previousText: detail.previous_text } : {}),
          ...(trashed ? { approvalBlockedReason: "Document is in Trash" } : {}),
          approvalGuardNow: () => {
            const latest = knownPinnedDoc(id);
            if (
              !latest ||
              latest.session_id !== detail.doc.session_id ||
              latest.snapshot_sha !== detail.doc.snapshot_sha ||
              latest.spec_digest !== detail.doc.spec_digest ||
              docInTrash(latest, rt.state.trashFolders)
            )
              return "Originating document changed or is no longer writable";
            return undefined;
          },
        }
      : undefined,
  };
}
