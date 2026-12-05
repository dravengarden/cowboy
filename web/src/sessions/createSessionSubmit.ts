export type WorkspaceWorkItem = {
  id: string;
  title: string;
  projects: string[];
  recipe: string;
  blocked: boolean;
};

export type WorkspaceChoice = {
  value: string;
  label: string;
  help: string;
  project?: string;
  active_work_items: readonly WorkspaceWorkItem[];
};

export interface CreateSessionRequestPayload {
  provider: string;
  provider_account_id: string | undefined;
  context_sources: unknown;
  machine_id: string;
  runtime_machine_id: string | undefined;
  cwd: string;
  folder_id: string;
  preset: string | undefined;
  initial_prompt: string | undefined;
  /** Tri-state Sol delegation choice: absent applies the owner default. */
  sol_delegation?: boolean;
}

export interface CreateSessionResponse {
  session_id: string;
  provider_version?: string;
  provider_generation_digest?: string;
  provider_auth_generation?: number;
  provider_account_id?: string;
  machine_id?: string;
  cwd?: string;
  execution_binding?: unknown;
}

/** POST to create a new session (or separate execution session) with idempotency key. */
export async function postCreateSession({
  separate,
  idempotencyKey,
  payload,
}: {
  separate: boolean;
  idempotencyKey: string;
  payload: CreateSessionRequestPayload;
}): Promise<CreateSessionResponse> {
  const response = await fetch(separate ? "/api/execution-sessions" : "/api/sessions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": idempotencyKey,
    },
    body: JSON.stringify({
      ...payload,
      origin: "web",
    }),
  });
  if (!response.ok) {
    const detail = (await response.text()).trim();
    throw new Error(detail || `Session creation failed (${response.status})`);
  }
  const data = (await response.json()) as Partial<CreateSessionResponse>;
  if (!data.session_id) throw new Error("Session creation returned no id");
  return data as CreateSessionResponse;
}

/** Why Create failed, in place. Creating a session is live-only
 *  (docs/offline-first-sync.md, class C): a network failure says so instead
 *  of surfacing the browser's "Failed to fetch". */
export function createSessionFailureMessage(error: unknown): string {
  const unreachable = error instanceof TypeError || globalThis.navigator?.onLine === false;
  if (unreachable) {
    return "Needs a connection. A new session prepares its workspace on the Machine, so try again when Cowboy is reachable.";
  }
  return error instanceof Error ? error.message : "Session creation failed";
}
