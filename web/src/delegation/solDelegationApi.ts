// HTTP for the Sol delegation preference (docs/configuration.md "Sol
// delegation policy"): the per-session revision-checked document and the
// owner's `delegation` preference scope. No React or store.

import { apiFetch } from "../api/httpClient";
import {
  normalizeSessionSolDelegation,
  type SessionSolDelegation,
  solDelegationSaveError,
} from "./solDelegationModel";

function sessionUrl(sessionId: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/sol-delegation`;
}

/** null: nothing to show (an older Controller, a session this person cannot
 *  see, or one that is gone). */
export async function readSessionSolDelegation(
  sessionId: string,
  signal?: AbortSignal,
): Promise<SessionSolDelegation | null> {
  const response = await apiFetch(sessionUrl(sessionId), {
    cache: "no-store",
    ...(signal === undefined ? {} : { signal }),
  });
  if ([401, 403, 404, 405, 410, 501].includes(response.status)) return null;
  if (!response.ok) throw new Error(`Delegation settings unavailable (${String(response.status)})`);
  return normalizeSessionSolDelegation(await response.json());
}

export type SessionSolDelegationWrite =
  | { kind: "saved"; view: SessionSolDelegation }
  | { kind: "conflict"; revision: number; enabled: boolean };

/** Compare-and-set on `revision`. A conflict returns the current document so
 *  the caller can reconcile the person's intent. */
export async function writeSessionSolDelegation(
  sessionId: string,
  revision: number,
  enabled: boolean,
): Promise<SessionSolDelegationWrite> {
  const response = await apiFetch(sessionUrl(sessionId), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ revision, enabled }),
  });
  const body = (await response.json().catch(() => null)) as {
    error?: { code?: unknown };
    current?: { revision?: unknown; enabled?: unknown };
  } | null;
  if (
    response.status === 409 && typeof body?.current?.revision === "number" &&
    typeof body.current.enabled === "boolean"
  ) {
    return { kind: "conflict", revision: body.current.revision, enabled: body.current.enabled };
  }
  if (!response.ok) throw new Error(solDelegationSaveError(body?.error?.code, response.status));
  const view = normalizeSessionSolDelegation(body);
  if (view === null) throw new Error("Delegation settings returned an unexpected response.");
  return { kind: "saved", view };
}

export interface DelegationPreferences {
  revision: number;
  preferSol: boolean;
  datasetId: string;
  userId: string;
}

interface PreferencesSnapshot {
  revision?: unknown;
  values?: { prefer_sol_for_new_sessions?: unknown } | null;
}

function preferSol(snapshot: PreferencesSnapshot | undefined): boolean {
  return snapshot?.values?.prefer_sol_for_new_sessions === true;
}

/** The owner's default for new planning sessions (`delegation` scope). */
export async function readDelegationPreferences(
  signal?: AbortSignal,
): Promise<DelegationPreferences> {
  const response = await apiFetch("/api/preferences/delegation", {
    cache: "no-store",
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) throw new Error(`Delegation preference unavailable (${String(response.status)})`);
  const body = (await response.json()) as {
    preferences?: PreferencesSnapshot;
    dataset?: { dataset_id?: unknown; user_id?: unknown };
  };
  if (
    typeof body.preferences?.revision !== "number" ||
    typeof body.dataset?.dataset_id !== "string" || typeof body.dataset.user_id !== "string"
  ) {
    throw new Error("Delegation preference returned an unexpected response.");
  }
  return {
    revision: body.preferences.revision,
    preferSol: preferSol(body.preferences),
    datasetId: body.dataset.dataset_id,
    userId: body.dataset.user_id,
  };
}

export type DelegationPreferencesWrite =
  | { kind: "saved"; revision: number; preferSol: boolean }
  | { kind: "conflict"; revision: number; preferSol: boolean }
  | { kind: "dataset_changed" };

/** One typed preference write. Retrying an uncertain write reuses the same
 *  `operation`, whose receipt makes it idempotent. */
export async function writeDelegationPreferences(input: {
  datasetId: string;
  operation: string;
  expectedRevision: number;
  preferSol: boolean;
  signal?: AbortSignal | undefined;
}): Promise<DelegationPreferencesWrite> {
  const response = await apiFetch("/api/preferences", {
    method: "PUT",
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    headers: { "Content-Type": "application/json", "x-cowboy-dataset": input.datasetId },
    body: JSON.stringify({
      operation: input.operation,
      scope: "delegation",
      expected_revision: input.expectedRevision,
      changes: { prefer_sol_for_new_sessions: input.preferSol },
    }),
  });
  const body = (await response.json().catch(() => null)) as {
    preferences?: PreferencesSnapshot;
    current?: PreferencesSnapshot;
    error?: { code?: unknown };
  } | null;
  if (response.status === 409 && body?.error?.code === "dataset_changed") {
    return { kind: "dataset_changed" };
  }
  if (response.status === 409 && typeof body?.current?.revision === "number") {
    return { kind: "conflict", revision: body.current.revision, preferSol: preferSol(body.current) };
  }
  if (!response.ok || typeof body?.preferences?.revision !== "number") {
    const code = typeof body?.error?.code === "string" ? body.error.code : String(response.status);
    throw new Error(`Could not save the delegation default (${code}).`);
  }
  return { kind: "saved", revision: body.preferences.revision, preferSol: preferSol(body.preferences) };
}
