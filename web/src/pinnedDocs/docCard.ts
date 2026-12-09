import type { PinnedDocCard } from "../api/pinnedDocsApi";
import { isWorkspaceOpenRef } from "../widgets/widgetDocument";

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Recognize only Controller notice envelopes, never an inline Markdown fence
 * or the agent-writable widget body. Unknown/invalid notices stay plain text. */
export function docCardOfNotice(update: Record<string, unknown>): PinnedDocCard | undefined {
  if (update.sessionUpdate !== "notice" && update.sessionUpdate !== "_cowboy.doc_card")
    return undefined;
  const cowboy = object(update["_cowboy"]);
  const card =
    object(cowboy?.["doc_card"]) ??
    (cowboy?.["kind"] === "_cowboy.doc_card" ? cowboy : undefined) ??
    object(update["_cowboy.doc_card"]) ??
    (update["kind"] === "_cowboy.doc_card" ? update : undefined);
  if (
    !card ||
    card["kind"] !== "_cowboy.doc_card" ||
    !isWorkspaceOpenRef({ kind: "pinned_doc", doc_id: card["doc_id"] }) ||
    typeof card["doc_id"] !== "string" ||
    typeof card["session_id"] !== "string" ||
    typeof card["title"] !== "string" ||
    !card["title"].trim() ||
    typeof card["revision_label"] !== "string"
  )
    return undefined;
  const kind = card["source_kind"];
  if (
    kind !== "vasco_spec" &&
    kind !== "workspace_file" &&
    kind !== "session_message" &&
    kind !== "draft_ref"
  )
    return undefined;
  const title = card["title_source"];
  if (title !== "agent" && title !== "human" && title !== "controller") return undefined;
  const by = card["presented_by"];
  if (by !== "agent" && by !== "human") return undefined;
  const nullable = (key: string) => (typeof card[key] === "string" ? (card[key] as string) : null);
  const state = card["spec_state"];
  const digest = nullable("spec_digest");
  return {
    kind: "_cowboy.doc_card",
    doc_id: card["doc_id"],
    session_id: card["session_id"],
    source_kind: kind,
    title: card["title"],
    title_source: title,
    revision_label: card["revision_label"],
    summary: nullable("summary"),
    spec_digest: digest && /^sha256:[a-f0-9]{64}$/.test(digest) ? digest : null,
    spec_state: state === "Draft" || state === "Approved" || state === "Amended" ? state : null,
    workspace_path: nullable("workspace_path"),
    change_id: nullable("change_id"),
    message_id: nullable("message_id"),
    request_feedback: card["request_feedback"] === true,
    presented_by: by,
  };
}
