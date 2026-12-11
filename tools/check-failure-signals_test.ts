import { registryRulesChanged } from "./failure-signals-diff.ts";
import { productHttpProblems } from "./failure-signals-scan.ts";
import { test } from "bun:test";
import { assert, assertEquals, assertThrows } from "./test-assert.ts";
import {
  compareBaseline,
  discardInventory,
  lowerBaseline,
  signalInventory,
} from "./failure-signals-scan.ts";
import { parseRegistry } from "./signal-registry.ts";
const registry = parseRegistry(`
schema = 1
ui_domains = ["network", "signals"]
[projection]
reason = "error.type"
[codes."network.failed"]
level = "warning"
channel = "ui"
owner = "web/src/api"
disposition = "fix"
description = "Network failed"
fingerprint = ["kind"]
fields = { kind = "string" }
[codes."signals.unknown_code"]
level = "warning"
channel = "shared"
owner = "src/logs"
disposition = "fix"
description = "Unknown code"
fingerprint = []
fields = { submitted_code = "string" }
`);

test("syntactic ratchet ignores comments, strings, tests, used Options, and actual causes", () => {
  const rust = `
fn main() {
    f().ok();
    let value = f().ok();
    match f() { Err(_) => (), Ok(v) => use_value(v) }
    match f() { Err(error) => { tracing::warn!("discarded"); }, Ok(v) => use_value(v) }
    match f() { Err(error) => tracing::warn!(%error), Ok(v) => use_value(v) }
    match f() { Err(error) => tracing::warn!("{error}"), Ok(v) => use_value(v) }
    f().map_err(|_| MyError)?;
    // f().ok();
}
#[cfg(test)]
mod tests { fn fixture() { f().ok(); } }
`;
  assertEquals(discardInventory("src/main.rs", rust), {
    ok_statement: 1,
    empty_err_arm: 1,
    map_err_ignore: 1,
    error_arm_without_cause: 1,
  });
  assertEquals(
    discardInventory(
      "web/src/main.ts",
      `
try { run(); } catch { /* ignored */ }
try { run(); } catch (err) { throw err; }
run().catch(() => undefined);
run().catch(() => { /* no handling */ });
run().catch((err) => log(err));
`,
    ),
    { empty_catch: 1, empty_promise_catch: 2 },
  );
});
test("new debt fails and moves only carry existing area allowance", () => {
  const prior = { "src/a.rs": { ok_statement: 2 } };
  assert(compareBaseline({ "src/a.rs": { ok_statement: 3 } }, prior).length === 1);
  assert(compareBaseline({ "src/b.rs": { ok_statement: 1 } }, prior).length === 1);
  assertEquals(lowerBaseline({ "src/b.rs": { ok_statement: 2 } }, prior), {
    "src/b.rs": { ok_statement: 2 },
  });
  assertThrows(() => lowerBaseline({ "src/b.rs": { ok_statement: 3 } }, prior));
  assertThrows(() => lowerBaseline({ "components/store/src/a.rs": { ok_statement: 1 } }, prior));
});
test("unknown literal is refused, registered literal and generated identifier are recognized", () => {
  const good = signalInventory(
    "web/src/main.ts",
    'recordUiAnomaly("network","network.failed","failed");',
    registry,
  );
  assertEquals(good.problems, []);
  assert(good.emits["network.failed"] === 1);
  const bad = signalInventory(
    "web/src/main.ts",
    'recordUiAnomaly("network","network.missing","failed");',
    registry,
  );
  assertEquals(bad.problems, ["undeclared signal literal network.missing"]);
  const rust = signalInventory(
    "src/main.rs",
    'tracing::warn!(event_name=SignalCode::NetworkFailed.as_str(), "failure");',
    registry,
  );
  assertEquals(rust.emits, { "network.failed": 1 });
});

test("diff reports removed sites, lowered policy, fingerprints, fields, budget and new suppressions", async () => {
  const { registryReductions, baselineReductions, sourceReductions } = await import(
    "./failure-signals-diff.ts"
  );
  const before = structuredClone(registry);
  before.codes["network.failed"]!.budget = 1;
  const after = structuredClone(before);
  Object.assign(after.codes["network.failed"]!, {
    level: "info",
    fingerprint: [],
    fields: {},
    disposition: "wontfix",
    budget: 2,
    retired: true,
    retired_reason: "retired",
    wontfix_reason: "explicit",
  });
  assertEquals(
    new Set(registryReductions(before, after).map((row) => row.kind)),
    new Set([
      "level_lowered",
      "fingerprint_changed",
      "field_removed_or_retyped",
      "disposition_reduced",
      "budget_increased",
      "retired",
    ]),
  );
  assertEquals(
    baselineReductions(
      { "src/main.rs": { ok_statement: 1 } },
      { "src/main.rs": { ok_statement: 2 } },
    )[0]?.kind,
    "baseline_increased",
  );
  const rows = sourceReductions(
    "src/main.rs",
    'tracing::warn!(event_name=SignalCode::NetworkFailed.as_str(),"failed");',
    "#[expect(clippy::unused_result_ok)] fn x(){signal_codes::discard(f(),DiscardReason::Cancelled);}",
    before,
    after,
  );
  assertEquals(
    new Set(rows.map((row) => row.kind)),
    new Set(["emit_site_removed", "typed_discard", "lint_expect"]),
  );
});

test("product HTTP paths cannot bypass the typed boundary", () => {
  assertEquals(productHttpProblems("web/src/example.ts", "const x = fetch('/api/x')").length, 1);
  assertEquals(productHttpProblems("web/src/example.ts", "globalThis.fetch('/api/x')").length, 1);
  assertEquals(productHttpProblems("web/src/example.ts", "ports.fetch('/api/x')"), []);
  assertEquals(productHttpProblems("web/src/uiTelemetry.ts", "globalThis.fetch(url)"), []);
});

test("schema approval is attributed to rule edits, not later code additions", () => {
  const additional = {
    ...registry,
    codes: { ...registry.codes, "network.added": registry.codes["network.failed"]! },
  };
  assertEquals(registryRulesChanged(registry, additional), false);
  assertEquals(registryRulesChanged(null, additional), true);
  assertEquals(
    registryRulesChanged(registry, { ...additional, schema: registry.schema + 1 }),
    true,
  );
  assertEquals(
    registryRulesChanged(registry, {
      ...additional,
      projection: { ...registry.projection, phase: "cowboy.phase" },
    }),
    true,
  );
});
