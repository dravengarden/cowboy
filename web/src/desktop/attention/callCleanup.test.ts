import { expect, test } from "bun:test";
import type { ManagedCallSummary } from "../../managedCalls";
import { CALLS_PAGE } from "../../managedCalls";
import {
  dismissCleanupSelection,
  endedCallRows,
  openCleanupSelection,
  toggleCleanupSelection,
} from "./useDesktopCallCleanupController";

function row(id: string, state: ManagedCallSummary["state"], parent = "p"): ManagedCallSummary {
  return {
    call_id: id,
    request_id: id,
    state,
    provider: "codex",
    purpose: "review",
    labels: { title: id },
    placement: { parent_session_id: parent, machine_id: "local", workspace_id: "repo" },
    child_session_id: id,
    created_at_ms: 1,
    updated_at_ms: 2,
    input_revision: null,
    has_result: false,
    runtime_machine_id: null,
    provider_version: null,
    cancel_requested: false,
    error: null,
  };
}

test("cleanup freezes only ended calls of the presented parent and toggles selected ids", async () => {
  const source = [
    row("ended-1", "completed"),
    row("ended-2", "failed"),
    row("active", "running"),
    row("foreign", "completed", "other"),
  ];
  const opened = openCleanupSelection("p", endedCallRows("p", source));
  source.push(row("newly-ended", "completed"));
  let selected = toggleCleanupSelection(opened, "ended-2", false);
  selected = toggleCleanupSelection(selected, "newly-ended", true);
  const receipts: string[][] = [];
  const result = await dismissCleanupSelection(selected, async (owner, ids) => {
    receipts.push([owner, ...ids]);
    return ids;
  });
  expect(receipts).toEqual([["p", "ended-1"]]);
  expect(result).toEqual({ changed: ["ended-1"], error: null });
});

test("partial cleanup keeps receipts from earlier batches for Undo", async () => {
  const rows = Array.from({ length: CALLS_PAGE + 1 }, (_, index) => ({
    id: String(index),
    title: "Call",
    detail: "",
  }));
  let sent = 0;
  const result = await dismissCleanupSelection(openCleanupSelection("p", rows), async (_, ids) => {
    if (sent++) throw new Error("second batch failed");
    return ids;
  });
  expect(result.changed).toHaveLength(CALLS_PAGE);
  expect(result.error).toBe("second batch failed");
});
