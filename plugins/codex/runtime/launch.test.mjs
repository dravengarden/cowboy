import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  AGENT_CALLS_PROMPT,
  agentApiConfiguration,
  agentCallsConfiguration,
  agentCallsPrompt,
  API_KEY_AUTH_REQUEST,
  applyAwaitedMcpServers,
  applyDefaultAuthRequest,
  AWAIT_MCP_SERVERS_ENV,
  awaitedMcpServerNames,
  defaultAuthRequest,
  managedMcpOverrides,
  managedRuleViolations,
  splitConfigurationArguments,
  userCodexConfig,
} from "./launch.mjs";
import { spawnSync } from "node:child_process";
import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  agentApiServerName,
  alternateMemoryServerDisableArguments,
  injectedMcpServerNames,
} from "./memory.mjs";
import { formatObservationHeaders } from "./otel-headers.mjs";
import {
  CODEX_OBSERVATION_ENV,
  CODEX_OBSERVATION_HEADER,
  REFRESH_REFUSED_URL,
  codexObservationConfiguration,
  hasEnvDumpingNodeDebug,
  hasExplicitCodexOtelPolicy,
  parseObservationBinding,
  probeCodexOtelConfig,
  readBoundedRegularFile,
  resolveCodexObservation,
  tomlHasOtelPolicy,
} from "./otel-observation.mjs";
import { nativeMcpServerNames, nativeMcpServers } from "./memory.mjs";

test("Cowboy MCP follows native execution placement without copying credentials", () => {
  assert.deepEqual(agentApiConfiguration(), []);
  const remote = agentApiConfiguration({
    environmentId: "fixture-target",
    cwd: "/target/project",
    callContext: "/runtime/must-not-copy",
  });
  assert.match(remote[1], /environment_id="fixture-target"/);
  assert.match(remote[1], /cwd="\/target\/project"/);
  assert.match(remote[1], /env=\{COWBOY_CALL_CONTEXT=""\}/);
  assert.doesNotMatch(remote[1], /runtime\/must-not-copy|env_vars/);
  const local = agentApiConfiguration({ callContext: "/private/context" });
  assert.match(local[1], /env_vars=\["MATRIX_CALL_CONTEXT","COWBOY_CALL_CONTEXT"\]/);
  assert.doesNotMatch(local[1], /private\/context|environment_id/);
  assert.match(local[1], /command="cowboy",args=\["mcp"\]/);
  assert.throws(() => agentApiConfiguration({ environmentId: "target" }), /working directory/);
});

test("Cowboy MCP avoids native table merges with existing server configuration", () => {
  const args = agentApiConfiguration({
    environmentId: "target",
    cwd: "/project",
    servers: ["cowboy", "cowboy_session", "cowboy_session_2", "other"],
  });
  assert.deepEqual(args.slice(0, 2), ["-c", "mcp_servers.cowboy.enabled=false"]);
  assert.match(args[3], /^mcp_servers.matrix=\{/);
  assert.doesNotMatch(args.join(" "), /mcp_servers.other|\.url=|\.env=/);
  assert.deepEqual(agentApiConfiguration({ servers: ["cowboy"] }), []);
  const occupied = agentApiConfiguration({
    callContext: "/fixture/context",
    servers: ["matrix", "matrix_session", "matrix_session_2", "cowboy", "other"],
  });
  assert.deepEqual(occupied.slice(0, 4), [
    "-c",
    "mcp_servers.cowboy.enabled=false",
    "-c",
    "mcp_servers.matrix.enabled=false",
  ]);
  assert.match(occupied[5], /^mcp_servers.matrix_session_3=\{/);
  const fresh = agentApiConfiguration({ callContext: "/fixture/context" });
  assert.equal(fresh.length, 2, "no override tables for absent servers");
  assert.match(fresh[1], /^mcp_servers.matrix=\{/);
  const legacyMemory = agentApiConfiguration({
    callContext: "/fixture/context",
    servers: ["matrix", "cowboy"],
    memoryServer: "matrix",
  });
  assert.deepEqual(legacyMemory.slice(0, 2), ["-c", "mcp_servers.cowboy.enabled=false"]);
  assert.equal(legacyMemory.length, 4);
  assert.match(legacyMemory[3], /^mcp_servers.matrix_session=\{/);
});

test("managed profile refuses sandbox-bypassing allow rules", () => {
  const home = mkdtempSync(join(tmpdir(), "codex-managed-"));
  const rules = join(home, "rules");
  mkdirSync(rules);
  writeFileSync(
    join(rules, "default.rules"),
    'prefix_rule(pattern=["git", "status"], decision="prompt")\n',
  );
  assert.deepEqual(managedRuleViolations([rules, join(home, "missing")]), []);
  writeFileSync(
    join(rules, "extra.rules"),
    'prefix_rule(pattern=["nix", "shell"], decision = "allow")\n',
  );
  assert.deepEqual(managedRuleViolations([rules]), [join(rules, "extra.rules")]);
});

test("managed profile disables every configured MCP server by exact name", () => {
  assert.deepEqual(managedMcpOverrides("[]"), []);
  assert.deepEqual(
    managedMcpOverrides(JSON.stringify([{ name: "chrome-devtools" }, { name: "matrix_2" }])),
    ["-c", "mcp_servers.chrome-devtools.enabled=false", "-c", "mcp_servers.matrix_2.enabled=false"],
  );
  assert.throws(() => managedMcpOverrides('[{"name":"a.b"}]'), /cannot disable/);
  assert.throws(() => managedMcpOverrides('{"servers":[]}'), /could not read/);
});

test("managed profile arguments keep validated configuration pairs", () => {
  const split = splitConfigurationArguments([
    "-c",
    "sandbox_mode=read-only",
    "-c",
    "features.hooks=false",
  ]);
  assert.deepEqual(split.configuration, [
    "-c",
    "sandbox_mode=read-only",
    "-c",
    "features.hooks=false",
  ]);
  assert.deepEqual(split.arguments, []);
});

test("ordinary sessions learn Cowboy calls without replacing user instructions", () => {
  const added = agentCallsConfiguration(["-c", "approval_policy=never"], "");
  assert.equal(added[0], "-c");
  assert.match(added[1], /^developer_instructions="/);
  // The value is a TOML basic string the native CLI parses back intact.
  assert.equal(JSON.parse(added[1].slice("developer_instructions=".length)), AGENT_CALLS_PROMPT);
  assert.match(AGENT_CALLS_PROMPT, /`matrix review`/);
  assert.match(AGENT_CALLS_PROMPT, /`cowboy review`/);
  assert.match(AGENT_CALLS_PROMPT, /`cowboy claude --help`/);
  assert.doesNotMatch(AGENT_CALLS_PROMPT, /cowboy codex/);
  // Reviews are opt-in, skipping is the default, and the always-on text is a
  // pointer rather than a manual.
  assert.match(AGENT_CALLS_PROMPT, /Skip it by default/);
  assert.match(
    AGENT_CALLS_PROMPT,
    /read-only second opinion.*when requested or opted in by project guidance/,
  );
  assert.doesNotMatch(AGENT_CALLS_PROMPT, /at most once per task|missed bug/);
  assert.match(AGENT_CALLS_PROMPT, /`skipped:` line, or if the command is missing, say nothing/);
  assert.match(AGENT_CALLS_PROMPT, /cowboy review --ask/);
  assert.match(AGENT_CALLS_PROMPT, /Never run hidden `codex exec`, `codex review` or `claude -p`/);
  assert.ok(AGENT_CALLS_PROMPT.length < 900, AGENT_CALLS_PROMPT.length);
  assert.doesNotMatch(AGENT_CALLS_PROMPT, /capabilities|"schema"/);
  // The user's own developer instructions, or Cowboy's, are never replaced.
  assert.deepEqual(
    agentCallsConfiguration([], 'model = "x"\ndeveloper_instructions = "mine"\n'),
    [],
  );
  assert.deepEqual(agentCallsConfiguration(["-c", 'developer_instructions="cowboy"'], ""), []);
  // A commented-out key is not a setting.
  assert.equal(agentCallsConfiguration([], '# developer_instructions = "old"\n').length, 2);
});

test("the Review Plugin renders Codex's guidance with Claude as its peer", () => {
  const { guidance } = JSON.parse(
    readFileSync(new URL("../../review/contract.json", import.meta.url), "utf8"),
  );
  const prompt = agentCallsPrompt({
    schema: 1,
    calls: { profiles: [{ guidance }] },
  });
  assert.match(
    prompt,
    /Matrix MCP \(matrix_read, help:'calls'\); CLI fallback `matrix claude --help`/,
  );
  assert.match(prompt, /`cowboy claude --help`/);
  assert.doesNotMatch(prompt, /\{\{|cowboy codex/);
  assert.equal(
    prompt,
    guidance.replaceAll("{{peer_command}}", "claude").replaceAll("{{peer}}", "Claude"),
  );
  // One resident pointer line; the review policy is read on demand from
  // calls.capabilities().review_selection.
  assert.match(prompt, /Cross-provider asks, reviews and delegation/);
  assert.match(prompt, /Never run hidden `codex exec`, `codex review` or `claude -p`/);
  assert.doesNotMatch(prompt, /review_selection|risk:'high'|opus-max|sol-6-2-max/);
  assert.ok(prompt.length < 240, prompt.length);
  assert.equal(agentCallsPrompt(null), AGENT_CALLS_PROMPT);
  const added = agentCallsConfiguration([], "", prompt);
  assert.equal(JSON.parse(added[1].slice("developer_instructions=".length)), prompt);
});

test("only a projected API key selects the adapter's API-key login", () => {
  // A ChatGPT account, valid or expired, must reach ACP authRequired.
  assert.equal(defaultAuthRequest({}), undefined);
  assert.equal(defaultAuthRequest({ OPENAI_API_KEY: "  " }), undefined);
  assert.equal(defaultAuthRequest({ DEFAULT_AUTH_REQUEST: API_KEY_AUTH_REQUEST }), undefined);
  for (const name of ["OPENAI_API_KEY", "CODEX_API_KEY"]) {
    assert.equal(defaultAuthRequest({ [name]: "sk-fixture" }), API_KEY_AUTH_REQUEST);
  }
  assert.deepEqual(JSON.parse(API_KEY_AUTH_REQUEST), { methodId: "api-key" });
  // A request carrying its own key, or another method, is kept as declared.
  const inline = JSON.stringify({
    methodId: "api-key",
    _meta: { "api-key": { apiKey: "sk-inline" } },
  });
  assert.equal(defaultAuthRequest({ DEFAULT_AUTH_REQUEST: inline }), inline);
  const chatgpt = JSON.stringify({ methodId: "chat-gpt" });
  assert.equal(defaultAuthRequest({ DEFAULT_AUTH_REQUEST: chatgpt }), chatgpt);
  assert.throws(
    () => defaultAuthRequest({ DEFAULT_AUTH_REQUEST: "{" }),
    /Invalid default Codex authentication request/,
  );

  const chatgptAccount = { DEFAULT_AUTH_REQUEST: API_KEY_AUTH_REQUEST };
  applyDefaultAuthRequest(chatgptAccount);
  assert.equal("DEFAULT_AUTH_REQUEST" in chatgptAccount, false);
  const keyAccount = { OPENAI_API_KEY: "sk-fixture" };
  applyDefaultAuthRequest(keyAccount);
  assert.equal(keyAccount.DEFAULT_AUTH_REQUEST, API_KEY_AUTH_REQUEST);
});

test("the package no longer declares an unconditional API-key login", () => {
  const manifest = JSON.parse(readFileSync(new URL("../provider.json", import.meta.url), "utf8"));
  assert.equal("DEFAULT_AUTH_REQUEST" in manifest.runtime.environment, false);
  assert.deepEqual(manifest.authentication.environment_projection, {
    OPENAI_API_KEY: "api_key",
  });
});

test("the bridge identifies its injected MCP servers", () => {
  assert.equal(agentApiServerName([]), "matrix");
  assert.equal(agentApiServerName(["cowboy"]), "matrix");
  assert.equal(agentApiServerName(["matrix"]), "matrix_session");
  assert.equal(
    agentApiServerName(["cowboy", "matrix", "matrix_session", "matrix_session_2"]),
    "matrix_session_3",
  );
  const matrix = {
    server: "matrix",
    tools: ["memory_search"],
    enableTools: true,
  };
  const listed = [];
  const listServers = () => {
    listed.push(true);
    return ["cowboy", "chrome-devtools"];
  };
  assert.deepEqual(injectedMcpServerNames({ cowboy: true, memory: matrix, listServers }), [
    "matrix_session",
    "matrix",
  ]);
  assert.deepEqual(
    injectedMcpServerNames({ cowboy: true, memory: { ...matrix, server: "zion" }, listServers }),
    ["matrix", "zion"],
  );
  // The injected Cowboy name avoids the Matrix name exactly as the bridge does.
  assert.deepEqual(
    injectedMcpServerNames({
      cowboy: true,
      memory: { ...matrix, server: "matrix_session" },
      listServers: () => ["matrix"],
    }),
    ["matrix_session_2", "matrix_session"],
  );
  // Matrix without enabled tools injects no MCP server; recall still works.
  assert.deepEqual(
    injectedMcpServerNames({
      cowboy: true,
      memory: { ...matrix, enableTools: false },
      listServers: () => [],
    }),
    ["matrix"],
  );
  listed.length = 0;
  assert.deepEqual(injectedMcpServerNames({ cowboy: false, memory: matrix, listServers }), [
    "matrix",
  ]);
  assert.deepEqual(injectedMcpServerNames({ cowboy: false, memory: null, listServers }), []);
  assert.equal(listed.length, 0, "only Cowboy MCP naming lists native servers");
  // Injected names do not include configured user servers.
  assert.doesNotMatch(
    JSON.stringify(injectedMcpServerNames({ cowboy: true, memory: null, listServers })),
    /chrome-devtools/,
  );

  const environment = { [AWAIT_MCP_SERVERS_ENV]: '["stale"]' };
  applyAwaitedMcpServers([], environment);
  assert.equal(AWAIT_MCP_SERVERS_ENV in environment, false);
  applyAwaitedMcpServers(["cowboy", "matrix"], environment);
  assert.deepEqual(JSON.parse(environment[AWAIT_MCP_SERVERS_ENV]), ["cowboy", "matrix"]);
});

test("ordinary startup awaits enabled configured and injected servers", () => {
  const native = [
    { name: "chrome-devtools", enabled: true },
    { name: "openaiDeveloperDocs", enabled: true },
    { name: "disabled", enabled: false },
    { name: "overridden", enabled: true },
    { name: "a.b", enabled: true },
    { name: "cowboy", enabled: true },
  ];
  const configuration = ["-c", "mcp_servers.overridden.enabled=false"];
  assert.deepEqual(
    awaitedMcpServerNames(
      native,
      configuration,
      ["cowboy_session", "matrix", "binding", "a.b", "matrix"],
      true,
    ),
    ["chrome-devtools", "openaiDeveloperDocs", "cowboy_session", "matrix", "binding"],
  );
  assert.deepEqual(awaitedMcpServerNames(native, configuration, [], false), [
    "chrome-devtools",
    "openaiDeveloperDocs",
    "cowboy",
  ]);
  assert.deepEqual(awaitedMcpServerNames([], [], [], false), []);
});

test("memory transition only disables an alternate native MCP server that exists", () => {
  assert.deepEqual(alternateMemoryServerDisableArguments("zion", []), []);
  assert.deepEqual(alternateMemoryServerDisableArguments("zion", ["chrome-devtools"]), []);
  assert.deepEqual(alternateMemoryServerDisableArguments("zion", ["matrix", "other"]), [
    "-c",
    "mcp_servers.matrix.enabled=false",
  ]);
  assert.deepEqual(alternateMemoryServerDisableArguments("matrix", ["zion"]), [
    "-c",
    "mcp_servers.zion.enabled=false",
  ]);
  assert.deepEqual(alternateMemoryServerDisableArguments("custom", ["matrix", "zion"]), []);
});

test("memory startup does not await the native server disabled by the transition alias", () => {
  const native = [
    { name: "matrix", enabled: true },
    { name: "zion", enabled: true },
    { name: "other", enabled: true },
  ];
  for (const server of ["zion", "matrix"]) {
    const memory = { server, enableTools: true };
    const injected = injectedMcpServerNames({ cowboy: false, memory });
    assert.deepEqual(awaitedMcpServerNames(native, [], injected, false, memory), [server, "other"]);
    const alternate = server === "zion" ? "matrix" : "zion";
    assert.deepEqual(awaitedMcpServerNames([], [], [...injected, alternate], false, memory), [
      server,
    ]);
    // Without injected memory tools the bridge does not disable either
    // alias, and explicitly configured user servers still need startup wait.
    assert.deepEqual(awaitedMcpServerNames(native, [], [], false, { server, enableTools: false }), [
      "matrix",
      "zion",
      "other",
    ]);
  }
  assert.deepEqual(awaitedMcpServerNames(native, [], ["zion"], false, null), [
    "matrix",
    "zion",
    "other",
  ]);
  const zion = { server: "zion", enableTools: true };
  const injected = injectedMcpServerNames({
    cowboy: true,
    memory: zion,
    listServers: () => ["cowboy"],
  });
  assert.deepEqual(injected, ["matrix", "zion"]);
  assert.deepEqual(
    awaitedMcpServerNames([{ name: "cowboy", enabled: true }], [], injected, true, zion),
    injected,
  );
});

test("Cowboy core MCP uses the verified CLI alongside binding servers", () => {
  const args = agentApiConfiguration({
    environmentId: "target",
    cwd: "/project",
    command: "/nix/store/cli/bin/cowboy",
  });
  assert.match(args[1], /command="\/nix\/store\/cli\/bin\/cowboy"/);
});

test("codex manifest opts into signed request observation binding", () => {
  const manifest = JSON.parse(readFileSync(new URL("../provider.json", import.meta.url), "utf8"));
  assert.equal(manifest.runtime.environment[CODEX_OBSERVATION_ENV], "codex-otlp-http-v1");
});

test("parseObservationBinding accepts only valid loopback v1 bindings", () => {
  const valid = JSON.stringify({
    schema: 1,
    logs_endpoint: "http://127.0.0.1:4318/v1/logs",
    header_name: CODEX_OBSERVATION_HEADER,
    header_value: "secret-token-123",
  });
  const parsed = parseObservationBinding(valid);
  assert.deepEqual(parsed, {
    schema: 1,
    logs_endpoint: "http://127.0.0.1:4318/v1/logs",
    header_name: CODEX_OBSERVATION_HEADER,
    header_value: "secret-token-123",
  });
  for (const bad of [
    "",
    "{",
    JSON.stringify({
      schema: 2,
      logs_endpoint: "http://127.0.0.1:4318/v1/logs",
      header_name: CODEX_OBSERVATION_HEADER,
      header_value: "x",
    }),
    JSON.stringify({
      schema: 1,
      logs_endpoint: "https://example.com/v1/logs",
      header_name: CODEX_OBSERVATION_HEADER,
      header_value: "x",
    }),
    JSON.stringify({
      schema: 1,
      logs_endpoint: "http://127.0.0.1:4318/v1/traces",
      header_name: CODEX_OBSERVATION_HEADER,
      header_value: "x",
    }),
    JSON.stringify({
      schema: 1,
      logs_endpoint: "http://127.0.0.1:4318/v1/logs?q=1",
      header_name: CODEX_OBSERVATION_HEADER,
      header_value: "x",
    }),
    JSON.stringify({
      schema: 1,
      logs_endpoint: "http://127.0.0.1:4318/v1/logs",
      header_name: "authorization",
      header_value: "x",
    }),
    JSON.stringify({
      schema: 1,
      logs_endpoint: "http://127.0.0.1:4318/v1/logs",
      header_name: CODEX_OBSERVATION_HEADER,
      header_value: "bad\nvalue",
    }),
  ]) {
    assert.equal(parseObservationBinding(bad), null, bad);
  }
});

test("codex observation respects explicit user/project/managed OTel policies and fails closed", async () => {
  const root = mkdtempSync(join(tmpdir(), "codex-otel-test-"));
  const home = join(root, "home");
  const cleanProject = join(root, "clean-proj");
  const policyProject = join(root, "policy-proj");
  mkdirSync(home, { recursive: true });
  mkdirSync(join(cleanProject, ".git"), { recursive: true });
  mkdirSync(join(policyProject, ".git"), { recursive: true });
  mkdirSync(join(policyProject, ".codex"), { recursive: true });
  writeFileSync(join(policyProject, ".codex", "config.toml"), '[otel]\nexporter = "none"\n');
  const helper = join(root, "codex-otel-headers");
  writeFileSync(helper, "#!/bin/sh\nexit 0\n");
  chmodSync(helper, 0o755);

  const bindingRaw = JSON.stringify({
    schema: 1,
    logs_endpoint: "http://127.0.0.1:51234/v1/logs",
    header_name: CODEX_OBSERVATION_HEADER,
    header_value: "super-secret-value",
  });
  const baseEnv = {
    HOME: root,
    CODEX_HOME: home,
    [CODEX_OBSERVATION_ENV]: bindingRaw,
  };
  const emptyProbe = async () => ({ config: {}, origins: {}, layers: [], requirements: {} });

  // Clean environment attaches exporter via headers_helper with zero secrets in argv.
  const attached = await resolveCodexObservation({
    codexPath: "/exact/codex",
    configuration: ["-c", "approval_policy=never"],
    cwd: cleanProject,
    env: baseEnv,
    helperPath: helper,
    probeConfig: emptyProbe,
  });
  assert.equal(attached.keepEnv, true);
  assert.ok(attached.args.length >= 6);
  assert.doesNotMatch(attached.args.join(" "), /super-secret-value/);
  assert.ok(attached.args.includes("otel.log_user_prompt=false"));
  assert.ok(attached.args.includes("otel.log_agent_responses=false"));
  assert.ok(attached.args.includes("otel.log_sse_deltas=false"));
  // Every -c pair matches codex-acp's strict configuration regex.
  const validated = splitConfigurationArguments(attached.args);
  assert.deepEqual(validated.arguments, []);

  // Project `.codex/config.toml` declaring `[otel] exporter = "none"` declines.
  const declinedProject = await resolveCodexObservation({
    codexPath: "/exact/codex",
    configuration: [],
    cwd: policyProject,
    env: baseEnv,
    helperPath: helper,
    probeConfig: emptyProbe,
  });
  assert.deepEqual(declinedProject, { args: [], keepEnv: false });

  // Effective managed requirements or user config exporter declines.
  assert.equal(
    await hasExplicitCodexOtelPolicy({
      codexPath: "/exact/codex",
      cwd: cleanProject,
      env: baseEnv,
      probeConfig: async () => ({
        config: { otel: { exporter: "none" } },
        origins: {},
        layers: [],
        requirements: {},
      }),
    }),
    true,
  );
  assert.equal(
    await hasExplicitCodexOtelPolicy({
      codexPath: "/exact/codex",
      cwd: cleanProject,
      env: baseEnv,
      probeConfig: async () => ({
        config: {},
        origins: {},
        layers: [],
        requirements: { otel: { headers_helper: "/opt/corp/helper" } },
      }),
    }),
    true,
  );
  // Probe failure fails closed.
  assert.equal(
    await hasExplicitCodexOtelPolicy({
      codexPath: "/exact/codex",
      cwd: cleanProject,
      env: baseEnv,
      probeConfig: async () => null,
    }),
    true,
  );
  // Explicit `-c otel.*` or `OTEL_*` env declines.
  assert.equal(
    await hasExplicitCodexOtelPolicy({
      codexPath: "/exact/codex",
      configuration: ["-c", 'otel.exporter="none"'],
      cwd: cleanProject,
      env: baseEnv,
      probeConfig: emptyProbe,
    }),
    true,
  );
  assert.equal(
    await hasExplicitCodexOtelPolicy({
      codexPath: "/exact/codex",
      cwd: cleanProject,
      env: { ...baseEnv, OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318" },
      probeConfig: emptyProbe,
    }),
    true,
  );
  // Commented-out TOML does not count as an OTel policy.
  assert.equal(tomlHasOtelPolicy('# [otel]\n# exporter = "none"\nmodel = "gpt-6.2-sol"\n'), false);
  assert.equal(tomlHasOtelPolicy('[otel]\nexporter = "none"\n'), true);

  // Dynamic headers helper emits exact JSON header map from env without disk/argv secrets.
  assert.deepEqual(JSON.parse(formatObservationHeaders(baseEnv)), {
    [CODEX_OBSERVATION_HEADER]: "super-secret-value",
  });
  const helperScript = fileURLToPath(new URL("./otel-headers.mjs", import.meta.url));
  const res = spawnSync(process.execPath, [helperScript], {
    env: { PATH: process.env.PATH, [CODEX_OBSERVATION_ENV]: bindingRaw },
    encoding: "utf8",
  });
  assert.equal(res.status, 0);
  assert.deepEqual(JSON.parse(res.stdout), {
    [CODEX_OBSERVATION_HEADER]: "super-secret-value",
  });
  assert.throws(
    () =>
      codexObservationConfiguration({
        binding: parseObservationBinding(bindingRaw),
        helperPath: "relative",
      }),
    /absolute/,
  );
});

test("codex OTLP observation handles inline/quoted/malformed TOML, FIFOs, NODE_DEBUG, execution descriptors, and malformed probe replies fail-closed", async () => {
  assert.equal(tomlHasOtelPolicy('otel = { exporter = "none" }\n'), true);
  assert.equal(tomlHasOtelPolicy('["otel"]\nexporter = "none"\n'), true);
  assert.equal(tomlHasOtelPolicy("['otel']\nheaders_helper = '/bin/true'\n"), true);
  assert.equal(tomlHasOtelPolicy('["otel"."exporter"]\nendpoint = "http://x"\n'), true);
  assert.equal(
    tomlHasOtelPolicy('model = "gpt-6.2-sol"\n[otel]\nlog_user_prompt = false\n'),
    false,
  );
  assert.equal(tomlHasOtelPolicy('otel = { exporter = "unterminated\n'), true);
  assert.equal(tomlHasOtelPolicy("[broken\n"), true);

  assert.equal(hasEnvDumpingNodeDebug({}), false);
  assert.equal(hasEnvDumpingNodeDebug({ NODE_DEBUG: "child_process" }), true);
  assert.equal(hasEnvDumpingNodeDebug({ NODE_DEBUG_NATIVE: "http" }), true);

  const dir = mkdtempSync(join(tmpdir(), "codex-otel-hardening-"));
  try {
    const helper = join(dir, "codex-otel-headers");
    writeFileSync(helper, "#!/bin/sh\n", { mode: 0o755 });
    const home = join(dir, "home");
    const project = join(dir, "project");
    mkdirSync(join(project, ".codex"), { recursive: true });
    mkdirSync(home, { recursive: true });
    const validBinding = JSON.stringify({
      schema: 1,
      logs_endpoint: "http://127.0.0.1:4318/v1/logs",
      header_name: CODEX_OBSERVATION_HEADER,
      header_value: "secret-token-xyz",
    });
    const cleanProbe = async () => ({ config: {}, origins: {}, layers: [], requirements: null });

    const withDebug = await resolveCodexObservation({
      codexPath: "/usr/bin/codex",
      cwd: project,
      env: { CODEX_HOME: home, NODE_DEBUG: "child_process" },
      rawBinding: validBinding,
      helperPath: helper,
      probeConfig: cleanProbe,
    });
    assert.deepEqual(withDebug, { args: [], keepEnv: false });

    const withExec = await resolveCodexObservation({
      codexPath: "/usr/bin/codex",
      cwd: project,
      env: { CODEX_HOME: home, COWBOY_EXECUTION_DESCRIPTOR: "/tmp/exec.json" },
      rawBinding: validBinding,
      helperPath: helper,
      probeConfig: cleanProbe,
    });
    assert.deepEqual(withExec, { args: [], keepEnv: false });

    for (const bad of [
      null,
      {},
      { config: null, requirements: null },
      { config: {} },
      { config: {}, requirements: "bad" },
      { config: {}, origins: "bad", requirements: null },
      { config: {}, layers: "bad", requirements: null },
    ]) {
      const res = await resolveCodexObservation({
        codexPath: "/usr/bin/codex",
        cwd: project,
        env: { CODEX_HOME: home },
        rawBinding: validBinding,
        helperPath: helper,
        probeConfig: async () => bad,
      });
      assert.deepEqual(res, { args: [], keepEnv: false });
    }

    const bigConfig = join(project, ".codex", "config.toml");
    writeFileSync(bigConfig, "# " + "a".repeat(300 * 1024) + "\n");
    assert.equal(readBoundedRegularFile(bigConfig).status, "unreadable");
    assert.equal(
      await hasExplicitCodexOtelPolicy({
        codexPath: "/usr/bin/codex",
        cwd: project,
        env: { CODEX_HOME: home },
        probeConfig: cleanProbe,
      }),
      true,
    );

    rmSync(bigConfig);
    const fifoRes = spawnSync("mkfifo", [bigConfig]);
    if (fifoRes.status === 0) {
      assert.equal(readBoundedRegularFile(bigConfig).status, "unreadable");
      assert.equal(
        await hasExplicitCodexOtelPolicy({
          codexPath: "/usr/bin/codex",
          cwd: project,
          env: { CODEX_HOME: home },
          probeConfig: cleanProbe,
        }),
        true,
      );
    }
    rmSync(bigConfig, { force: true });

    const fakeCodex = join(dir, "fake-codex.mjs");
    writeFileSync(
      fakeCodex,
      `#!${process.execPath}
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const mode = process.env.FAKE_PROBE_MODE || "ok";
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id === 1) {
    if (process.env.CODEX_REFRESH_TOKEN_URL_OVERRIDE !== ${JSON.stringify(REFRESH_REFUSED_URL)}) {
      process.exit(2);
    }
    if (!process.argv.includes("approval_policy=never")) {
      process.exit(3);
    }
    process.stdout.write(JSON.stringify({ id: 1, result: { ok: true } }) + "\\n");
  } else if (msg.id === 2) {
    if (mode === "null_frame") {
      process.stdout.write("null\\n");
      return;
    }
    if (mode === "null_result") {
      process.stdout.write(JSON.stringify({ id: 2, result: null }) + "\\n");
      return;
    }
    process.stdout.write(JSON.stringify({ id: 2, result: { config: {}, origins: {}, layers: [] } }) + "\\n");
  } else if (msg.id === 3) {
    if (mode === "missing_requirements") {
      process.stdout.write(JSON.stringify({ id: 3, result: {} }) + "\\n");
      return;
    }
    process.stdout.write(JSON.stringify({ id: 3, result: { requirements: null } }) + "\\n");
  }
});
`,
      { mode: 0o755 },
    );
    const ok = await probeCodexOtelConfig(
      fakeCodex,
      project,
      { ...process.env, FAKE_PROBE_MODE: "ok" },
      3000,
      ["-c", "approval_policy=never"],
    );
    assert.deepEqual(ok, { config: {}, origins: {}, layers: [], requirements: null });
    for (const mode of ["null_frame", "null_result", "missing_requirements"]) {
      const bad = await probeCodexOtelConfig(
        fakeCodex,
        project,
        { ...process.env, FAKE_PROBE_MODE: mode },
        3000,
        ["-c", "approval_policy=never"],
      );
      assert.equal(bad, null, `expected probe to fail closed on ${mode}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("codex OTLP round-2 hardening: strict TOML scalars/duplicates, ordered probe layers, bounded userCodexConfig, and credential-free mcp list", async () => {
  // Invalid bare scalars and duplicate keys/tables fail closed
  assert.equal(tomlHasOtelPolicy("x = nope\n"), true);
  assert.equal(tomlHasOtelPolicy('model = "a"\nmodel = "b"\n'), true);
  assert.equal(tomlHasOtelPolicy("[a]\nx = 1\n[a]\ny = 2\n"), true);
  assert.equal(tomlHasOtelPolicy("count = 42\nenabled = true\nratio = 0.5\n"), false);

  const dir = mkdtempSync(join(tmpdir(), "codex-otel-r2-"));
  try {
    // userCodexConfig refuses oversized and FIFO files without hanging
    const bigHome = join(dir, "big-home");
    mkdirSync(bigHome, { recursive: true });
    writeFileSync(join(bigHome, "config.toml"), "# " + "z".repeat(300 * 1024) + "\n");
    assert.deepEqual(userCodexConfig({ CODEX_HOME: bigHome }), { status: "unreadable", text: "" });

    const fifoHome = join(dir, "fifo-home");
    mkdirSync(fifoHome, { recursive: true });
    const fifoPath = join(fifoHome, "config.toml");
    if (spawnSync("mkfifo", [fifoPath]).status === 0) {
      assert.deepEqual(userCodexConfig({ CODEX_HOME: fifoHome }), {
        status: "unreadable",
        text: "",
      });
    }

    // nativeMcpServerNames strips COWBOY_PRIVATE_CODEX_REQUEST_OBSERVATION and -c otel.* overrides
    const fakeMcp = join(dir, "fake-mcp.mjs");
    writeFileSync(
      fakeMcp,
      `#!${process.execPath}
if (process.env.COWBOY_PRIVATE_CODEX_REQUEST_OBSERVATION) process.exit(11);
if (process.argv.some((a) => a.startsWith("otel."))) process.exit(12);
process.stdout.write(JSON.stringify([{ name: "srv1" }, { name: "srv2", enabled: false }]));
`,
      { mode: 0o755 },
    );
    const prevObs = process.env[CODEX_OBSERVATION_ENV];
    process.env[CODEX_OBSERVATION_ENV] = "secret-must-not-leak";
    try {
      const names = nativeMcpServerNames(fakeMcp, [
        "-c",
        'otel.exporter={"otlp-http"={endpoint="http://127.0.0.1:9/v1/logs"}}',
        "-c",
        "approval_policy=never",
      ]);
      assert.deepEqual(names, ["srv1", "srv2"]);
      assert.deepEqual(nativeMcpServers(fakeMcp, []), [
        { name: "srv1", enabled: true },
        { name: "srv2", enabled: false },
      ]);
    } finally {
      if (prevObs === undefined) delete process.env[CODEX_OBSERVATION_ENV];
      else process.env[CODEX_OBSERVATION_ENV] = prevObs;
    }

    // Probe rejects misordered id=2 before initialize, omitted origins/layers, and malformed layer entries
    const fakeProbe = join(dir, "fake-probe-r2.mjs");
    writeFileSync(
      fakeProbe,
      `#!${process.execPath}
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const mode = process.env.FAKE_R2_MODE;
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id === 1) {
    if (mode === "out_of_order") {
      process.stdout.write(JSON.stringify({ id: 2, result: { config: {}, origins: {}, layers: [] } }) + "\\n");
      process.stdout.write(JSON.stringify({ id: 3, result: { requirements: null } }) + "\\n");
      return;
    }
    process.stdout.write(JSON.stringify({ id: 1, result: { ok: true } }) + "\\n");
  } else if (msg.id === 2) {
    if (mode === "missing_origins") {
      process.stdout.write(JSON.stringify({ id: 2, result: { config: {}, layers: [] } }) + "\\n");
    } else if (mode === "missing_layers") {
      process.stdout.write(JSON.stringify({ id: 2, result: { config: {}, origins: {} } }) + "\\n");
    } else if (mode === "bad_layer") {
      process.stdout.write(JSON.stringify({ id: 2, result: { config: {}, origins: {}, layers: ["bad"] } }) + "\\n");
    }
  } else if (msg.id === 3) {
    process.stdout.write(JSON.stringify({ id: 3, result: { requirements: null } }) + "\\n");
  }
});
`,
      { mode: 0o755 },
    );
    for (const mode of ["out_of_order", "missing_origins", "missing_layers", "bad_layer"]) {
      const res = await probeCodexOtelConfig(
        fakeProbe,
        dir,
        { ...process.env, FAKE_R2_MODE: mode },
        2000,
      );
      assert.equal(res, null, `expected fail-closed null for ${mode}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("codex OTLP round-3 hardening: scalar-then-table conflict, impossible dates, empty layer objects, and O(input) long table headers", async () => {
  assert.equal(tomlHasOtelPolicy("a = 1\n[a]\nb = 2\n"), true);
  assert.equal(tomlHasOtelPolicy("d = 2026-02-30\n"), true);
  assert.equal(tomlHasOtelPolicy("d = 2026-02-28\n"), false);
  // Long table header with many keys must stay fast and bounded
  const longHeader =
    `[${"a".repeat(500)}]\n` + Array.from({ length: 200 }, (_, i) => `k${i} = ${i}\n`).join("");
  assert.equal(tomlHasOtelPolicy(longHeader), false);

  // Empty/incomplete layer object in config/read must fail closed
  const dir = mkdtempSync(join(tmpdir(), "codex-otel-r3-"));
  try {
    const home = join(dir, "home");
    mkdirSync(home, { recursive: true });
    assert.equal(
      await hasExplicitCodexOtelPolicy({
        codexPath: "/usr/bin/codex",
        cwd: dir,
        env: { CODEX_HOME: home },
        probeConfig: async () => ({ config: {}, origins: {}, layers: [{}], requirements: null }),
      }),
      true,
    );
    assert.equal(
      await hasExplicitCodexOtelPolicy({
        codexPath: "/usr/bin/codex",
        cwd: dir,
        env: { CODEX_HOME: home },
        probeConfig: async () => ({
          config: {},
          origins: {},
          layers: [{ name: { type: "user", file: "relative/config.toml" }, config: {} }],
          requirements: null,
        }),
      }),
      true,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
