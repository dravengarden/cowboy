import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sessionMcpServers } from "./mcp.mjs";
import {
  localControlPlaneArguments,
  localControlPlaneInitialize,
  localControlPlaneName,
} from "./memory.mjs";

test("remote Matrix control plane replaces stale native entries, independently of Zion", async () => {
  const entries = ["cowboy", "matrix", "zion", "docs"].map((name) => ({
    name,
    placement: "runtime",
    config: { url: "https://example.test" },
  }));
  const launch = (memory) => sessionMcpServers(entries, { memory, controlPlaneName: "matrix" });
  const zion = await launch("zion");
  assert.deepEqual(
    zion.map(({ name }) => name),
    ["docs", "matrix"],
  );
  assert.deepEqual(zion[1].argv, ["cowboy", "mcp"]);
  // The legacy memory backend still owns its original address; the old
  // control-plane name is unambiguous in that case.
  assert.deepEqual(
    (await launch("matrix")).map(({ name }) => name),
    ["docs", "cowboy"],
  );
  assert.deepEqual(
    await sessionMcpServers(entries, { managed: true, controlPlaneName: "matrix" }),
    [],
  );
});

test("local Matrix mounting denies the stale server without replacing native settings", async (t) => {
  assert.equal(localControlPlaneName("/fixture/context"), "matrix");
  assert.equal(localControlPlaneName("/fixture/context", "zion"), "matrix");
  assert.equal(localControlPlaneName("/fixture/context", "matrix"), "cowboy");
  assert.equal(localControlPlaneName(undefined, "zion"), undefined);
  const stage = await mkdtemp(join(tmpdir(), "matrix-native-settings-"));
  t.after(() => rm(stage, { recursive: true, force: true }));
  const settings = {
    permissions: { deny: ["Write"] },
    deniedMcpServers: [{ serverName: "other-denied" }],
  };
  const expected = {
    ...settings,
    deniedMcpServers: [...settings.deniedMcpServers, { serverName: "cowboy" }],
  };
  const original = join(stage, "original.json");
  await writeFile(original, JSON.stringify(settings));
  const native = await localControlPlaneArguments(
    ["--print", "--settings", original],
    "matrix",
    stage,
  );
  assert.deepEqual(native.slice(0, 2), ["--print", "--settings"]);
  assert.notEqual(native[2], original);
  assert.deepEqual(JSON.parse(await readFile(native[2], "utf8")), expected);
  assert.deepEqual(JSON.parse(await readFile(original, "utf8")), settings);
  const fresh = await localControlPlaneArguments(["--print"], "matrix", stage);
  assert.deepEqual(JSON.parse(await readFile(fresh[2], "utf8")), {
    deniedMcpServers: [{ serverName: "cowboy" }],
  });
  const initializer = ["--await-initialize", "--initialize-fields=settings,disallowedTools"];
  assert.deepEqual(await localControlPlaneArguments(initializer, "matrix", stage), initializer);
  const frame = {
    type: "control_request",
    request: {
      subtype: "initialize",
      settings,
      disallowedTools: ["Write"],
      mcpServers: { matrix: { command: "stale" }, docs: { command: "docs" } },
    },
  };
  const patched = localControlPlaneInitialize(frame, initializer, "matrix");
  assert.deepEqual(patched.request.settings, expected);
  assert.deepEqual(patched.request.disallowedTools, ["Write"]);
  assert.deepEqual(patched.request.mcpServers, {
    matrix: { command: "cowboy", args: ["mcp"] },
    docs: { command: "docs" },
  });
  assert.deepEqual(frame.request.settings, settings);
  assert.deepEqual(await localControlPlaneArguments(["--print"], "cowboy", stage), ["--print"]);
  assert.equal(localControlPlaneInitialize(frame, initializer, "cowboy"), frame);
});
