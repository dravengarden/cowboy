import { test } from "bun:test";
import { deepStrictEqual, equal } from "node:assert/strict";
import type { RenderItem } from "../derive";
import { groupToolRuns } from "../deriveChunks";
import { sameToolRun, toolRunInputs, type ToolRunInputs } from "./transcriptToolRun";
import { TranscriptToolRun } from "./TranscriptContent";

// React.memo exposes the very comparator used by reconciliation on its type.
const compare = (TranscriptToolRun as unknown as { compare: typeof sameToolRun }).compare;

type Tool = Extract<RenderItem, { kind: "tool" }>;
function tool(key: string, status = "completed"): Tool {
  return { kind: "tool", key, id: key, title: key, toolName: "Read", toolKind: "read", status };
}

function message(key: string, text = "done"): RenderItem {
  return { kind: "message", key, role: "assistant", chunks: [{ type: "text", text }] };
}

const open = () => {};
function runs(items: RenderItem[], selected: string | null = null, located: string | null = null) {
  return groupToolRuns(items)
    .reverse()
    .filter((group) => group[0]!.kind === "tool")
    .map((group) => toolRunInputs(group, true, open, selected, located, null));
}

// Count the actual React.memo invalidations, keyed exactly as TranscriptRowsList.
// Unlike elapsed render time this is independent of CPU load and batching.
function changedRuns(previous: ToolRunInputs[], next: ToolRunInputs[]): string[] {
  const byKey = new Map(previous.map((run) => [run.group[0]!.key, run]));
  return next
    .filter((run) => {
      const old = byKey.get(run.group[0]!.key);
      return !old || !compare(old, run);
    })
    .map((run) => run.group[0]!.key);
}

test("[ci-count] 30 active tail deltas invalidate zero completed tool runs; prepend inserts only new runs", () => {
  const history = Array.from({ length: 10 }, (_, i) => [
    tool(`a-${i}`),
    tool(`b-${i}`),
    message(`message-${i}`),
  ]).flat();
  const tail = tool("tail", "in_progress");
  let previous = runs([...history, tail]);
  let historicalRenders = 0;
  let tailRenders = 0;
  for (let i = 0; i < 30; i++) {
    const next = runs([...history, { ...tail, content: i }]);
    const changed = changedRuns(previous, next);
    historicalRenders += changed.filter((key) => key !== "tail").length;
    tailRenders += changed.filter((key) => key === "tail").length;
    previous = next;
  }
  equal(historicalRenders, 0);
  equal(tailRenders, 30);
  const stableTail = previous[0]!.group[0]!;
  const prepended = runs([
    tool("older-1"),
    tool("older-2"),
    message("older-end"),
    ...history,
    stableTail,
  ]);
  deepStrictEqual(changedRuns(previous, prepended), ["older-1"]);
  // Same keys and newest-first order for all existing wrappers and their rows.
  deepStrictEqual(
    prepended.slice(0, -1).map((run) => run.group.map((item) => item.key)),
    previous.map((run) => run.group.map((item) => item.key)),
  );
});

test("tool run memo invalidates only the affected selection, locate and changed items", () => {
  const items = [tool("a"), tool("b"), message("divider"), tool("c")];
  const initial = runs(items);
  const selected = runs(items, "b");
  deepStrictEqual(changedRuns(initial, selected), ["a"]);
  deepStrictEqual(changedRuns(selected, runs(items, "c")), ["c", "a"]);
  deepStrictEqual(changedRuns(initial, runs(items, null, "c")), ["c"]);
  const completed = runs([...items.slice(0, -1), tool("c", "failed")]);
  deepStrictEqual(changedRuns(initial, completed), ["c"]);
  const group = initial[1]!;
  equal(sameToolRun(group, { ...group, desktop: false }), false);
  equal(sameToolRun(group, { ...group, openTool: () => {} }), false);
  equal(sameToolRun(group, { ...group, group: group.group.slice().reverse() }), false);
  equal(sameToolRun(group, { ...group, group: group.group.slice(0, 1) }), false);
  equal(sameToolRun(group, { ...group, streamingRowKey: "a" }), false);
});
