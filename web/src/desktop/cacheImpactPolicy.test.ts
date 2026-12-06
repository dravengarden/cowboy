import { test } from "bun:test";
import { strict as assert } from "node:assert";
import {
  COLD_RESUME_ADVISORY_MIN_CONTEXT_TOKENS as MIN,
  COLD_RESUME_ADVISORY_MIN_IDLE_MS as IDLE,
} from "../cacheMetricsApi";
import {
  cacheBreakingChanges,
  cacheWarmth,
  classifyCacheImpact,
  describeCacheImpact,
  formatCacheImpactSummary,
  requiresCacheImpactConfirm,
} from "./cacheImpactPolicy";

test("only explicit manifest preservation exempts an option; unknown values fail conservatively", () => {
  const manifest = {
    configuration: {
      options: [
        { id: "live_ui", cache_impact: "preserves_cache" },
        { id: "model", cache_impact: "breaks_cache" },
        { id: "memory", cache_impact: "unknown" },
        { id: "tools" },
      ],
    },
  };
  assert.equal(classifyCacheImpact("live_ui", manifest), "preserves_cache");
  for (const id of ["model", "memory", "tools", "unlisted"])
    assert.equal(classifyCacheImpact(id, manifest), "breaks_cache");
  assert.equal(classifyCacheImpact("model"), "breaks_cache");
  const change = {
    optionId: "model",
    label: "Model",
    from: "a",
    to: "b",
    reason: "Provider prefix changes",
  };
  assert.deepEqual(
    cacheBreakingChanges(
      [change, { ...change, optionId: "live_ui" }, { ...change, to: "a" }],
      manifest,
    ),
    [{ label: "Model", from: "a", to: "b", reason: "Provider prefix changes" }],
  );
  assert.deepEqual(cacheBreakingChanges([change], manifest, "new"), []);
});

test("warm-cache threshold boundaries and uncertain evidence", () => {
  const warm = { context_used: MIN, idle_ms: IDLE - 1, context_stale: false };
  assert.equal(cacheWarmth(warm), "warm");
  assert.equal(cacheWarmth({ ...warm, context_used: MIN - 1 }), "cold");
  assert.equal(cacheWarmth({ ...warm, idle_ms: IDLE }), "cold");
  assert.equal(cacheWarmth({ ...warm, active_turn: true, idle_ms: IDLE }), "warm");
  for (const data of [
    null,
    {},
    { ...warm, context_stale: true },
    { ...warm, idle_ms: NaN },
    { ...warm, context_used: Infinity },
    { ...warm, idle_ms: -1 },
  ]) {
    assert.equal(cacheWarmth(data), "unknown");
  }
  const changes = [{ label: "Model", from: "a", to: "b", reason: "Changes model" }];
  assert.equal(requiresCacheImpactConfirm(changes, warm), true);
  assert.equal(requiresCacheImpactConfirm(changes, null), true);
  assert.equal(requiresCacheImpactConfirm(changes, { ...warm, idle_ms: IDLE }), false);
  assert.equal(requiresCacheImpactConfirm([], warm), false);
});

test("cache facts do not fabricate measured tokens or prices", () => {
  const data = {
    context_used: MIN,
    idle_ms: 6 * 60_000,
    context_stale: false,
    cachedTokens: 35000,
  };
  assert.deepEqual(describeCacheImpact(data), {
    state: "warm",
    cachedTokens: 35000,
    warmFor: "6m",
  });
  assert.equal(formatCacheImpactSummary(data), "35k tokens cached · last used 6m ago");
  assert.deepEqual(describeCacheImpact({ context_used: MIN }), { state: "unknown" });
  assert.equal(formatCacheImpactSummary(null), "Cached tokens not reported · Warm age unknown");
});
