// Sol delegation preference (design D1–D3, D9): wire normalization, the gate
// caption Session Settings shows, the create form's eligibility mirror and
// its tri-state wire field. Pure: no React, store or transport.

import { isOrchestratorModel } from "../accountControls";

/** Controller gate state. Every field may be null/absent until the gate has
 *  been observed (and on Controllers that predate it). */
export interface SolDelegationGate {
  available: boolean | null;
  reason: string | null;
  remaining_percent: number | null;
  paused_until_ms: number | null;
  active: number | null;
  max: number | null;
}

/** `GET|PUT /api/sessions/{id}/sol-delegation`. */
export interface SessionSolDelegation {
  enabled: boolean;
  eligible: boolean;
  effective: boolean;
  revision: number;
  gate: SolDelegationGate;
}

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function normalizeGate(raw: unknown): SolDelegationGate {
  const gate = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    available: typeof gate.available === "boolean" ? gate.available : null,
    reason: typeof gate.reason === "string" && gate.reason !== "" ? gate.reason : null,
    remaining_percent: finite(gate.remaining_percent),
    paused_until_ms: finite(gate.paused_until_ms),
    active: finite(gate.active),
    max: finite(gate.max),
  };
}

/** A response the Web can act on, or null for any other shape. */
export function normalizeSessionSolDelegation(raw: unknown): SessionSolDelegation | null {
  if (!raw || typeof raw !== "object") return null;
  const view = raw as Record<string, unknown>;
  if (
    typeof view.enabled !== "boolean" || typeof view.eligible !== "boolean" ||
    typeof view.revision !== "number" || !Number.isInteger(view.revision) || view.revision < 0
  ) {
    return null;
  }
  return {
    enabled: view.enabled,
    eligible: view.eligible,
    effective: view.effective === true,
    revision: view.revision,
    gate: normalizeGate(view.gate),
  };
}

export type SolDelegationTone = "ok" | "warning" | "neutral";

export interface SolDelegationStatus {
  tone: SolDelegationTone;
  text: string;
}

export function formatRemainingPercent(value: number): string {
  const clamped = Math.max(0, Math.min(100, value));
  return `${Number.isInteger(clamped) ? String(clamped) : clamped.toFixed(1)}%`;
}

/** "14:05", or "Dec 6, 14:05" when the time is not within the next 20 hours. */
export function formatPauseEnd(at: number, now: number): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (at - now < 20 * 60 * 60_000) return time;
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

function executors(gate: SolDelegationGate): string | null {
  return gate.active !== null && gate.max !== null && gate.max > 0
    ? `${String(gate.active)} of ${String(gate.max)} executors running`
    : null;
}

/** What Session Settings says under the toggle: the D9 gate states
 *  (available, Codex quota low, paused after safety refusals, executors busy)
 *  and the not-yet-observed state. */
export function solDelegationStatus(
  view: SessionSolDelegation,
  now: number,
  formatTime: (at: number, now: number) => string = formatPauseEnd,
): SolDelegationStatus {
  if (!view.enabled) {
    return {
      tone: "neutral",
      text: "Off: this session does the work itself unless you ask it to delegate.",
    };
  }
  const { gate } = view;
  const pausedUntil = gate.paused_until_ms !== null && gate.paused_until_ms > now
    ? gate.paused_until_ms
    : null;
  if (pausedUntil !== null || gate.reason === "sol_delegation_paused") {
    return {
      tone: "warning",
      text: pausedUntil !== null
        ? `Paused after safety refusals until ${formatTime(pausedUntil, now)}. Tasks stay in this session meanwhile.`
        : "Paused after safety refusals. Tasks stay in this session meanwhile.",
    };
  }
  if (
    gate.reason === "codex_quota_unavailable" ||
    (gate.available === false && gate.remaining_percent !== null)
  ) {
    // Above a few percent the account is held back by a usage restriction
    // Codex reports, not by the remaining-quota minimum.
    const remaining = gate.remaining_percent;
    return {
      tone: "warning",
      text: remaining === null
        ? "Codex quota unavailable: tasks stay in this session until it recovers."
        : `Codex quota ${remaining <= 10 ? "low" : "restricted"} (${formatRemainingPercent(remaining)} left): tasks stay in this session until it recovers.`,
    };
  }
  const running = executors(gate);
  if (
    gate.reason === "sol_executors_busy" ||
    (gate.active !== null && gate.max !== null && gate.max > 0 && gate.active >= gate.max)
  ) {
    return {
      tone: "warning",
      text: `${
        gate.max !== null && gate.max > 0 ? `All ${String(gate.max)} executors busy` : "Executors busy"
      }: new tasks stay in this session until one finishes.`,
    };
  }
  if (gate.available === true) {
    const quota = gate.remaining_percent === null
      ? null
      : `${formatRemainingPercent(gate.remaining_percent)} Codex quota left`;
    return { tone: "ok", text: ["Available", quota, running].filter(Boolean).join(" · ") };
  }
  return {
    tone: "neutral",
    text: `On: suitable tasks go to Codex Sol executors. Codex quota is checked when this session delegates.${
      gate.active ? ` ${String(gate.active)} running.` : ""
    }`,
  };
}

/** Client mirror of `selection::family` (managed_calls/selection.rs). */
export function modelFamily(model: string): string | null {
  const base = model.split("[")[0] ?? model;
  if (base === "opus" || base.startsWith("claude-opus-")) return "opus";
  if (base === "fable" || base.startsWith("claude-fable-")) return "fable";
  if (base.startsWith("gpt-") && base.endsWith("-astra")) return "astra";
  if (base.startsWith("gpt-") && base.endsWith("-sol")) return "sol";
  if (base.startsWith("gemini-") && base.endsWith("-neon")) return "gemini-neon";
  if (base.startsWith("gemini-") && base.endsWith("-hydrogen")) return "gemini-hydrogen";
  return null;
}

/** Design D2's model rule, for the create form only. The Controller decides
 *  eligibility after creation from the resolved model; this decides whether
 *  the form offers the toggle. */
export function solDelegationEligibleModel(
  provider: string,
  model: string | null | undefined,
): boolean {
  if (!model) return false;
  const family = modelFamily(model);
  if (provider === "claude-code") return family === "opus" || family === "fable";
  if (provider === "codex") return family === "astra";
  if (provider === "antigravity") return family === "gemini-neon" && !isOrchestratorModel(model);
  return false;
}

/** The model the chosen preset starts a new session with. "Agent default"
 *  (an empty preset) uses Provider preferences the Web catalog does not
 *  carry: unknown here, so the form leaves that choice to the owner default
 *  the Controller applies. */
export function createSessionModel(
  provider: string,
  selectedPreset: string,
  presets: readonly { id: string; values: Record<string, string> }[],
): string | null {
  if (!selectedPreset) return null;
  const id = selectedPreset.startsWith(`${provider}/`)
    ? selectedPreset.slice(provider.length + 1)
    : selectedPreset;
  return presets.find((preset) => preset.id === id)?.values.model || null;
}

/** The create form's toggle: untouched follows the owner default. */
export interface CreateSolDelegationState {
  /** The form offers the toggle for the selected agent and model. */
  offered: boolean;
  /** The person's explicit choice in this form, if any. */
  override: boolean | undefined;
  /** The owner default: undefined while loading, null when unavailable. */
  ownerDefault: boolean | null | undefined;
}

/** The switch position shown. */
export function createSolDelegationChecked(state: CreateSolDelegationState): boolean {
  return state.override ?? state.ownerDefault ?? false;
}

/** The tri-state creation field (`sol_delegation`): absent lets the
 *  Controller apply the owner default; a choice made here is explicit. When
 *  the default could not be read, the position shown is what the session
 *  gets. A session the form does not offer the toggle for sends nothing. */
export function createSolDelegationField(
  state: CreateSolDelegationState,
): { sol_delegation?: boolean } {
  if (!state.offered) return {};
  if (state.override !== undefined) return { sol_delegation: state.override };
  if (state.ownerDefault === null) return { sol_delegation: false };
  return {};
}

const SAVE_ERRORS: Record<string, string> = {
  permission_denied: "You cannot change this session's delegation.",
  not_found: "This session is no longer available.",
  unavailable: "Delegation settings are unavailable right now. Try again.",
  outcome_unknown: "The change could not be confirmed. Check the setting and try again.",
};

export function solDelegationSaveError(code: unknown, status: number): string {
  return typeof code === "string" && SAVE_ERRORS[code]
    ? SAVE_ERRORS[code]
    : `Could not save delegation (${String(status)}).`;
}
