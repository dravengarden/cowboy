import {
  COLD_RESUME_ADVISORY_MIN_CONTEXT_TOKENS,
  COLD_RESUME_ADVISORY_MIN_IDLE_MS,
  formatCompactTokens,
  formatIdleGap,
  type OptionCacheImpactPolicy,
  type SessionCacheMetricsResponse,
} from "../cacheMetricsApi";
import type { ConfigOption } from "../protocol";
import type { CacheImpactChange, CacheImpactState } from "../ui/workbench/CacheImpact";

export type OptionCacheImpact = "breaks_cache" | "preserves_cache";

export interface CacheImpactContext {
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly policy?: OptionCacheImpactPolicy | null | undefined;
}

/** Extract the active model option value used to evaluate model-scoped
 * cache-impact selectors (for example `codex:reasoning_effort@gpt-6*`). */
export function currentModelOptionValue(options: readonly ConfigOption[]): string | undefined {
  const modelOption = options.find((option) => option.category === "model" || option.id === "model");
  if (!modelOption || typeof modelOption.currentValue !== "string") return undefined;
  const trimmed = modelOption.currentValue.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function matchesWildcard(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  if (!pattern.includes("*")) return pattern === value;
  const parts = pattern.split("*");
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  if (!value.startsWith(first)) return false;
  let pos = first.length;
  if (!value.endsWith(last) || value.length - last.length < pos) return false;
  const end = value.length - last.length;
  for (let i = 1; i < parts.length - 1; i += 1) {
    const segment = parts[i] ?? "";
    if (segment.length === 0) continue;
    const found = value.indexOf(segment, pos);
    if (found === -1 || found + segment.length > end) return false;
    pos = found + segment.length;
  }
  return true;
}

/** Match a Service selector `<provider>:<option_id>[@<model_glob>]` against a
 * live session option. Model-scoped selectors fail closed when model is absent. */
export function matchesCacheOptionSelector(
  selector: string,
  provider: string | undefined,
  optionId: string,
  model: string | undefined,
): boolean {
  const colon = selector.indexOf(":");
  if (colon <= 0) return false;
  const selProvider = selector.slice(0, colon);
  const rest = selector.slice(colon + 1);
  if (selProvider !== "*" && selProvider !== provider) return false;
  const at = rest.indexOf("@");
  let selOption: string;
  let selModel: string | undefined;
  if (at === -1) {
    selOption = rest;
  } else {
    selOption = rest.slice(0, at);
    selModel = rest.slice(at + 1);
    if (selModel.length === 0 || selModel.includes("@")) return false;
  }
  if (selOption.length === 0) return false;
  if (selOption !== "*" && selOption !== optionId) return false;
  if (selModel !== undefined) {
    return typeof model === "string" && model.length > 0 && matchesWildcard(selModel, model);
  }
  return true;
}

/** Forward-compatible, read-only manifest projection. Current signed
 * manifests need no change. Only an explicit preservation declaration
 * (manifest or Service policy) exempts an option; absent/unknown values break
 * cache conservatively. Explicit Service `breaking_options` always win. */
export interface CacheImpactManifest {
  readonly configuration?: {
    readonly options?: readonly { readonly id: string; readonly cache_impact?: unknown }[];
  };
}

export function classifyCacheImpact(
  optionId: string,
  manifest?: CacheImpactManifest | null,
  context?: CacheImpactContext | null,
): OptionCacheImpact {
  const policy = context?.policy;
  if (
    policy?.breaking_options.some((selector) =>
      matchesCacheOptionSelector(selector, context?.provider, optionId, context?.model),
    )
  ) {
    return "breaks_cache";
  }
  if (
    policy?.preserving_options.some((selector) =>
      matchesCacheOptionSelector(selector, context?.provider, optionId, context?.model),
    )
  ) {
    return "preserves_cache";
  }
  return manifest?.configuration?.options?.find((option) => option.id === optionId)
    ?.cache_impact === "preserves_cache"
    ? "preserves_cache"
    : "breaks_cache";
}

export interface StagedCacheOptionChange extends CacheImpactChange {
  readonly optionId: string;
}

/** Defaults for *future* sessions and unchanged values never discard a
 * current session's cache. Only actual breaking changes go to the confirm. */
export function cacheBreakingChanges(
  changes: readonly StagedCacheOptionChange[],
  manifest?: CacheImpactManifest | null,
  scope: "live" | "new" = "live",
  context?: CacheImpactContext | null,
): CacheImpactChange[] {
  if (scope === "new") return [];
  return changes
    .filter(
      (change) =>
        change.from !== change.to &&
        classifyCacheImpact(change.optionId, manifest, context) === "breaks_cache",
    )
    .map(({ label, from, to, reason }) => ({ label, from, to, reason }));
}

export type CacheWarmthEvidence = Pick<
  SessionCacheMetricsResponse,
  "context_used" | "idle_ms" | "context_stale" | "dormant" | "active_turn"
> & {
  /** Measured prefix tokens, not aggregate historical cached-read totals. */
  readonly cachedTokens?: number | null;
  readonly recent_turns?: SessionCacheMetricsResponse["recent_turns"];
};

function knownNonnegative(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** v4.0's deliberately conservative warmth heuristic (D-07/L87), not a
 * claim about vendor TTL. Unknown/stale evidence never bypasses a confirm.
 * An active turn may have a warm cache regardless of reported idle time. */
export function cacheWarmth(
  data: CacheWarmthEvidence | null | undefined,
): CacheImpactState["state"] {
  if (!data || data.context_stale !== false) return "unknown";
  const tokens = data.context_used;
  const idle = data.idle_ms;
  if (!knownNonnegative(tokens)) return "unknown";
  if (tokens < COLD_RESUME_ADVISORY_MIN_CONTEXT_TOKENS) return "cold";
  if (data.active_turn === true) return "warm";
  if (!knownNonnegative(idle)) return "unknown";
  return idle >= COLD_RESUME_ADVISORY_MIN_IDLE_MS ? "cold" : "warm";
}

function cachedPrefixTokens(data: CacheWarmthEvidence): number | undefined {
  if (knownNonnegative(data.cachedTokens)) return data.cachedTokens;
  const latest = data.recent_turns?.reduce<
    SessionCacheMetricsResponse["recent_turns"][number] | undefined
  >(
    (newest, turn) => (!newest || turn.turn_end_seq > newest.turn_end_seq ? turn : newest),
    undefined,
  );
  if (!latest || latest.compacted || latest.renewed) return undefined;
  const read = latest.cached_read_tokens;
  const write = latest.cache_write_tokens;
  if (
    knownNonnegative(read) &&
    knownNonnegative(write) &&
    knownNonnegative(latest.inclusive_input_tokens) &&
    read + write <= latest.inclusive_input_tokens
  )
    return read + write;
  if (knownNonnegative(read)) return read;
  return knownNonnegative(write) ? write : undefined;
}

/** Shape accepted by the shared CacheImpactConfirm. No hardcoded currency
 * rates; missing observed token evidence remains absent. Warm age is the
 * elapsed idle time since cache activity, not a vendor TTL guarantee. */
export function describeCacheImpact(
  data: CacheWarmthEvidence | null | undefined,
): CacheImpactState {
  const state = cacheWarmth(data);
  const cachedTokens = data?.context_stale === false ? cachedPrefixTokens(data) : undefined;
  return {
    state,
    ...(cachedTokens === undefined ? {} : { cachedTokens }),
    ...(state === "warm" && knownNonnegative(data?.idle_ms)
      ? { warmFor: formatIdleGap(data.idle_ms) }
      : {}),
  };
}

export function formatCacheImpactSummary(data: CacheWarmthEvidence | null | undefined): string {
  const cache = describeCacheImpact(data);
  const facts = [
    cache.cachedTokens !== undefined
      ? `${formatCompactTokens(cache.cachedTokens)} tokens cached`
      : "Cached tokens not reported",
    cache.warmFor
      ? `last used ${cache.warmFor} ago`
      : cache.state === "cold"
        ? "Cold cache"
        : "Warm age unknown",
  ];
  return facts.join(" · ");
}

export function requiresCacheImpactConfirm(
  changes: readonly CacheImpactChange[],
  data: CacheWarmthEvidence | null | undefined,
): boolean {
  return changes.length > 0 && cacheWarmth(data) !== "cold";
}
