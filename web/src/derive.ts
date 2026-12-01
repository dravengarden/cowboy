// Fold a session's flat event log into an ordered list of render items:
// coalesced messages/thoughts, tool calls (status updated in place), the
// latest plan, and unresolved permission requests. This is the multi-agent
// transcript model — no code editor / file tree / git, just the conversation.

import { placeNotice, widgetOfNotice, type WidgetRowData } from "./widgets/widgetRows";
import { stripImageTokens } from "./attachments";
import { crashDetailsMatch, prettifyCrashDetail, rpcErrorKind } from "./crashDetail";
import { isRecoverableLiveTurnFailure } from "./turnRecovery";
import { type Elicitation, elicitationOf, hasElicitationPayload } from "./elicitation";
import type { AcpUpdate, Envelope, PermissionOption, PlanEntry, Status } from "./protocol";
import { shouldPaintTranscriptLifecycle } from "./transcriptLoadingPresentation";
import { isTurnActivityUpdate } from "./turnWaiting";
import { contextBoundaryItem } from "./contextBoundaries";
import { resultStatus, toolContent } from "./tools/result";
import {
  mergeSubagent,
  newerSubagent,
  orphanedSubagent,
  requestingSubagent,
  requestingSubagentId,
  scopedToolKey,
  type Subagent,
  subagentOf,
} from "./subagents";
import {
  isHumanPrompt,
  isInternalRuntimePrompt,
  parsePromptOrigin,
  type PromptOrigin,
  resolvePromptOrigin,
  samePromptOrigin,
  stripLinkedSessionContext,
} from "./promptOrigin";

export {
  isHumanPrompt,
  isInternalRuntimePrompt,
  type PromptActor,
  type PromptOrigin,
  resolvePromptOrigin,
} from "./promptOrigin";

/// A renderable slice of a message — text and images can interleave inside
/// one message item (e.g. user pastes "describe this:" + image + " thanks").
/// A non-image attachment is its own `file` chunk: the transcript never holds
/// its bytes, but it must still show that the message carried a file.
export type ContentChunk =
  | { type: "text"; text: string }
  | { type: "image"; src: string; alt?: string }
  | { type: "file"; name: string; mimeType?: string };

// Every item carries a STABLE `key` — the seq of the envelope that first
// created it (coalesced message/thought items keep their first chunk's seq).
// The transcript keys rows by this so prepending older history (which shifts
// every array index) doesn't re-mount/jump the visible rows; index keys can't.
export type RenderItem = { key: string } & (
  | {
    kind: "message";
    role: "assistant" | "user";
    chunks: ContentChunk[];
    origin?: PromptOrigin | undefined;
    /** Originating client id on the first `user_message_chunk` of a prompt. */
    cmid?: string | undefined;
    /** Provider message ID of an assistant message, when the agent sends one. */
    messageId?: string | undefined;
    /** A user message steered into the running turn; it does not end it. */
    steered?: boolean | undefined;
    /** Sequence number of the newest envelope coalesced into this message. */
    lastSeq?: number | undefined;
  }
  | { kind: "thought"; sections: string[] }
  | {
      kind: "tool";
      id: string;
      title: string;
      toolKind: string;
      /// Programmatic tool NAME (ACP `name`, else `_meta.<provider>.toolName`;
      /// e.g. "Bash" / "Edit" / codex "shell"), or "" when the agent didn't tag one. Drives the
      /// per-tool renderer in tools/registry; `toolKind` is the ACP fallback.
      toolName: string;
      status: string;
      /// Raw input JSON (tool args), preserved for the expanded card.
      rawInput?: unknown;
      /// Tool result content (text / files / diff) as the upstream sent it.
      content?: unknown;
    }
  | {
      kind: "permission";
      requestId: string;
      requestKind: "permission" | "question";
      title: string;
      options: PermissionOption[];
      resolved: boolean;
      chosen: string | null;
      /** Title of the subagent that asked, when a child session asked. */
      subagent?: string | undefined;
    }
  // One ACP subagent (a child session): its latest snapshot, updated in place.
  | { kind: "subagent"; subagent: Subagent }
  // One accepted Call's idempotent transcript anchor (docs/background-tasks.md
  // I8). Its state comes from the polled Call ledger, never from this row.
  | {
      kind: "call";
      callId: string;
      requestId: string;
      /** The structured origin: an MCP `calls.start` names its operation. */
      origin: CallAnchorOrigin;
      approvalRequestId: string | null;
    }
  | { kind: "lifecycle"; status: Status; detail: string | null; turnFailure?: boolean; recovered?: boolean }
  // "Clear conversation" divider: the agent was reset to a fresh context here.
  // Everything ABOVE is transcript-only (the agent no longer remembers it).
  | { kind: "cleared"; at: number }
  // A typed context compaction (`compaction_update`), negotiated through the
  // `session.compaction` client capability. `summary` accumulates the retained
  // context the agent streams as `compaction_summary_chunk`s.
  | {
    kind: "compaction";
    id: string;
    status: string;
    summary: string;
    error: string | null;
    /// Timeline sequence of the update that completed it, else 0.
    completedSeq: number;
  }
  // An advisory `notice` (`session.notices` client capability), e.g. a model
  // fallback or a rate-limit warning. Not part of the agent's reply.
  | { kind: "notice"; severity: string; title: string; description: string | null; widget?: WidgetRowData | undefined }
  // First row of a fork: the agent natively continues this source conversation.
  | { kind: "forked"; sourceSessionId: string; sourceTitle: string; atMessage: boolean }
);

// Store timelines are immutable arrays. Transcript and Composer often derive
// the same array in one render, so share the fold by identity.
const DERIVE_CACHE = new WeakMap<Envelope[], RenderItem[]>();
const TIMELINE_PARENT = new WeakMap<Envelope[], Envelope[]>();

/** Record immutable timeline ancestry so a new derivation can preserve the
 * identity of unchanged render rows. The store calls this whenever it creates
 * a successor array; WeakMap keys keep released history collectible. */
export function linkTimeline(next: Envelope[], previous: Envelope[]): Envelope[] {
  if (next !== previous) {
    // Point straight at the latest derivable ancestor instead of chaining every
    // per-token array. Subscriber notifications are frame-batched, so several
    // intermediate arrays may never render; a chain would retain all of them.
    const ancestor = DERIVE_CACHE.has(previous)
      ? previous
      : TIMELINE_PARENT.get(previous);
    if (ancestor) TIMELINE_PARENT.set(next, ancestor);
  }
  return next;
}

function sameChunks(a: ContentChunk[], b: ContentChunk[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((chunk, index) => {
    const other = b[index];
    if (!other || chunk.type !== other.type) return false;
    if (chunk.type === "text") {
      return other.type === "text" && chunk.text === other.text;
    }
    if (chunk.type === "file") {
      return other.type === "file" && chunk.name === other.name &&
        chunk.mimeType === other.mimeType;
    }
    return other.type === "image" && chunk.src === other.src && chunk.alt === other.alt;
  });
}

function sameStrings(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Cheap semantic equality for structural sharing. Large tool payloads stay
 * reference-compared: unchanged envelopes retain their nested object identity,
 * while an actual tool update supplies a new object and must re-render. */
function sameRenderItem(a: RenderItem, b: RenderItem): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  switch (a.kind) {
    case "message":
      return b.kind === "message" && a.role === b.role &&
        a.cmid === b.cmid && a.messageId === b.messageId &&
        a.steered === b.steered &&
        samePromptOrigin(a.origin, b.origin) && sameChunks(a.chunks, b.chunks);
    case "thought":
      return b.kind === "thought" && sameStrings(a.sections, b.sections);
    case "tool":
      return b.kind === "tool" && a.id === b.id && a.title === b.title &&
        a.toolKind === b.toolKind && a.toolName === b.toolName &&
        a.status === b.status && Object.is(a.rawInput, b.rawInput) &&
        Object.is(a.content, b.content);
    case "permission":
      return b.kind === "permission" && a.requestId === b.requestId &&
        a.requestKind === b.requestKind &&
        a.title === b.title && a.resolved === b.resolved &&
        a.chosen === b.chosen && a.subagent === b.subagent &&
        Object.is(a.options, b.options);
    case "subagent":
      return b.kind === "subagent" && a.subagent.id === b.subagent.id &&
        a.subagent.revision === b.subagent.revision &&
        a.subagent.observedSeq === b.subagent.observedSeq &&
        a.subagent.state === b.subagent.state &&
        a.subagent.reporting === b.subagent.reporting &&
        a.subagent.cancellable === b.subagent.cancellable;
    case "call":
      return b.kind === "call" && a.callId === b.callId && a.requestId === b.requestId &&
        a.origin.kind === b.origin.kind && a.origin.operation === b.origin.operation &&
        a.approvalRequestId === b.approvalRequestId;
    case "lifecycle":
      return b.kind === "lifecycle" && a.status === b.status && a.detail === b.detail &&
        a.turnFailure === b.turnFailure && a.recovered === b.recovered;
    case "cleared":
      return b.kind === "cleared" && a.at === b.at;
    case "compaction":
      return b.kind === "compaction" && a.id === b.id && a.status === b.status &&
        a.summary === b.summary && a.error === b.error &&
        a.completedSeq === b.completedSeq;
    case "notice":
      return b.kind === "notice" && a.severity === b.severity && a.title === b.title &&
        a.description === b.description && a.widget?.stateVersion === b.widget?.stateVersion;
    case "forked":
      return b.kind === "forked" && a.sourceSessionId === b.sourceSessionId &&
        a.sourceTitle === b.sourceTitle && a.atMessage === b.atMessage;
  }
}

function shareUnchangedRows(timeline: Envelope[], items: RenderItem[]): RenderItem[] {
  const parent = TIMELINE_PARENT.get(timeline);
  TIMELINE_PARENT.delete(timeline);
  const previous = parent ? DERIVE_CACHE.get(parent) : undefined;
  if (!previous?.length || !items.length) return items;
  const byKey = new Map(previous.map((item) => [item.key, item]));
  let changed = false;
  const shared = items.map((item) => {
    const prior = byKey.get(item.key);
    if (prior && sameRenderItem(prior, item)) {
      changed = true;
      return prior;
    }
    return item;
  });
  return changed ? shared : items;
}

function resourceNameFromUri(uri: string): string {
  const last = uri.split("/").filter(Boolean).pop();
  if (!last) return "attachment";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/// Convert an ACP content block into a renderable chunk (or null if we don't
/// support that type yet).
function chunkOf(update: AcpUpdate): ContentChunk | null {
  const c = update.content as
    | undefined
    | {
        type?: string;
        text?: string;
        data?: string;
        url?: string;
        mimeType?: string;
        media_type?: string;
        name?: string;
        uri?: string;
        source?: { type?: string; data?: string; url?: string; media_type?: string };
        resource?: { uri?: string; text?: string; blob?: string; mimeType?: string };
      };
  if (!c) return null;
  if (c.type === "text") {
    // The composer stores placement as `![name](cowboy-att:<id>)`. If that
    // marker ever reaches Markdown, react-markdown paints a dead `<img
    // src="cowboy-att:…">` — the large empty rounded box. Image bytes belong
    // on a sibling image chunk; the visible text must not keep the token.
    return { type: "text", text: stripImageTokens(c.text ?? "") };
  }
  if (c.type === "resource" || c.type === "resource_link") {
    // A file the user attached (embedded resource or link). The agent reads the
    // bytes; the transcript shows a file card, the same way an image shows a
    // thumbnail, so the attachment is visible without being inlined as prose.
    const uri = c.resource?.uri ?? c.uri ?? "";
    const mimeType = c.resource?.mimeType ?? c.mimeType;
    return {
      type: "file",
      name: c.name || resourceNameFromUri(uri),
      ...(mimeType ? { mimeType } : {}),
    };
  }
  if (c.type === "image") {
    // ACP image content blocks have a few shapes; cover both flat
    // {data, mimeType, url} and nested {source: {data|url, media_type}}.
    const src = c.source ?? c;
    if (src.url) {
      return { type: "image", src: src.url };
    }
    if (src.data) {
      const mt = src.media_type ?? c.mimeType ?? "image/png";
      return { type: "image", src: `data:${mt};base64,${src.data}` };
    }
  }
  return null;
}

function textOf(update: AcpUpdate): string {
  const ch = chunkOf(update);
  return ch?.type === "text" ? ch.text : "";
}

// Codex uses empty HTML comments as separators inside reasoning summaries. Turn
// those provider-internal markers into structure before Markdown sees them, so
// the transcript can render distinct thinking steps without exposing raw HTML.
// Non-empty comments remain part of the text, as do comments in normal messages.
function thoughtSectionsOf(text: string): string[] {
  return text.split(/<!--\s*-->/g);
}

function pushThoughtText(item: { sections: string[] }, incoming: string): void {
  // Reparse the unfinished tail together with the next chunk. ACP may split an
  // HTML separator at any byte boundary (`<!--` then ` -->`), and parsing each
  // notification independently would leak that partial marker into the UI.
  const tail = item.sections.pop() ?? "";
  item.sections.push(...thoughtSectionsOf(tail + incoming));
}

/// ACP's standard programmatic tool name (`ToolCall.name` /
/// `ToolCallUpdate.name`, schema 1.8+), when the agent sends one. "" otherwise.
function standardToolNameOf(update: AcpUpdate): string {
  const name = update["name"];
  return typeof name === "string" ? name.trim() : "";
}

/// The programmatic tool name: the standard `name` first, then the older
/// `_meta.<provider>.toolName` (e.g. `_meta.claudeCode.toolName = "Bash"`).
/// The provider key varies, so scan the one-level `_meta` object for any
/// `{ toolName }`. "" when absent.
export function toolNameOf(update: AcpUpdate): string {
  const standard = standardToolNameOf(update);
  if (standard) return standard;
  const meta = update["_meta"];
  if (meta && typeof meta === "object") {
    for (const v of Object.values(meta as Record<string, unknown>)) {
      if (v && typeof v === "object") {
        const tn = (v as { toolName?: unknown }).toolName;
        if (typeof tn === "string") return tn;
      }
    }
  }
  return "";
}

// Older/uncompacted events may carry read locations or raw-only results.
// Normalize them to the same details surface as current compact live events.
function toolInputOf(update: AcpUpdate): unknown {
  const explicit = update["rawInput"] ?? update["input"];
  if (explicit !== undefined) return explicit;
  const locations = update["locations"];
  if (!Array.isArray(locations) || locations.length === 0) return undefined;
  const first = locations[0];
  if (first && typeof first === "object") {
    const path = (first as { path?: unknown }).path;
    if (typeof path === "string") return { path, locations };
  }
  return { locations };
}

function toolContentOf(update: AcpUpdate): unknown {
  return toolContent(update);
}

function pushChunk(item: { chunks: ContentChunk[] }, chunk: ContentChunk): void {
  const last = item.chunks[item.chunks.length - 1];
  if (last && last.type === "text" && chunk.type === "text") {
    last.text += chunk.text;
  } else {
    item.chunks.push(chunk);
  }
}

function sameContentChunk(left: ContentChunk, right: ContentChunk): boolean {
  if (left.type !== right.type) return false;
  if (left.type === "text" && right.type === "text") return left.text === right.text;
  if (left.type === "image" && right.type === "image") return left.src === right.src;
  if (left.type === "file" && right.type === "file") return left.name === right.name;
  return false;
}

/** ACP accept-echoes the prompt Cowboy already painted. Live image echoes are
 *  externalized to `/api/artifacts/…`; the agent often replays the original
 *  `data:` payload. Those are the same prompt piece, not a second send. */
function isPromptReplayChunk(expected: ContentChunk, actual: ContentChunk): boolean {
  if (expected.type === "image" && actual.type === "image") return true;
  return sameContentChunk(expected, actual);
}

/** Grok ACP accepts a prompt by re-emitting the same `user_message_chunk`s.
 *  Cowboy already echoed those blocks. A `lifecycle: busy` between the two
 *  copies resets the coalesce cursor, so the replay must be dropped or it
 *  becomes a second user bubble. Runtime injections keep no `promptOrigin`
 *  until annotated and must not match this path. */
function isUnoriginatedPromptReplay(
  update: AcpUpdate,
  chunk: ContentChunk,
  lastUser: Extract<RenderItem, { kind: "message" }> | undefined,
  replayOffset: number,
): boolean {
  if (parsePromptOrigin(update.promptOrigin)) return false;
  const text = chunk.type === "text" ? chunk.text : "";
  if (isInternalRuntimePrompt(text)) return false;
  const expected = lastUser?.role === "user" && isHumanPrompt(lastUser.origin)
    ? lastUser.chunks[replayOffset]
    : undefined;
  return expected !== undefined && isPromptReplayChunk(expected, chunk);
}

/** One streamed message is one bubble. Only an envelope the reader can see
 *  between two chunks may end it: a permission card, a painted crash or
 *  interruption, the end of the turn. `set_status` pushes a Lifecycle envelope
 *  on every status edge including a repeat of the current one (src/core.rs), and
 *  those land at arbitrary chunk boundaries mid-stream. Splitting on an envelope
 *  that renders nothing breaks one message into two bubbles mid-word. */
function envelopeEndsMessage(env: Envelope): boolean {
  switch (env.kind) {
    case "update":
    case "permission_resolved":
      return false;
    case "lifecycle":
      return shouldPaintTranscriptLifecycle(env.status);
    case "permission_request":
    case "turn_end":
      return true;
  }
}

/** The row a streamed chunk may extend. A subagent row or Call anchor is out
 *  of band: one that appeared mid-message stays after it, as in the durable
 *  transcript, where the Controller coalesces the message around it. */
function lastStreamTarget(items: RenderItem[]): RenderItem | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind !== "subagent" && item?.kind !== "call") return item;
  }
  return undefined;
}

export interface CallAnchorOrigin {
  kind: "mcp" | "gateway" | "repaired" | "unknown";
  action: string | null;
  operation: string | null;
}

function callAnchorOrigin(value: unknown): CallAnchorOrigin {
  const origin = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const kind = origin["kind"];
  return {
    kind: kind === "mcp" || kind === "gateway" || kind === "repaired" ? kind : "unknown",
    action: typeof origin["action"] === "string" ? origin["action"] : null,
    operation: typeof origin["operation"] === "string" ? origin["operation"] : null,
  };
}

export function derive(timeline: Envelope[]): RenderItem[] {
  const cached = DERIVE_CACHE.get(timeline);
  if (cached) return cached;
  const items: RenderItem[] = [];
  const toolIndex = new Map<string, number>();
  const permIndex = new Map<string, number>();
  // toolCallId -> index of the permission marker that asked for it.
  const permByTool = new Map<string, number[]>();
  const compactionIndex = new Map<string, number>();
  const subagentIndex = new Map<string, number>();
  // The seq that last informed each subagent row: the Controller's receipt seq
  // when stamped, else the envelope's own (legacy) position (I2/I3).
  const subagentSeen = new Map<string, number>();
  let workerBoundarySeq = -1;
  const callIndex = new Map<string, number>();
  const runtimeFailures = new Set<Extract<RenderItem, { kind: "lifecycle" }>>();

  // Coalesce consecutive chunks of the same role/thought into one item.
  let cursor: {
    kind: "message" | "thought";
    role: "assistant" | "user";
    messageId?: string;
  } | null = null;
  let lastHumanUser: Extract<RenderItem, { kind: "message" }> | undefined;
  let promptReplayOffset = 0;
  // The tagged first block may be unrenderable. Keep its delivery identity
  // until a visible block arrives, including across non-painted lifecycle frames.
  let userCmid: string | undefined;

  for (const env of timeline) {
    if (env.kind === "update" &&
      env.update.sessionUpdate !== "user_message_chunk" &&
      isTurnActivityUpdate(env.update.sessionUpdate)) userCmid = undefined;
    if (envelopeEndsMessage(env)) {
      cursor = null;
      userCmid = undefined;
    }

    switch (env.kind) {
      case "update": {
        const u = env.update;
        switch (u.sessionUpdate) {
          case "agent_message_chunk":
          case "user_message_chunk": {
            const role = u.sessionUpdate === "user_message_chunk" ? "user" : "assistant";
            if (role === "assistant") userCmid = undefined;
            else if (env.cmid !== undefined) userCmid = env.cmid;
            let chunk = chunkOf(u);
            if (role === "user" && chunk?.type === "text") {
              const text = stripLinkedSessionContext(chunk.text, userCmid);
              if (!text && text !== chunk.text) break;
              if (text !== chunk.text) chunk = { ...chunk, text };
            }
            if (!chunk) break;
            if (
              role === "user" &&
              env.cmid === undefined &&
              isUnoriginatedPromptReplay(u, chunk, lastHumanUser, promptReplayOffset)
            ) {
              promptReplayOffset += 1;
              break;
            }
            const last = lastStreamTarget(items);
            const messageId = typeof u.messageId === "string" ? u.messageId : undefined;
            if (
              cursor?.kind === "message" && cursor.role === role &&
              cursor.messageId === messageId && last?.kind === "message" &&
              (role !== "user" || last.cmid === userCmid)
            ) {
              pushChunk(last, chunk);
              last.lastSeq = env.seq;
            } else {
              const text = chunk.type === "text" ? chunk.text : "";
              const origin = role === "user" ? resolvePromptOrigin(u, text) : undefined;
              items.push({
                kind: "message",
                role,
                chunks: [chunk],
                key: String(env.seq),
                lastSeq: env.seq,
                origin,
                ...(role === "user" && userCmid !== undefined
                  ? { cmid: userCmid }
                  : {}),
                ...(role === "assistant" && messageId ? { messageId } : {}),
                ...(role === "user" && isSteeringEcho(u) ? { steered: true } : {}),
              });
              cursor = { kind: "message", role, ...(messageId ? { messageId } : {}) };
            }
            if (role === "user") {
              const accepted = items.at(-1);
              if (accepted?.kind === "message" && isHumanPrompt(accepted.origin)) {
                lastHumanUser = accepted;
                promptReplayOffset = 0;
              }
            }
            break;
          }
          case "agent_thought_chunk": {
            const text = textOf(u);
            const last = lastStreamTarget(items);
            if (cursor?.kind === "thought" && last?.kind === "thought") {
              pushThoughtText(last, text);
            } else {
              items.push({ kind: "thought", sections: thoughtSectionsOf(text), key: String(env.seq) });
              cursor = { kind: "thought", role: "assistant" };
            }
            break;
          }
          case "tool_call": {
            const id = u.toolCallId ?? "";
            items.push({
              kind: "tool",
              key: String(env.seq),
              id,
              title: u.title ?? id,
              toolKind: u.kind ?? "other",
              toolName: toolNameOf(u),
              status: u.status ?? "pending",
              rawInput: toolInputOf(u),
              content: toolContentOf(u),
            });
            toolIndex.set(id, items.length - 1);
            break;
          }
          case "tool_call_update": {
            const id = u.toolCallId ?? "";
            const idx = toolIndex.get(id);
            const existing = idx === undefined ? undefined : items[idx];
            if (u.status === "completed" || u.status === "failed") {
              // The request's own resolution row can be missing; a tool that
              // reached a terminal status is no longer asking.
              const tKey = scopedToolKey(u, id);
              for (const asked of (tKey !== null ? permByTool.get(tKey) : undefined) ?? []) {
                const marker = items[asked];
                if (marker?.kind === "permission" && !marker.resolved) marker.resolved = true;
              }
            }
            if (existing && existing.kind === "tool") {
              if (u.status) existing.status = u.status;
              if (u.title) existing.title = u.title;
              // A later standard name corrects a heuristic one; otherwise the
              // first name the call reported stays.
              const standard = standardToolNameOf(u);
              if (standard) existing.toolName = standard;
              else if (!existing.toolName) existing.toolName = toolNameOf(u);
              const input = toolInputOf(u);
              const content = toolContentOf(u);
              if (input !== undefined) existing.rawInput = input;
              if (content !== undefined) existing.content = content;
            }
            break;
          }
          case "compaction_update":
          case "compaction_summary_chunk": {
            const id = typeof u["compactionId"] === "string" ? u["compactionId"] : "";
            const idx = compactionIndex.get(id);
            let item = idx === undefined ? undefined : items[idx];
            if (item?.kind !== "compaction") {
              // The status defaults to in progress: a summary chunk may arrive
              // before its compaction's first lifecycle update.
              item = {
                kind: "compaction",
                key: String(env.seq),
                id,
                status: "in_progress",
                summary: "",
                error: null,
                completedSeq: 0,
              };
              items.push(item);
              compactionIndex.set(id, items.length - 1);
            }
            if (u.sessionUpdate === "compaction_summary_chunk") {
              item.summary += textOf(u);
            } else {
              if (typeof u.status === "string") item.status = u.status;
              if (typeof u["summary"] === "string") item.summary = u["summary"];
              if (typeof u["error"] === "string") item.error = u["error"];
              if (item.status === "completed") item.completedSeq = env.seq;
            }
            cursor = null;
            break;
          }
          case "notice": {
            const title = typeof u.title === "string" ? u.title.trim() : "";
            if (!title) break;
            const description = typeof u["description"] === "string" ? u["description"].trim() : "";
            placeNotice(items, { kind: "notice", key: String(env.seq), title, description: description || null,
              severity: typeof u["severity"] === "string" ? u["severity"] : "info", widget: widgetOfNotice(u) });
            cursor = null;
            break;
          }
          case "cowboy_subagent": {
            // Out of band: a subagent row never ends the parent's message.
            const subagent = subagentOf(u);
            if (!subagent) break;
            const idx = subagentIndex.get(subagent.id);
            const existing = idx === undefined ? undefined : items[idx];
            const seen = subagent.observedSeq ?? env.seq;
            if (existing?.kind === "subagent") {
              if (newerSubagent(existing.subagent, subagent)) {
                existing.subagent = mergeSubagent(existing.subagent, subagent);
                subagentSeen.set(subagent.id, seen);
              }
            } else {
              items.push({ kind: "subagent", key: String(env.seq), subagent });
              subagentIndex.set(subagent.id, items.length - 1);
              subagentSeen.set(subagent.id, seen);
            }
            break;
          }
          case "cowboy_call_anchor": {
            // Out of band, like a subagent row: one row per accepted Call.
            const callId = u["callId"];
            if (typeof callId !== "string" || !callId || callIndex.has(callId)) break;
            items.push({
              kind: "call",
              key: String(env.seq),
              callId,
              requestId: typeof u["requestId"] === "string" ? u["requestId"] : "",
              origin: callAnchorOrigin(u["origin"]),
              approvalRequestId: typeof u["approvalRequestId"] === "string" ? u["approvalRequestId"] : null,
            });
            callIndex.set(callId, items.length - 1);
            break;
          }
          case "cowboy_fork_origin":
          case "context_cleared":
          case "context_rolled_over": {
            // Where the agent's native context starts over (fork, Clear, renewal).
            const item = contextBoundaryItem(u, String(env.seq));
            if (item) items.push(item);
            if (item && item.kind !== "cleared") cursor = null;
            break;
          }
          // `plan` is NOT rendered inline — it's surfaced by the pinned PlanDock
          // above the composer (see latestPlan). It updates latest-wins anyway,
          // so an inline card would just be a duplicate that scrolls away.
          default:
            // available_commands_update / current_mode_update: metadata, not
            // rendered in the transcript for v1.
            break;
        }
        break;
      }
      case "permission_request": {
        const subagent = requestingSubagent(env.tool_call);
        items.push({
          kind: "permission",
          key: String(env.seq),
          requestId: env.request_id,
          requestKind: permissionRequestKind(env.tool_call),
          title: titleOfToolCall(env.tool_call),
          options: env.options,
          resolved: false,
          chosen: null,
          ...(subagent ? { subagent } : {}),
        });
        permIndex.set(env.request_id, items.length - 1);
        const asking = scopedToolKey(env.tool_call, toolCallIdOf(env.tool_call));
        if (asking !== null) {
          (permByTool.get(asking) ?? permByTool.set(asking, []).get(asking)!).push(items.length - 1);
        }
        break;
      }
      case "permission_resolved": {
        const idx = permIndex.get(env.request_id);
        const p = idx === undefined ? undefined : items[idx];
        if (p && p.kind === "permission") {
          p.resolved = true;
          p.chosen = env.option_id;
        }
        break;
      }
      case "lifecycle": {
        // Starting/idle alone does not prove recovery. A later live worker does;
        // preserve the original diagnostic without presenting an active fault.
        // Interrupted turns/tools remain interrupted even after runtime recovery.
        if (env.status === "running" || env.status === "busy") {
          for (const failure of runtimeFailures) {
            if (failure.status === "crashed" && !failure.turnFailure) {
              failure.recovered = true;
            }
          }
          runtimeFailures.clear();
        }
        if (env.status === "crashed" || env.status === "interrupted") {
          settleOutstandingTools(items, "interrupted");
        }
        if (permissionWaiterGone(env.status) || env.status === "starting") {
          // Subagents live in their worker's ACP connection. A new worker
          // reports only the subagents it announces again: a snapshot seen
          // before this boundary is fenced below (load/resume fencing, I3).
          workerBoundarySeq = env.seq;
        }
        // Crashes (and interrupted turns) explain a broken turn in the log.
        // A clean worker exit is session chrome — dormant in the status bar —
        // not a chat event. Painting "exited" in the transcript reads as a
        // failed load, especially while older history is still arriving.
        if (shouldPaintTranscriptLifecycle(env.status)) {
          const previous = items.at(-1);
          if (
            previous?.kind === "lifecycle" &&
            !previous.recovered &&
            (previous.status === env.status || previous.turnFailure) &&
            (previous.detail === env.detail || previous.detail === null ||
              (env.detail === null && !isRecoverableLiveTurnFailure(previous.detail)) ||
              crashDetailsMatch(previous.detail, env.detail))
          ) {
            if (env.detail !== null) previous.detail = env.detail;
            previous.status = env.status;
            previous.key = String(env.seq);
            if (env.status === "crashed" && !previous.turnFailure) runtimeFailures.add(previous);
          } else {
            const failure: Extract<RenderItem, { kind: "lifecycle" }> = {
              kind: "lifecycle", status: env.status, detail: env.detail, key: String(env.seq),
            };
            items.push(failure);
            if (env.status === "crashed") runtimeFailures.add(failure);
          }
        }
        break;
      }
      case "turn_end": {
        const error = /^error(?::\s*(.*))?$/is.exec(env.stop_reason);
        const failure = error ? error[1]?.trim() || null : undefined;
        const interrupted = failure !== undefined ||
          /^refusal$/i.test(env.stop_reason) || /cancel|interrupt/i.test(env.stop_reason);
        // A failed/cancelled turn cannot prove that an unfinished tool ran.
        // Keep confirmed results; a later actual tool result can still settle it.
        settleOutstandingTools(items, interrupted ? "interrupted" : "completed");
        if (failure !== undefined) {
          const previous = items.at(-1);
          // Older adapters emit an isolated diagnostic message immediately before
          // the structured RPC failure. Coalesce that exact duplicate only;
          // ordinary prose, quoted diagnostics, and successful turns are retained.
          if (
            failure && rpcErrorKind(failure) && previous?.kind === "message" &&
            previous.role === "assistant" && previous.chunks.length === 1 &&
            previous.chunks[0]?.type === "text" &&
            previous.chunks[0].text.trim() === prettifyCrashDetail(failure)
          ) {
            items.pop();
          }
          items.push({
            kind: "lifecycle",
            status: "interrupted",
            detail: failure,
            turnFailure: true,
            key: String(env.seq),
          });
        }
        break;
      }
    }
  }
  // Drop thought items that never accrued any text. An `agent_thought_chunk`
  // with empty/unsupported content (some agents emit a thinking-block *marker*
  // with no text on a trivial turn) would otherwise leave a `text: ""` thought
  // that ItemView renders as a perpetual loading spinner — it kept "thinking"
  // forever, even after the turn ended, because that render path isn't gated on
  // session status. The transient "thinking, no text yet" state is covered by
  // the trailing indicator instead, so an empty thought carries nothing.
  const filtered = items.filter((it) =>
    it.kind !== "thought" || it.sections.some((section) => section.trim() !== "")
  );
  for (const item of filtered) {
    if (item.kind === "tool") item.status = resultStatus(item.status, item.content);
    if (
      item.kind === "subagent" &&
      (subagentSeen.get(item.subagent.id) ?? Number.POSITIVE_INFINITY) < workerBoundarySeq
    ) {
      item.subagent = orphanedSubagent(item.subagent);
    }
  }
  const result = shareUnchangedRows(timeline, filtered);
  DERIVE_CACHE.set(timeline, result);
  return result;
}

function settleOutstandingTools(items: RenderItem[], status: string): void {
  for (const item of items) {
    if (item.kind === "tool" && (item.status === "pending" || item.status === "in_progress")) {
      item.status = status;
    } else if (item.kind === "compaction" && item.status === "in_progress") {
      // A compaction cannot outlive its turn; never leave it spinning.
      item.status = status === "interrupted" ? "cancelled" : "completed";
    }
  }
}

/// The session's current plan, or null if it has none.
export interface CurrentPlan {
  entries: PlanEntry[];
  /// A stable id for this plan: the list of step contents. Unchanged as the
  /// agent flips statuses (in_progress → completed), different when it starts a
  /// genuinely new plan — so manual-dismiss tracking + React identity survive
  /// progress updates but reset for a new task.
  key: string;
  /// True once a user prompt has been sent AFTER this plan was emitted. ACP has
  /// no "plan done/clear" signal, so this ordering fact (every prompt echoes a
  /// `user_message_chunk` — see src/acp.rs) is how we know the plan belongs to a
  /// finished, past exchange rather than the current one.
  supersededByUserTurn: boolean;
}

/// The session's current plan (latest ACP `plan` update's entries) + the signals
/// the dock needs to decide whether it's still relevant. A cheap single pass so
/// the pinned PlanDock can read it without deriving the whole transcript. Null
/// when there's no plan / an empty one.
export function latestPlan(timeline: Envelope[]): CurrentPlan | null {
  let entries: PlanEntry[] | null = null;
  let superseded = false;
  for (const env of timeline) {
    if (env.kind === "update" && env.update.sessionUpdate === "context_cleared") {
      entries = null;
      superseded = false;
    } else if (env.kind === "update" && env.update.sessionUpdate === "plan") {
      entries = env.update.entries ?? [];
      superseded = false; // a fresh plan: reset the "new turn after it" flag
    } else if (
      entries &&
      env.kind === "update" &&
      env.update.sessionUpdate === "user_message_chunk" &&
      isHumanPrompt(resolvePromptOrigin(env.update, textOf(env.update)))
    ) {
      superseded = true; // a human prompt landed after the latest plan
    }
  }
  if (!entries || entries.length === 0) return null;
  return {
    entries,
    key: entries.map((e) => e.content).join("\0"),
    supersededByUserTurn: superseded,
  };
}

/// An UNRESOLVED tool-permission request. A cheap single pass (mirrors
/// latestPlan) so the approval surfaces can read it WITHOUT deriving the whole
/// transcript. A request stays pending until its matching
/// `permission_resolved` removes it.
export interface PendingPermission {
  /** Seq of the `permission_request` envelope that asked. */
  seq: number;
  requestId: string;
  requestKind: "permission" | "question";
  title: string;
  options: PermissionOption[];
  /** The form or link an elicitation asks for; null for a tool permission or invalid form. */
  elicitation: Elicitation | null;
  /** True when the payload carried an elicitation Cowboy could not validate/render. */
  invalidElicitation?: boolean | undefined;
  /** Title of the subagent that asked, when a child session asked. */
  subagent?: string | undefined;
  /** Child session id of the subagent that asked, when one did. */
  subagentId?: string | undefined;
}
/// Every request still waiting for an answer, oldest first: parallel tool
/// calls each block on their own answer, so the surface answers them in
/// arrival order and shows how many wait.
///
/// `permission_resolved` is the normal end, but a request must not stay on
/// screen because that one row is missing: an answer nobody is waiting for
/// does nothing, which reads as a dead button. A request has also ended when
///   - its id is asked again (ids are the agent's JSON-RPC ids and start over
///     with every agent process, so the earlier asker is gone);
///   - its tool call reached a terminal status (it ran, or was refused);
///   - the turn ended or the worker stopped: nothing is waiting any more.
export function pendingPermissions(timeline: Envelope[]): PendingPermission[] {
  const pending = new Map<string, PendingPermission>();
  const byTool = new Map<string, Set<string>>();
  const drop = (requestId: string): void => {
    pending.delete(requestId);
    for (const [tool, requests] of byTool) {
      requests.delete(requestId);
      if (requests.size === 0) byTool.delete(tool);
    }
  };
  for (const env of timeline) {
    if (env.kind === "permission_request") {
      drop(env.request_id);
      const subagent = requestingSubagent(env.tool_call);
      const subagentId = requestingSubagentId(env.tool_call);
      const elicitation = elicitationOf(env.tool_call);
      const invalidElicitation = elicitation === null && hasElicitationPayload(env.tool_call);
      pending.set(env.request_id, {
        seq: env.seq,
        requestId: env.request_id,
        requestKind: permissionRequestKind(env.tool_call),
        title: titleOfToolCall(env.tool_call),
        options: env.options,
        elicitation,
        ...(invalidElicitation ? { invalidElicitation } : {}),
        ...(subagent ? { subagent } : {}),
        ...(subagentId ? { subagentId } : {}),
      });
      const tKey = scopedToolKey(env.tool_call, toolCallIdOf(env.tool_call));
      if (tKey !== null) (byTool.get(tKey) ?? byTool.set(tKey, new Set()).get(tKey)!).add(env.request_id);
    } else if (env.kind === "permission_resolved") {
      drop(env.request_id);
    } else if (pending.size === 0) {
      continue;
    } else if (env.kind === "turn_end") {
      for (const [requestId, request] of pending) {
        if (request.subagent === undefined) drop(requestId);
      }
    } else if (env.kind === "lifecycle") {
      if (permissionWaiterGone(env.status)) {
        pending.clear();
        byTool.clear();
      }
    } else if (
      env.update.sessionUpdate === "tool_call_update" &&
      (env.update.status === "completed" || env.update.status === "failed")
    ) {
      const key = scopedToolKey(env.update, env.update.toolCallId ?? null);
      for (const request of [...((key !== null ? byTool.get(key) : undefined) ?? [])]) drop(request);
    }
  }
  // Map preserves insertion order.
  return [...pending.values()];
}

/** A worker in one of these states holds no open permission request. */
function permissionWaiterGone(status: string): boolean {
  return status === "crashed" || status === "interrupted" ||
    status === "exited";
}

function toolCallIdOf(tc: unknown): string | null {
  if (tc && typeof tc === "object" && "toolCallId" in tc) {
    const id = (tc as { toolCallId?: unknown }).toolCallId;
    if (typeof id === "string" && id.length > 0) return id;
  }
  return null;
}
export function latestPendingPermission(timeline: Envelope[]): PendingPermission | null {
  return pendingPermissions(timeline).at(-1) ?? null;
}

/// Claude Code's auto-compaction notice: while it condenses history it streams a
/// standalone assistant message whose entire text is this literal, then continues
/// the turn under a fresh message. Shared with the Transcript's CompactingWidget.
export const COMPACTING_NOTICE = "Compacting...";

const COMPACTION_COMPLETION_NOTICES = new Set([
  "context compacted.",
  "context compacted to fit the model's context window.",
]);

function messageText(item: Extract<RenderItem, { kind: "message" }>): string | null {
  if (item.chunks.length === 0 || item.chunks.some((chunk) => chunk.type !== "text")) {
    return null;
  }
  return item.chunks
    .map((chunk) => chunk.type === "text" ? chunk.text : "")
    .join("")
    .trim();
}

export function isCompactionCommandText(text: string): boolean {
  const command = text.trim().toLowerCase();
  return command === "/compact" || command === "/compress" || command === "/summarize";
}

export function isCompactionCompletionText(text: string): boolean {
  // Codex ACP currently wraps this notification in Markdown emphasis. Older
  // replayed sessions and other providers can send the same notice as plain
  // text, so compare the semantic content rather than the decoration.
  const normalized = text.trim().replace(/^\*+|\*+$/g, "").trim().toLowerCase();
  return COMPACTION_COMPLETION_NOTICES.has(normalized);
}

export function latestCompactionCompletionSeq(timeline: Envelope[]): number {
  const items = derive(timeline);
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind === "compaction" && item.status === "completed") {
      return item.completedSeq;
    }
    if (item?.kind !== "message" || item.role !== "assistant") continue;
    const text = messageText(item);
    if (text && isCompactionCompletionText(text)) return Number(item.key);
  }
  return 0;
}

export function isCompactionCompletionTail(timeline: Envelope[]): boolean {
  const last = derive(timeline).at(-1);
  if (last?.kind === "compaction") return last.status === "completed";
  if (last?.kind !== "message" || last.role !== "assistant") return false;
  const text = messageText(last);
  return text !== null && isCompactionCompletionText(text);
}

/// True only while the user's compact command is still the live tail. The
/// Transcript needs a synthetic live-edge widget for this brief state because
/// it hides the command message itself. Once the agent's `COMPACTING_NOTICE`
/// arrives, that assistant message owns the visible widget and this becomes
/// false so the same lifecycle is not rendered twice.
export function isCompactionRequestTail(timeline: Envelope[]): boolean {
  const last = derive(timeline).at(-1);
  if (last?.kind !== "message" || last.role !== "user") return false;
  const text = messageText(last);
  return text !== null && isCompactionCommandText(text);
}

/// True while a compaction is running RIGHT NOW — the `COMPACTING_NOTICE` message
/// is the live tail of the turn. Once the agent continues (a new item follows) or
/// the turn ends, the tail changes and this goes false. The composer uses it to
/// disable + spin its Compact button so you can't fire a second /compact mid-run
/// (mirrors the Transcript's active CompactingWidget). Pair with `busy` at the
/// call site — a persisted notice sitting as the last item of an IDLE, ended turn
/// is scrollback, not an in-flight compaction.
export function isCompactingTail(timeline: Envelope[]): boolean {
  const items = derive(timeline);
  const last = items[items.length - 1];
  if (last?.kind === "compaction") return last.status === "in_progress";
  if (last?.kind !== "message") return false;
  const text = messageText(last);
  if (text === null) return false;
  return last.role === "assistant"
    ? text === COMPACTING_NOTICE
    : isCompactionCommandText(text);
}

function titleOfToolCall(tc: unknown): string {
  if (tc && typeof tc === "object" && "title" in tc) {
    const t = (tc as { title?: unknown }).title;
    if (typeof t === "string") return t;
  }
  return "Permission requested";
}

function permissionRequestKind(tc: unknown): "permission" | "question" {
  if (elicitationOf(tc) || hasElicitationPayload(tc)) return "question";
  if (!tc || typeof tc !== "object" || !("rawInput" in tc)) return "permission";
  const input = (tc as { rawInput?: unknown }).rawInput;
  if (!input || typeof input !== "object") return "permission";
  const question = (input as { question?: unknown }).question;
  const options = (input as { options?: unknown }).options;
  return typeof question === "string" && Array.isArray(options) ? "question" : "permission";
}

/**
 * Keys of assistant messages a fork may start from: the last assistant
 * message of each turn that has ended, when the agent sent its message ID.
 * The newest turn counts only once the session is no longer working.
 */
export function forkableAnswerKeys(
  items: readonly RenderItem[],
  working: boolean,
): Map<string, string> {
  const keys = new Map<string, string>();
  let last: { key: string; messageId?: string | undefined } | null = null;
  const settle = (): void => {
    if (last?.messageId) keys.set(last.key, last.messageId);
    last = null;
  };
  for (const item of items) {
    if (item.kind === "cleared") {
      keys.clear();
      last = null;
    } else if (item.kind === "message" && item.role === "user") {
      if (!item.steered) settle();
    } else if (item.kind === "message" && item.role === "assistant") {
      const text = messageText(item);
      if (text === COMPACTING_NOTICE || (text !== null && isCompactionCompletionText(text))) {
        continue;
      }
      last = { key: item.key, messageId: item.messageId };
    }
  }
  if (!working) settle();
  return keys;
}

function isSteeringEcho(update: Record<string, unknown>): boolean {
  const meta = update["_meta"];
  return meta !== null && typeof meta === "object" &&
    (meta as Record<string, unknown>)["cowboyDelivery"] === "current_turn";
}
