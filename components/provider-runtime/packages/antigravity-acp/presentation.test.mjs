import assert from "node:assert/strict";
import test from "node:test";

import {
  agyNotice,
  availableCommands,
  facadeTool,
  isRetryAgyNotice,
  planUpdate,
  presentExtension,
  presentDirectNativeToolCall,
  presentedTool,
  presentToolCall,
  resultContent,
} from "./presentation.mjs";

const root = "/srv/work/repo";
const call = (name, rawInput, extra = {}) => ({
  sessionUpdate: "tool_call",
  toolCallId: "c1",
  kind: "other",
  name,
  title: `Run ${name}`,
  status: "pending",
  rawInput,
  ...extra,
});

test("only the facade's tools are recognized", () => {
  assert.equal(facadeTool("mcp_cowboy_ReadFile"), "ReadFile");
  assert.equal(facadeTool("mcp_matrix_ReadFile"), "ReadFile");
  assert.equal(facadeTool("mcp_cowboy_constructor"), undefined);
  assert.equal(facadeTool("read_file"), undefined);
  assert.equal(facadeTool(undefined), undefined);
  const builtIn = call("run_command", { command: "id" });
  assert.equal(presentToolCall(builtIn, { root }), builtIn);
});

test("reads, lists and searches show their target path", () => {
  const read = presentToolCall(
    call("mcp_cowboy_ReadFile", { path: "AGENTS.md", toolSummary: "Read AGENTS.md" }),
    { root },
  );
  assert.equal(read.name, "Read");
  assert.equal(read.kind, "read");
  assert.equal(read.title, "Read AGENTS.md");
  assert.deepEqual(read.locations, [{ path: "/srv/work/repo/AGENTS.md" }]);
  assert.deepEqual(read.rawInput, { path: "AGENTS.md" });
  const list = presentToolCall(call("mcp_cowboy_ListDirectory", {}), { root });
  assert.equal(list.title, "List .");
  assert.deepEqual(list.locations, [{ path: root }]);
  const search = presentToolCall(
    call("mcp_cowboy_SearchFiles", { pattern: "fn main", path: "src" }),
    { root },
  );
  assert.equal(search.kind, "read");
  assert.equal(search.title, 'Search "fn main" in src');
});

test("writes and edits carry a diff ahead of their result", () => {
  const write = presentToolCall(
    call("mcp_cowboy_WriteFile", { path: "/abs/new.txt", content: "hello" }),
    { root },
  );
  assert.equal(write.kind, "edit");
  assert.equal(write.title, "Write /abs/new.txt");
  assert.deepEqual(write.content, [
    { type: "diff", path: "/abs/new.txt", oldText: null, newText: "hello" },
  ]);
  const result = { type: "content", content: { type: "text", text: "edited" } };
  const edit = presentToolCall(
    call(
      "mcp_cowboy_EditFile",
      { path: "a.rs", old_string: "x", new_string: "y" },
      { status: "completed", content: [result] },
    ),
    { root },
  );
  assert.equal(edit.title, "Edit a.rs");
  assert.deepEqual(edit.content, [
    { type: "diff", path: "/srv/work/repo/a.rs", oldText: "x", newText: "y" },
    result,
  ]);
});

test("commands show the command line and agy's summary as their description", () => {
  const run = presentToolCall(
    call("mcp_cowboy_RunCommand", {
      command: "cargo test\n--quiet",
      toolSummary: "Run the tests",
    }),
    { root },
  );
  assert.equal(run.kind, "execute");
  assert.equal(run.title, "cargo test …");
  assert.deepEqual(run.rawInput, { command: "cargo test\n--quiet", description: "Run the tests" });
  assert.equal(run.locations, undefined);
  const more = presentToolCall(call("mcp_cowboy_RunCommand", { command_id: "p7" }), { root });
  assert.equal(more.title, "Continue p7");
  const stop = presentToolCall(call("mcp_cowboy_StopCommand", { command_id: "p7" }), { root });
  assert.equal(stop.title, "Stop p7");
  assert.equal(stop.name, "Stop");
});

test("an update without its name uses the recorded tool and keeps its title", () => {
  const update = {
    sessionUpdate: "tool_call_update",
    toolCallId: "c1",
    title: "Run mcp_cowboy_RunCommand",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "ok" } }],
  };
  const shown = presentToolCall(update, { root, known: "RunCommand" });
  assert.equal(shown.kind, "execute");
  assert.equal(shown.name, "Run");
  assert.equal(Object.hasOwn(shown, "title"), false);
  assert.deepEqual(shown.content, update.content);
});

test("agy's web built-ins show as a web search and URL reads", () => {
  assert.equal(presentedTool("search_web"), "search_web");
  assert.equal(facadeTool("search_web"), undefined);
  assert.equal(presentedTool("read_file"), undefined);
  // sess-1795107755038: agy titles a search `"<query>" on Web`.
  const search = presentToolCall(
    call(
      "search_web",
      { query: "Claude Code prompt cache TTL", toolSummary: "Search" },
      { kind: "search", title: '"Claude Code prompt cache TTL" on Web' },
    ),
    { root },
  );
  assert.equal(search.name, "WebSearch");
  assert.equal(search.kind, "search");
  assert.equal(search.title, "Claude Code prompt cache TTL");
  assert.deepEqual(search.rawInput, { query: "Claude Code prompt cache TTL" });
  assert.equal(search.locations, undefined);
  const fetch = presentToolCall(
    call("read_url_content", { Url: "https://agentclientprotocol.com/protocol/tool-calls" }),
    { root },
  );
  assert.equal(fetch.name, "WebFetch");
  assert.equal(fetch.kind, "fetch");
  assert.equal(fetch.title, "https://agentclientprotocol.com/protocol/tool-calls");
  const chunk = presentToolCall(call("view_content_chunk", { document_id: "d", position: 1 }), {
    root,
  });
  assert.equal(chunk.kind, "fetch");
  assert.equal(chunk.title, "Read fetched content");
  // A later update names the call only by ID.
  const update = presentToolCall(
    { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", title: "t" },
    { root, known: "search_web" },
  );
  assert.equal(update.kind, "search");
  assert.equal(update.title, "t");
});

const answer = (text, isError = false) => ({ content: [{ type: "text", text }], isError });

test("a facade call's answer becomes its content; a successful edit keeps its diff", () => {
  assert.deepEqual(resultContent("ReadFile", { path: "a.txt" }, answer("hello\n"), root), [
    { type: "content", content: { type: "text", text: "hello\n" } },
  ]);
  assert.deepEqual(
    resultContent("RunCommand", { command: "false" }, answer("Exit code: 1\n"), root),
    [{ type: "content", content: { type: "text", text: "Exit code: 1\n" } }],
  );
  const edit = { path: "a.txt", old_string: "a", new_string: "b", toolSummary: "Edit" };
  assert.deepEqual(resultContent("EditFile", edit, answer("Edited"), root), [
    { type: "diff", path: "/srv/work/repo/a.txt", oldText: "a", newText: "b" },
    { type: "content", content: { type: "text", text: "Edited" } },
  ]);
  // A refused edit shows why, not a diff that never happened.
  assert.deepEqual(
    resultContent("EditFile", edit, answer("old_string was not found", true), root),
    [{ type: "content", content: { type: "text", text: "old_string was not found" } }],
  );
  assert.deepEqual(resultContent("ReadFile", {}, { content: [] }, root), []);
  // An image ReadFile returned is shown alone; an oversized one shows its line.
  const image = { type: "image", data: "AAAA", mimeType: "image/png" };
  const line = { type: "text", text: "Image /srv/work/repo/a.png (image/png, 3 bytes)" };
  assert.deepEqual(resultContent("ReadFile", { path: "a.png" }, { content: [line, image] }, root), [
    { type: "content", content: image },
  ]);
  const huge = { ...image, data: "A".repeat(2 * 1024 * 1024) };
  assert.deepEqual(resultContent("ReadFile", { path: "a.png" }, { content: [line, huge] }, root), [
    { type: "content", content: line },
  ]);
});

test("an extension's MCP result is shown block by block, bounded", () => {
  const image = { type: "image", data: "AAAA", mimeType: "image/png" };
  assert.deepEqual(
    resultContent("memory_search", {}, { content: [{ type: "text", text: "[]" }, image] }, root),
    [
      { type: "content", content: { type: "text", text: "[]" } },
      { type: "content", content: image },
    ],
  );
  const big = { type: "text", text: "x".repeat(700 * 1024) };
  const shown = resultContent("suger_read", {}, { content: [big, big] }, root);
  assert.equal(shown.length, 2);
  assert.match(shown[1].content.text, /not shown/);
});

test("an extension call shows as its MCP call without agy's narration", () => {
  const shown = presentExtension(
    call("mcp_cowboy_memory_search", { query: "cache", toolSummary: "Search memory" }),
    { server: "matrix", tool: "memory_search" },
  );
  assert.equal(shown.name, "mcp__matrix__memory_search");
  assert.equal(shown.kind, "other");
  assert.equal(shown.title, "matrix · memory_search");
  assert.deepEqual(shown.rawInput, { query: "cache" });
  const titled = presentExtension(
    { ...call("mcp_cowboy_cowboy_read", undefined), title: "Cowboy read" },
    { server: "cowboy", tool: "cowboy_read" },
  );
  assert.equal(titled.title, "Cowboy read");
  assert.equal(titled.rawInput, undefined);
});

test("UpdatePlan becomes an ACP plan", () => {
  assert.deepEqual(
    planUpdate({
      plan: [
        { step: " Read ", status: "completed" },
        { step: "Fix", status: "in_progress" },
        { step: "Build", status: "failed" },
        { step: "Ship", status: "skipped" },
      ],
    }),
    {
      sessionUpdate: "plan",
      entries: [
        {
          content: "Read",
          priority: "medium",
          status: "completed",
          _meta: { cowboy: { step_status: "completed" } },
        },
        {
          content: "Fix",
          priority: "medium",
          status: "in_progress",
          _meta: { cowboy: { step_status: "in_progress" } },
        },
        {
          content: "[FAILED] Build",
          priority: "medium",
          status: "completed",
          _meta: { cowboy: { step_status: "failed" } },
        },
        {
          content: "[SKIPPED] Ship",
          priority: "medium",
          status: "completed",
          _meta: { cowboy: { step_status: "skipped" } },
        },
      ],
    },
  );
  for (const bad of [undefined, {}, { plan: [] }, { plan: [{ step: "", status: "pending" }] }]) {
    assert.equal(planUpdate(bad), undefined);
  }
});

test("agy's own status lines become notices; the model's text does not", () => {
  const chunk = (text) => ({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text },
  });
  assert.deepEqual(agyNotice(chunk("\n\u26a0 Model produced invalid output.\n")), {
    sessionUpdate: "notice",
    severity: "warning",
    title: "Antigravity: Model produced invalid output.",
  });
  assert.deepEqual(
    agyNotice(chunk("\n\u26a0 API error (attempt 1): UNAVAILABLE (code 503): No capacity\n")),
    {
      sessionUpdate: "notice",
      severity: "warning",
      title: "Antigravity API error (attempt 1)",
      description: "UNAVAILABLE (code 503): No capacity",
    },
  );
  assert.equal(
    agyNotice(
      chunk(
        "\n\u26a0 API error (attempt 2): UNAVAILABLE (code 503)\nCreated At: 2026-11-18T07:21:59Z\nCompleted At: 2026-11-18T07:21:59Z\n",
      ),
    )?.title,
    "Antigravity API error (attempt 2)",
  );
  for (const text of [
    "\u26a0 note",
    "\u26a0 note\nmore text",
    "Done. \u26a0 careful\n",
    "plain",
    "\n\u26a0 \n",
  ]) {
    assert.equal(agyNotice(chunk(text)), undefined, text);
  }
  assert.equal(
    agyNotice({ sessionUpdate: "agent_thought_chunk", content: chunk("\u26a0 x").content }),
    undefined,
  );
  assert.equal(
    isRetryAgyNotice(agyNotice(chunk("\n\u26a0 API error (attempt 1): UNAVAILABLE (code 503)\n"))),
    true,
  );
  assert.equal(
    isRetryAgyNotice(
      agyNotice(chunk("\n\u26a0 NOT_FOUND (code 404): Requested entity was not found.\n")),
    ),
    false,
  );
  assert.equal(
    isRetryAgyNotice(
      agyNotice(
        chunk("\n\u26a0 INVALID_ARGUMENT (code 400): Request contains an invalid argument.\n"),
      ),
    ),
    false,
  );
});

test("slash commands that need a denied tool are not offered", () => {
  const update = {
    sessionUpdate: "available_commands_update",
    availableCommands: [
      "goal",
      "compact",
      "schedule",
      "browser",
      "plan",
      "learn",
      "swarm",
      "run-workflow",
    ].map((name) => ({ name, description: name })),
  };
  assert.deepEqual(
    availableCommands(update).availableCommands.map((command) => command.name),
    ["goal", "compact", "plan"],
  );
  const kept = {
    sessionUpdate: "available_commands_update",
    availableCommands: [{ name: "goal" }],
  };
  assert.equal(availableCommands(kept), kept);
});

test("a multi-line command is titled by its first line", () => {
  const run = presentToolCall(call("mcp_cowboy_RunCommand", { command: "\nnode -e '\nx\n'" }), {
    root,
  });
  assert.equal(run.title, "node -e ' …");
});

test("native file cards retain inputs and existing diff and location metadata", () => {
  for (const [name, title] of [
    ["read_file", "Read"],
    ["view_file_outline", "Outline"],
    ["view_code_item", "Inspect"],
  ]) {
    const input = { Path: "/repo/file", StartLine: 7 };
    const shown = presentDirectNativeToolCall(call(name, input));
    assert.equal(shown.kind, "read");
    assert.equal(shown.title, title + " /repo/file");
    assert.deepEqual(shown.locations, [{ path: "/repo/file", line: 7 }]);
    assert.equal(shown.rawInput, input);
  }
  for (const name of [
    "write_file",
    "edit_file",
    "replace_file_content",
    "multi_replace_file_content",
  ]) {
    const input =
      name === "write_file"
        ? { Path: "/repo/file", Content: "new" }
        : { TargetFile: "/repo/file", Edits: [{ Target: "old", Replacement: "new" }] };
    const shown = presentDirectNativeToolCall(call(name, input));
    assert.equal(shown.kind, "edit");
    assert.deepEqual(shown.content, [
      {
        type: "diff",
        path: "/repo/file",
        oldText: name === "write_file" ? null : "old",
        newText: "new",
      },
    ]);
    assert.equal(shown.rawInput, input);
    const original = call(name, input, { content: shown.content, locations: [{ path: "/other" }] });
    const preserved = presentDirectNativeToolCall(original);
    assert.equal(preserved.content, original.content);
    assert.equal(preserved.locations, original.locations);
  }
});

test("native search and activity cards have concise titles", () => {
  for (const [name, input, title, kind] of [
    ["grep_search", { Query: "needle" }, "Search needle", "read"],
    ["find_by_name", { Pattern: "*.js" }, "Find *.js", "read"],
    ["list_dir", { path: "/repo" }, "List /repo", "read"],
    ["invoke_subagent", { TypeName: "worker" }, "Subagent: worker", "other"],
    ["manage_task", { action: "list" }, "Manage task: list", "other"],
    ["generate_image", { Prompt: "a tree" }, "Generate image: a tree", "other"],
    ["ask_question", {}, "Ask question", "other"],
    ["claim_next", {}, "Claim next", "other"],
    ["list_resources", {}, "List resources", "other"],
    ["read_resource", {}, "Read resource", "other"],
    ["update_steps", {}, "Update plan", "other"],
  ]) {
    for (const original of [call(name, input), call(name, undefined, { args: input })]) {
      const shown = presentDirectNativeToolCall(original);
      assert.equal(shown.title, title);
      assert.equal(shown.rawInput, input);
      assert.equal(shown.kind, kind);
    }
  }
});

test("direct-native args become ACP rawInput for file, command, MCP and web tool cards", () => {
  const readArgs = { Path: "/repo/file", StartLine: 3 };
  const original = call("read_file", undefined, { args: readArgs });
  const read = presentDirectNativeToolCall(original);
  assert.equal(read.rawInput, readArgs);
  assert.equal(read.title, "Read /repo/file");
  assert.deepEqual(read.locations, [{ path: "/repo/file", line: 3 }]);
  assert.equal(original.rawInput, undefined, "presentation never mutates agy's update");
  const edit = presentDirectNativeToolCall(
    call("edit_file", null, {
      args: { TargetFile: "/repo/file", Edits: [{ Target: "before", Replacement: "after" }] },
    }),
  );
  assert.equal(edit.kind, "edit");
  assert.deepEqual(edit.content, [
    { type: "diff", path: "/repo/file", oldText: "before", newText: "after" },
  ]);
  const command = presentDirectNativeToolCall(
    call("run_command", undefined, { args: { CommandLine: "pwd", toolSummary: "Where am I?" } }),
  );
  assert.equal(command.kind, "execute");
  assert.equal(command.rawInput.description, "Where am I?");
  const mcp = call("mcp_cowboy_cowboy_status", undefined, {
    args: { toolSummary: "Status", field: "value" },
  });
  assert.deepEqual(presentDirectNativeToolCall(mcp).rawInput, { field: "value" });
  assert.deepEqual(presentDirectNativeToolCall(mcp, { preserveInput: true }).rawInput, mcp.args);
  const web = presentDirectNativeToolCall(
    call("search_web", undefined, { args: { query: "example", toolSummary: "Search" } }),
  );
  assert.equal(web.kind, "search", "web search remains distinct from local workspace search");
  assert.equal(web.name, "WebSearch");
  assert.equal(web.title, "example");
  assert.deepEqual(web.rawInput, { query: "example" });
  const precedence = presentDirectNativeToolCall(
    call("read_file", { Path: "/repo/raw" }, { args: { Path: "/repo/args" } }),
  );
  assert.equal(precedence.title, "Read /repo/raw");
  const namedUpdate = presentDirectNativeToolCall(
    { sessionUpdate: "tool_call_update", args: { Query: "new needle" } },
    { known: "grep_search" },
  );
  assert.equal(namedUpdate.title, "Search new needle");
  assert.equal(namedUpdate.kind, "read");
  assert.deepEqual(namedUpdate.rawInput, { Query: "new needle" });
});

test("native commands fill the execute kind independently of summaries and preserve explicit kinds", () => {
  for (const kind of [undefined, "other", "execute", "read"]) {
    for (const rawInput of [
      undefined,
      { CommandLine: "pwd" },
      { CommandLine: "pwd", toolSummary: "  Print directory  " },
      { CommandLine: "pwd", toolSummary: "unused", description: "Existing description" },
    ]) {
      const original = call("run_command", rawInput, { kind });
      const shown = presentDirectNativeToolCall(original);
      assert.equal(shown.kind, kind === "read" ? "read" : "execute");
      assert.equal(
        shown.rawInput?.description,
        rawInput?.description ?? rawInput?.toolSummary?.trim(),
      );
      assert.equal(original.kind, kind);
      assert.equal(original.rawInput, rawInput);
    }
  }
  assert.deepEqual(
    presentDirectNativeToolCall(
      { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed" },
      { known: "run_command" },
    ),
    { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", kind: "execute" },
  );
});
