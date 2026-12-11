import { apiFetch, apiFetchText, apiParseJson } from "../api/httpClient";
import type { MachinePluginInventory, PluginCompatibilityRequirements, PluginContractInventory } from "@cowboy/provider-ui";
import { createPluginInstallRequest } from "../pluginInstallation.ts";

export type AdminRole = "owner" | "operator" | "viewer";
export type RegistrationMode = "disabled" | "token" | "open";

export interface AdminOverview {
  healthy: boolean;
  persistence: string;
  backend: string;
  sessions_live: number;
  sessions_deleted: number;
  events_rows: number;
  daemon_rss_bytes: number;
  runtime_workers: number;
  runtime_busy_workers: number;
  registration: RegistrationPolicy;
}

export interface AdminSession {
  id: string;
  title: string;
  provider: string;
  machine_id: string;
  status: string;
}

export interface AdminMachine {
  id: string;
  display_name: string;
  connection_mode: string;
  status: string;
  last_seen_at_ms: number | null;
}

export interface RegistrationToken {
  id: string;
  name: string;
  token_prefix: string;
  uses_allowed: number | null;
  uses_count: number;
  expires_at_ms: number | null;
  created_at_ms: number;
  disabled: boolean;
}

export interface RegistrationPolicy {
  enabled: boolean;
  mode: RegistrationMode;
  accepts_registration: boolean;
  tokens: RegistrationToken[];
}

export interface PermissionPolicy {
  default_role: AdminRole;
  grants: { account: string; role: AdminRole }[];
}

export interface SessionLimits {
  max_sessions: number | null;
  max_retention_days: number | null;
  last_n: number | null;
  last_time_hours: number | null;
}

export interface AdminAuthStatus {
  authenticated: boolean;
  bootstrap_required: boolean;
  setup_pending?: boolean;
  account?: string;
  role?: AdminRole;
  passkey_count?: number;
  passkey_reauth_enabled?: boolean;
  passkey_reauth_required?: boolean;
}

export interface AdminPasskey {
  id: string;
  nickname: string;
  created_at_ms: number;
  last_used_at_ms?: number | null;
}

export interface AdminUser {
  account: string;
  role: AdminRole;
  created_at_ms: number;
}

export interface ProductUser {
  id: string;
  username: string;
  created_at_ms: number;
  updated_at_ms: number;
  disabled_at_ms: number | null;
  role: AdminRole;
}

export interface PluginRelease {
  plugin_id: string;
  plugin_version: string;
  plugin_kind:
    | "agent_provider"
    | "authentication_provider"
    | "code_intelligence"
    | "telemetry_backend"
    | "workspace_extension";
  package_digest: string;
  artifact_digest: string | null;
  release_state: string;
  release_detail?: string;
  publisher: string;
  supported_platforms: Array<{ os: "linux" | "macos"; architecture: "x86_64" | "aarch64" }>;
  compatibility_requirements?: PluginCompatibilityRequirements;
}

export interface PluginMachine {
  id: string;
  display_name: string;
  status: string;
  platform: "linux" | "macos";
  architecture: "x86_64" | "aarch64";
  plugin_contracts?: PluginContractInventory;
  plugins: MachinePluginInventory[];
}

export interface PluginRemovalPlan {
  plan_id: string;
  machine_id: string;
  plugin_id: string;
  generation_digest: string;
  affected_sessions: unknown[];
  warning: string;
}

async function readJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, {
    cache: "no-store",
    credentials: "same-origin",
    headers: { accept: "application/json", ...init?.headers },
    ...init,
  });
  const text = await apiFetchText(response, true);
  if (!response.ok) throw new Error(text || response.statusText);
  return apiParseJson<T>(response, text || "{}");
}

export const adminApi = {
  pluginMachines: () => readJson<PluginMachine[]>("/api/machines"),
  installPlugin: async (machine: string, plugin: PluginRelease) => {
    if (plugin.release_state !== "ready" || !plugin.artifact_digest) {
      throw new Error("Select an exact signed Plugin release before installation");
    }
    return await readJson(`/api/machines/${encodeURIComponent(machine)}/plugins/${encodeURIComponent(plugin.plugin_id)}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(createPluginInstallRequest(plugin.plugin_version, plugin.artifact_digest)),
    });
  },
  planPluginRemoval: (machine: string, plugin: string) => readJson<PluginRemovalPlan>(`/api/machines/${encodeURIComponent(machine)}/plugins/${encodeURIComponent(plugin)}/uninstall-plan`, { method: "POST" }),
  removePlugin: (plan: PluginRemovalPlan) => readJson(`/api/machines/${encodeURIComponent(plan.machine_id)}/plugins/${encodeURIComponent(plan.plugin_id)}/uninstall`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan_id: plan.plan_id, confirm_active_sessions: false }),
  }),
  auth: () => readJson<AdminAuthStatus>("/api/admin/auth"),
  setup: (token: string) =>
    readJson<AdminAuthStatus>("/api/admin/auth/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    }),
  bootstrap: (account: string, password: string) =>
    readJson<AdminAuthStatus>("/api/admin/auth/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account, password }),
    }),
  login: (account: string, password: string) =>
    readJson<AdminAuthStatus>("/api/admin/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account, password }),
    }),
  logout: () =>
    readJson<AdminAuthStatus>("/api/admin/auth/logout", { method: "POST" }),
  accounts: () => readJson<{ accounts: AdminUser[] }>("/api/admin/accounts"),
  createAccount: (account: string, password: string) =>
    readJson<{ account: string; role: AdminRole }>("/api/admin/accounts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account, password }),
    }),
  productUsers: () => readJson<{ users: ProductUser[] }>("/api/admin/users"),
  createProductUser: (
    account: string,
    password: string,
    role: AdminRole = "operator",
  ) =>
    readJson<ProductUser>("/api/admin/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account, password, role }),
    }),
  disableProductUser: (id: string) =>
    readJson<ProductUser>(`/api/admin/users/${id}/disable`, { method: "POST" }),
  setProductUserPassword: (id: string, password: string) =>
    readJson<Record<string, never>>(`/api/admin/users/${id}/password`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    }),
  overview: () => readJson<AdminOverview>("/api/admin/overview"),
  sessions: () => readJson<{ sessions: AdminSession[] }>("/api/admin/sessions"),
  machines: () => readJson<{ machines: AdminMachine[] }>("/api/admin/machines"),
  registration: () => readJson<RegistrationPolicy>("/api/admin/registration"),
  saveRegistration: (enabled: boolean, mode: RegistrationMode) =>
    readJson<RegistrationPolicy>("/api/admin/registration", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled, mode }),
    }),
  issueToken: (
    name: string,
    usesAllowed: number | null,
    ttlSeconds: number | null,
  ) =>
    readJson<{ token: string; record: RegistrationToken }>(
      "/api/admin/registration/tokens",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          uses_allowed: usesAllowed,
          ttl_seconds: ttlSeconds,
        }),
      },
    ),
  disableToken: (id: string) =>
    readJson<RegistrationPolicy>(`/api/admin/registration/tokens/${id}`, {
      method: "DELETE",
    }),
  permissions: () => readJson<PermissionPolicy>("/api/admin/permissions"),
  savePermissions: (policy: PermissionPolicy) =>
    readJson<PermissionPolicy>("/api/admin/permissions", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(policy),
    }),
  sessionLimits: () => readJson<SessionLimits>("/api/admin/session-limits"),
  saveSessionLimits: (limits: SessionLimits) =>
    readJson<SessionLimits>("/api/admin/session-limits", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(limits),
    }),
  plugins: () =>
    readJson<{ plugins: PluginRelease[]; catalog_root: string | null }>(
      "/api/admin/plugins",
    ),
  refreshCatalog: () =>
    readJson<{ external_releases: number }>("/api/admin/plugins/refresh", {
      method: "POST",
    }),
  listPasskeys: () =>
    readJson<{ passkeys: AdminPasskey[]; reauth_after_ms: number }>(
      "/api/admin/passkeys",
    ),
  startPasskeyRegister: (nickname: string) =>
    readJson<{ challenge_id: string; publicKey: Record<string, unknown> }>(
      "/api/admin/passkeys/register/options",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nickname }),
      },
    ),
  completePasskeyRegister: (
    challengeId: string,
    credential: Record<string, unknown>,
  ) =>
    readJson<AdminPasskey>("/api/admin/passkeys/register/complete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challenge_id: challengeId, credential }),
    }),
  startPasskeyAssert: () =>
    readJson<{ challenge_id: string; publicKey: Record<string, unknown> }>(
      "/api/admin/passkeys/assert/options",
      { method: "POST" },
    ),
  completePasskeyAssert: (
    challengeId: string,
    credential: Record<string, unknown>,
  ) =>
    readJson<AdminAuthStatus>("/api/admin/passkeys/assert/complete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challenge_id: challengeId, credential }),
    }),
  setPasskeyReauth: (enabled: boolean) =>
    readJson<AdminAuthStatus>("/api/admin/passkeys/reauth", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled }),
    }),
  deletePasskey: (id: string) =>
    readJson<{ ok: boolean }>(`/api/admin/passkeys/${id}`, {
      method: "DELETE",
    }),
};
