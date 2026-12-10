import { readdirSync, readFileSync } from "node:fs";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import {
  applyUsageHostPlugins,
  usageActivityAgentIds,
  usageActivityAgentLabel,
  usageActivityAgents,
  usageActivityModelIds,
  usageActivityModelLabel,
  usageActivityModels,
  usageAccountId,
  usageAvailableStatus,
  usageCacheIntervalLabel,
  usageCacheIntervalMs,
  usageCacheMinHitLabel,
  usageCacheMinHitTokens,
  usageCacheOptionName,
  usageCardOrder,
  usageEmptyMessage,
  usageErrorAuth,
  usageErrorConfig,
  usageErrorFetch,
  usageErrorKind,
  usageLimitLabel,
  usageLimitParser,
  usageLimitRowId,
  usageOmitEmptyLimits,
  usagePluginId,
  usageProductLabel,
  usageResetId,
  usageTopBarWindowMinutes,
  usageWidgetBalanceLabel,
  usageWidgetKind,
  usageWidgetShape,
  usageWidgetSpendLabel,
  usageWidgetWindow,
} from "./usageHostMap.ts";

function firstPartyHosts(): Array<{ id: string } & Record<string, unknown>> {
  const root = new URL("../../plugins/", import.meta.url);
  return [...readdirSync(root, { withFileTypes: true })]
    .filter((entry) => entry.isDirectory())
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      try {
        const host = JSON.parse(
          readFileSync(new URL(`${entry.name}/host.json`, root), "utf8"),
        ) as Record<string, unknown>;
        return [{ id: entry.name, ...host }];
      } catch (reason) {
        if ((reason as { code?: string }).code === "ENOENT") return [];
        throw reason;
      }
    });
}

const FIRST_PARTY_HOSTS = firstPartyHosts();
applyUsageHostPlugins(FIRST_PARTY_HOSTS);

function restoreFirstPartyHosts(): void {
  applyUsageHostPlugins(FIRST_PARTY_HOSTS);
}

test("usage maps have no source-compiled first-party inventory", () => {
  const source = readFileSync(new URL("./usageHostMap.ts", import.meta.url), "utf8");
  assertEquals(source.includes("bundledHostPlugins"), false);
  assertEquals(source.includes("FALLBACK_USAGE_PLUGIN_IDS"), false);
  assertEquals(source.includes('provider = "deepseek"'), false);
  assert(FIRST_PARTY_HOSTS.length > 0);
});

test("usage plugin ids map account providers onto agent plugins", () => {
  assertEquals(usagePluginId("openai"), "codex");
  assertEquals(usagePluginId("xai"), "grok");
  assertEquals(usagePluginId("anthropic"), "claude-code");
  assertEquals(usagePluginId("deepseek"), "claude-deepseek");
  assertEquals(usagePluginId("future-account"), "future-account");
  assertEquals(usagePluginId("future-b"), "future-b");
  assertEquals(usageAccountId("codex"), "openai");
  assertEquals(usageAccountId("grok"), "xai");
  assertEquals(usageAccountId("claude-code"), "anthropic");
  assertEquals(usageAccountId("claude-deepseek"), "deepseek");
  assertEquals(usageAccountId("antigravity"), "antigravity");
  assertEquals(usageAccountId("future-plugin"), undefined);
});

test("activated host inventory replaces usage account mapping", () => {
  try {
    applyUsageHostPlugins([
      { id: "custom-grok", usage: { account: "xai" } },
      { id: "password", slots: ["login.method"] },
    ]);
    assertEquals(usagePluginId("xai"), "custom-grok");
    assertEquals(usagePluginId("openai"), "openai");
  } finally {
    restoreFirstPartyHosts();
  }
  assertEquals(usagePluginId("xai"), "grok");
});

test("host usage specs overlay reset ids and product labels", () => {
  try {
    applyUsageHostPlugins([
      {
        id: "grok",
        usage: {
          account: "xai",
          collector: "xai-billing",
          reset: "xai",
          product: "Grok Build",
        },
      },
    ]);
    assertEquals(usagePluginId("xai"), "grok");
    assertEquals(usageResetId("xai"), "xai");
    assertEquals(usageResetId("openai"), undefined);
    assertEquals(usageProductLabel("xai"), "Grok Build");
    assertEquals(usageProductLabel("openai"), "openai");
  } finally {
    restoreFirstPartyHosts();
  }
  assertEquals(usageProductLabel("xai"), "xAI");
});

test("host usage specs overlay parser, order, errors, and top-bar windows", () => {
  try {
    applyUsageHostPlugins([
      {
        id: "custom-codex",
        usage: {
          account: "openai",
          parser: "generic-buckets",
          error: "openai-auth",
          order: 9,
          top_bar_windows: [60],
          widget: "openai-weekly",
          empty: "Custom empty",
          product: "Custom OpenAI",
          available_status: "PLAN",
          omit_empty_limits: true,
          widget_shape: "percent",
          widget_window: 1440,
          error_auth: "Custom OpenAI auth",
          error_config: "Custom OpenAI config",
          error_fetch: "Custom OpenAI fetch",
        },
      },
    ]);
    assertEquals(usageLimitParser("openai"), "generic-buckets");
    assertEquals(usageErrorKind("openai"), "openai-auth");
    assertEquals(usageCardOrder("openai"), 9);
    assertEquals(usageTopBarWindowMinutes("openai"), [60]);
    assertEquals(usageWidgetKind("openai"), "openai-weekly");
    assertEquals(usageEmptyMessage("openai"), "Custom empty");
    assertEquals(usageAvailableStatus("openai"), "PLAN");
    assertEquals(usageOmitEmptyLimits("openai"), true);
    assertEquals(usageWidgetShape("openai"), "percent");
    assertEquals(usageWidgetWindow("openai"), 1440);
    assertEquals(usageErrorAuth("openai"), "Custom OpenAI auth");
    assertEquals(usageErrorConfig("openai"), "Custom OpenAI config");
    assertEquals(usageErrorFetch("openai"), "Custom OpenAI fetch");
    assertEquals(usageLimitParser("xai"), "generic-buckets");
    assertEquals(usageCardOrder("xai"), Number.MAX_SAFE_INTEGER);
    assertEquals(usageTopBarWindowMinutes("xai"), undefined);
  } finally {
    restoreFirstPartyHosts();
  }
  assertEquals(usageLimitParser("xai"), "generic-buckets");
  assertEquals(usageLimitParser("anthropic"), "generic-buckets");
  assertEquals(usageLimitParser("future-account"), "generic-buckets");
  assertEquals(usageErrorKind("openai"), "raw");
  assertEquals(usageErrorKind("xai"), "raw");
  assertEquals(usageErrorKind("future-account"), "raw");
  assertEquals(usageCardOrder("anthropic"), 0);
  assertEquals(usageCardOrder("openai"), 1);
  assertEquals(usageCardOrder("xai"), 2);
  assertEquals(usageTopBarWindowMinutes("anthropic"), [300, 10080]);
  assertEquals(usageTopBarWindowMinutes("openai"), [300, 10080]);
  assertEquals(usageWidgetKind("openai"), "openai-weekly");
  assertEquals(usageWidgetKind("anthropic"), "anthropic-weekly");
  assertEquals(usageWidgetKind("xai"), "xai-included");
  assertEquals(usageWidgetKind("deepseek"), "deepseek-balance");
  assertEquals(usageWidgetKind("future-account"), "none");
  assertEquals(usageEmptyMessage("anthropic"), "Plan usage is unavailable. Refresh to try again.");
  assertEquals(usageEmptyMessage("future-account"), undefined);
  assertEquals(usageEmptyMessage("openai"), undefined);
  assertEquals(usageAvailableStatus("deepseek"), "API");
  assertEquals(usageAvailableStatus("openai"), undefined);
  assertEquals(usageOmitEmptyLimits("deepseek"), true);
  assertEquals(usageOmitEmptyLimits("openai"), false);
  assertEquals(usageWidgetShape("openai"), "percent");
  assertEquals(usageWidgetShape("anthropic"), "percent");
  assertEquals(usageWidgetShape("xai"), "percent");
  assertEquals(usageWidgetShape("deepseek"), "balance");
  assertEquals(usageWidgetShape("future-account"), "none");
  assertEquals(usageWidgetWindow("openai"), 10080);
  assertEquals(usageWidgetWindow("anthropic"), 10080);
  assertEquals(usageWidgetWindow("xai"), undefined);
  assertEquals(
    usageErrorAuth("openai"),
    "OpenAI usage authorization expired. Sign in to Codex again.",
  );
  assertEquals(usageErrorAuth("xai"), "Sign in to Grok Build in Machines, then refresh xAI usage.");
  assertEquals(usageErrorAuth("future-account"), undefined);
  assertEquals(usageErrorConfig("xai"), "Grok Build usage is not configured on this Machine.");
  assertEquals(usageErrorFetch("xai"), "Grok Build could not fetch xAI usage.");
  assertEquals(usageLimitRowId("anthropic", "five_hour"), "claude-five_hour");
  assertEquals(usageLimitLabel("anthropic", "five_hour"), {
    label: "5h",
    windowMinutes: 300,
  });
  assertEquals(usageLimitLabel("anthropic", "unknown"), {
    label: "Plan usage",
  });
  assertEquals(usageWidgetBalanceLabel("deepseek"), "Balance");
  assertEquals(usageWidgetSpendLabel("deepseek"), "24h spend");
  assertEquals(usageWidgetBalanceLabel("openai"), "Balance");
  assertEquals(usageActivityAgentIds(), [
    "codex",
    "claude",
    "deepseek-harness",
    "matrix-pi-deepseek",
  ]);
  assertEquals(usageActivityAgentLabel("claude"), "Claude Code");
  assertEquals(usageActivityAgents("future-account"), []);
  assertEquals(usageActivityModelIds(), ["flash", "pro"]);
  assertEquals(usageActivityModelLabel("flash"), "Flash");
  assertEquals(usageActivityModels("future-account"), []);
  assertEquals(usageCacheMinHitTokens(), 64_000);
  assertEquals(usageCacheMinHitLabel(), "64K");
  assertEquals(usageCacheIntervalMs(), 19_800_000);
  assertEquals(usageCacheIntervalLabel(), "5h30m");
  assertEquals(usageCacheOptionName(), "Cache protection");
  assertEquals(usageCacheMinHitTokens("future-account"), 0);
  assertEquals(usageCacheOptionName("future-account"), "");
});

test("host usage specs overlay cache-protection thresholds", () => {
  try {
    applyUsageHostPlugins([
      {
        id: "claude-deepseek",
        usage: {
          account: "deepseek",
          cache_protection: {
            min_hit_tokens: 32_000,
            min_hit_label: "32K",
            interval_ms: 3_600_000,
            interval_label: "1h",
            option_name: "Prompt cache",
            option_description: "Custom cache protection copy.",
            option_on: "On",
            option_off: "Off",
          },
        },
      },
    ]);
    assertEquals(usageCacheMinHitTokens(), 32_000);
    assertEquals(usageCacheMinHitLabel(), "32K");
    assertEquals(usageCacheIntervalMs(), 3_600_000);
    assertEquals(usageCacheIntervalLabel(), "1h");
    assertEquals(usageCacheOptionName(), "Prompt cache");
  } finally {
    restoreFirstPartyHosts();
  }
  assertEquals(usageCacheMinHitTokens(), 64_000);
  assertEquals(usageCacheIntervalLabel(), "5h30m");
});

test("host usage specs overlay activity model families", () => {
  try {
    applyUsageHostPlugins([
      {
        id: "claude-deepseek",
        usage: {
          account: "deepseek",
          activity_models: [{ id: "flash", label: "Lite" }],
        },
      },
    ]);
    assertEquals(usageActivityModelIds(), ["flash"]);
    assertEquals(usageActivityModelLabel("flash"), "Lite");
    assertEquals(usageActivityModelLabel("pro"), "pro");
  } finally {
    restoreFirstPartyHosts();
  }
  assertEquals(usageActivityModelIds(), ["flash", "pro"]);
  assertEquals(usageActivityModelLabel("pro"), "Pro");
});

test("reset ids index the plugin-keyed schedule map", () => {
  const schedules: Record<string, { fire_at_ms: number }> = {
    codex: { fire_at_ms: 100 },
    xai: { fire_at_ms: 200 },
  };
  assertEquals(schedules[usageResetId("openai") ?? ""]?.fire_at_ms, 100);
  assertEquals(schedules[usageResetId("xai") ?? ""]?.fire_at_ms, 200);
  assertEquals(schedules[usageResetId("future-account") ?? ""], undefined);
});
