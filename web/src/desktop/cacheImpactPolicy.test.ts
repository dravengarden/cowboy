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
  currentModelOptionValue,
  describeCacheImpact,
  formatCacheImpactSummary,
  matchesCacheOptionSelector,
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

test("dynamic Service cache-impact policy supports provider, option, model glob, and breaking overrides", () => {
  const policy = {
    preserving_options: ["claude-code:effort", "codex:reasoning_effort@gpt-6*"],
    breaking_options: ["codex:reasoning_effort@gpt-6-legacy*"],
  };

  assert.equal(
    classifyCacheImpact("effort", null, { provider: "claude-code", model: "claude-opus-5-5", policy }),
    "preserves_cache",
  );
  assert.equal(
    classifyCacheImpact("effort", null, { provider: "claude-code", policy }),
    "preserves_cache",
  );
  assert.equal(
    classifyCacheImpact("model", null, { provider: "claude-code", model: "claude-opus-5-5", policy }),
    "breaks_cache",
  );
  assert.equal(
    classifyCacheImpact("reasoning_effort", null, { provider: "codex", model: "gpt-6.2-sol", policy }),
    "preserves_cache",
  );
  assert.equal(
    classifyCacheImpact("reasoning_effort", null, { provider: "codex", model: "gpt-5.2", policy }),
    "breaks_cache",
  );
  // Model-scoped selector fails closed when the session's current model is unknown.
  assert.equal(
    classifyCacheImpact("reasoning_effort", null, { provider: "codex", policy }),
    "breaks_cache",
  );
  // Explicit breaking_options beat both preserving_options and manifest cache_impact.
  assert.equal(
    classifyCacheImpact("reasoning_effort", null, {
      provider: "codex",
      model: "gpt-6-legacy-1",
      policy,
    }),
    "breaks_cache",
  );
  assert.equal(
    classifyCacheImpact(
      "live_ui",
      { configuration: { options: [{ id: "live_ui", cache_impact: "preserves_cache" }] } },
      {
        provider: "claude-code",
        policy: { preserving_options: [], breaking_options: ["*:live_ui"] },
      },
    ),
    "breaks_cache",
  );
  // Antigravity thought_level remains fail-closed breaks_cache.
  assert.equal(
    classifyCacheImpact("thought_level", null, {
      provider: "antigravity",
      model: "gemini-4-neon",
      policy,
    }),
    "breaks_cache",
  );

  // Wildcard matching edge cases.
  assert.equal(matchesCacheOptionSelector("codex:reasoning_effort@a*a", "codex", "reasoning_effort", "a"), false);
  assert.equal(matchesCacheOptionSelector("codex:reasoning_effort@a*a", "codex", "reasoning_effort", "aa"), true);
  assert.equal(
    matchesCacheOptionSelector("claude-code:effort@claude-*-5-5*", "claude-code", "effort", "claude-opus-5-5[1m]"),
    true,
  );
  assert.equal(matchesCacheOptionSelector("bad-selector", "codex", "reasoning_effort", "gpt-6.2-sol"), false);

  assert.equal(
    currentModelOptionValue([
      { id: "effort", name: "Effort", currentValue: "high", options: [] },
      { id: "model", category: "model", name: "Model", currentValue: "gpt-6.2-sol", options: [] },
    ]),
    "gpt-6.2-sol",
  );
});
