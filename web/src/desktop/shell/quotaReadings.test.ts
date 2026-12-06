import { test } from "bun:test";
import assert from "node:assert/strict";
import { quotaReadings } from "../useDesktopShellChromeController";
import { applyUsageHostPlugins } from "../../usageHostMap";
import { testFirstPartyHostPlugins } from "../../testFirstPartyHostInventory.test";
import type { ProviderUsage } from "../../usageLimits";
applyUsageHostPlugins(testFirstPartyHostPlugins());

function card(usage: ProviderUsage) {
  return { id: "account-1", title: "Work", group: usage.provider, usage };
}
test("quota readings preserve actual account windows and vendor identity", () => {
  const usage: ProviderUsage = {
    provider: "openai",
    status: "available",
    source: "test",
    observed_at_ms: 1,
    rate_limits: {
      rateLimitsByLimitId: {
        account: {
          primary: {
            usedPercent: 6,
            windowDurationMins: 10080,
            resetsAt: Math.floor(Date.now() / 1000) + 3600,
          },
        },
      },
    },
  };
  const [reading] = quotaReadings([card(usage)]);
  assert.equal(reading?.id, "account-1");
  assert.match(reading?.accountName ?? "", /^OpenAI/);
  assert.equal(reading?.groups?.[0]?.windows[0]?.remaining, 94);
  assert.ok(reading?.groups?.[0]?.windows[0]?.resetIn);
});
test("metered balances are not invented percentages and unknown data remains absent", () => {
  const usage: ProviderUsage = {
    provider: "deepseek",
    status: "available",
    source: "test",
    observed_at_ms: 1,
    account: { balanceInfos: [{ currency: "USD", total_balance: "0" }] },
  };
  const [reading] = quotaReadings([card(usage)]);
  assert.equal(reading?.balance, "USD 0.000");
  assert.equal(reading?.groups, undefined);
  assert.deepEqual(quotaReadings([card({ ...usage, status: "unavailable" })]), []);
});
