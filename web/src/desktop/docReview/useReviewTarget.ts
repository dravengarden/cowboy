import { appendDraftText } from "../../draftStore";
import { managedChildParent } from "../../managedCalls";
import type { SessionMeta } from "../../protocol";
import { useServices } from "../../services";
import { currentSessions, notify, useStoreSelector } from "../../store";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { desktopCompositionActive } from "../commands/keyIntent";
import { useOptionalStage } from "../tiling/stageContext";
import { writableSession } from "../tiling/stageModel";

const MAX_CONTINUATION_HOPS = 16;

export function writableReviewTarget(
  id: string | undefined,
  session: SessionMeta | undefined,
  fixtureWritable?: boolean,
): boolean {
  if (!id || fixtureWritable === false) return false;
  return session ? session.id === id && writableSession(session) : fixtureWritable === true;
}

export interface ResolvedApprovalTarget {
  targetId: string | undefined;
  targetSession: SessionMeta | undefined;
  sourceSession: SessionMeta | undefined;
  delegated: boolean;
  blockedReason?: string;
}

function findContinuationSuccessor(
  originPlannerId: string,
  sessions: readonly SessionMeta[],
): SessionMeta | undefined {
  const bySource = new Map<string, SessionMeta[]>();
  for (const session of sessions) {
    if (!session.continued_from) continue;
    const list = bySource.get(session.continued_from) ?? [];
    list.push(session);
    bySource.set(session.continued_from, list);
  }
  for (const list of bySource.values()) {
    list.sort((a, b) => (b.created_at_ms ?? 0) - (a.created_at_ms ?? 0) || a.id.localeCompare(b.id));
  }
  const visited = new Set<string>([originPlannerId]);
  let frontier = [originPlannerId];
  for (let hop = 0; hop < MAX_CONTINUATION_HOPS && frontier.length > 0; hop++) {
    const next: string[] = [];
    for (const current of frontier) {
      for (const candidate of bySource.get(current) ?? []) {
        if (visited.has(candidate.id)) continue;
        visited.add(candidate.id);
        if (writableSession(candidate)) return candidate;
        next.push(candidate.id);
      }
    }
    frontier = next;
  }
  return undefined;
}

/** Shared authoritative approval routing used by DesktopDocReview, pinned-doc
 * quick approval, and Mobile sheets. Leaves general `writableSession` intact,
 * routes delegated/managed child approvals strictly to their writable Planner
 * (following Replace `continued_from` successors), and fails closed when no
 * writable Planner exists — never falling back to writing into the child. */
export function resolveApprovalTarget(
  sourceSessionId: string | undefined,
  sessions: readonly SessionMeta[],
  options: {
    serverTargetId?: string | null | undefined;
    serverReason?: string | null | undefined;
    delegated?: boolean | undefined;
    fixtureWritable?: boolean | undefined;
  } = {},
): ResolvedApprovalTarget {
  if (!sourceSessionId) {
    return {
      targetId: undefined,
      targetSession: undefined,
      sourceSession: undefined,
      delegated: Boolean(options.delegated),
      blockedReason: options.serverReason ?? "Originating session is not writable",
    };
  }
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const sourceSession = byId.get(sourceSessionId);

  // Authoritative Controller resolution takes precedence when present.
  if (options.serverTargetId !== undefined) {
    if (options.serverTargetId === null) {
      return {
        targetId: undefined,
        targetSession: undefined,
        sourceSession,
        delegated: Boolean(options.delegated),
        blockedReason: options.serverReason ?? "Planner unavailable",
      };
    }
    const targetSession = byId.get(options.serverTargetId);
    const writable = writableReviewTarget(
      options.serverTargetId,
      targetSession,
      options.fixtureWritable,
    );
    const delegated = Boolean(options.delegated || options.serverTargetId !== sourceSessionId);
    return {
      targetId: writable ? options.serverTargetId : undefined,
      targetSession,
      sourceSession,
      delegated,
      ...(writable
        ? {}
        : {
            blockedReason:
              options.serverReason ??
              (delegated ? "Planner unavailable" : "Originating session is not writable"),
          }),
    };
  }

  // Client fallback when Controller projection is absent (e.g. unpinned spec).
  if (sourceSession?.parent_relation === "delegation" && sourceSession.parent_session_id) {
    const directPlanner = byId.get(sourceSession.parent_session_id);
    if (directPlanner && writableSession(directPlanner)) {
      return {
        targetId: directPlanner.id,
        targetSession: directPlanner,
        sourceSession,
        delegated: true,
      };
    }
    const successor = findContinuationSuccessor(sourceSession.parent_session_id, sessions);
    if (successor) {
      return {
        targetId: successor.id,
        targetSession: successor,
        sourceSession,
        delegated: true,
      };
    }
    return {
      targetId: undefined,
      targetSession: directPlanner,
      sourceSession,
      delegated: true,
      blockedReason: "Planner unavailable",
    };
  }

  const managedParentId = sourceSession ? managedChildParent(sourceSession) : null;
  if (managedParentId) {
    const parent = byId.get(managedParentId);
    if (parent && writableSession(parent)) {
      return {
        targetId: parent.id,
        targetSession: parent,
        sourceSession,
        delegated: true,
      };
    }
    return {
      targetId: undefined,
      targetSession: parent,
      sourceSession,
      delegated: true,
      blockedReason: "Parent session unavailable",
    };
  }

  const writable = writableReviewTarget(sourceSessionId, sourceSession, options.fixtureWritable);
  return {
    targetId: writable ? sourceSessionId : undefined,
    targetSession: sourceSession,
    sourceSession,
    delegated: false,
    ...(writable ? {} : { blockedReason: "Originating session is not writable" }),
  };
}

interface ReviewTargetOptions {
  notesTargetSessionId?: string;
  serverApprovalTargetId?: string | null;
  serverApprovalReason?: string | null;
  delegated?: boolean;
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
  const sessions = useStoreSelector((state) => state.sessions);
  const sessionsLoaded = useStoreSelector((state) => state.sessionsLoaded);
  const notesSession = useStoreSelector((state) =>
    notesId ? state.sessionsById.get(notesId) : undefined,
  );
  const fixtureWritable = (id: string | undefined) =>
    id && !stage && !sessionsLoaded ? options.targetWritable : undefined;

  const resolvedApproval = resolveApprovalTarget(originId, sessions, {
    ...(options.serverApprovalTargetId !== undefined
      ? { serverTargetId: options.serverApprovalTargetId }
      : {}),
    ...(options.serverApprovalReason !== undefined
      ? { serverReason: options.serverApprovalReason }
      : {}),
    ...(options.delegated !== undefined ? { delegated: options.delegated } : {}),
    ...(fixtureWritable(originId) !== undefined
      ? { fixtureWritable: fixtureWritable(originId) }
      : {}),
  });
  const approvalTarget = resolvedApproval.targetId;
  const target = writableReviewTarget(notesId, notesSession, fixtureWritable(notesId))
    ? notesId
    : undefined;

  function resolveApprovalNow() {
    return resolveApprovalTarget(originId, currentSessions(), {
      ...(options.serverApprovalTargetId !== undefined
        ? { serverTargetId: options.serverApprovalTargetId }
        : {}),
      ...(options.serverApprovalReason !== undefined
        ? { serverReason: options.serverApprovalReason }
        : {}),
      ...(options.delegated !== undefined ? { delegated: options.delegated } : {}),
      ...(fixtureWritable(originId) !== undefined
        ? { fixtureWritable: fixtureWritable(originId) }
        : {}),
    });
  }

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
    approvalSession: resolvedApproval.targetSession,
    sourceSession: resolvedApproval.sourceSession,
    approvalDelegated: resolvedApproval.delegated,
    approvalBlockedReason: resolvedApproval.blockedReason,
    approvalWritableNow: () => {
      const live = resolveApprovalNow();
      return Boolean(live.targetId && live.targetId === approvalTarget);
    },
    copy: (text: string) => {
      void clipboard.copyText(text);
    },
    stage: (text: string) => stageText(notesId, text),
    stageApproval: (text: string) => stageText(resolveApprovalNow().targetId, text),
  };
}
