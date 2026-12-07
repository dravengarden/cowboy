import { test } from "bun:test";
import {
  mcpIdentity,
  mcpPresentationIdentity,
  providerName,
  toolCopyText,
  toolHeading,
  toolTypeName,
  toolUsesRawOnly,
  toolVariantLabel,
} from "./presentation";

function assertEquals(actual: unknown, expected: unknown): void {
  if (actual !== expected) throw new Error(`Expected ${String(expected)}, got ${String(actual)}`);
}

test("tool presentation uses catalog-backed Provider identity with a safe fallback", () => {
  assertEquals(providerName("future-agent"), "future-agent");
});

test("MCP identity normalizes Codex fields and Claude tool names", () => {
  assertEquals(
    JSON.stringify(mcpIdentity("", {
      server: "chrome-devtools",
      tool: "evaluate_script",
      arguments: { function: "() => 1" },
    })),
    JSON.stringify({ server: "chrome-devtools", tool: "evaluate_script", arguments: { function: "() => 1" } }),
  );
  assertEquals(
    JSON.stringify(mcpIdentity("mcp__openaiDeveloperDocs__search_openai_docs", { query: "ACP" })),
    JSON.stringify({ server: "openaiDeveloperDocs", tool: "search_openai_docs", arguments: { query: "ACP" } }),
  );
  assertEquals(toolVariantLabel({
    provider: "codex",
    toolName: "",
    kind: "execute",
    title: "mcp.chrome-devtools.navigate_page",
    rawInput: { server: "chrome-devtools", tool: "navigate_page", arguments: {} },
  }), "codex · MCP · chrome-devtools");
});

test("MCP identity keeps qualified names and tools with their own server arguments", () => {
  for (const name of ["mcp__cowboy__cowboy_read", "functions.mcp__cowboy__cowboy_read", "mcp.cowboy.cowboy_read"]) {
    const identity = mcpIdentity(name, { server: "target", tool: "callee", arguments: { id: 1 }, code: "return 1" });
    assertEquals(identity?.server, "cowboy");
    assertEquals(identity?.tool, "cowboy_read");
    assertEquals(identity?.arguments.code, "return 1");
  }
  assertEquals(mcpIdentity("mcp__future__name__with__separators", {})?.tool, "name__with__separators");
  assertEquals(mcpIdentity("", { server: "matrix", tool: "memory_search", arguments: '{"query":"hello"}' })?.arguments.query, "hello");
});

test("MCP headings describe Matrix help/actions and Zion operations across providers", () => {
  for (const provider of ["codex", "claude-code", "claude-deepseek", "grok", "future-provider"]) {
    const base = { provider, toolName: "", kind: "search", title: "" };
    assertEquals(toolHeading({ ...base, rawInput: { server: "cowboy", tool: "cowboy_read", arguments: { help: "calls" } } }), "Matrix help · calls");
    assertEquals(toolHeading({ ...base, rawInput: { server: "cowboy", tool: "cowboy_execute", arguments: { action: "review.start" } } }), "Matrix · review.start");
    assertEquals(toolHeading({ ...base, toolName: "mcp__matrix__memory_search", rawInput: { query: "UX" } }), "Search memory");
    assertEquals(toolHeading({ ...base, toolName: "mcp__zion__memory_search", rawInput: { query: "UX" } }), "Search memory");
    assertEquals(toolUsesRawOnly({ ...base, rawInput: { server: "matrix", tool: "memory_search", arguments: {} } }), false);
  }
  assertEquals(toolCopyText({ title: "mcp.cowboy.cowboy_read", rawInput: { code: "return await cowboy.session.info()" }, content: { structuredContent: { status: "busy" } } }), 'return await cowboy.session.info()\n\n{\n  "status": "busy"\n}');
});

test("tool headings adapt Codex and Claude execute variants", () => {
  assertEquals(toolHeading({
    provider: "codex",
    toolName: "",
    kind: "execute",
    title: "/bin/bash -lc test",
    rawInput: { cwd: "/tmp", command: "test" },
  }), "Shell command");
  assertEquals(toolHeading({
    provider: "claude-code",
    toolName: "Bash",
    kind: "execute",
    title: "test",
    rawInput: { command: "test", description: "Verify build" },
  }), "Verify build");
  assertEquals(toolTypeName("claude-code", "Bash", "execute"), "Bash");
});

test("search headings do not repeat the full query", () => {
  assertEquals(toolHeading({
    provider: "codex",
    toolName: "",
    kind: "search",
    title: "Web search: a very long query",
    rawInput: { query: "a very long query" },
  }), "Web search");
  assertEquals(toolUsesRawOnly({ kind: "search" }), true);
  assertEquals(toolUsesRawOnly({ kind: "other", toolName: "web_search" }), true);
  assertEquals(toolUsesRawOnly({ kind: "other", toolName: "search_query" }), true);
  assertEquals(toolUsesRawOnly({ kind: "other", title: "Web search: query" }), true);
  assertEquals(toolUsesRawOnly({ kind: "execute", title: "Search local files" }), false);
});

test("tool copy uses command input and normalized output", () => {
  assertEquals(toolCopyText({
    title: "fallback",
    rawInput: { command: "just check", description: "Verify" },
    content: [{ type: "content", content: { text: "ok" } }],
  }), "just check\n\nok");
});

test("tool copy selects an MCP query as its primary content", () => {
  assertEquals(toolCopyText({
    title: "mcp.openaiDeveloperDocs.search_openai_docs",
    rawInput: { server: "openaiDeveloperDocs", tool: "search_openai_docs", arguments: { query: "ACP SDK" } },
    content: [{ type: "content", content: { text: "result" } }],
  }), "ACP SDK\n\nresult");
});

test("tool copy preserves edit diff evidence", () => {
  assertEquals(toolCopyText({
    title: "Editing files",
    rawInput: {},
    content: [{ type: "diff", oldText: "old", newText: "new" }],
  }), "Editing files\n\n--- before\nold\n+++ after\nnew");
});

test("Matrix control tools and legacy aliases share presentation, not Zion memory", () => {
  for (const suffix of ["read", "execute", "receipt", "status"]) {
    const canonical = mcpIdentity(`mcp__matrix__matrix_${suffix}`)!;
    const legacy = mcpIdentity(`mcp__cowboy__cowboy_${suffix}`)!;
    assertEquals(mcpPresentationIdentity(canonical), mcpPresentationIdentity(legacy));
    assertEquals(mcpPresentationIdentity(canonical), `matrix:matrix_${suffix}`);
    const base = { provider: "codex", kind: "execute", title: "" };
    assertEquals(toolHeading({ ...base, toolName: `mcp__matrix__matrix_${suffix}` }), toolHeading({ ...base, toolName: `mcp__cowboy__cowboy_${suffix}` }));
    assertEquals(toolVariantLabel({ ...base, toolName: `mcp__matrix__matrix_${suffix}` }), toolVariantLabel({ ...base, toolName: `mcp__cowboy__cowboy_${suffix}` }));
  }
  assertEquals(mcpPresentationIdentity(mcpIdentity("mcp__matrix__memory_get")!), "zion:memory_get");
  assertEquals(mcpPresentationIdentity(mcpIdentity("mcp__zion__memory_get")!), "zion:memory_get");
});
