import { readdirSync, readFileSync } from "node:fs";
import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { quotaView } from "../../plugins/claude-code/collector/usage.js";
import {
  acceptedScheduleTime,
  accountBrowserManageUrl,
  accountManageUrl,
  accountProviderLabel,
  providerBrowserManageUrl,
  providerManageUrl,
  accountProviderUsage,
  applyUsageHostPlugins,
  exhaustedAccountUsageLimits,
  nearestAvailableResetCredit,
  providerUsage,
  providerUsageErrorMessage,
  providerUsageRefreshLabel,
  providerUsageSlotContext,
  scheduledResetCountdown,
  subscriptionQuotaHint,
  topBarUsageLimits,
  usageCardProviders,
  usageLimits,
  usagePluginId,
  usageResetProvider,
  usageResetSchedule,
} from "./usageLimits.ts";
import { usageErrorAuth } from "./usageHostMap.ts";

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

test("native Claude quota renders account and model progress without inventing missing limits", () => {
  const usage = {
    provider: "anthropic",
    status: "available",
    source: "Anthropic",
    observed_at_ms: 1,
    ...quotaView({
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 25, resets_at: "2026-09-16T04:00:00Z" },
        seven_day: { utilization: 70, resets_at: null },
        seven_day_opus: { utilization: null, resets_at: null },
        model_scoped: [{
          display_name: "Sonnet",
          utilization: 10,
          resets_at: null,
        }],
      },
    }),
  };
  assertEquals(
    usageLimits(usage).map(({ label, remaining }) => ({ label, remaining })),
    [
      { label: "5h", remaining: 75 },
      { label: "Weekly", remaining: 30 },
      { label: "Sonnet · Weekly", remaining: 90 },
    ],
  );
  assertEquals(
    usageLimits(usage)[0].resetsAt,
    Date.parse("2026-09-16T04:00:00Z") / 1000,
  );
  assertEquals(topBarUsageLimits(usage).map((limit) => limit.label), [
    "5h",
    "Weekly",
  ]);
  assertEquals(
    usageLimits({
      ...usage,
      ...quotaView({
        rate_limits_available: true,
        rate_limits: {
          five_hour: null,
          seven_day: { utilization: null, resets_at: null },
        },
      }),
    }),
    [],
  );
});

test("exhausted account quota expires at reset and ignores model-only windows", () => {
  const reset = Date.parse("2026-09-19T06:10:00Z");
  const usage = {
    provider: "anthropic",
    status: "available",
    source: "Anthropic",
    observed_at_ms: reset - 60_000,
    ...quotaView({
      rate_limits_available: true,
      rate_limits: {
        five_hour: {
          utilization: 100,
          resets_at: new Date(reset).toISOString(),
        },
        seven_day: { utilization: 73, resets_at: null },
        model_scoped: [{
          display_name: "Sonnet",
          utilization: 100,
          resets_at: new Date(reset + 60_000).toISOString(),
        }],
      },
    }),
  };

  assertEquals(
    exhaustedAccountUsageLimits(usage, reset - 1).map((limit) => limit.label),
    ["5h"],
  );
  assertEquals(exhaustedAccountUsageLimits(usage, reset), []);
});

test("subscription choices show remaining quota without hiding exhaustion", () => {
  const reset = Date.parse("2026-09-19T06:10:00Z");
  const usage = (fiveHour: number) => ({
    provider: "anthropic",
    status: "available",
    source: "Anthropic",
    observed_at_ms: reset - 60_000,
    ...quotaView({
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: fiveHour, resets_at: new Date(reset).toISOString() },
        seven_day: { utilization: 46, resets_at: null },
      },
    }),
  });
  assertEquals(subscriptionQuotaHint(usage(92), reset - 1), "5h 8% left · Weekly 54% left");
  const exhausted = subscriptionQuotaHint(usage(100), reset - 1) ?? "";
  assertEquals(exhausted.startsWith("5h limit reached · resets "), true);
  // A passed reset is stale, not exhausted; unobserved accounts show nothing.
  assertEquals(subscriptionQuotaHint(usage(100), reset), "Weekly 54% left");
  assertEquals(subscriptionQuotaHint(undefined), undefined);
});

test("usage plugin ids map account providers onto agent plugins", () => {
  assertEquals(usagePluginId("openai"), "codex");
  assertEquals(usagePluginId("xai"), "grok");
  assertEquals(usagePluginId("anthropic"), "claude-code");
  assertEquals(usagePluginId("deepseek"), "claude-deepseek");
  assertEquals(usagePluginId("gemini"), "gemini");
  assertEquals(usagePluginId("future-b"), "future-b");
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
    applyUsageHostPlugins(FIRST_PARTY_HOSTS);
  }
  assertEquals(usagePluginId("xai"), "grok");
});

test("usage cards keep first-party product order and unknown cards stable", () => {
  // "gemini" is a retired Provider account: its historical card stays visible
  // and keeps its arrival order among the unknown cards.
  const snapshot = {
    refreshed_at_ms: 1,
    next_refresh_at_ms: 2,
    refresh_interval_ms: 1,
    providers: [
      "future-b",
      "deepseek",
      "openai",
      "anthropic",
      "gemini",
      "xai",
      "future-a",
    ].map((provider) => ({
      provider,
      status: "available",
      source: "test",
      observed_at_ms: 1,
    })),
  };

  assertEquals(
    usageCardProviders(snapshot).map((usage) => usage.provider),
    [
      "anthropic",
      "openai",
      "xai",
      "deepseek",
      "future-b",
      "gemini",
      "future-a",
    ],
  );
  assertEquals(
    snapshot.providers.map((usage) => usage.provider),
    [
      "future-b",
      "deepseek",
      "openai",
      "anthropic",
      "gemini",
      "xai",
      "future-a",
    ],
  );
});

test("account provider labels stay catalog-backed and pass unknown ids through", () => {
  assertEquals(accountProviderLabel("xai"), "xAI");
  assertEquals(accountProviderLabel("openai"), "OpenAI");
  assertEquals(accountProviderLabel("future-labs"), "future-labs");
});

test("account manage links are published only for known accounts", () => {
  assertEquals(
    accountManageUrl("anthropic"),
    "https://claude.ai/settings/usage",
  );
  // Grok usage/reset pages stay in the isolated Machine browser, never as an
  // un-isolated device-browser anchor.
  assertEquals(accountManageUrl("xai"), undefined);
  assertEquals(providerManageUrl("grok"), undefined);
  assertEquals(
    accountBrowserManageUrl("xai"),
    "https://grok.com/?_s=usage",
  );
  assertEquals(
    providerBrowserManageUrl("grok"),
    "https://grok.com/?_s=usage",
  );
  assertEquals(accountBrowserManageUrl("anthropic"), undefined);
  assertEquals(accountManageUrl("openai"), undefined);
  assertEquals(accountManageUrl("future-labs"), undefined);
  assertEquals(accountManageUrl("constructor"), undefined);
  assertEquals(providerManageUrl("__proto__"), undefined);
  assertEquals(accountBrowserManageUrl("constructor"), undefined);
  assertEquals(providerBrowserManageUrl("__proto__"), undefined);
});

test("datetime picker ignores iOS current-minute provisional values", () => {
  const now = new Date("2026-07-20T10:59:30").getTime();
  assertEquals(acceptedScheduleTime("2026-07-20T10:59", now), "");
  assertEquals(acceptedScheduleTime("2026-07-20T11:00", now), "");
  assertEquals(
    acceptedScheduleTime("2026-07-20T11:01", now),
    "2026-07-20T11:01",
  );
  assertEquals(acceptedScheduleTime("", now), "");
});

test("scheduled reset countdown stays concise", () => {
  const now = new Date("2026-07-20T18:50:00").getTime();
  assertEquals(
    scheduledResetCountdown(new Date("2026-07-20T19:20:00").getTime(), now),
    "Runs in 30m",
  );
  assertEquals(
    scheduledResetCountdown(new Date("2026-07-21T20:50:00").getTime(), now),
    "Runs in 1d 2h",
  );
  assertEquals(scheduledResetCountdown(now - 1, now), "Due now");
});

test("usage limits preserve provider buckets and sort by window", () => {
  const limits = usageLimits({
    provider: "openai",
    status: "available",
    source: "test",
    observed_at_ms: 1,
    rate_limits: {
      rateLimitsByLimitId: {
        general: {
          primary: { usedPercent: 44, windowDurationMins: 300, resetsAt: 10 },
          secondary: {
            usedPercent: 24,
            windowDurationMins: 10080,
            resetsAt: 20,
          },
        },
        spark: {
          limitName: "Spark",
          primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 30 },
        },
      },
    },
  });

  assertEquals(
    limits.map((limit) => ({
      label: limit.label,
      remaining: limit.remaining,
      resetsAt: limit.resetsAt,
    })),
    [
      { label: "5h", remaining: 56, resetsAt: 10 },
      { label: "Spark · 5h", remaining: 100, resetsAt: 30 },
      { label: "Weekly", remaining: 76, resetsAt: 20 },
    ],
  );
});

test("an unstarted window's zero reset is reported as no reset", () => {
  const limits = usageLimits({
    provider: "antigravity",
    status: "available",
    source: "test",
    observed_at_ms: 1,
    rate_limits: {
      rateLimitsByLimitId: {
        claude: {
          limitName: "Claude and GPT models",
          primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 0 },
        },
      },
    },
  });
  assertEquals(limits.map((limit) => limit.resetsAt), [undefined]);
});

test("Claude ACP rate-limit events become account limit rows", () => {
  assertEquals(
    usageLimits({
      provider: "anthropic",
      status: "available",
      source: "Claude Agent SDK via ACP",
      observed_at_ms: 1,
      rate_limits: {
        rateLimits: {
          status: "allowed",
          rateLimitType: "five_hour",
          utilization: 23.5,
          resetsAt: 100,
        },
      },
    }),
    [{
      id: "claude-five_hour",
      label: "5h",
      remaining: 77,
      resetsAt: 100,
      windowMinutes: 300,
    }],
  );
});

test("Grok billing becomes the shared subscription credit window", () => {
  assertEquals(
    usageLimits({
      provider: "xai",
      status: "available",
      source: "Grok Build ACP _x.ai/billing",
      observed_at_ms: 1,
      rate_limits: {
        config: {
          creditUsagePercent: 37.5,
          currentPeriod: {
            type: "USAGE_PERIOD_TYPE_WEEKLY",
            end: "2026-08-17T00:00:00Z",
          },
        },
      },
    }),
    [{
      id: "xai-included-credits",
      label: "Weekly",
      remaining: 63,
      resetsAt: Date.parse("2026-08-17T00:00:00Z") / 1000,
      windowMinutes: 10080,
    }],
  );
});

test("Grok unified billing treats an omitted zero percent as unused", () => {
  assertEquals(
    usageLimits({
      provider: "xai",
      status: "available",
      source: "Grok Build ACP + xAI account APIs",
      observed_at_ms: 1,
      rate_limits: {
        config: {
          currentPeriod: {
            type: "USAGE_PERIOD_TYPE_WEEKLY",
            start: "2026-08-08T00:00:00Z",
            end: "2026-08-15T00:00:00Z",
          },
          isUnifiedBillingUser: true,
        },
      },
    }),
    [{
      id: "xai-included-credits",
      label: "Weekly",
      remaining: 100,
      resetsAt: Date.parse("2026-08-15T00:00:00Z") / 1000,
      windowMinutes: 10080,
    }],
  );
});

test("legacy Grok billing auth JSON becomes an actionable sign-in message", () => {
  const usage = {
    provider: "xai",
    status: "unavailable",
    source: "Grok Build ACP _x.ai/billing",
    observed_at_ms: 1,
    error:
      '_x.ai/billing: {"code":-32000,"message":"Authentication required","data":"Authentication required to fetch billing data"}',
  };
  const message = providerUsageErrorMessage(usage, "Waiting for usage data.");
  assertEquals(message, usageErrorAuth("xai"));
  assertEquals(message.includes("{"), false);
});

test("legacy Grok transient RPC errors use generic safe copy", () => {
  const message = providerUsageErrorMessage({
    provider: "xai",
    status: "unavailable",
    source: "Grok Build ACP _x.ai/billing",
    observed_at_ms: 1,
    error:
      '_x.ai/billing: {"code":-32001,"message":"Billing is temporarily unavailable"}',
  }, "Waiting for usage data.");
  assertEquals(
    message,
    "xAI usage is temporarily unavailable. Cowboy will retry automatically.",
  );
  assertEquals(message.includes("{"), false);
});

test("legacy OpenAI RPC errors never leak through the usage UI", () => {
  const usage = {
    provider: "openai",
    status: "unavailable",
    source: "OpenAI Codex app-server",
    observed_at_ms: 1,
    error:
      'account/rateLimits/read: {"code":-32603,"message":"GET /wham/usage failed: 503 Service Unavailable"}',
  };
  const message = providerUsageErrorMessage(usage, "Waiting for usage data.");
  assertEquals(
    message,
    "OpenAI usage is temporarily unavailable. Cowboy will retry automatically.",
  );
  assertEquals(message.includes("{"), false);
});

test("usage slot context is host-owned presentation for plugin UI", () => {
  const usage = {
    provider: "xai",
    status: "available",
    source: "Grok Build ACP _x.ai/billing",
    observed_at_ms: 1,
    rate_limits: {
      config: {
        creditUsagePercent: 37.5,
        currentPeriod: {
          type: "USAGE_PERIOD_TYPE_WEEKLY",
          end: "2026-08-17T00:00:00Z",
        },
      },
    },
    refresh: {
      last_attempt_at_ms: 2,
      manual_refresh_after_ms: 32_000,
      next_auto_refresh_at_ms: 62_000,
      stale: true,
      failures: 3,
    },
  };
  const context = providerUsageSlotContext(usage, {
    showTitle: false,
    resetsLabel: (resetsAt) =>
      resetsAt === undefined ? undefined : `resets:${String(resetsAt)}`,
    emptyMessage: "none",
  });
  assertEquals(context.kind, "provider.usage");
  assertEquals(context.provider, "xai");
  assertEquals(context.title, "xAI");
  assertEquals(context.showTitle, false);
  assertEquals(context.refreshLabel, "Cached · retrying automatically");
  assertEquals(context.limits.length, 1);
  assertEquals(context.limits[0]?.remaining, 63);
  assertEquals(
    context.limits[0]?.resetsLabel,
    `resets:${String(Date.parse("2026-08-17T00:00:00Z") / 1000)}`,
  );
});

test("stale provider metadata is labelled only after the quick retries fail", () => {
  const stale = (failures: number) =>
    providerUsageRefreshLabel({
      provider: "openai",
      status: "available",
      source: "test",
      observed_at_ms: 1,
      refresh: {
        last_attempt_at_ms: 2,
        manual_refresh_after_ms: 32_000,
        next_auto_refresh_at_ms: 62_000,
        stale: true,
        failures,
      },
    });
  assertEquals(stale(1), undefined);
  assertEquals(stale(2), undefined);
  assertEquals(stale(3), "Cached · retrying automatically");
});

test("desktop summary excludes model buckets and keeps provider account order", () => {
  const usage = {
    provider: "openai",
    status: "available",
    source: "test",
    observed_at_ms: 1,
    rate_limits: {
      rateLimitsByLimitId: {
        spark: {
          limitName: "GPT-5.3-Codex-Spark",
          primary: { usedPercent: 1, windowDurationMins: 300 },
          secondary: { usedPercent: 2, windowDurationMins: 10080 },
        },
        general: {
          primary: { usedPercent: 44, windowDurationMins: 300 },
          secondary: { usedPercent: 24, windowDurationMins: 10080 },
        },
      },
    },
  };
  assertEquals(
    topBarUsageLimits(usage).map((limit) => [limit.label, limit.remaining]),
    [["5h", 56], ["Weekly", 76]],
  );
});

test("desktop summary tolerates a missing Codex 5h bucket", () => {
  const usage = {
    provider: "openai",
    status: "available",
    source: "test",
    observed_at_ms: 1,
    rate_limits: {
      rateLimits: {
        secondary: { usedPercent: 24, windowDurationMins: 10080 },
      },
    },
  };
  assertEquals(topBarUsageLimits(usage).map((limit) => limit.label), [
    "Weekly",
  ]);
});

test("Provider-declared account identities resolve to usage cards", () => {
  const snapshot = {
    refreshed_at_ms: 1,
    next_refresh_at_ms: 2,
    refresh_interval_ms: 1,
    providers: [
      {
        provider: "openai",
        status: "available",
        source: "test",
        observed_at_ms: 1,
      },
      {
        provider: "anthropic",
        status: "available",
        source: "test",
        observed_at_ms: 1,
      },
      {
        provider: "deepseek",
        status: "available",
        source: "test",
        observed_at_ms: 1,
      },
      {
        provider: "gemini",
        status: "available",
        source: "test",
        observed_at_ms: 1,
      },
      {
        provider: "xai",
        status: "available",
        source: "test",
        observed_at_ms: 1,
      },
    ],
  };
  assertEquals(accountProviderUsage(snapshot, "openai")?.provider, "openai");
  assertEquals(
    accountProviderUsage(snapshot, "anthropic")?.provider,
    "anthropic",
  );
  assertEquals(
    accountProviderUsage(snapshot, "deepseek")?.provider,
    "deepseek",
  );
  assertEquals(accountProviderUsage(snapshot, "gemini")?.provider, "gemini");
  assertEquals(accountProviderUsage(snapshot, "xai")?.provider, "xai");
  assertEquals(providerUsage(snapshot, "catalog-unavailable"), undefined);
});

test("only the earliest-expiring available reset is actionable", () => {
  const usage = {
    provider: "codex",
    status: "available",
    source: "test",
    observed_at_ms: 1,
    rate_limits: {
      rateLimitResetCredits: {
        credits: [
          { id: "later", status: "available", expiresAt: 300 },
          { id: "redeemed", status: "redeemed", expiresAt: 50 },
          { id: "nearest", status: "available", expiresAt: 100 },
        ],
      },
    },
  };
  assertEquals(nearestAvailableResetCredit(usage)?.id, "nearest");
});

test("xAI reset actions use their own provider schedule", () => {
  const usage = {
    provider: "xai",
    status: "available",
    source: "test",
    observed_at_ms: 1,
  };
  const snapshot = {
    refreshed_at_ms: 1,
    next_refresh_at_ms: 2,
    refresh_interval_ms: 1,
    providers: [usage],
    reset_schedules: {
      codex: { fire_at_ms: 100 },
      xai: { fire_at_ms: 200 },
    },
  };
  assertEquals(usageResetProvider(usage), "xai");
  assertEquals(usageResetSchedule(snapshot, usage)?.fire_at_ms, 200);
});

test("the nearest reset grant follows the collector's canonical choice and order", () => {
  const usage = (root: Record<string, unknown>) => ({
    provider: "openai", status: "available", source: "", observed_at_ms: 1,
    rate_limits: { rateLimitResetCredits: root },
  });
  const credits = [
    { id: "b", status: "available", expiresAt: 10, grantedAt: 2 },
    { id: "a", status: "available", expiresAt: 10, grantedAt: 2 },
    { id: "c", status: "available", expiresAt: 10, grantedAt: 1 },
  ];
  assertEquals(nearestAvailableResetCredit(usage({ credits }))?.id, "c");
  assertEquals(nearestAvailableResetCredit(usage({ credits, nearestCreditId: "a" }))?.id, "a");
  // A canonical ID that is not an available credit is ignored.
  assertEquals(nearestAvailableResetCredit(usage({ credits, nearestCreditId: "x" }))?.id, "c");
});

test("the nearest grant's ID tie-break is locale-independent", () => {
  const credits = [
    { id: "b", status: "available", expiresAt: 1 },
    { id: "B", status: "available", expiresAt: 1 },
  ];
  // Code-unit order: "B" (0x42) before "b" (0x62), whatever the locale.
  assertEquals(
    nearestAvailableResetCredit({
      provider: "openai", status: "available", source: "", observed_at_ms: 1,
      rate_limits: { rateLimitResetCredits: { credits } },
    })?.id,
    "B",
  );
});
