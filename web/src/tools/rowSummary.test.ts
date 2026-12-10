import { test } from "bun:test";
import assert from "node:assert/strict";
import { summarizeToolRow } from "./rowSummary";
import { longQuery, matrixReadPrograms } from "./matrixRowFixtures";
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
  assert.equal(row.title, "Matrix execute");
  assert.equal(row.args, "control.apply sessions.delegate · Improve tool rows · sol-max");
  assert.equal(row.mobileArgs, "sessions.delegate · Improve tool rows · sol-max");
  assert.equal(row.result, "accepted · sess-123456…");
  assert.equal(
    mcp("matrix", "matrix_execute", {
      action: "queue.submit",
      arguments: { session_id: "sess-123", text: "Try again" },
    }).args,
    "queue.submit sess-123 · Try again",
  );
  assert.equal(
    mcp("matrix", "matrix_execute", {
      action: "calls.start",
      arguments: { title: "Review", preset: "opus-high" },
    }).args,
    "calls.start Review · opus-high",
  );
  assert.deepEqual(
    [
      mcp("matrix", "matrix_read", { help: "index" }).title,
      mcp("matrix", "matrix_read", { help: "index" }).args,
    ],
    ["Matrix read", "help index"],
  );
  assert.equal(
    mcp("cowboy", "cowboy_read", {
      code: "// comment\nconst r = await matrix.sessions.info()\nreturn r",
    }).args,
    "sessions.info",
  );
  assert.equal(
    mcp("matrix", "matrix_read", { code: "return await matrix.sessions.list()" }).args,
    "sessions.list",
  );
});
test("real planner read programs summarize SDK operations and literal context", () => {
  const expected = [
    "sessions.list provider:antigravity",
    'sessions.search "x" · sess-kxhx8v… · sessions.list',
    'sessions.search "git status" · sess-179655…',
    "sessions.event sess-179655…",
    'sessions.search ×2 "show --stat 4d575886b" · sess-179655… · sessions.event',
    'sessions.search "code 127" · sess-179655… · sessions.event ×2',
    "control.list sessions · sessions.info",
    "control.list sessions",
    "control.list",
  ];
  assert.deepEqual(
    matrixReadPrograms.map((code) => mcp("matrix", "matrix_read", { code }).args),
    expected,
  );
  const envelope = summarizeToolRow(
    tool({
      rawInput: {
        server: "cowboy",
        tool: "cowboy_read",
        arguments: JSON.stringify({ code: matrixReadPrograms[0] }),
      },
    }),
  );
  assert.equal(envelope.title, "Matrix read");
  assert.equal(envelope.args, expected[0]);
  const delegate = mcp("matrix", "matrix_execute", {
    action: "control.apply",
    arguments: {
      name: "sessions.delegate",
      input: {
        title:
          "T17: Background dock — delegates/subagents first, commands folded into one summary line, sync commands excluded",
        preset: "sol-max",
      },
    },
  });
  assert.equal(
    delegate.args,
    "control.apply sessions.delegate · T17: Background dock — delegates/subagents first, commands folded into one summary line, sync commands excluded · sol-max",
  );
});

test("code summaries count literal calls, skip comment/string examples, and never evaluate", () => {
  const code = [
    '// matrix.sessions.info("ignored")',
    'const example = "matrix.sessions.list()";',
    "const regex = /matrix.sessions.info(foo)/;",
    'await matrix.sessions.search("sess-123", {metadata:{query:"not a filter"}, "query": "one"});',
    'await cowboy.sessions.search(id, {query:"two"});',
    'await matrix.sessions.search(id, {query:"three"});',
    "return matrix.sessions.event(id, seq);",
  ].join("\n");
  assert.equal(
    mcp("matrix", "matrix_read", { code }).args,
    'sessions.search ×3 "one" · sess-123 · sessions.event',
  );
  assert.equal(
    mcp("matrix", "matrix_read", { code: "const m = matrix;\n return await m.sessions.list()" })
      .args,
    "const m = matrix; return await m.sessions.list()",
  );
  assert.equal(
    mcp("matrix", "matrix_read", {
      code: 'return matrix.sessions.list({query: dynamic + "suffix"})',
    }).args,
    "sessions.list",
  );
});

test("collapsed arguments preserve all ordinary text; only pathological fields hit the safety cap", () => {
  const rawInput = { query: longQuery + "\n  more context", limit: 3 };
  const row = mcp("docs", "lookup", rawInput);
  assert.equal(row.args, `query=${longQuery} more context · limit=3`);
  assert.ok(row.args.length > 100);
  assert.ok(!row.args.includes("…"));
  assert.equal(row.input, rawInput);
  assert.equal(
    mcp("matrix", "matrix_read", {
      code: `return matrix.sessions.search("sess-123", {query:'${longQuery}'})`,
    }).args,
    `sessions.search "${longQuery}" · sess-123`,
  );
  const nearCap = "word ".repeat(300).trimEnd();
  assert.equal(
    mcp("docs", "lookup", { query: nearCap.replaceAll(" ", "   ") }).args,
    `query=${nearCap}`,
  );
  const huge = "x".repeat(12_000);
  const bounded = mcp("docs", "lookup", { query: huge });
  assert.equal(bounded.args, `query=${"x".repeat(1_999)}…`);
  assert.equal(bounded.input.query, huge);
  assert.equal(
    summarizeToolRow(tool({ toolName: "Grep", rawInput: { pattern: longQuery } })).args,
    longQuery,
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
  assert.equal(mcp("zion", "memory_get", { id: "mem-01234567" }).args, "mem-01234567");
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

test("title-only native updates do not repeat a tool verb as its argument", () => {
  assert.equal(summarizeToolRow(tool({ toolName: "Grep", title: "Grep" })).args, "");
  assert.equal(
    summarizeToolRow(tool({ toolName: "Bash", title: "Bash", toolKind: "execute" })).args,
    "",
  );
  assert.equal(
    summarizeToolRow(tool({ toolName: "Search", title: "Search: ToolCard" })).args,
    "ToolCard",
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
