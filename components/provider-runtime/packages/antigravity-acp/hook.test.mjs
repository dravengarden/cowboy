import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  ALLOWED_TOOLS,
  DENIAL_REASON,
  DIRECT_URL_DENIAL_REASON,
  decide,
  URL_DENIAL_REASON,
  URL_FETCH_CONFINED_ENV,
  URL_FETCH_TOOLS,
  WEB_TOOLS,
} from "./hook.mjs";

const hook = fileURLToPath(new URL("./hook.mjs", import.meta.url));
const input = (name, args = {}) => JSON.stringify({ toolCall: { name, args } });

test("only the cowboy server's tools and ask_question are allowed", () => {
  for (const name of ALLOWED_TOOLS) assert.deepEqual(decide(input(name)), { decision: "allow" });
  assert.equal(ALLOWED_TOOLS.length, 9);
  // The session's extensions are tools of the same server.
  for (const name of [
    "mcp_cowboy_cowboy_read",
    "mcp_cowboy_memory_search",
    "mcp_cowboy_suger_read",
  ]) {
    assert.deepEqual(decide(input(name)), { decision: "allow" }, name);
  }
  for (const name of [
    "read_file",
    "run_command",
    "write_file",
    "invoke_subagent",
    "schedule",
    "swarm",
    "run_workflow",
    "read_browser_page",
    "open_browser_url",
    "browser_subagent",
    "mcp_cowboy_ReadFile ",
    "mcp_other_ReadFile",
    "mcp_cowboy_",
    "mcp_cowboy_a b",
    "mcp_cowboy_x.y",
    "ReadFile",
    "constructor",
    "__proto__",
    "",
  ]) {
    assert.equal(decide(input(name)).decision, "deny", name);
  }
});

test("a denied built-in with a Cowboy alternative names it", () => {
  for (const name of ["invoke_subagent", "define_subagent", "swarm", "run_workflow"]) {
    const { decision, reason } = decide(input(name));
    assert.equal(decision, "deny", name);
    assert.match(reason, /calls\.start/, name);
  }
  assert.match(
    decide(input("schedule", { DurationSeconds: 60 })).reason,
    /scheduled Matrix message/,
  );
  assert.match(decide(input("manage_task")).reason, /RunCommand with\s+wait_seconds/);
  const delegation = decide(input("invoke_subagent")).reason;
  assert.match(delegation, /review\.start/);
  assert.match(delegation, /queue\.submit/);
  assert.match(delegation, /notify:true and end your turn/);
  assert.match(delegation, /mcp_matrix_Subagent/);
  // The denial is shown to subagents too: it must not send them to a tool that
  // refuses them.
  assert.match(delegation, /A subagent cannot start another subagent/);
  assert.match(delegation, /isolated Target Git worktrees/);
  assert.match(decide(input("execute_url")).reason, /search_web/);
  assert.equal(decide(input("read_file")).reason, DENIAL_REASON);
  // An inherited property name is no reason.
  assert.equal(decide(input("constructor")).reason, DENIAL_REASON);
});

test("search_web is allowed; URL fetches require network-level confinement", () => {
  assert.deepEqual(WEB_TOOLS, ["search_web", "read_url_content", "view_content_chunk"]);
  assert.deepEqual(URL_FETCH_TOOLS, ["read_url_content", "view_content_chunk"]);
  assert.deepEqual(decide(input("search_web", { query: "acp spec" })), { decision: "allow" });

  // Without kernel private-IP confinement (direct mode / default), URL fetches fail closed.
  assert.deepEqual(decide(input("view_content_chunk", { document_id: "d1", position: 2 })), {
    decision: "deny",
    reason: DIRECT_URL_DENIAL_REASON,
  });
  assert.deepEqual(decide(input("read_url_content", { Url: "https://example.com/docs" })), {
    decision: "deny",
    reason: DIRECT_URL_DENIAL_REASON,
  });

  // With network-level confinement enabled, public http(s) URL reads and chunks are allowed.
  assert.deepEqual(
    decide(input("view_content_chunk", { document_id: "d1", position: 2 }), {
      urlFetchConfined: true,
    }),
    { decision: "allow" },
  );
  for (const args of [
    { Url: "https://example.com/docs" },
    { url: "http://example.com" },
    { Url: "https://example.com", toolSummary: "Read the docs" },
  ]) {
    assert.deepEqual(
      decide(input("read_url_content", args), { urlFetchConfined: true }),
      { decision: "allow" },
      JSON.stringify(args),
    );
  }

  // Managed read-only calls still deny URL fetches even if urlFetchConfined is set.
  assert.equal(
    decide(input("read_url_content", { Url: "https://example.com" }), {
      managed: true,
      urlFetchConfined: true,
    }).decision,
    "deny",
  );
  assert.equal(
    decide(input("view_content_chunk", { document_id: "d1", position: 2 }), {
      managed: true,
      urlFetchConfined: true,
    }).decision,
    "deny",
  );
});

test("a confined URL read names only http(s) URLs", () => {
  for (const args of [
    {},
    undefined,
    { Url: "file:///etc/passwd" },
    { Url: "ftp://example.com" },
    { Url: "javascript:alert(1)" },
    { Url: "not a url" },
    { Url: 7 },
    { Url: "https://example.com", BaseUrl: "file:///home" },
    { Url: `https://example.com/${"a".repeat(9000)}` },
  ]) {
    const decision = decide(input("read_url_content", args), { urlFetchConfined: true });
    assert.equal(decision.decision, "deny", JSON.stringify(args));
    assert.equal(decision.reason, URL_DENIAL_REASON);
  }
});

test("malformed input is denied", () => {
  for (const value of [
    undefined,
    "",
    "{",
    "null",
    "[]",
    '{"toolCall":null}',
    '{"toolCall":{"name":7}}',
    '{"toolCall":{"name":["mcp_cowboy_ReadFile"]}}',
    '{"name":"mcp_cowboy_ReadFile"}',
    `${input("mcp_cowboy_ReadFile")}${" ".repeat(1024 * 1024)}`,
  ]) {
    const decision = decide(value);
    assert.equal(decision.decision, "deny");
    assert.match(decision.reason, /matrix/);
  }
});

test("the hook process prints one decision and fails closed", () => {
  const run = (stdin, extraEnv = {}) => {
    const env = { ...process.env, COWBOY_HOOK_PROFILE: "ordinary", ...extraEnv };
    if (!(URL_FETCH_CONFINED_ENV in extraEnv)) delete env[URL_FETCH_CONFINED_ENV];
    const result = spawnSync(process.execPath, [hook], {
      input: stdin,
      env,
      encoding: "utf8",
    });
    assert.equal(result.status, 0);
    return JSON.parse(result.stdout).decision;
  };
  assert.equal(run(input("mcp_cowboy_RunCommand")), "allow");
  assert.equal(run(input("search_web", { query: "acp" })), "allow");
  assert.equal(run(input("read_url_content", { Url: "https://example.com" })), "deny");
  assert.equal(run(input("view_content_chunk", { document_id: "d1", position: 1 })), "deny");
  assert.equal(
    run(input("read_url_content", { Url: "https://example.com" }), {
      [URL_FETCH_CONFINED_ENV]: "1",
    }),
    "allow",
  );
  assert.equal(
    run(input("view_content_chunk", { document_id: "d1", position: 1 }), {
      [URL_FETCH_CONFINED_ENV]: "1",
    }),
    "allow",
  );
  assert.equal(
    run(input("read_url_content", { Url: "file:///etc/passwd" }), {
      [URL_FETCH_CONFINED_ENV]: "1",
    }),
    "deny",
  );
  assert.equal(
    run(input("read_url_content", { Url: "https://example.com" }), {
      COWBOY_HOOK_PROFILE: "read-only-v1",
      [URL_FETCH_CONFINED_ENV]: "1",
    }),
    "deny",
  );
  assert.equal(run(input("run_command")), "deny");
  assert.equal(run("not json"), "deny");
  assert.equal(run(""), "deny");
  assert.equal(run(Buffer.alloc(2 * 1024 * 1024, 0x20)), "deny");
});

test("executor questions are denied with the planner directive, without changing ordinary or managed policy", () => {
  const question = input("ask_question");
  assert.equal(decide(question).decision, "allow");
  assert.equal(decide(question, { managed: true }).decision, "deny");
  for (const mode of [undefined, "direct-native"]) {
    const result = decide(question, { executor: true, mode });
    assert.equal(result.decision, "deny");
    assert.match(result.reason, /STATUS: needs_context/);
  }
});
