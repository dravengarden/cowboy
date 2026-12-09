import { test } from "bun:test";
import assert from "node:assert/strict";
import type { ConfigOption } from "../../protocol";
import { stagedRunConfigImpact } from "./stagedRunConfigImpact";

const model: ConfigOption = {
  id: "model",
  name: "Model",
  currentValue: "a",
  options: [
    { value: "a", name: "Model A" },
    { value: "b", name: "Model B" },
  ],
};

test("staged run configuration describes effective option changes, not the draft key", () => {
  const changes = stagedRunConfigImpact(
    [model],
    [{ ...model, currentValue: "b" }],
    [{ configId: "model", value: "b" }],
    new Map(),
  );
  assert.equal(changes.length, 1);
  assert.equal(changes[0]?.label, "Model");
  assert.equal(changes[0]?.from, "Model A");
  assert.equal(changes[0]?.to, "Model B");
});

test("reasserted unchanged values do not warn when bundled with a model change", () => {
  assert.deepEqual(
    stagedRunConfigImpact([model], [model], [{ configId: "model", value: "a" }], new Map()),
    [],
  );
});

test("dynamic Service cache-impact policy exempts preserving effort changes while keeping model warnings", () => {
  const codexModel: ConfigOption = {
    id: "model",
    category: "model",
    name: "Model",
    currentValue: "gpt-6.2-sol",
    options: [
      { value: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
      { value: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
    ],
  };
  const reasoning: ConfigOption = {
    id: "reasoning_effort",
    name: "Reasoning effort",
    currentValue: "medium",
    options: [
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
    ],
  };
  const policy = {
    preserving_options: ["claude-code:effort", "codex:reasoning_effort"],
    breaking_options: [],
  };

  // Changing only Codex reasoning_effort produces no cache-breaking changes.
  assert.deepEqual(
    stagedRunConfigImpact(
      [codexModel, reasoning],
      [codexModel, { ...reasoning, currentValue: "high" }],
      [{ configId: "reasoning_effort", value: "high" }],
      new Map(),
      { provider: "codex", policy },
    ),
    [],
  );

  // Changing Model + reasoning_effort warns only for Model.
  const combined = stagedRunConfigImpact(
    [codexModel, reasoning],
    [
      { ...codexModel, currentValue: "gpt-6.2-astra" },
      { ...reasoning, currentValue: "high" },
    ],
    [
      { configId: "model", value: "gpt-6.2-astra" },
      { configId: "reasoning_effort", value: "high" },
    ],
    new Map(),
    { provider: "codex", policy },
  );
  assert.equal(combined.length, 1);
  assert.equal(combined[0]?.label, "Model");

  // Antigravity thought_level stays cache-breaking.
  const agThought: ConfigOption = {
    id: "thought_level",
    name: "Thinking Level",
    currentValue: "high",
    options: [
      { value: "high", name: "High" },
      { value: "extra", name: "Extra" },
    ],
  };
  const agChanges = stagedRunConfigImpact(
    [agThought],
    [{ ...agThought, currentValue: "extra" }],
    [{ configId: "thought_level", value: "extra" }],
    new Map(),
    { provider: "antigravity", policy },
  );
  assert.equal(agChanges.length, 1);
  assert.equal(agChanges[0]?.label, "Thinking Level");
});
