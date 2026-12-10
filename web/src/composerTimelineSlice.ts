import { isContextClear } from "./contextBoundaries";
import { latestAvailableCommands } from "./agentCommands";
import {
  type CurrentPlan,
  derive,
  isCompactionCommandText,
  isCompactingTail,
  latestCompactionCompletionSeq,
  latestPlan,
  type PendingPermission,
  pendingPermissions,
} from "./derive";
import { chunkOf } from "./deriveChunks";
import { COMPACTING_NOTICE, messageText } from "./deriveTailSelectors";
import type {
  AvailableCommand,
  Envelope,
  PermissionOption,
  PlanEntry,
} from "./protocol";

/** The small portion of transcript state that can actually change Composer UI.
 * Streaming message/thought/tool text is deliberately absent: Transcript owns
 * those frames, while rerendering the editor tree for them only burns CPU. */
export interface ComposerTimelineSlice {
  plan: CurrentPlan | null;
  /** The oldest unresolved request: the one answered next. */
  pendingPermission: PendingPermission | null;
  /** How many requests wait, this one included. */
  pendingPermissionCount: number;
  availableCommands: AvailableCommand[];
  compactingTail: boolean;
  completionSeq: number;
  contextClearedSeq: number;
}

const EMPTY_COMMANDS: AvailableCommand[] = [];
const EMPTY_SLICE: ComposerTimelineSlice = {
  plan: null,
  pendingPermission: null,
  pendingPermissionCount: 0,
  availableCommands: EMPTY_COMMANDS,
  compactingTail: false,
  completionSeq: 0,
  contextClearedSeq: 0,
};
const CACHE = new WeakMap<Envelope[], ComposerTimelineSlice>();

interface RecentTimeline {
  timeline: Envelope[];
  slice: ComposerTimelineSlice;
  // Terminal alias resolution can remove a tool row and expose a notice.
  hasCompactingItem: boolean;
  // A later chunk can invalidate a completion even behind an out-of-band row.
  lastAssistantIsCompletion: boolean;
}
const RECENT = new Map<string, RecentTimeline>();
const RECENT_LIMIT = 8;
const NOTICE_TEXTS = [
  COMPACTING_NOTICE.toLowerCase(),
  "context compacted.",
  "context compacted to fit the model's context window.",
];

function remember(sessionId: string, recent: RecentTimeline): void {
  RECENT.delete(sessionId);
  RECENT.set(sessionId, recent);
  if (RECENT.size > RECENT_LIMIT) RECENT.delete(RECENT.keys().next().value!);
}

function unchangedByDelta(event: Envelope, recent: RecentTimeline): boolean {
  if (event.kind !== "update") return false;
  switch (event.update.sessionUpdate) {
    case "agent_message_chunk": {
      if (recent.lastAssistantIsCompletion) return false;
      const chunk = chunkOf(event.update);
      if (chunk?.type !== "text") return true;
      // A complete notice OR a fragment of one can change compaction state.
      // Strip only decoration accepted by the completion classifier.
      const text = chunk.text.trim().replace(/^\*+|\*+$/g, "").trim().toLowerCase();
      return !NOTICE_TEXTS.some((notice) => notice.includes(text));
    }
    case "tool_call_update":
      if (recent.slice.pendingPermissionCount > 0 &&
        (event.update.status === "completed" || event.update.status === "failed")) return false;
      return !recent.hasCompactingItem;
    case "tool_call":
      return !recent.hasCompactingItem;
    case "agent_thought_chunk":
    case "usage_update":
    case "current_mode_update":
    case "config_option_update":
      return true;
    default:
      return false;
  }
}

// The store coalesces adjacent text chunks by replacing the last envelope.
// Treat an ordinary growing chunk like an append, but never reuse a slice
// when the replacement could be a compaction notice or alter its completion.
function ordinaryTextGrowth(before: Envelope, after: Envelope, recent: RecentTimeline): boolean {
  if (before.kind !== "update" || after.kind !== "update" ||
    before.seq !== after.seq || before.update.sessionUpdate !== after.update.sessionUpdate ||
    before.update.messageId !== after.update.messageId ||
    !["agent_message_chunk", "agent_thought_chunk"].includes(after.update.sessionUpdate) ||
    before.update.content?.type !== "text" || after.update.content?.type !== "text") return false;
  return (after.update.content.text ?? "").startsWith(before.update.content.text ?? "") &&
    unchangedByDelta(after, recent);
}

function canReuse(timeline: Envelope[], recent: RecentTimeline): boolean {
  const previous = recent.timeline;
  if (recent.slice.compactingTail || timeline.length < previous.length) return false;
  const tail = previous.length - 1;
  if (timeline[tail] !== previous[tail] && !ordinaryTextGrowth(previous[tail]!, timeline[tail]!, recent)) return false;
  if (timeline.length === previous.length && timeline[tail] === previous[tail]) return false;
  // A batched store frame can replace an interior envelope before appending.
  // Endpoint identity alone cannot prove immutable prefix ancestry.
  for (let i = 0; i < tail; i++) {
    if (timeline[i] !== previous[i]) return false;
  }
  for (let i = previous.length; i < timeline.length; i++) {
    if (!unchangedByDelta(timeline[i]!, recent)) return false;
  }
  return true;
}

export function composerTimelineSlice(
  timeline: Envelope[] | undefined,
  sessionId?: string,
): ComposerTimelineSlice {
  if (!timeline || timeline.length === 0) {
    if (sessionId !== undefined) RECENT.delete(sessionId);
    return EMPTY_SLICE;
  }
  const cached = CACHE.get(timeline);
  if (cached) return cached;
  const recent = sessionId === undefined ? undefined : RECENT.get(sessionId);
  if (sessionId !== undefined && recent && canReuse(timeline, recent)) {
    CACHE.set(timeline, recent.slice);
    remember(sessionId, { ...recent, timeline });
    return recent.slice;
  }
  const commands = latestAvailableCommands(timeline);
  const pending = pendingPermissions(timeline);
  const slice: ComposerTimelineSlice = {
    plan: latestPlan(timeline),
    pendingPermission: pending[0] ?? null,
    pendingPermissionCount: pending.length,
    availableCommands: commands.length === 0 ? EMPTY_COMMANDS : commands,
    compactingTail: isCompactingTail(timeline),
    completionSeq: latestCompactionCompletionSeq(timeline),
    contextClearedSeq: latestContextClearedSeq(timeline),
  };
  CACHE.set(timeline, slice);
  if (sessionId !== undefined) {
    const items = derive(timeline);
    const lastAssistant = items.findLast((item) => item.kind === "message" && item.role === "assistant");
    remember(sessionId, {
      timeline,
      slice,
      hasCompactingItem: items.some((item) => {
        if (item.kind === "compaction") return item.status === "in_progress";
        if (item.kind !== "message") return false;
        const text = messageText(item);
        return text !== null && (item.role === "assistant" ? text === COMPACTING_NOTICE : isCompactionCommandText(text));
      }),
      lastAssistantIsCompletion: lastAssistant !== undefined && Number(lastAssistant.key) === slice.completionSeq,
    });
  }
  return slice;
}

function samePlanEntry(a: PlanEntry, b: PlanEntry): boolean {
  return a.content === b.content && a.priority === b.priority &&
    a.status === b.status;
}

function samePlan(a: CurrentPlan | null, b: CurrentPlan | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.key === b.key &&
    a.seq === b.seq &&
    a.supersededTurnEnded === b.supersededTurnEnded &&
    a.supersededByUserTurn === b.supersededByUserTurn &&
    sameArray(a.entries, b.entries, samePlanEntry);
}

function samePermissionOption(
  a: PermissionOption,
  b: PermissionOption,
): boolean {
  return a.optionId === b.optionId && a.name === b.name && a.kind === b.kind;
}

function samePendingPermission(
  a: PendingPermission | null,
  b: PendingPermission | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.requestId === b.requestId && a.title === b.title &&
    sameArray(a.options, b.options, samePermissionOption);
}

function sameCommand(a: AvailableCommand, b: AvailableCommand): boolean {
  return a.name === b.name && a.description === b.description;
}

function sameArray<T>(
  a: readonly T[],
  b: readonly T[],
  equal: (left: T, right: T) => boolean,
): boolean {
  return a === b ||
    (a.length === b.length &&
      a.every((value, index) => equal(value, b[index]!)));
}

/** Semantic equality for useStoreSelector. A successor timeline containing only
 * transcript churn keeps the prior slice reference and skips Composer render. */
export function sameComposerTimelineSlice(
  a: ComposerTimelineSlice,
  b: ComposerTimelineSlice,
): boolean {
  return a === b ||
    (a.compactingTail === b.compactingTail &&
      a.completionSeq === b.completionSeq &&
      a.contextClearedSeq === b.contextClearedSeq &&
      samePlan(a.plan, b.plan) &&
      a.pendingPermissionCount === b.pendingPermissionCount &&
      samePendingPermission(a.pendingPermission, b.pendingPermission) &&
      sameArray(a.availableCommands, b.availableCommands, sameCommand));
}

function latestContextClearedSeq(timeline: readonly Envelope[]): number {
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const event = timeline[index]!;
    if (
      event.kind === "update" &&
      isContextClear(event.update.sessionUpdate)
    ) return event.seq;
  }
  return 0;
}

export function shouldShowPlanDock({ plan, dismissedPlanKey, initialFloorSeq }: {
  plan: CurrentPlan | null;
  dismissedPlanKey: string | null;
  initialFloorSeq: number | null;
}): boolean {
  return plan !== null && plan.key !== dismissedPlanKey &&
    !plan.supersededTurnEnded &&
    !(plan.supersededByUserTurn && plan.entries.every((entry) => entry.status === "completed")) &&
    (initialFloorSeq === null || plan.seq >= initialFloorSeq);
}
