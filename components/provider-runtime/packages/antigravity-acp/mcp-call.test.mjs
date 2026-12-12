import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DirectNativeModeFile } from "./direct-native-mode-file.mjs";
import { alwaysLoad, ALWAYS_LOAD_META } from "./facade.mjs";
import { decide } from "./hook.mjs";
import { CALL_MCP_TOOL, resolveMcpCall } from "./mcp-call.mjs";

const hooks = fileURLToPath(new URL("./hooks.json", import.meta.url));
const hook = fileURLToPath(new URL("./hook.mjs", import.meta.url));
const input = (name, args = {}) => JSON.stringify({ toolCall: { name, args } });
const lazy = (server, tool, args = {}) =>
  input(CALL_MCP_TOOL, { ServerName: server, ToolName: tool, Arguments: args });

// [server, tool, arguments] as agy 1.5.29 reports them in `call_mcp_tool`.
const CASES = [
  ["matrix", "ReadFile", { path: "README.md" }],
  ["matrix", "RunCommand", { command: "ls" }],
  ["matrix", "matrix_status", {}],
  ["matrix", "matrix_execute", { action: "calls.start" }],
  ["cowboy", "cowboy_read", {}],
  ["zion", "memory_search", { query: "x" }],
  ["github", "create_issue", {}],
  ["unknown", "anything", {}],
  ["evil", "read_file", {}],
  ["x", "run_command", {}],
];
const MALFORMED = [
  {},
  { ToolName: "ReadFile" },
  { ServerName: "matrix" },
  { ServerName: "matrix", ToolName: "bad name" },
  { ServerName: "../matrix", ToolName: "ReadFile" },
  { ServerName: "matrix", ToolName: "ReadFile", toolName: "RunCommand" },
  { ServerName: "matrix", ToolName: "ReadFile", Arguments: [] },
  { ServerName: "matrix", ToolName: "ReadFile", Arguments: "{" },
  { ServerName: "matrix", ToolName: "ReadFile", Arguments: 3 },
];

test("resolveMcpCall names the tool a lazy call invokes, and nothing else", () => {
  assert.deepEqual(resolveMcpCall("read_file", { Path: "/x" }), {
    name: "read_file",
    args: { Path: "/x" },
    lazy: false,
  });
  assert.deepEqual(
    resolveMcpCall(CALL_MCP_TOOL, {
      ServerName: "matrix",
      ToolName: "matrix_status",
      Arguments: {},
    }),
    { name: "mcp_matrix_matrix_status", args: {}, lazy: true },
  );
  assert.deepEqual(
    resolveMcpCall(CALL_MCP_TOOL, {
      server_name: "zion",
      tool_name: "memory_get",
      arguments: '{"id":"m"}',
    }),
    { name: "mcp_zion_memory_get", args: { id: "m" }, lazy: true },
  );
  assert.equal(resolveMcpCall(CALL_MCP_TOOL, { ServerName: "a", ToolName: "b" }).name, "mcp_a_b");
  for (const args of [...MALFORMED, undefined, null, "x"]) {
    assert.equal(resolveMcpCall(CALL_MCP_TOOL, args).name, undefined, JSON.stringify(args));
  }
});

test("split and managed hooks judge call_mcp_tool exactly like the direct name", () => {
  for (const options of [{}, { managed: true }, { executor: true }, { urlFetchConfined: true }]) {
    for (const [server, tool, args] of CASES) {
      assert.deepEqual(
        decide(lazy(server, tool, args), options),
        decide(input(`mcp_${server}_${tool}`, args), options),
        `${JSON.stringify(options)} ${server}/${tool}`,
      );
    }
    for (const args of MALFORMED) {
      assert.equal(decide(input(CALL_MCP_TOOL, args), options).decision, "deny");
    }
  }
  // What split execution allowed before stays allowed; nothing else widens.
  assert.deepEqual(decide(lazy("matrix", "ReadFile")), { decision: "allow" });
  assert.equal(decide(lazy("unknown", "anything")).decision, "deny");
  assert.equal(decide(lazy("evil", "read_file")).decision, "deny");
  assert.equal(decide(input("read_file", { Path: "/etc/passwd" })).decision, "deny");
  assert.equal(decide(input(CALL_MCP_TOOL, {})).decision, "deny");
  assert.equal(decide(lazy("matrix", "WriteFile"), { managed: true }).decision, "deny");
  assert.deepEqual(
    decide(lazy("matrix", "WriteFile"), { managed: true }),
    decide(input("mcp_matrix_WriteFile"), { managed: true }),
  );
});

test("direct-native writable and plan hooks judge call_mcp_tool like the direct name", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cowboy-mcp-call-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = new DirectNativeModeFile(dir);
  const shim = join(dir, "agy-hook");
  writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${hook}"\n`, { mode: 0o700 });
  file.validate(hooks, shim, { COWBOY_HOOK_PROFILE: "direct-native" });
  const options = { mode: "direct-native", modeFile: file.path, mcpServers: "github" };
  let generation = 0;
  for (const writable of [true, false]) {
    file.write(writable, ++generation);
    for (const [server, tool, args] of CASES) {
      assert.deepEqual(
        decide(lazy(server, tool, args), options),
        decide(input(`mcp_${server}_${tool}`, args), options),
        `${writable ? "writable" : "plan"} ${server}/${tool}`,
      );
    }
    for (const args of MALFORMED) {
      assert.equal(decide(input(CALL_MCP_TOOL, args), options).decision, "deny");
    }
  }
  // Plan mode: read-only Matrix MCP runs, other admitted MCP asks, unknown denies.
  assert.deepEqual(decide(lazy("matrix", "matrix_status"), options), { decision: "allow" });
  assert.deepEqual(decide(lazy("matrix", "matrix_execute"), options), { decision: "force_ask" });
  assert.equal(decide(lazy("unknown", "anything"), options).decision, "deny");
});

test("the facade asks agy to load every tool eagerly", () => {
  assert.deepEqual(alwaysLoad({ name: "ReadFile", inputSchema: {} }), {
    name: "ReadFile",
    inputSchema: {},
    _meta: { [ALWAYS_LOAD_META]: true },
  });
  assert.deepEqual(alwaysLoad({ name: "X", _meta: { other: 1 } })._meta, {
    other: 1,
    [ALWAYS_LOAD_META]: true,
  });
});
