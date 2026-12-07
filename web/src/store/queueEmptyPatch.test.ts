import { test, expect } from "bun:test";
import "../store";
import { applyQueuePatch } from "./queueRecovery";
import { commitQueue, qClient } from "./queueCore";
import { qClients, rt } from "./state";

test("an empty untouched queue patch does not create an outbox or publish state", () => {
  const id = "empty-queue-perf-test";
  const before = rt.state;
  applyQueuePatch(id, 1, { queue: [], drafts: [] }, [], true);
  expect(qClients.has(id)).toBe(false);
  expect(rt.state).toBe(before);
  commitQueue(id);
  expect(rt.state).toBe(before);
});

test("lazy queue creation retains the last empty server revision", () => {
  const id = "empty-queue-version-perf-test";
  applyQueuePatch(id, 12, { queue: [], drafts: [] }, [], true);
  applyQueuePatch(id, 10, { queue: [], drafts: [] }, [], true);
  expect(qClients.has(id)).toBe(false);
  try {
    expect(qClient(id).version()).toBe(12);
    applyQueuePatch(id, 11, { queue: [{ id: "old", text: "old" }], drafts: [] }, [], true);
    expect(qClients.get(id)?.get().queue).toEqual([]);
  } finally {
    qClients.delete(id);
  }
});
