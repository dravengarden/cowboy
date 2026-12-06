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
