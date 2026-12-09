import { apiFetch } from "./httpClient";
import type { SpecFileSnapshot, SpecState } from "./specReviewApi";

export type PinnedDocSourceKind = "vasco_spec" | "workspace_file" | "session_message" | "draft_ref";
export type PinnedDocStatus = "active" | "unpinned";
export type PinnedDocState =
  | "live"
  | "unavailable"
  | "closed_in_git"
  | "removed"
  | "deleted_draft"
  | "detached";

export interface SessionPinnedDoc {
  id: string;
  owner_user_id: string;
  session_id: string | null;
  presented_by: "human" | "agent";
  status: PinnedDocStatus;
  source_kind: PinnedDocSourceKind;
  title: string;
  title_source: "controller" | "agent" | "human";
  summary: string | null;
  change_id: string | null;
  workspace_path: string | null;
  message_id: string | null;
  draft_id: string | null;
  machine_id: string | null;
  branch: string | null;
  worktree_head_sha: string | null;
  closed_commit_sha: string | null;
  revision_label: string;
  spec_digest: string | null;
  snapshot_sha: string;
  previous_snapshot_sha: string | null;
  promoted_to_sidebar: boolean;
  sidebar_folder_id: string;
  trashed_at_ms: number | null;
  card_id: string | null;
  card_event_seq: number | null;
  created_at_ms: number;
  updated_at_ms: number;
}

export interface PinnedDocDetail {
  doc: SessionPinnedDoc;
  state: PinnedDocState;
  text: string;
  previous_text: string | null;
  snapshot_truncated: boolean;
  disk_changed: boolean;
  provenance: { machine_id: string | null; branch: string | null; head_sha: string | null };
  spec: SpecFileSnapshot | null;
  closed_in: string | null;
  living_spec_targets: string[];
  originating_session_status: string | null;
  diagnostic: string | null;
}

export interface SessionPinnedDocs {
  docs: SessionPinnedDoc[];
  active_spec_id: string | null;
}

export interface CreatePinnedDoc {
  source_kind: PinnedDocSourceKind;
  path?: string;
  change_id?: string;
  message_id?: string;
  draft_id?: string;
  title?: string;
  revision_label?: string;
}

export interface PatchPinnedDoc {
  status?: PinnedDocStatus;
  promoted_to_sidebar?: boolean;
  sidebar_folder_id?: string;
  trashed?: boolean;
}

export interface PinnedDocCard {
  kind: "_cowboy.doc_card";
  doc_id: string;
  session_id: string;
  source_kind: PinnedDocSourceKind;
  title: string;
  title_source: SessionPinnedDoc["title_source"];
  summary: string | null;
  revision_label: string;
  spec_digest: string | null;
  spec_state: SpecState | null;
  workspace_path: string | null;
  change_id: string | null;
  message_id: string | null;
  request_feedback: boolean;
  presented_by: SessionPinnedDoc["presented_by"];
}

const sessionUrl = (id: string) => `/api/sessions/${encodeURIComponent(id)}/pinned-docs`;
const docUrl = (id: string) => `/api/pinned-docs/${encodeURIComponent(id)}`;

export class PinnedDocRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(url, { cache: "no-store", ...init });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new PinnedDocRequestError(
      typeof detail?.error === "string"
        ? detail.error
        : `Pinned document unavailable (${response.status})`,
      response.status,
    );
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function validMetadata(doc: SessionPinnedDoc | undefined): doc is SessionPinnedDoc {
  return (
    !!doc &&
    typeof doc.id === "string" &&
    typeof doc.title === "string" &&
    (doc.session_id === null || typeof doc.session_id === "string") &&
    ["active", "unpinned"].includes(doc.status) &&
    ["vasco_spec", "workspace_file", "session_message", "draft_ref"].includes(doc.source_kind) &&
    typeof doc.snapshot_sha === "string" &&
    /^[0-9a-f]{64}$/.test(doc.snapshot_sha) &&
    typeof doc.promoted_to_sidebar === "boolean" &&
    typeof doc.sidebar_folder_id === "string" &&
    (doc.trashed_at_ms === null || typeof doc.trashed_at_ms === "number")
  );
}

function checkedMetadata(doc: SessionPinnedDoc): SessionPinnedDoc {
  if (!validMetadata(doc)) throw new Error("Controller returned invalid pinned document metadata.");
  return doc;
}

function checkedList<T extends { docs: SessionPinnedDoc[] }>(list: T): T {
  if (!list || !Array.isArray(list.docs) || !list.docs.every(validMetadata))
    throw new Error("Controller returned an invalid pinned document list.");
  return list;
}

function checkedDetail(detail: PinnedDocDetail): PinnedDocDetail {
  if (
    !detail ||
    !validMetadata(detail.doc) ||
    !["live", "unavailable", "closed_in_git", "removed", "deleted_draft", "detached"].includes(
      detail.state,
    ) ||
    typeof detail.text !== "string" ||
    typeof detail.snapshot_truncated !== "boolean" ||
    typeof detail.disk_changed !== "boolean" ||
    !detail.provenance ||
    (detail.previous_text !== null && typeof detail.previous_text !== "string") ||
    !Array.isArray(detail.living_spec_targets)
  )
    throw new Error("Controller returned an invalid pinned document snapshot.");
  return detail;
}

function checkedIdentity(detail: PinnedDocDetail, id: string) {
  if (detail.doc.id !== id) throw new Error("Controller returned a different pinned document.");
  return detail;
}
function json(method: "POST" | "PATCH", body: CreatePinnedDoc | PatchPinnedDoc): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function fetchSessionPinnedDocs(sessionId: string, signal?: AbortSignal) {
  return request<SessionPinnedDocs>(sessionUrl(sessionId), { signal: signal ?? null }).then(
    checkedList,
  );
}

export function fetchPinnedDocs(includeTrashed = false, signal?: AbortSignal) {
  return request<{ docs: SessionPinnedDoc[] }>(
    `/api/pinned-docs?include_trashed=${includeTrashed}`,
    { signal: signal ?? null },
  ).then(checkedList);
}

export function createPinnedDoc(sessionId: string, body: CreatePinnedDoc, signal?: AbortSignal) {
  return request<PinnedDocDetail>(sessionUrl(sessionId), {
    ...json("POST", body),
    signal: signal ?? null,
  }).then((value) => {
    const detail = checkedDetail(value);
    if (detail.doc.session_id !== sessionId)
      throw new Error("Controller returned a different originating session.");
    return detail;
  });
}

export function fetchPinnedDoc(id: string, signal?: AbortSignal) {
  return request<PinnedDocDetail>(docUrl(id), { signal: signal ?? null }).then((detail) =>
    checkedIdentity(checkedDetail(detail), id),
  );
}

export function reloadPinnedDoc(id: string, signal?: AbortSignal) {
  return request<PinnedDocDetail>(docUrl(id) + "/reload", {
    method: "POST",
    signal: signal ?? null,
  }).then((detail) => checkedIdentity(checkedDetail(detail), id));
}

export function patchPinnedDoc(id: string, body: PatchPinnedDoc, signal?: AbortSignal) {
  return request<SessionPinnedDoc>(docUrl(id), {
    ...json("PATCH", body),
    signal: signal ?? null,
  }).then((doc) => {
    if (checkedMetadata(doc).id !== id)
      throw new Error("Controller returned a different pinned document.");
    return doc;
  });
}

export function deletePinnedDoc(id: string, signal?: AbortSignal) {
  return request<void>(docUrl(id), { method: "DELETE", signal: signal ?? null });
}
