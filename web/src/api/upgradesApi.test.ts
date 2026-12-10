import { test } from "bun:test";
import assert from "node:assert/strict";
import { fetchUpgradeOverview } from "./upgradesApi";
import { upgradeOverviewFixture } from "../upgrades/upgradeFixture";

test("upgrade overview accepts review extension plugin rows", async () => {
  const fixture = upgradeOverviewFixture();
  fixture.machines[0]!.plugins[0]!.plugin_kind = "review_extension";
  fixture.catalog_plugins[0]!.plugin_kind = "review_extension";
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json(fixture);
    assert.equal((await fetchUpgradeOverview()).status, "ready");
  } finally {
    globalThis.fetch = original;
  }
});
