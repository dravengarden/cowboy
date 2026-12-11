import { apiFetch, apiFetchJson } from "./httpClient";
import type { ReviewApprovalAction } from "./pinnedDocsApi";

export interface SpecMetadata {
  id: string;
  title: string;
  kind: string;
  areas: readonly string[];
  targets: readonly string[];
  refs?: readonly string[];
  created?: string;
  approved?: { digest: string; blob: string; at: string; by: string } | null;
}

export type SpecState = "Draft" | "Approved" | "Amended";

export interface SpecChangeSummary {
  id: string;
  title: string;
  kind: string;
  areas: readonly string[];
  targets: readonly string[];
  dir: string;
  path: string;
  state: SpecState;
  digest: string;
  touched: boolean;
}

export interface LivingSpecSummary {
  path: string;
  title: string;
  areas: readonly string[];
}

export interface SpecReviewIndex {
  available: boolean;
  vasco_version: string | null;
  diagnostic: string | null;
  pinned_spec_id: string | null;
  active_spec_id: string | null;
  worktree_changes: SpecChangeSummary[];
  active_changes: SpecChangeSummary[];
  living_specs: LivingSpecSummary[];
  closed_snapshot: { chg_id: string; commit_sha: string; spec_md: string; spec_ts: string } | null;
}

export interface SpecFileSnapshot {
  path: string;
  text: string;
  digest: string | null;
  blob_oid: string | null;
  truncated: boolean;
  spec_meta: SpecMetadata | null;
  derived_state: SpecState | null;
  approved_blob: string | null;
  approval_action?: ReviewApprovalAction | null;
}

export interface SpecBlob {
  oid: string;
  text: string;
  truncated: boolean;
}

async function specRequest<T>(sessionId: string, suffix = "", init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/specs${suffix}`, {
    cache: "no-store",
    ...init,
  });
  if (!response.ok) {
    const detail = (await apiFetchJson(response).catch(() => null)) as { error?: unknown } | null;
    throw new Error(
      typeof detail?.error === "string"
        ? detail.error
        : `Spec review unavailable (${response.status})`,
    );
  }
  return apiFetchJson(response) as Promise<T>;
}

export function fetchSpecIndex(sessionId: string, signal?: AbortSignal) {
  return specRequest<SpecReviewIndex>(sessionId, "", signal ? { signal } : {});
}

export function fetchSpecFile(sessionId: string, path: string, signal?: AbortSignal) {
  return specRequest<SpecFileSnapshot>(
    sessionId,
    `/file?${new URLSearchParams({ path })}`,
    signal ? { signal } : {},
  );
}

export function fetchSpecBlob(sessionId: string, oid: string, signal?: AbortSignal) {
  return specRequest<SpecBlob>(
    sessionId,
    `/blob/${encodeURIComponent(oid)}`,
    signal ? { signal } : {},
  );
}

export function pinSpec(sessionId: string, active_spec_id: string | null) {
  return specRequest<{ active_spec_id: string | null; pinned_spec_id: string | null }>(
    sessionId,
    "/pin",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active_spec_id }),
    },
  );
}
