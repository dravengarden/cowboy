import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import type { RenderItem } from "../derive";
import { toolRuns } from "./runs";

function mcp(key: string, server: string, tool: string): RenderItem {
  return {
    kind: "tool",
    key,
    id: key,
    title: `mcp.${server}.${tool}`,
    toolKind: "execute",
    toolName: "",
    status: "completed",
    rawInput: { server, tool, arguments: {} },
  };
}

test("continuous calls to one MCP server form a run across thought rows", () => {
  const items: RenderItem[] = [
    mcp("1", "chrome-devtools", "navigate_page"),
    { kind: "thought", key: "2", sections: ["Inspecting page"] },
    mcp("3", "chrome-devtools", "evaluate_script"),
    mcp("4", "chrome-devtools", "take_screenshot"),
  ];
  assertEquals(toolRuns(items).map((run) => [run.server, run.tools.map((tool) => tool.key)]), [
    ["chrome-devtools", ["1", "3", "4"]],
  ]);
});

test("messages, ordinary tools, and another MCP server end a run", () => {
  const ordinary: RenderItem = {
    kind: "tool",
    key: "4",
    id: "4",
    title: "Shell command",
    toolKind: "execute",
    toolName: "shell",
    status: "completed",
    rawInput: { command: "true" },
  };
  const items: RenderItem[] = [
    mcp("1", "chrome-devtools", "navigate_page"),
    { kind: "message", key: "2", role: "assistant", chunks: [{ type: "text", text: "Done" }] },
    mcp("3", "chrome-devtools", "evaluate_script"),
    ordinary,
    mcp("5", "github", "search_code"),
  ];
  assertEquals(toolRuns(items).map((run) => [run.server, run.tools.map((tool) => tool.key)]), [
    ["chrome-devtools", ["1"]],
    ["chrome-devtools", ["3"]],
    [null, ["4"]],
    ["github", ["5"]],
  ]);
});

test("Matrix aliases group together but legacy memory remains a separate Zion run", () => {
  const items = [
    mcp("1", "cowboy", "cowboy_read"),
    mcp("2", "matrix", "matrix_status"),
    mcp("3", "matrix", "memory_get"),
    mcp("4", "zion", "memory_search"),
  ];
  assertEquals(toolRuns(items).map((run) => [run.server, run.tools.map((tool) => tool.key)]), [
    ["matrix", ["1", "2"]],
    ["zion", ["3", "4"]],
  ]);
});
