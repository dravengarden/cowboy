import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  AGY_USAGE_BASE_ARGUMENTS,
  AGY_VERSION_ARGUMENTS,
  accessToken,
  agyVersion,
  cleanUsageEnvironment,
  envelope,
  GEMINI_GROUP,
  geminiGroup,
  quotaDocument,
  refusedEligibility,
  runAgy,
  usageArguments,
  usageReport,
  userAgent,
} from "./usage.mjs";

// `agy` 1.5.9 print mode on OVH for a paid Google AI Pro account whose free
// tier is `UNSUPPORTED_LOCATION` (2026-11-20).
const REFUSED = JSON.stringify({
  conversation_id: "",
  status: "ERROR",
  response: "",
  error:
    "Eligibility check failed: Your current account is not eligible for Antigravity, because it is not currently available in your location.",
  duration_seconds: 0,
  num_turns: 0,
  finished_reason: "error",
});
// Cloud Code `retrieveUserQuotaSummary` for the same account, trimmed.
const SUMMARY = {
  groups: [
    {
      buckets: [
        {
          bucketId: "3p-weekly",
          displayName: "Weekly Limit Remaining",
          window: "weekly",
          resetTime: "2026-11-27T22:13:04Z",
          remainingFraction: 1,
        },
        {
          bucketId: "3p-5h",
          displayName: "Five Hour Limit Remaining",
          window: "5h",
          resetTime: "2026-11-21T03:13:04Z",
        },
      ],
      displayName: "Claude and GPT models",
      description: "Models within this group: Claude Opus, Claude Sonnet, GPT-OSS",
    },
  ],
  description: "Within each group, models share a weekly limit and a 5-hour limit.",
};

// Cloud Code `fetchAvailableModels` for the same account (2026-11-21), trimmed
// to the fields read and a few models: Gemini models share one quota, the
// editor's completion models report no reset time, Claude has its own.
const CATALOGUE = {
  models: {
    "claude-opus-5-5-low": {
      displayName: "Claude Opus 5.5 (Low)",
      quotaInfo: { remainingFraction: 1, resetTime: "2026-11-21T17:30:19Z" },
      modelProvider: "MODEL_PROVIDER_ANTHROPIC",
    },
    "gemini-2.5-flash-lite": {
      displayName: "Gemini 3.5 Flash Lite",
      quotaInfo: { remainingFraction: 0.8738297, resetTime: "2026-11-21T15:57:43Z" },
      modelProvider: "MODEL_PROVIDER_GOOGLE",
    },
    "gemini-3.5-flash-lite": {
      displayName: "Gemini 3.5 Flash Lite",
      quotaInfo: { remainingFraction: 0.8738297, resetTime: "2026-11-21T15:57:43Z" },
      modelProvider: "MODEL_PROVIDER_GOOGLE",
    },
    "gemini-4-hydrogen-sonar": {
      quotaInfo: { remainingFraction: 0.8738297, resetTime: "2026-11-21T15:57:43Z" },
      modelProvider: "MODEL_PROVIDER_GOOGLE",
    },
    tab_flash_lite_preview: {
      quotaInfo: { remainingFraction: 1 },
      modelProvider: "MODEL_PROVIDER_GOOGLE",
    },
    "gemini-2.5-pro": {
      displayName: "Gemini 2.5 Pro",
      quotaInfo: { resetTime: "2026-11-21T15:57:43Z" },
      modelProvider: "MODEL_PROVIDER_GOOGLE",
    },
  },
};
const GEMINI = {
  name: "Gemini models",
  buckets: [
    {
      name: "Gemini 3.5 Flash Lite",
      id: "gemini-2.5-flash-lite",
      remaining_fraction: 0.8738297,
      reset_time: "2026-11-21T15:57:43Z",
    },
    {
      name: "gemini-4-hydrogen-sonar",
      id: "gemini-4-hydrogen-sonar",
      remaining_fraction: 0.8738297,
      reset_time: "2026-11-21T15:57:43Z",
    },
    // Proto3 omits a zero fraction: a reset with no fraction is spent.
    {
      name: "Gemini 2.5 Pro",
      id: "gemini-2.5-pro",
      remaining_fraction: 0,
      reset_time: "2026-11-21T15:57:43Z",
    },
  ],
};
const noModels = async () => undefined;

function home(t, token = { token: { access_token: "ya29.a0-test-access-token" } }) {
  const base = mkdtempSync(join(tmpdir(), "agy-usage-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, ".gemini/antigravity-cli"), { recursive: true });
  if (token !== null) {
    writeFileSync(
      join(base, ".gemini/antigravity-cli/antigravity-oauth-token"),
      typeof token === "string" ? token : JSON.stringify(token),
    );
  }
  return base;
}

const native = (code, text) => async () => ({ code, output: Buffer.from(`${text}\n`) });

test("print mode's eligibility refusal is recognised, nothing else", () => {
  assert.equal(refusedEligibility(1, envelope(Buffer.from(`noise\n${REFUSED}\n`))), true);
  assert.equal(refusedEligibility(0, envelope(Buffer.from(REFUSED))), true);
  assert.equal(refusedEligibility(0, { status: "SUCCESS" }), false);
  assert.equal(refusedEligibility(1, { status: "ERROR", error: "Authentication required" }), false);
  assert.equal(
    refusedEligibility(1, { status: "ERROR", error: "User location is not supported" }),
    false,
  );
  assert.equal(refusedEligibility(1, undefined), false);
});

test("the summary becomes print mode's quota document", () => {
  assert.deepEqual(quotaDocument(SUMMARY), {
    groups: [
      {
        name: "Claude and GPT models",
        buckets: [
          {
            name: "Weekly Limit Remaining",
            id: "3p-weekly",
            window: "weekly",
            remaining_fraction: 1,
            reset_time: "2026-11-27T22:13:04Z",
          },
          // Proto3 omits a zero fraction: a reset with no fraction is spent.
          {
            name: "Five Hour Limit Remaining",
            id: "3p-5h",
            window: "5h",
            remaining_fraction: 0,
            reset_time: "2026-11-21T03:13:04Z",
          },
        ],
      },
    ],
  });
  assert.equal(quotaDocument({}), undefined);
  assert.equal(quotaDocument({ groups: [{ buckets: [] }] }), undefined);
  assert.equal(quotaDocument({ groups: [{ displayName: "g", buckets: [{}] }] }), undefined);
});

test("Gemini's quota comes from the model catalogue", () => {
  assert.deepEqual(geminiGroup(CATALOGUE), GEMINI);
  assert.equal(GEMINI.name, GEMINI_GROUP);
  assert.equal(geminiGroup(undefined), undefined);
  assert.equal(geminiGroup({ models: [] }), undefined);
  assert.equal(geminiGroup({ models: { a: CATALOGUE.models["claude-opus-5-5-low"] } }), undefined);
  const odd = {
    modelProvider: "MODEL_PROVIDER_GOOGLE",
    quotaInfo: { remainingFraction: 2, resetTime: "2026-11-21T15:57:43Z" },
  };
  assert.equal(geminiGroup({ models: { odd } }), undefined);
});

test("a native report passes through, gaining Gemini when it lacks it", async (t) => {
  let asked = 0;
  const quota = async () => {
    asked += 1;
  };
  const models = async (token) => {
    assert.equal(token, "ya29.a0-test-access-token");
    return CATALOGUE;
  };
  const ok = '{"status":"SUCCESS","num_turns":0,"command":{"name":"/usage","data":{"groups":[]}}}';
  const plain = await usageReport({
    agy: "agy",
    home: home(t),
    run: native(0, ok),
    quota,
    models: noModels,
  });
  assert.equal(plain.code, 0);
  assert.equal(plain.output.toString(), `${ok}\n`);
  const gained = await usageReport({
    agy: "agy",
    home: home(t),
    run: native(0, ok),
    quota,
    models,
  });
  assert.equal(gained.code, 0);
  const parsed = JSON.parse(gained.output.toString());
  assert.equal(parsed.num_turns, 0);
  assert.deepEqual(parsed.command, { name: "/usage", data: { groups: [GEMINI] } });
  const own = JSON.stringify({
    status: "SUCCESS",
    num_turns: 0,
    command: { name: "/usage", data: { groups: [{ name: "Gemini Pro", buckets: [] }] } },
  });
  const kept = await usageReport({ agy: "agy", home: home(t), run: native(0, own), quota, models });
  assert.equal(kept.output.toString(), `${own}\n`);
  for (const [code, text] of [
    [1, '{"status":"ERROR","error":"Authentication required"}'],
    [0, "not json"],
  ]) {
    const report = await usageReport({
      agy: "agy",
      home: home(t),
      run: native(code, text),
      quota,
      models,
    });
    assert.equal(report.code, code);
    assert.equal(report.output.toString(), `${text}\n`);
  }
  assert.equal(asked, 0);
});

test("an eligibility refusal is answered from Cloud Code with agy's token", async (t) => {
  let sent;
  const agents = [];
  const report = await usageReport({
    agy: "agy",
    home: home(t),
    run: native(1, REFUSED),
    version: async () => "1.5.9",
    quota: async (token, client) => {
      sent = token;
      agents.push(client.userAgent);
      return SUMMARY;
    },
    models: async (_token, client) => {
      agents.push(client.userAgent);
      return CATALOGUE;
    },
  });
  assert.equal(sent, "ya29.a0-test-access-token");
  // Both requests carry agy's own client identity.
  assert.deepEqual(agents, ["antigravity/cli/1.5.9", "antigravity/cli/1.5.9"]);
  assert.equal(report.code, 0);
  const parsed = JSON.parse(report.output.toString());
  assert.equal(parsed.status, "SUCCESS");
  assert.equal(parsed.num_turns, 0);
  assert.equal(parsed.command.name, "/usage");
  assert.equal(parsed.command.data.groups[0].name, "Claude and GPT models");
  assert.deepEqual(parsed.command.data.groups[1], GEMINI);
  assert.ok(!report.output.toString().includes("ya29"));
  // A summary answered for agy's identity already has Gemini's groups.
  const full = {
    groups: [
      {
        displayName: "Gemini Models",
        buckets: [
          {
            bucketId: "gemini-weekly",
            displayName: "Weekly Limit Remaining",
            window: "weekly",
            resetTime: "2026-11-28T10:57:43Z",
            remainingFraction: 0.83,
          },
        ],
      },
      ...SUMMARY.groups,
    ],
  };
  const native2 = await usageReport({
    agy: "agy",
    home: home(t),
    run: native(1, REFUSED),
    version: async () => "1.5.9",
    quota: async () => full,
    models: async () => CATALOGUE,
  });
  const groups = JSON.parse(native2.output.toString()).command.data.groups;
  assert.deepEqual(
    groups.map((group) => group.name),
    ["Gemini Models", "Claude and GPT models"],
  );
  // Without the catalogue the summary alone is the report.
  const alone = await usageReport({
    agy: "agy",
    home: home(t),
    run: native(1, REFUSED),
    quota: async () => SUMMARY,
    models: noModels,
  });
  assert.equal(JSON.parse(alone.output.toString()).command.data.groups.length, 1);
});

test("without a token or a summary agy's own refusal stands", async (t) => {
  const refused = native(1, REFUSED);
  for (const [token, quota] of [
    [null, async () => SUMMARY],
    ["not json", async () => SUMMARY],
    [{ token: { access_token: "short" } }, async () => SUMMARY],
    [{ token: { access_token: "ya29.a0-test-access-token" } }, async () => undefined],
    [{ token: { access_token: "ya29.a0-test-access-token" } }, async () => ({ error: {} })],
  ]) {
    const report = await usageReport({
      agy: "agy",
      home: home(t, token),
      run: refused,
      quota,
      models: async () => CATALOGUE,
    });
    assert.equal(report.code, 1);
    assert.equal(report.output.toString(), `${REFUSED}\n`);
  }
  assert.equal(await accessToken("/nonexistent"), undefined);
});

test("the client identity is agy's own version, else the bare name", async (t) => {
  assert.equal(userAgent("1.5.9"), "antigravity/cli/1.5.9");
  assert.equal(userAgent(undefined), "antigravity");
  const base = home(t);
  const script = (name, body) => {
    const path = join(base, name);
    writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return path;
  };
  assert.deepEqual(AGY_VERSION_ARGUMENTS, ["--version"]);
  assert.equal(await agyVersion(script("ok", `[ "$1" = --version ] && echo 1.5.9`)), "1.5.9");
  assert.equal(await agyVersion(script("noise", "echo 'agy 1.5.9; rm -rf'")), undefined);
  assert.equal(await agyVersion(script("fails", "echo 1.5.9; exit 2")), undefined);
  assert.equal(await agyVersion(join(base, "missing")), undefined);
  assert.equal(await agyVersion(script("slow", "exec sleep 30"), { timeoutMs: 100 }), undefined);
});

test("print mode runs with private per-invocation log dir and bounded output", async (t) => {
  const base = home(t);
  const tmpRoot = join(base, "tmp");
  mkdirSync(tmpRoot, { recursive: true });
  const agy = join(base, "agy");
  writeFileSync(
    agy,
    [
      "#!/bin/sh",
      `printf '%s\n' "$*"`,
      'log_file="$6"',
      'log_dir=$(dirname "$log_file")',
      `stat -c '%a' "$log_dir" 2>/dev/null || stat -f '%Lp' "$log_dir"`,
      'printf "log" > "$log_file"',
      "exit 3",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const { code, output } = await runAgy(agy, { tmpRoot });
  assert.equal(code, 3);
  const [argvLine, modeLine] = output.toString().trim().split("\n");
  assert.equal(modeLine, "700");
  const prefix = `${AGY_USAGE_BASE_ARGUMENTS.join(" ")} --log-file `;
  assert.ok(argvLine.startsWith(prefix), argvLine);
  const logFile = argvLine.slice(prefix.length);
  assert.notEqual(logFile, "/tmp/agy-usage.log");
  assert.ok(logFile.startsWith(join(tmpRoot, "cowboy-agy-usage-")), logFile);
  assert.ok(logFile.endsWith("/agy-usage.log"), logFile);
  assert.deepEqual(usageArguments(logFile), [...AGY_USAGE_BASE_ARGUMENTS, "--log-file", logFile]);
  // Private log directory is cleaned up after child exit.
  assert.equal(existsSync(logFile), false);
  assert.deepEqual(readdirSync(tmpRoot), []);

  const missing = await runAgy(join(base, "missing"), { tmpRoot });
  assert.equal(missing.code, null);
  assert.deepEqual(readdirSync(tmpRoot), []);

  const slow = join(base, "slow");
  writeFileSync(slow, "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
  assert.equal((await runAgy(slow, { timeoutMs: 100, tmpRoot })).code, null);
  assert.deepEqual(readdirSync(tmpRoot), []);
});

test("cleanUsageEnvironment strips proxy jemalloc preload before spawning agy", () => {
  const cleaned = cleanUsageEnvironment({
    HOME: "/tmp/h",
    LD_PRELOAD: "/usr/lib/x86_64-linux-gnu/libjemalloc.so.2",
    MALLOC_CONF: "narenas:1",
    COWBOY_NODE_ALLOCATOR: "jemalloc",
  });
  assert.equal(cleaned.HOME, "/tmp/h");
  assert.equal("LD_PRELOAD" in cleaned, false);
  assert.equal("MALLOC_CONF" in cleaned, false);
  assert.equal("COWBOY_NODE_ALLOCATOR" in cleaned, false);
});

test("renewing usage preserves quota endpoint authentication and rate-limit refusals", async (t) => {
  for (const [status, error] of [
    [401, "Authentication required"],
    [403, "Authentication required"],
    [429, "Rate limited"],
  ]) {
    const reply = await usageReport({
      agy: "agy",
      home: home(t),
      run: native(1, REFUSED),
      quota: async (_token, { onStatus }) => {
        onStatus(status);
        return undefined;
      },
      models: async () => undefined,
    });
    assert.equal(reply.code, 1);
    assert.deepEqual(envelope(reply.output), { status: "ERROR", error });
  }
});
