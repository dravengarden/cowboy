/**
 * Synthetic Cockpit review dataset. These are Controller/ACP records, not
 * presentation-specific rows. The real app's derive(), latestPlan(),
 * pendingPermissions(), usageLimits() and managed-call selectors can read them.
 * No network requests, real transcripts or user credentials are involved.
 */
import type {
  AcpUpdate,
  ConfigOption,
  ContentBlock,
  Envelope,
  Event,
  PermissionOption,
  PlanEntry,
  SessionMeta,
  Status,
  TurnUsage,
  WireQueued,
} from "@cowboy/web/protocol";
import type { WidgetDocument } from "../../../contracts/widget-v1";
import type { WidgetRowData } from "@cowboy/web/widgets/widgetRows";
import type { ManagedCallDetail } from "@cowboy/web/managedCalls";
import {
  DEMO_PROVIDERS,
  demoConfigOptions,
  demoPreset,
  type DemoProviderId,
} from "../fixtures/providerFacts";
import {
  createDemoMachines,
  createDemoUsageSnapshot,
  DEMO_NOW,
  DEMO_WORKSPACES,
  machinesWithSessions,
  type LiveScenarioId,
  type LiveScenarioState,
  type MockCodeFile,
  type MockQueueWire,
} from "./mockCowboyFixtures";

export const COCKPIT_SCENARIOS = [
  "workspace",
  "approval",
  "empty",
] as const satisfies readonly LiveScenarioId[];
export const COCKPIT_CASES = ["full", "short", "tools", "recovery", "empty", "loading"] as const;
export type CockpitTranscriptCase = (typeof COCKPIT_CASES)[number];

export interface CockpitSeed {
  scenario: LiveScenarioId;
  provider: DemoProviderId;
  preset?: string;
  transcriptCase: CockpitTranscriptCase;
}

// Epoch ids are deliberately fixture-local and deterministic, like Controller
// session ids. Surface keys (conv, worker-m1...) are *not* wire session ids.
const sid = (minutesAgo: number) => `sess-${DEMO_NOW - minutesAgo * 60_000}`;
export const COCKPIT_IDS = {
  main: sid(94),
  native: sid(61),
  codec: sid(58),
  fork: sid(32),
  review: sid(18),
  priorReview: sid(20),
  retry: sid(145),
  garden: sid(420),
  logs: sid(22),
  archived: sid(10_080),
} as const;
export const COCKPIT_BRANCH = "feat/cardea-v3-outbox";
export const CODEC_FILE = "crates/cardea-proto/src/v3.rs";
export const OUTBOX_FILE = "crates/cardea-worker/src/outbox.rs";
export const OUTBOX_COMMAND =
  "nix develop -c cargo test --locked -p cardea-worker --test apns_outbox_drain";
export const VERIFY_COMMAND = "nix develop -c cargo test --workspace --locked";
export const APPROVAL_COMMAND = "nix develop -c wrangler deploy --env staging --dry-run";
export const REVIEW_CALL_ID = "call-fixture-0001";
export const REVIEW_REQUEST_ID = "req-fixture-review-0001";
export const REVIEW_REVISION = "3b66c29f19a02be8dd299c9b8c187c804ad5f64c";
export const MAIN_PROMPT =
  "Finish the Cardea v3 cutover: keep legacy v2 clients working until the strict flag is enabled, and stop retrying terminal APNs 410 responses. Please include the regression tests, review findings and staging dry-run. 暂时不要发布生产环境。";
export const PLAN_LABELS = [
  "Read the v3 decoder and APNs outbox state machine",
  "Add regression coverage for strict v3 and legacy compatibility",
  "Apply terminal 410 outbox transition and run tests",
  "Review iOS inbox snapshots and schema parity",
  "Prepare staging dry-run; wait for operator approval",
] as const;
export const MAIN_EDIT_TEXT =
  "Finish the APNs 410 terminal-state regression test; include the 503 retry control. Don't deploy.";
export const FINAL_REPLY =
  "The outbox regression suite is green: **12 passed, 0 failed**. A 410 response is terminal; 503 still retries. The staging dry-run is the only remaining step.";
export const TEST_OUTPUT =
  "running 12 tests\ntest terminal_410_does_not_retry ... ok\ntest service_unavailable_backs_off ... ok\ntest duplicate_delivery_is_idempotent ... ok\n\ntest result: ok. 12 passed; 0 failed; 0 ignored; finished in 1.42s";
export const TEST_FAILURE =
  "running 12 tests\ntest terminal_410_does_not_retry ... FAILED\n\nthread 'terminal_410_does_not_retry' panicked at crates/cardea-worker/tests/apns_outbox_drain.rs:184:5:\nassertion `left == right` failed\n  left: Pending { attempts: 1 }\n right: Terminal410\n\ntest result: FAILED. 11 passed; 1 failed; finished in 1.37s";

const usage = (input: number, output: number, cached: number): TurnUsage => ({
  total_tokens: input + output,
  input_tokens: input,
  output_tokens: output,
  cached_input_tokens: cached,
  uncached_input_tokens: input - cached,
  cache_write_tokens: null,
  reasoning_tokens: Math.min(output, 320),
});

const update = (u: AcpUpdate): Event => ({ kind: "update", update: u });
const user = (text: string, origin: object = { actor: "human", source: "composer" }): Event =>
  update({
    sessionUpdate: "user_message_chunk",
    content: { type: "text", text },
    promptOrigin: origin,
  });
const assistant = (text: string): Event =>
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const thought = (text: string): Event =>
  update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text } });
const finish = (input = 28_400, output = 2_112, cached = 23_040): Event => ({
  kind: "turn_end",
  stop_reason: "end_turn",
  usage: usage(input, output, cached),
});
const plan = (labels: readonly string[], done: number, active = true): Event => {
  const entries: PlanEntry[] = labels.map((content, index) => ({
    content,
    priority: index < 3 ? "high" : "medium",
    status: index < done ? "completed" : active && index === done ? "in_progress" : "pending",
  }));
  return update({ sessionUpdate: "plan", entries });
};

/** ACP tool requests and subsequent tool_call_updates, including the raw
 * result envelopes produced by native shell/MCP adapters. */
function tool(
  id: string,
  name: string,
  kind: string,
  title: string,
  rawInput: object,
  status = "in_progress",
): Event {
  return update({
    sessionUpdate: "tool_call",
    toolCallId: id,
    name,
    kind,
    title,
    rawInput,
    status,
  });
}
function result(id: string, rawOutput: unknown, status = "completed"): Event {
  return update({ sessionUpdate: "tool_call_update", toolCallId: id, status, rawOutput });
}
function bash(
  id: string,
  command: string,
  cwd: string,
  output: string,
  exitCode: number,
  durationMs: number,
): Event[] {
  return [
    tool(id, "Bash", "execute", command, { command, cwd, timeout_ms: 120_000 }),
    result(
      id,
      {
        stdout: output,
        stderr: exitCode ? "error: test failed; rerun with --test apns_outbox_drain" : "",
        exitCode,
        duration_ms: durationMs,
      },
      exitCode ? "failed" : "completed",
    ),
  ];
}
function read(id: string, path: string, text: string, offset = 1): Event[] {
  return [
    tool(id, "Read", "read", path, { file_path: path, offset, limit: 120 }),
    result(id, { content: [{ type: "text", text }], duration_ms: 9 }),
  ];
}

const APPROVAL_OPTIONS: PermissionOption[] = [
  { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
  { optionId: "reject_once", name: "Deny", kind: "reject_once" },
];
function permission(id: string, toolId: string, command: string): Event {
  return {
    kind: "permission_request",
    request_id: id,
    tool_call: {
      toolCallId: toolId,
      title: command,
      name: "Bash",
      kind: "execute",
      rawInput: { command },
    },
    options: APPROVAL_OPTIONS,
  };
}

const codecBefore = "    if header.version == 2 { return decode_legacy_v2(bytes); }";
const codecAfter = [
  "    if header.version < 3 {",
  "        if policy.require_v3_cbor { return Err(CodecError::DowngradeRejected(header.version)); }",
  "        return decode_legacy_v2(bytes);",
  "    }",
].join("\n");
const codeContext =
  "pub fn decode_envelope_v3(bytes: &[u8], policy: CodecPolicy) -> Result<Envelope, CodecError> {\n    let header = EnvelopeHeader::parse(bytes)?;";
const codeEnd = "    decode_canonical_cbor(&bytes[HEADER_LEN..])\n}";
export const COCKPIT_CODE_FILES: readonly MockCodeFile[] = [
  {
    path: CODEC_FILE,
    status: "modified",
    additions: 4,
    deletions: 1,
    content: [codeContext, codecAfter, codeEnd, ""].join("\n"),
    diff: [
      "diff --git a/" + CODEC_FILE + " b/" + CODEC_FILE,
      "--- a/" + CODEC_FILE,
      "+++ b/" + CODEC_FILE,
      "@@ -121,5 +121,8 @@",
      ...codeContext.split("\n").map((l) => " " + l),
      "-" + codecBefore,
      ...codecAfter.split("\n").map((l) => "+" + l),
      ...codeEnd.split("\n").map((l) => " " + l),
    ].join("\n"),
  },
  {
    path: OUTBOX_FILE,
    status: "modified",
    additions: 2,
    deletions: 1,
    content:
      "match response.status() {\n    410 => mark_terminal_410(row.id).await?,\n    503 => retry_later(row.id).await?,\n    _ => record_result(row.id).await?,\n}\n",
    diff:
      "diff --git a/" +
      OUTBOX_FILE +
      " b/" +
      OUTBOX_FILE +
      "\n--- a/" +
      OUTBOX_FILE +
      "\n+++ b/" +
      OUTBOX_FILE +
      "\n@@ -118,4 +118,5 @@\n match response.status() {\n-    410 | 503 => retry_later(row.id).await?,\n+    410 => mark_terminal_410(row.id).await?,\n+    503 => retry_later(row.id).await?,\n     _ => record_result(row.id).await?,\n }",
  },
];

const MARKDOWN_REPORT = [
  "The codec change is scoped to the strict-policy branch. **Legacy clients are unchanged when strict mode is off.**",
  "",
  "### Verification · hawk (isolated worktree)",
  "",
  "| Test | Result | Wall time |",
  "| --- | --- | ---: |",
  "| `v3_roundtrip` | 128/128 passed | 0.12s |",
  "| `legacy_compatibility` | 24/24 passed | 0.08s |",
  "| `apns_outbox_drain` | 11/12 passed (investigating 410) | 1.37s |",
  "",
  "The first two suites passed; the outbox failure is reproducible in the local test harness. No production writes were made.",
  "",
  "```rust",
  codeContext,
  codecAfter,
  codeEnd,
  "```",
  "",
  "> 兼容模式必须继续接受旧客户端；只有明确启用严格模式才拒绝旧版本。",
  "",
  "Next: finish the 410 regression, confirm the review finding and prepare a staging-only dry-run.",
].join("\n");

const worktree = (machine: string, slug: string) =>
  machine === "falcon"
    ? `/Users/demo/src/worktrees/columbus/cardea/${slug}`
    : machine === "ovh"
      ? `/opt/agent/worktrees/stormbird/${slug}`
      : `/srv/storage/fast0/agent/worktrees/columbus/cardea/feat/${slug}`;

function seedSession(
  id: string,
  provider: DemoProviderId,
  machine: string,
  workspace: (typeof DEMO_WORKSPACES)[keyof typeof DEMO_WORKSPACES],
  title: string,
  slug: string,
  status: Status,
  context: number,
  extra: Partial<SessionMeta> = {},
): SessionMeta {
  const facts = DEMO_PROVIDERS[provider];
  return {
    id,
    title,
    provider,
    provider_account_id: facts.account,
    provider_version: facts.manifest.version,
    provider_generation_digest: `sha256:${(Object.keys(DEMO_PROVIDERS).indexOf(provider) + 10).toString(16).repeat(64)}`,
    machine_id: machine,
    workspace_id: workspace.id,
    workspace_name: workspace.display_name,
    workspace_source_path: workspace.canonical_path,
    cwd: worktree(machine, slug),
    origin: "web",
    status,
    supports_current_turn: true,
    context_used: context,
    context_size: facts.contextSize,
    usage: { used: context, size: facts.contextSize, raw: null, observed_at_ms: DEMO_NOW - 45_000 },
    ...extra,
  };
}

function makeReview(main: SessionMeta): ManagedCallDetail {
  const reviewUsage = usage(39_264, 3_536, 30_720);
  return {
    call_id: REVIEW_CALL_ID,
    request_id: REVIEW_REQUEST_ID,
    provider: "codex",
    provider_account_id: DEMO_PROVIDERS.codex.account,
    purpose: "review",
    labels: { task: "Cardea v3 regression review" },
    preset: "astra-max",
    configuration: { ...demoPreset("codex", "astra-max").values },
    placement: {
      parent_session_id: main.id,
      machine_id: "hawk",
      workspace_id: DEMO_WORKSPACES.cardea.id,
    },
    child_session_id: COCKPIT_IDS.review,
    state: "completed",
    created_at_ms: DEMO_NOW - 135_000,
    updated_at_ms: DEMO_NOW - 58_000,
    started_at_ms: DEMO_NOW - 132_000,
    finished_at_ms: DEMO_NOW - 58_000,
    input_revision: REVIEW_REVISION,
    runtime_machine_id: "hawk",
    provider_version: DEMO_PROVIDERS.codex.manifest.version,
    error: null,
    usage: reviewUsage,
    result: {
      stop_reason: "end_turn",
      usage: reviewUsage,
      review_input: { root: main.cwd, base: "origin/main", task: "cardea-v3-regression" },
      text: "Approve with one low-priority finding. Strict v3 preserves compatibility when disabled; add a metric assertion for the terminal outbox path.",
      structured: {
        verdict: "approve",
        summary: "No blocking correctness or compatibility findings.",
        findings: [
          {
            severity: "low",
            title: "Assert the terminal-state metric",
            file: OUTBOX_FILE,
            line_start: 119,
            line_end: 119,
            body: "The state transition is covered, but verify the terminal_410 counter increments exactly once on replay.",
          },
        ],
      },
    },
  };
}

function makePriorReview(main: SessionMeta): ManagedCallDetail {
  return {
    call_id: "call-fixture-0000",
    request_id: "req-fixture-review-0000",
    provider: "claude-code",
    provider_account_id: DEMO_PROVIDERS["claude-code"].account,
    purpose: "review",
    labels: { task: "Cardea v3 regression review · first attempt" },
    configuration: { ...demoPreset("claude-code", "opus-high").values },
    preset: "opus-high",
    placement: {
      parent_session_id: main.id,
      machine_id: "hawk",
      workspace_id: DEMO_WORKSPACES.cardea.id,
    },
    child_session_id: COCKPIT_IDS.priorReview,
    state: "failed",
    created_at_ms: DEMO_NOW - 230_000,
    started_at_ms: DEMO_NOW - 226_000,
    updated_at_ms: DEMO_NOW - 192_000,
    finished_at_ms: DEMO_NOW - 192_000,
    input_revision: REVIEW_REVISION,
    runtime_machine_id: "hawk",
    provider_version: DEMO_PROVIDERS["claude-code"].manifest.version,
    error: {
      code: "provider-overloaded",
      detail: "HTTP 529 overloaded_error: review ended before a result was returned.",
    },
    result: null,
  };
}

function mainHistory(main: SessionMeta, review: ManagedCallDetail, short: boolean): Event[] {
  const events: Event[] = [
    user("Before editing, inventory the workspace and give me a proposed plan."),
    ...bash(
      "tc-0001",
      "git status --short --branch && git log -1 --oneline",
      main.cwd,
      "## " + COCKPIT_BRANCH + "\n3b66c29 test: capture outbox retry regression",
      0,
      31,
    ),
    assistant(
      "The worktree is clean and isolated. I'll keep the codec and notification changes in separate commits. The iOS snapshot work can run on falcon.",
    ),
    finish(9200, 492, 8192),
  ];
  if (!short) {
    // Long, meaningful scrollback with varied turns, Markdown and CJK. These
    // are distinct checkpoints, not lorem ipsum or repeated copies of a turn.
    const checkpoints = [
      [
        "Compare the old and new envelope fixtures.",
        "The v2 fixture is 612 bytes; canonical v3 is 284 bytes. Both decode to the same registration fields.",
      ],
      [
        "What about malformed input?",
        "The decoder tests cover truncated headers, trailing bytes and unknown versions. No change to the legacy compatibility default.",
      ],
      [
        "请检查 iPhone 横屏中审批卡片的文本是否会截断。",
        "Falcon's snapshot test covers narrow portrait and landscape layouts. The longer Chinese caption wraps to two lines rather than clipping.",
      ],
      [
        "Keep the notification retry policy separate.",
        "A terminal response should be recorded once. Transient errors remain on the existing bounded backoff policy.",
      ],
      [
        "Check the staged git diff before asking for review.",
        "Only the codec implementation and its fixture changed so far; the outbox tests are still running.",
      ],
    ] as const;
    for (const [index, pair] of checkpoints.entries()) {
      events.push(
        user(pair[0]),
        thought("Checking the local fixture and matching test expectations before proceeding."),
        ...read(
          `tc-checkpoint-${index}`,
          `${main.cwd}/docs/architecture/v3-cutover/fixtures/legacy-compatibility-matrix.md`,
          `${index + 18}  ${pair[1]}`,
          index + 18,
        ),
        assistant(pair[1]),
        finish(16_384 + index * 1024, 540 + index * 80, 13_312),
      );
    }
  }
  events.push(
    user(MAIN_PROMPT),
    update({
      sessionUpdate: "user_message_chunk",
      content: {
        type: "resource_link",
        name: "v3_roundtrip.rs",
        uri: "file:///fixture/crates/cardea-proto/tests/v3_roundtrip.rs",
        mimeType: "text/x-rust",
      } satisfies ContentBlock,
    }),
    plan(PLAN_LABELS, 0),
    thought(
      "The first split is clear: codec compatibility is a pure regression test; the outbox has its own transaction boundary.<!-- -->I'll keep the staging dry-run gated.",
    ),
    ...read(
      "tc-read-codec",
      `${main.cwd}/${CODEC_FILE}`,
      [codeContext, codecBefore, codeEnd].join("\n"),
      121,
    ),
    ...read(
      "tc-read-outbox",
      `${main.cwd}/${OUTBOX_FILE}`,
      "118  match response.status() {\n119      410 | 503 => retry_later(row.id).await?,\n120      _ => record_result(row.id).await?,\n121  }",
      118,
    ),
    tool(
      "tc-edit-codec",
      "Edit",
      "edit",
      CODEC_FILE,
      { file_path: CODEC_FILE, old_string: codecBefore, new_string: codecAfter },
      "pending",
    ),
    permission("perm-edit-codec", "tc-edit-codec", "Edit " + CODEC_FILE),
    { kind: "permission_resolved", request_id: "perm-edit-codec", option_id: "allow_once" },
    result("tc-edit-codec", {
      content: [{ type: "diff", path: CODEC_FILE, oldText: codecBefore, newText: codecAfter }],
      duration_ms: 24,
    }),
    ...bash(
      "tc-codec-tests",
      "nix develop -c cargo test --locked -p cardea-proto --test v3_roundtrip",
      main.cwd,
      "running 128 tests\ntest strict_v3_rejects_legacy ... ok\ntest legacy_compatibility ... ok\ntest canonical_ordering ... ok\n\ntest result: ok. 128 passed; 0 failed; finished in 0.12s",
      0,
      1840,
    ),
    ...bash("tc-outbox-fail", OUTBOX_COMMAND, main.cwd, TEST_FAILURE, 101, 3821),
    plan(PLAN_LABELS, 2),
    update({
      sessionUpdate: "cowboy_call_anchor",
      callId: makePriorReview(main).call_id,
      requestId: makePriorReview(main).request_id,
      origin: { kind: "mcp", operation: "review.start" },
    }),
    assistant(
      "The first managed review returned HTTP 529 before its result. Retrying the same revision with Codex.",
    ),
    tool("tc-review-mcp", "mcp__cowboy__cowboy_execute", "other", "cowboy_execute · review.start", {
      program: "review.start",
      task: "cardea-v3-regression",
      session_id: main.id,
      base: "origin/main",
      preset: review.preset,
    }),
    result("tc-review-mcp", {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            call_id: review.call_id,
            request_id: review.request_id,
            state: "accepted",
          }),
        },
      ],
      structuredContent: {
        call_id: review.call_id,
        request_id: review.request_id,
        child_session_id: review.child_session_id,
        state: "accepted",
      },
      isError: false,
    }),
    update({
      sessionUpdate: "cowboy_call_anchor",
      callId: review.call_id,
      requestId: review.request_id,
      origin: { kind: "mcp", operation: "review.start" },
    }),
    assistant(MARKDOWN_REPORT),
    gateWidget(),
    finish(46_208, 3812, 39_936),
  );
  return events;
}

const GATE_WIDGET: WidgetDocument = {
  schema: "cowboy.widget/1",
  title: "Cardea v3 regression gate",
  summary: "3/4 checks ready",
  presentation: { inline: false },
  root: {
    type: "steps",
    steps: [
      { label: "Canonical CBOR round-trip", state: "done", detail: "128/128" },
      { label: "Legacy compatibility", state: "done", detail: "24/24" },
      { label: "APNs 410 terminal transition", state: "active", detail: "focused rerun" },
      { label: "Managed review", state: "done", detail: "approve · 1 low finding" },
    ],
  },
};
function gateWidget(done = false): Event {
  const document: WidgetDocument = done
    ? {
        ...GATE_WIDGET,
        summary: "4/4 checks ready",
        root: {
          type: "steps",
          steps: [
            { label: "Canonical CBOR round-trip", state: "done", detail: "128/128" },
            { label: "Legacy compatibility", state: "done", detail: "24/24" },
            { label: "APNs 410 terminal transition", state: "done", detail: "12/12" },
            { label: "Managed review", state: "done", detail: "approve · 1 low finding" },
          ],
        },
      }
    : GATE_WIDGET;
  const widget: WidgetRowData = {
    widgetId: "widget-fixture-01",
    handle: "v3-gate",
    revision: done ? 2 : 1,
    stateVersion: done ? 2 : 1,
    closed: false,
    updatedAtMs: DEMO_NOW - (done ? 0 : 40_000),
    document,
  };
  return update({
    sessionUpdate: "notice",
    title: document.title,
    description: document.summary,
    severity: "info",
    _cowboy: { widget },
  });
}

export const STREAM_TOOL_ID = "tc-outbox-rerun";
export const STREAM_CONTINUATION: readonly { delayMs: number; event: Event }[] = [
  {
    delayMs: 400,
    event: result(STREAM_TOOL_ID, { stdout: TEST_OUTPUT, exitCode: 0, duration_ms: 2942 }),
  },
  { delayMs: 700, event: plan(PLAN_LABELS, 3) },
  { delayMs: 850, event: gateWidget(true) },
  { delayMs: 1000, event: assistant(FINAL_REPLY) },
  { delayMs: 1400, event: finish(51_200, 1620, 46_080) },
];

function mainEvents(main: SessionMeta, review: ManagedCallDetail, seed: CockpitSeed): Event[] {
  if (
    seed.scenario === "empty" ||
    seed.transcriptCase === "empty" ||
    seed.transcriptCase === "loading"
  )
    return [];
  const events = mainHistory(
    main,
    review,
    seed.transcriptCase === "short" || seed.transcriptCase === "tools",
  );
  if (seed.transcriptCase === "recovery") {
    events.push(
      user("Please compact the context before the last verification."),
      update({
        sessionUpdate: "compaction_update",
        compactionId: "compact-fixture-01",
        status: "in_progress",
      }),
      update({
        sessionUpdate: "compaction_summary_chunk",
        compactionId: "compact-fixture-01",
        content: {
          type: "text",
          text: "Retained the v3 regression, the pending 410 failure and review finding. The staging dry-run is still gated.",
        },
      }),
      update({
        sessionUpdate: "compaction_update",
        compactionId: "compact-fixture-01",
        status: "completed",
      }),
      thought("Resuming with the retained plan."),
      {
        kind: "turn_end",
        stop_reason: "error: HTTP 529 overloaded_error: Provider overloaded; retry after 18s",
      },
    );
  } else if (seed.scenario === "approval") {
    events.push(
      user("Prepare the staging artifact, but stop before publishing."),
      ...bash("tc-approval-outbox", OUTBOX_COMMAND, main.cwd, TEST_OUTPUT, 0, 2942),
      gateWidget(true),
      plan(PLAN_LABELS, 4),
      thought("All local checks passed. A staging dry-run needs an explicit decision."),
      tool(
        "tc-staging-dry-run",
        "Bash",
        "execute",
        APPROVAL_COMMAND,
        { command: APPROVAL_COMMAND, cwd: main.cwd },
        "pending",
      ),
      permission("perm-staging-dry-run", "tc-staging-dry-run", APPROVAL_COMMAND),
    );
  } else {
    events.push(
      user("Fix the terminal 410 failure first; leave 503 unchanged."),
      plan(PLAN_LABELS, 2),
      thought(
        "The mock response was reaching the retry branch. I've separated the state transition. Rerunning the focused outbox suite.",
      ),
      tool("tc-edit-outbox", "Edit", "edit", OUTBOX_FILE, {
        file_path: OUTBOX_FILE,
        old_string: "410 | 503 => retry_later(row.id).await?,",
        new_string: "410 => mark_terminal_410(row.id).await?,\n503 => retry_later(row.id).await?,",
      }),
      result("tc-edit-outbox", {
        content: [
          {
            type: "diff",
            path: OUTBOX_FILE,
            oldText: "410 | 503 => retry_later(row.id).await?,",
            newText: "410 => mark_terminal_410(row.id).await?,\n503 => retry_later(row.id).await?,",
          },
        ],
        duration_ms: 18,
      }),
      tool(STREAM_TOOL_ID, "Bash", "execute", OUTBOX_COMMAND, {
        command: OUTBOX_COMMAND,
        cwd: main.cwd,
        timeout_ms: 120_000,
      }),
    );
  }
  return events;
}

function envelopes(sessionId: string, events: readonly Event[]): Envelope[] {
  return events.map((event, index) => ({ ...event, session_id: sessionId, seq: index + 1 }));
}

const NATIVE_PLAN = [
  "Audit ApprovalInboxView.swift density",
  "Build landscape snapshot",
  "Check VoiceOver order",
  "Run simulator snapshot suite",
];
const CODEC_PLAN = [
  "Document canonical v3 ordering",
  "Add compatibility fixtures",
  "Test strict policy",
  "Run 128 round-trip cases",
  "Verify legacy client matrix",
];

function otherEvents(s: SessionMeta, main: SessionMeta): Event[] {
  const fromMain = {
    actor: "agent",
    source: "session",
    provider: main.provider,
    session_id: COCKPIT_IDS.main,
  };
  switch (s.id) {
    case COCKPIT_IDS.native:
      return [
        user(
          "Please take the SwiftUI inbox snapshot work on falcon. Keep the approval card readable in landscape and don't touch the codec.",
          fromMain,
        ),
        plan(NATIVE_PLAN, 3),
        ...read(
          "tc-native-read",
          "apps/ios/Cardea/Views/ApprovalInboxView.swift",
          "212  VStack(alignment: .leading, spacing: 4) {\n213      Text(request.title).lineLimit(2)\n214      Text(request.detail).font(.caption)\n215  }",
          212,
        ),
        thought(
          "The optional detail text needs two lines with Dynamic Type, not a fixed row height.",
        ),
        tool("tc-native-test", "Bash", "execute", "swift test --filter ApprovalInboxTests", {
          command: "swift test --filter ApprovalInboxTests",
          cwd: s.cwd,
        }),
        assistant(
          "**3/4 steps complete.** Portrait light and dark snapshots pass. Waiting on the landscape iPhone snapshot.",
        ),
      ];
    case COCKPIT_IDS.codec:
      return [
        user("Own the codec regression coverage and send the parent a concise report.", fromMain),
        plan(CODEC_PLAN, 4),
        ...bash(
          "tc-codec-roundtrip",
          "nix develop -c cargo test --locked -p cardea-proto --test v3_roundtrip",
          s.cwd,
          "test result: ok. 128 passed; 0 failed; finished in 0.12s",
          0,
          1840,
        ),
        assistant(
          "128/128 canonical round-trip cases pass. Checking the older client's compatibility matrix now.",
        ),
        tool(
          "tc-codec-compat",
          "Bash",
          "execute",
          "nix develop -c cargo test --locked -p cardea-proto --test legacy_compatibility",
          {
            command:
              "nix develop -c cargo test --locked -p cardea-proto --test legacy_compatibility",
            cwd: s.cwd,
          },
        ),
      ];
    case COCKPIT_IDS.fork:
      return [
        update({
          sessionUpdate: "cowboy_fork_origin",
          sourceSessionId: COCKPIT_IDS.main,
          sourceTitle: "cardea-v3-cutover",
          messageId: "msg-workspace-plan",
        }),
        user(
          "Compare the two fixture databases read-only. Check schema and outbox row counts; no deployment.",
        ),
        ...bash(
          "tc-fork-sql",
          "sqlite3 fixtures/cardea-prod-snapshot.db 'SELECT state, count(*) FROM cardea_apns_badge_sync_outbox GROUP BY state;'",
          s.cwd,
          "delivered|18420\npending|3\nterminal_410|14",
          0,
          37,
        ),
        assistant(
          "Both fixture databases report schema version 14. The snapshot contains 18,420 delivered, 3 pending and 14 terminal rows. No drift.",
        ),
        plan(["Compare fixture schemas", "Verify outbox row counts"], 2, false),
        finish(16_384, 1816, 12_288),
      ];
    case COCKPIT_IDS.priorReview:
      return [
        user("Review the v3 regression diff; read-only, report findings.", fromMain),
        thought("Reading the changed files before reporting the review."),
        { kind: "turn_end", stop_reason: "error: HTTP 529 overloaded_error: Provider overloaded" },
      ];
    case COCKPIT_IDS.review:
      return [
        user(
          "Review the v3 and outbox changes against origin/main. Report structured findings.",
          fromMain,
        ),
        ...bash(
          "tc-review-diff",
          "git diff --stat origin/main",
          s.cwd,
          " crates/cardea-proto/src/v3.rs | 5 ++++-\n crates/cardea-worker/src/outbox.rs | 3 ++-\n 2 files changed, 6 insertions(+), 2 deletions(-)",
          0,
          42,
        ),
        assistant(
          "Approved. One low-priority finding: test that the terminal-state counter increments exactly once on replay.",
        ),
        finish(39_264, 3_536, 30_720),
      ];
    case COCKPIT_IDS.retry:
      return [
        user("Inspect the APNs retry jitter on the local staging fixture."),
        thought("The retry delay is stable across repeated test runs."),
        {
          kind: "turn_end",
          stop_reason: "error: RPC -32001: worker transport closed while reading test output",
        },
      ];
    case COCKPIT_IDS.garden:
      return [
        user("把图书列表的标题改成双行，并检查 320px 宽度下的长标题。"),
        assistant(
          "标题最多两行，副标题保持单行。The layout no longer clips mixed CJK and Latin titles.",
        ),
        finish(12_800, 1120, 10_240),
      ];
    case COCKPIT_IDS.logs:
      return [
        user("Summarize the APNs outbox test-runner logs from the last hour."),
        thought("The snapshot shows two transient 503 events; both were retried successfully."),
        tool(
          "tc-logs-query",
          "Bash",
          "execute",
          "rg -n 'retry|terminal' fixtures/outbox-runner.log",
          { command: "rg -n 'retry|terminal' fixtures/outbox-runner.log", cwd: s.cwd },
        ),
      ];
    default:
      return [
        user("Archive the legacy JSON compatibility spike once its replacement has been reviewed."),
        assistant("The experiment has no remaining changes. Keep this transcript for reference."),
        finish(4096, 240, 2048),
      ];
  }
}

function queued(id: string, text: string, schedule?: WireQueued["schedule"]): WireQueued {
  return {
    id,
    cmid: id,
    text,
    content: [{ type: "text", text }],
    origin: { kind: "owner" },
    ...(schedule ? { schedule } : {}),
  };
}
function queuesFor(s: SessionMeta, fresh: boolean): MockQueueWire {
  if (fresh) return { queue: [], drafts: [], editing: null };
  const make = (slug: string, text: string, schedule?: WireQueued["schedule"]) =>
    queued(`${s.id}-${slug}`, text, schedule);
  switch (s.id) {
    case COCKPIT_IDS.main:
      return {
        queue: [
          make(
            "q1",
            "Verify that duplicate 410 responses do not increment the terminal counter twice.",
          ),
          make("q2", "Run the complete workspace gate and report the staging dry-run receipt."),
          make(
            "q3",
            "Re-run the D1 migration 0042 dry-run against cardea-stg and paste the wrangler receipt.",
          ),
          make(
            "q4",
            "Compare cardea-worker error rate before and after the outbox drain change; the screenshot is the last hour.",
          ),
        ],
        drafts: [
          make("d1", "Compare the local prod/stg outbox fixture's schema and index plans."),
          make("d2", "Check the outbox drift counters again after the staging window.", {
            fire_at_ms: DEMO_NOW + 3_900_000,
            delivery: "back",
          }),
        ],
        editing: null,
      };
    case COCKPIT_IDS.native:
      return {
        queue: [
          make(
            "q1",
            "Capture iPhone landscape and iPad portrait snapshots with large Dynamic Type.",
          ),
        ],
        drafts: [make("d1", "Check VoiceOver rotor order on the pending registration cards.")],
        editing: null,
      };
    case COCKPIT_IDS.codec:
      return {
        queue: [],
        drafts: [
          make("d1", "Add the truncated-header regression fixture to the v3_roundtrip suite."),
        ],
        editing: null,
      };
    case COCKPIT_IDS.fork:
      return {
        queue: [],
        drafts: [
          make(
            "d1",
            "Inspect composite index selectivity on state and next_attempt_at in the local snapshot.",
          ),
        ],
        editing: null,
      };
    default:
      return { queue: [], drafts: [], editing: null };
  }
}

export function createCockpitScenario(seed: CockpitSeed): LiveScenarioState {
  const fresh =
    seed.scenario === "empty" ||
    seed.transcriptCase === "empty" ||
    seed.transcriptCase === "loading";
  const recovering = !fresh && seed.transcriptCase === "recovery";
  const awaitingApproval = !fresh && !recovering && seed.scenario === "approval";
  const main = seedSession(
    COCKPIT_IDS.main,
    seed.provider,
    "hawk",
    DEMO_WORKSPACES.cardea,
    fresh ? "cardea-v3-follow-up" : "cardea-v3-cutover",
    "cardea-v3-outbox",
    fresh
      ? seed.transcriptCase === "loading"
        ? "starting"
        : "running"
      : recovering
        ? "interrupted"
        : "busy",
    fresh ? 0 : Math.round(DEMO_PROVIDERS[seed.provider].contextSize * (recovering ? 0.12 : 0.38)),
    {
      ...(awaitingApproval ? { attention: { approvals: 1, questions: 0 } } : {}),
      ...(recovering ? { recoverable_live_worker: true } : {}),
      ...(fresh
        ? {}
        : {
            awaiting: {
              delegations: 2,
              oldest_started_at_ms: DEMO_NOW - 61 * 60_000,
              needs_owner: false,
            },
            next_schedule_ms: DEMO_NOW + 3_900_000,
          }),
      paused: true, // owner is reviewing the queued follow-ups before releasing them
    },
  );
  if (!fresh && seed.provider === "antigravity") {
    const latest = DEMO_PROVIDERS.antigravity.manifest.version;
    const previous = latest.replace(
      /\.([0-9]+)$/,
      (_, patch: string) => "." + Math.max(0, Number(patch) - 1),
    );
    if (previous !== latest) {
      main.provider_version = previous;
      main.provider_generation_digest = "sha256:" + "9".repeat(64);
      main.provider_update_available = {
        version: latest,
        digest: "sha256:" + "a".repeat(64),
        when_idle: true,
      };
    }
  }
  const review = makeReview(main);
  const linked = { schema: 1, phase: "managed_child", parent_session_id: main.id };
  const sessions = [
    main,
    seedSession(
      COCKPIT_IDS.native,
      "codex",
      "falcon",
      DEMO_WORKSPACES.cardeaMac,
      "Cardea M1 · Native SwiftUI",
      "cardea-native-inbox",
      "busy",
      141_440,
      {
        swarm_id: "swarm-fixture-1",
        swarm_coordinator_id: main.id,
        swarm_member_id: "m1",
        swarm_member_name: "Native SwiftUI",
        paused: true,
      },
    ),
    seedSession(
      COCKPIT_IDS.codec,
      "codex",
      "hawk",
      DEMO_WORKSPACES.cardea,
      "Cardea M2a · v3 Protocol",
      "cardea-v3-codec",
      "busy",
      111_520,
      {
        swarm_id: "swarm-fixture-1",
        swarm_coordinator_id: main.id,
        swarm_member_id: "m2a",
        swarm_member_name: "v3 Protocol",
        paused: true,
      },
    ),
    seedSession(
      COCKPIT_IDS.fork,
      "claude-code",
      "hawk",
      DEMO_WORKSPACES.cardea,
      "d1-outbox-audit",
      "d1-outbox-audit",
      "running",
      190_000,
      { forked_from: main.id },
    ),
    seedSession(
      COCKPIT_IDS.review,
      "codex",
      "hawk",
      DEMO_WORKSPACES.cardea,
      "Cardea v3 regression review",
      "cardea-v3-outbox-review",
      "exited",
      42_800,
      { execution_binding: linked, system: true },
    ),
    seedSession(
      COCKPIT_IDS.priorReview,
      "claude-code",
      "hawk",
      DEMO_WORKSPACES.cardea,
      "Cardea v3 review (interrupted attempt)",
      "cardea-v3-review-first",
      "interrupted",
      21_400,
      { execution_binding: linked, system: true },
    ),
    seedSession(
      COCKPIT_IDS.retry,
      "claude-code",
      "hawk",
      DEMO_WORKSPACES.cardea,
      "apns-retry-jitter",
      "apns-retry-jitter",
      "interrupted",
      65_500,
    ),
    seedSession(
      COCKPIT_IDS.garden,
      "deepseek-harness",
      "falcon",
      DEMO_WORKSPACES.garden,
      "书架 · typography follow-up",
      "garden-typography",
      "running",
      28_800,
      { cwd: "/Users/demo/src/worktrees/garden/typography-follow-up" },
    ),
    seedSession(
      COCKPIT_IDS.logs,
      "grok",
      "ovh",
      DEMO_WORKSPACES.stormbird,
      "outbox-runner-log-inspection",
      "outbox-runner-logs",
      "busy",
      18_432,
      { paused: true },
    ),
    seedSession(
      COCKPIT_IDS.archived,
      "codex",
      "hawk",
      DEMO_WORKSPACES.cardea,
      "legacy-v2-json-shim",
      "legacy-v2-json-shim",
      "exited",
      22_000,
      { trashed_at_ms: DEMO_NOW - 3 * 86_400_000 },
    ),
  ];
  // A new session is still a real session in the same workspace/fleet, with no
  // prior timeline/calls/queue attached to it. Other workspace rows remain.
  const visibleSessions = fresh
    ? sessions.filter(
        (s) =>
          ![
            COCKPIT_IDS.native,
            COCKPIT_IDS.codec,
            COCKPIT_IDS.fork,
            COCKPIT_IDS.review,
            COCKPIT_IDS.priorReview,
          ].includes(s.id),
      )
    : sessions;
  const configOptions = new Map<string, ConfigOption[]>(
    visibleSessions.map((s) => [
      s.id,
      demoConfigOptions(
        s.provider as DemoProviderId,
        s.id === main.id ? seed.preset : s.id === COCKPIT_IDS.review ? "astra-max" : undefined,
      ),
    ]),
  );
  const timelines = new Map(
    visibleSessions.map((s) => [
      s.id,
      envelopes(s.id, s.id === main.id ? mainEvents(main, review, seed) : otherEvents(s, main)),
    ]),
  );
  const queues = new Map(
    visibleSessions.map((s) => [s.id, queuesFor(s, fresh && s.id === main.id)]),
  );
  return {
    scenario: seed.scenario,
    sessions: visibleSessions,
    machines: machinesWithSessions(createDemoMachines(), visibleSessions),
    folders: { folders: [], placement: {} },
    titles: {},
    order: visibleSessions.filter((s) => s.trashed_at_ms === undefined).map((s) => s.id),
    workspaceOrder: [
      DEMO_WORKSPACES.cardea.id,
      DEMO_WORKSPACES.garden.id,
      DEMO_WORKSPACES.stormbird.id,
    ],
    timelines,
    configOptions,
    queues,
    callApprovals: new Map(),
    managedCalls: fresh ? [] : [review, makePriorReview(main)],
    usage: createDemoUsageSnapshot(),
    codeFiles: new Map(fresh ? [] : COCKPIT_CODE_FILES.map((f) => [f.path, { ...f }])),
    activeSessionId: main.id,
  };
}
