import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { projectConfigOptions } from "./configOptionProjection";
import { compactOptionName, fullOptionSummary } from "./desktop/runConfigOptions";
import { runConfigDraftChanges, runConfigSummary } from "./runConfigPresets";
import { decodeReplicaTail } from "./replica";
import { duplicateOptions } from "./sessionFork";

test("native ACP boolean configuration renders and retains boolean edits", () => {
  const options = projectConfigOptions([
    { id: "fast-mode", name: "Fast mode", type: "boolean", currentValue: false },
    { id: "model", name: "Model", type: "select", currentValue: "x", options: [{ value: "x", name: "X" }] },
  ]);
  assertEquals(compactOptionName(options[0]!), "Fast off");
  assertEquals(runConfigSummary(options), "Fast mode: Off · Model: X");
  assertEquals(runConfigDraftChanges(options, { "fast-mode": "true" }), [
    { configId: "fast-mode", value: true },
  ]);
  assertEquals(projectConfigOptions(options), options);
});

test("missing or malformed choices do not crash the desktop summary", () => {
  const options = projectConfigOptions([
    { id: "future", name: "Future", currentValue: "custom" },
    { id: "invalid", name: "Invalid", currentValue: "x", options: [null, {}] },
    null,
  ]);
  assertEquals(runConfigSummary(options), "Future: custom · Invalid: x");
});

test("grouped ACP select choices remain available", () => {
  const options = projectConfigOptions([
    { id: "model", name: "Model", currentValue: "x", options: [
      { group: "family", name: "Family", options: [{ value: "x", name: "X" }] },
    ] },
  ]);
  assertEquals(runConfigSummary(options), "Model: X");
});

test("native boolean options survive cached and duplicate-session ingress", async () => {
  const raw = [{ id: "fast-mode", name: "Fast mode", type: "boolean", currentValue: false }];
  const cached = decodeReplicaTail({
    receivedAt: 1, lastSeq: 0, reachedStart: true, events: [], configOptions: raw,
  });
  assertEquals(cached?.configOptions, projectConfigOptions(raw));
  const fork = await duplicateOptions(
    "s", { provider: "codex", provider_account_id: "a" }, undefined,
    () => Promise.resolve(new Response(JSON.stringify({ options: raw }))),
  );
  assertEquals(fork, projectConfigOptions(raw));
});

test("model summaries compact the visible value but retain full option names", () => {
  const options = projectConfigOptions([
    { id: "model", name: "Model", currentValue: "gemini-4-neon", options: [
      { value: "gemini-4-neon", name: "Gemini 4 Neon" },
    ] },
    { id: "effort", name: "Reasoning effort", currentValue: "high", options: [
      { value: "high", name: "High" },
    ] },
  ]);
  assertEquals(options.map(compactOptionName).join(" · "), "Neon · High");
  assertEquals(fullOptionSummary(options), "Gemini 4 Neon · High");
});
