import { useLayoutEffect, useMemo } from "react";
import type { DelegatedInput } from "../../delegation/delegatedInputsModel";
import { openDelegatedTask, useDelegatedInputs } from "../../delegation/useDelegatedInputs";
import type { Envelope, SessionMeta } from "../../protocol";
import { useStoreSelector } from "../../store";
import { useDesktopAttention } from "./attentionContext";
import {
  attentionFromDelegatedQuestion,
  attentionOwner,
  type AttentionRequest,
  type PermissionAttention,
  permissionIdentity,
  permissionsForOwner,
  sessionCanWait,
} from "./attentionRequests";
import { useAttentionAnswers } from "./useAttentionAnswers";

function belongsToQuestion(
  request: AttentionRequest,
  parent: string,
  identities: ReadonlySet<string>,
): request is PermissionAttention {
  return (
    request.kind === "question" &&
    (request.owner.parentId === parent || identities.has(request.identity))
  );
}

/** A watch's presentation may be truncated or lag the child's own echo.
 * Prefer the real sequence-bound request when available; never resurrect a
 * resolved question from an older watch snapshot. */
export function delegatedQuestionRequests(
  parent: string,
  entries: readonly DelegatedInput[],
  sessions: ReadonlyMap<string, SessionMeta>,
  timelines: ReadonlyMap<string, Envelope[]>,
  direct: readonly AttentionRequest[],
): PermissionAttention[] {
  const questions = entries.filter((entry) => entry.input.kind === "question");
  const identities = new Set(
    questions.map((entry) => permissionIdentity(entry.input.child, entry.input.request_id)),
  );
  const rows = direct.filter((request) => belongsToQuestion(request, parent, identities));
  const keys = new Set(rows.map((request) => request.identity));
  for (const entry of questions) {
    const input = entry.input;
    const identity = permissionIdentity(input.child, input.request_id);
    if (keys.has(identity)) continue;
    const child = sessions.get(input.child);
    if (!child || !sessionCanWait(child)) continue;
    const owner = attentionOwner(input.child, child, sessions.get(parent), entry.task);
    const timeline = timelines.get(input.child);
    const full = permissionsForOwner(owner, timeline ?? []).find(
      (request) => request.identity === identity,
    );
    if (full) {
      if (full.kind === "question") {
        rows.push(full);
        keys.add(identity);
      }
      continue;
    }
    const known = timeline?.findLast(
      (event) =>
        (event.kind === "permission_request" || event.kind === "permission_resolved") &&
        event.request_id === input.request_id,
    );
    if (
      known ||
      (child.attention && child.attention.questions === 0 && (child.attention.other ?? 0) === 0)
    )
      continue;
    const request = attentionFromDelegatedQuestion(owner, entry);
    if (request) {
      rows.push(request);
      keys.add(identity);
    }
  }
  return rows;
}

function useQuestionEntries(parent: string) {
  const entries = useDelegatedInputs(parent);
  const attention = useDesktopAttention();
  const children = useMemo(
    () =>
      new Set(entries.filter((row) => row.input.kind === "question").map((row) => row.input.child)),
    [entries],
  );
  // Only the requesting children and parent identity enter this selector;
  // unrelated transcript streams do not repaint Run Config.
  const data = useStoreSelector(
    (state) => ({
      sessions: new Map(
        [parent, ...children].flatMap((id) => {
          const session = state.sessionsById.get(id);
          return session ? [[id, session] as const] : [];
        }),
      ),
      timelines: new Map(
        [...children].flatMap((id) => {
          const timeline =
            state.transcriptSources.get(id)?.source === "live"
              ? state.timelines.get(id)
              : undefined;
          return timeline ? [[id, timeline] as const] : [];
        }),
      ),
    }),
    (a, b) =>
      a.sessions.size === b.sessions.size &&
      a.timelines.size === b.timelines.size &&
      [...a.sessions].every(([id, row]) => b.sessions.get(id) === row) &&
      [...a.timelines].every(([id, timeline]) => b.timelines.get(id) === timeline),
  );
  const requests = useMemo(
    () =>
      delegatedQuestionRequests(
        parent,
        entries,
        data.sessions,
        data.timelines,
        attention?.requests ?? [],
      ),
    [parent, entries, data, attention?.requests],
  );
  return { requests, attention };
}

/** T4.1 uses this to route ␣TR straight to Context while a child waits. */
export function useDesktopDelegatedQuestionCount(parent: string): number {
  return useQuestionEntries(parent).requests.length;
}

export function useDesktopDelegatedQuestionsController(parent: string) {
  const { requests, attention } = useQuestionEntries(parent);
  const sharedKeys = new Set(attention?.requests.map((request) => request.key));
  const local = requests.filter((request) => !sharedKeys.has(request.key));
  const localAnswers = useAttentionAnswers({ requests: local });
  const claim = attention?.claimContextRequests;
  const signature = JSON.stringify(requests.map((request) => request.identity));
  useLayoutEffect(() => claim?.(JSON.parse(signature) as string[]), [claim, signature]);
  return {
    rows: requests.map((request) => ({
      request,
      answers: attention && sharedKeys.has(request.key) ? attention.answers : localAnswers,
    })),
    count: requests.length,
    openTask: openDelegatedTask,
  };
}
