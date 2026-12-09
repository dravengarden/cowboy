import { test } from "bun:test";
import assert from "node:assert/strict";
import { summarizeToolRow } from "./rowSummary";
import { groupToolRuns, type RenderItem } from "../deriveChunks";

type Tool = Extract<RenderItem, { kind: "tool" }>;
function tool(overrides: Partial<Tool> = {}): Tool {
  return {
    key: "1",
    id: "1",
    kind: "tool",
    toolKind: "other",
    toolName: "",
    title: "",
    status: "completed",
    ...overrides,
  };
}
function mcp(server: string, name: string, rawInput: unknown, content?: unknown) {
  return summarizeToolRow(tool({ toolName: `mcp__${server}__${name}`, rawInput, content }));
}
test("Matrix rows separate title from salient operation arguments", () => {
  const row = mcp(
    "matrix",
    "matrix_execute",
    {
      action: "control.apply",
      operation: "delegate",
      arguments: {
        name: "sessions.delegate",
        input: { title: "Improve tool rows", preset: "sol-max", brief: "long brief" },
      },
    },
    { structuredContent: { status: "accepted", session_id: "sess-123456789012345678" } },
  );
  assert.equal(row.title, "Matrix · control.apply");
  assert.equal(row.args, "sessions.delegate · Improve tool rows · sol-max");
  assert.equal(row.result, "accepted · sess-123456…");
  assert.equal(
    mcp("matrix", "matrix_execute", {
      action: "queue.submit",
      arguments: { session_id: "sess-123", text: "Try again" },
    }).args,
    "sess-123 · Try again",
  );
  assert.equal(
    mcp("matrix", "matrix_execute", {
      action: "calls.start",
      arguments: { title: "Review", preset: "opus-high" },
    }).args,
    "Review · opus-high",
  );
  assert.equal(mcp("matrix", "matrix_read", { help: "index" }).args, "");
  assert.equal(
    mcp("cowboy", "cowboy_read", {
      code: "// comment\nconst r = await matrix.sessions.info()\nreturn r",
    }).args,
    "matrix.sessions.info()",
  );
  assert.equal(
    mcp("matrix", "matrix_read", { code: "return await matrix.sessions.list()" }).args,
    "matrix.sessions.list()",
  );
});
test("Zion and generic MCP rows retain identifying fields and structured result counts", () => {
  const row = mcp(
    "zion",
    "memory_search",
    { query: "tool density", limit: 12 },
    { content: [{ type: "text", text: '{"hits":[1,2,3]}' }] },
  );
  assert.equal(row.title, "Search memory");
  assert.equal(row.args, "tool density");
  assert.equal(row.result, "3 hits");
  assert.equal(mcp("zion", "memory_get", { id: "memory-id" }).args, "memory-id");
  assert.equal(
    mcp("docs", "lookup", { query: "rust", page: 2, filters: { score: 3 }, extra: "omitted" }).args,
    "query=rust · page=2 · filters={…}",
  );
});
test("native rows describe read ranges, edits, search scope, shell and fetch", () => {
  const read = summarizeToolRow(
    tool({
      toolName: "Read",
      toolKind: "read",
      rawInput: { file_path: "/tmp/src/main.rs", offset: 10, limit: 3 },
      content: [{ type: "content", content: { type: "text", text: "a\nb\nc\n" } }],
    }),
  );
  assert.deepEqual(
    [read.title, read.path, read.args, read.result],
    ["Read", "/tmp/src/main.rs", "10–12", "3 lines"],
  );
  const edit = summarizeToolRow(
    tool({
      toolName: "Edit",
      toolKind: "edit",
      rawInput: { path: "src/main.rs" },
      content: [{ type: "diff", oldText: "a\nb", newText: "a\nc\nd" }],
    }),
  );
  assert.deepEqual([edit.title, edit.path, edit.args], ["Edit", "src/main.rs", "+2 −1"]);
  assert.equal(
    summarizeToolRow(tool({ toolName: "Grep", rawInput: { pattern: "foo", path: "src" } })).args,
    "foo · src",
  );
  assert.equal(
    summarizeToolRow(
      tool({ toolName: "Shell", toolKind: "execute", rawInput: { command: "git status" } }),
    ).shell,
    "git status",
  );
  assert.equal(
    summarizeToolRow(
      tool({ toolName: "WebFetch", rawInput: { url: "https://example.com/docs?q=api" } }),
    ).args,
    "example.com/docs?q=api",
  );
});
test("failed rows show meaningful diagnostics and nonzero exit code", () => {
  const row = summarizeToolRow(
    tool({
      toolKind: "execute",
      status: "failed",
      content: [{ type: "raw_output", text: "Exit code: 1\n\nerror: missing file\nmore" }],
    }),
  );
  assert.equal(row.result, "exit 1");
  assert.equal(row.error, "error: missing file");
  assert.equal(summarizeToolRow(tool({ content: { exit_code: 0 } })).result, "");
  assert.equal(
    mcp("matrix", "matrix_execute", {}, { status: "rejected", error: "unknown_workspace" }).result,
    "rejected: unknown_workspace",
  );
});
test("large result text is not parsed into a collapsed row", () => {
  assert.equal(
    mcp("matrix", "matrix_read", {}, JSON.stringify({ hits: Array(10_000).fill("payload") }))
      .result,
    "",
  );
});
test("grouping preserves keys, interruptions by prose, and individual statuses", () => {
  const first = tool(),
    second = tool({ key: "2", status: "failed" }),
    last = tool({ key: "4", status: "in_progress" });
  const message: RenderItem = {
    kind: "message",
    key: "3",
    role: "assistant",
    chunks: [{ type: "text", text: "Next" }],
  };
  assert.deepEqual(groupToolRuns([first, second, message, last]), [
    [first, second],
    [message],
    [last],
  ]);
  assert.deepEqual(groupToolRuns([]), []);
});

test("native titles without raw arguments and edit inputs retain a non-repeating summary", () => {
  const read = summarizeToolRow(tool({ toolKind: "read", title: "Read /src/main.rs" }));
  assert.deepEqual([read.title, read.path, read.args], ["Read", "/src/main.rs", ""]);
  const edit = summarizeToolRow(
    tool({
      toolKind: "edit",
      toolName: "Edit",
      rawInput: { file_path: "notes.md", old_string: "old", new_string: "new\nnext" },
    }),
  );
  assert.equal(edit.args, "+2 −1");
  assert.equal(
    mcp(
      "matrix",
      "matrix_execute",
      {},
      { receipt: { status: "rejected", error: { code: "unknown_workspace" } } },
    ).result,
    "rejected: unknown_workspace",
  );
});

test("native JSON file contents are not mistaken for an MCP operation receipt", () => {
  const row = summarizeToolRow(
    tool({ toolKind: "read", content: { text: '{"status":"accepted","session_id":"example"}' } }),
  );
  assert.equal(row.result, "1 line");
  const failed = summarizeToolRow(
    tool({
      status: "failed",
      toolName: "mcp__matrix__matrix_execute",
      content: {
        structuredContent: { status: "rejected" },
        isError: true,
        content: [{ type: "text", text: "Operation not permitted" }],
      },
    }),
  );
  assert.equal(failed.error, "Operation not permitted");
});
