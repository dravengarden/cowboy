import {
  formatCompactTokens,
  formatIdleGap,
  type SessionCacheMetricsResponse,
} from "../../cacheMetricsApi";
import { pendingSources, type SessionContext } from "../../sessionContext";
import { describeCacheImpact, type CacheWarmthEvidence } from "../cacheImpactPolicy";

/** Count both the persisted links and the sessions staged for the next turn.
 * A source already read by this conversation is only counted once. */
export function runConfigLinkedCount(context: SessionContext | undefined): number | undefined {
  if (!context) return undefined;
  return new Set([...(context.links ?? []).map((link) => link.id), ...pendingSources(context)])
    .size;
}

/** Concise header facts from the same observation used by the cache-impact
 * confirmation. A configured renewal window is not a vendor TTL; never
 * invent a remaining warm time or dollar estimate if telemetry lacks it. */
export function runConfigCacheSummary(
  data:
    | (CacheWarmthEvidence &
        Pick<SessionCacheMetricsResponse, "strategy"> &
        Partial<Pick<SessionCacheMetricsResponse, "capabilities">>)
    | null,
  elapsedMs = 0,
  liveActiveTurn = false,
  rewriteCost?: string,
): string | undefined {
  if (!data) return undefined;
  const live = data.active_turn === true || liveActiveTurn;
  const idleMs =
    typeof data.idle_ms === "number" && !live
      ? data.idle_ms + Math.max(0, elapsedMs)
      : data.idle_ms;
  const cache = describeCacheImpact({
    ...data,
    ...(idleMs === undefined ? {} : { idle_ms: idleMs }),
    active_turn: live,
  });
  const tokens =
    cache.cachedTokens !== undefined
      ? `${formatCompactTokens(cache.cachedTokens)} cached`
      : "Cache tokens not reported";
  const { rollover, gateway_keepalive: keepalive } = data.strategy;
  const remaining =
    rollover.idle_minutes !== null && typeof idleMs === "number"
      ? rollover.idle_minutes * 60_000 - idleMs
      : 0;
  const timing =
    live && cache.state === "warm"
      ? "Active turn"
      : cache.state === "warm" && cache.warmFor
        ? rollover.supported &&
          rollover.enabled &&
          rollover.policy_restricted !== true &&
          data.capabilities?.policy_restricted !== true &&
          !rollover.due &&
          keepalive.enabled === false &&
          remaining > 0 &&
          (data.context_used ?? 0) >= (rollover.min_context_tokens ?? 0)
          ? `warm · ${formatIdleGap(remaining)} to renewal`
          : `last used ${cache.warmFor} ago`
        : cache.state === "cold"
          ? "Cold cache"
          : "Warm age unknown";
  return [tokens, timing, rewriteCost ? `re-write ${rewriteCost}` : undefined]
    .filter(Boolean)
    .join(" · ");
}
