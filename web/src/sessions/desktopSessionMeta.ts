import { contextModel } from "../modelUsage";
import { providerName } from "../providerPresentation";
import type { SessionMeta } from "../protocol";
import { sessionMachinePresentation } from "../sessionExecution";

const PROVIDER_NOISE_TOKENS = new Set([
  "agy",
  "antigravity",
  "anthropic",
  "claude",
  "code",
  "codex",
  "deepseek",
  "gemini",
  "google",
  "openai",
  "vertex",
  "xai",
  "default",
  "auto",
]);

const EFFORT_SUFFIX_TOKENS = new Set([
  "max",
  "xhigh",
  "high",
  "medium",
  "med",
  "low",
  "minimal",
]);

const RELEASE_NOISE_TOKENS = new Set(["latest", "preview", "exp", "experimental"]);
const VERSIONED_PREFIXES = new Set(["gpt", "grok"]);
const VERSIONED_MODIFIERS = new Set(["mini", "nano", "turbo"]);

function isVersionToken(token: string): boolean {
  return /^\d+(?:\.\d+)*$/.test(token);
}

function isDateStamp(token: string): boolean {
  return /^20\d{6}$/.test(token);
}

function isContextWindowToken(token: string): boolean {
  return /^\d+[mk]$/.test(token);
}

/** Distill a raw model identifier into a compact, zero-redundancy token for
 * Desktop sidebar rows where the Provider logo is already visible. */
export function compactSessionModelLabel(rawModel: string | null | undefined): string {
  if (!rawModel) return "";
  let cleaned = rawModel
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, "");
  if (!cleaned) return "";
  const slashParts = cleaned.split("/").filter(Boolean);
  if (slashParts.length > 1) {
    const last = slashParts[slashParts.length - 1]!;
    cleaned = EFFORT_SUFFIX_TOKENS.has(last) ? slashParts[slashParts.length - 2]! : last;
  }
  const tokens = cleaned
    .split(/[\s_-]+/)
    .filter(
      (token) =>
        Boolean(token) &&
        !PROVIDER_NOISE_TOKENS.has(token) &&
        !RELEASE_NOISE_TOKENS.has(token) &&
        !isDateStamp(token) &&
        !isContextWindowToken(token),
    );
  while (tokens.length > 1 && EFFORT_SUFFIX_TOKENS.has(tokens[tokens.length - 1]!)) {
    tokens.pop();
  }
  if (tokens.length === 0) return "";
  if (VERSIONED_PREFIXES.has(tokens[0]!)) {
    if (tokens.length === 1) return "";
    const namedAfterPrefix = tokens.slice(1).filter((token) => !isVersionToken(token));
    if (namedAfterPrefix.length === 1 && !VERSIONED_MODIFIERS.has(namedAfterPrefix[0]!)) {
      return namedAfterPrefix[0]!;
    }
    return tokens.join("-");
  }
  const named = tokens.filter((token) => !isVersionToken(token));
  return (named.length > 0 ? named : tokens).join("-");
}

export interface DesktopSessionMetaPresentation {
  label: string;
  tooltipTitle: string;
  tooltipDetail: string;
  unavailable: boolean;
}

/** Compact Line 2 machine + model metadata (e.g. `hawk neon`, `ovh → hawk opus`).
 * Full route and raw model stay in the hover tooltip. */
export function compactDesktopSessionMeta(
  session: SessionMeta,
  configuredModel: string | undefined,
): DesktopSessionMetaPresentation | null {
  const machine = sessionMachinePresentation(session);
  const rawModel = configuredModel?.trim() || contextModel(session)?.trim() || "";
  const compactMachine = machine.visible ? machine.label.toLowerCase() : "";
  const compactModel = compactSessionModelLabel(rawModel);
  const label = [compactMachine, compactModel].filter(Boolean).join(" ");
  if (!label) return null;
  const fullModel =
    rawModel ||
    providerName(session.provider, session.provider_version, session.provider_generation_digest);
  return {
    label,
    tooltipTitle: machine.visible ? `${machine.label} · ${fullModel}` : fullModel,
    tooltipDetail: machine.description,
    unavailable: machine.unavailable,
  };
}
