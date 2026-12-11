import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { codexObservation } from "../plugins/codex/runtime/memory.mjs";
import { claudeObservation, memoryToolNames } from "../plugins/claude-code/runtime/memory.mjs";
test("Claude allows only the installed Zion tools when enabled", () => {
  const config = {
    server: "zion",
    tools: ["memory_search", "memory_get", "memory_put", "memory_forget"],
    enableTools: true,
  };
  assert.deepEqual(
    memoryToolNames(config),
    ["search", "get", "put", "forget"].map((name) => "mcp__zion__memory_" + name),
  );
  assert.deepEqual(memoryToolNames({ ...config, enableTools: false }), []);
  assert.deepEqual(memoryToolNames(null), []);
});
test("native capture accepts public completions and excludes thinking and images", () => {
  assert.equal(
    codexObservation({
      method: "item/completed",
      params: { item: { type: "reasoning", text: "private" } },
    }),
    null,
  );
  assert.deepEqual(
    codexObservation({
      method: "item/completed",
      params: { item: { type: "agentMessage", text: "Public answer" } },
    }),
    ["assistant", "Public answer"],
  );
  assert.deepEqual(
    claudeObservation({
      type: "assistant",
      message: {
        content: [
          { type: "thinking", thinking: "private" },
          { type: "image", data: "binary" },
          { type: "text", text: "Public answer" },
        ],
      },
    }),
    ["assistant", "Public answer"],
  );
  assert.equal(
    claudeObservation({
      type: "stream_event",
      event: { type: "thinking_delta" },
    }),
    null,
  );
});

test("only memory.mjs imports the memory client package in a Provider runtime", () => {
  // The runtime builds rewrite that one file's package import to a bundled
  // copy; any other module importing the package fails once packaged.
  for (const plugin of ["claude-code", "codex"]) {
    const directory = new URL(`../plugins/${plugin}/runtime/`, import.meta.url);
    for (const name of readdirSync(directory)) {
      if (!/\.m?js$/.test(name) || name.includes(".test.") || name === "memory.mjs") {
        continue;
      }
      const source = readFileSync(new URL(name, directory), "utf8");
      assert.doesNotMatch(
        source,
        /from "@cowboy\/memory-client"/,
        `${plugin}/runtime/${name} must import the memory client through memory.mjs`,
      );
    }
  }
});

test("standard Claude launches always disable native automatic memory", () => {
  // Zion is the only long-term memory. The launcher must force the switch
  // after the inherited environment, independent of whether Zion opens.
  const source = readFileSync(
    new URL("../plugins/claude-code/runtime/launch.mjs", import.meta.url),
    "utf8",
  );
  const block = source.match(/const environment = \{\n\s+\.\.\.process\.env,\n([\s\S]*?)\n\s+\};/);
  assert.ok(block, "launcher environment block not found");
  assert.match(block[1], /^\s+CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",$/m);
  assert.doesNotMatch(block[1], /\.\.\.process\.env/);
  const rest = source.slice(block.index + block[0].length);
  assert.doesNotMatch(rest, /CLAUDE_CODE_DISABLE_AUTO_MEMORY/);
  assert.doesNotMatch(source.slice(0, block.index), /CLAUDE_CODE_DISABLE_AUTO_MEMORY/);
});
