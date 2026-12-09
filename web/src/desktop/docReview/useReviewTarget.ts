import { appendDraftText } from "../../draftStore";
import type { SessionMeta } from "../../protocol";
import { useServices } from "../../services";
import { currentSessions, notify, useStoreSelector } from "../../store";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { desktopCompositionActive } from "../commands/keyIntent";
import { useOptionalStage } from "../tiling/stageContext";
import { writableSession } from "../tiling/stageModel";

export function writableReviewTarget(
  id: string | undefined,
  session: SessionMeta | undefined,
  fixtureWritable?: boolean,
): boolean {
  if (!id || fixtureWritable === false) return false;
  return session ? session.id === id && writableSession(session) : fixtureWritable === true;
}

interface ReviewTargetOptions {
  notesTargetSessionId?: string;
  /** Only for an isolated reader without a real session inventory. */
  targetWritable?: boolean;
  detached?: boolean;
}

export function useReviewTarget(sessionId?: string | null, options: ReviewTargetOptions = {}) {
  const stage = useOptionalStage();
  const workspace = useOptionalDesktopWorkspace();
  const { clipboard } = useServices();
  const originId = options.detached ? undefined : (sessionId ?? undefined);
  const notesId = options.notesTargetSessionId ?? originId;
  // The stage's Prompt can be bound to a completely different session. The
  // store is the shared inventory, including for standalone sidebar readers.
  const approvalSession = useStoreSelector((state) =>
    originId ? state.sessionsById.get(originId) : undefined,
  );
  const notesSession = useStoreSelector((state) =>
    notesId ? state.sessionsById.get(notesId) : undefined,
  );
  const sessionsLoaded = useStoreSelector((state) => state.sessionsLoaded);
  const fixtureWritable = (id: string | undefined) =>
    id === originId && !stage && !sessionsLoaded ? options.targetWritable : undefined;
  const approvalTarget = writableReviewTarget(originId, approvalSession, fixtureWritable(originId))
    ? originId
    : undefined;
  const target = writableReviewTarget(notesId, notesSession, fixtureWritable(notesId))
    ? notesId
    : undefined;

  // Dispatch may happen before the next React render (or while presentation
  // is held). Re-check the canonical inventory immediately before writing.
  function writableNow(id: string | undefined) {
    const session = currentSessions().find((candidate) => candidate.id === id);
    return writableReviewTarget(id, session, fixtureWritable(id));
  }
  function stageText(id: string | undefined, text: string) {
    if (!id || !text || desktopCompositionActive()) return;
    if (!writableNow(id)) {
      notify("The review's target session is no longer writable.", "warning");
      return;
    }
    appendDraftText(id, text);
    if (stage?.prompt.bound?.sessionId === id) {
      stage.revealPrompt();
      requestAnimationFrame(() => workspace?.focusRegion("prompt.composer"));
    } else {
      // Keep a foreign Prompt pin intact; never send or write to its draft.
      if (stage?.rootKey === id)
        notify("Review staged in the target session. The Prompt remains pinned.", "info");
      else stage?.nav.pick(id);
    }
  }
  return {
    // The existing artifact reader also uses the notes target/stage pair.
    target,
    approvalTarget,
    approvalSession,
    approvalWritableNow: () => writableNow(originId),
    copy: (text: string) => {
      void clipboard.copyText(text);
    },
    stage: (text: string) => stageText(notesId, text),
    stageApproval: (text: string) => stageText(originId, text),
  };
}
