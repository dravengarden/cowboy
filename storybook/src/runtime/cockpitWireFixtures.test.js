import { test } from "bun:test";
import assert from "node:assert/strict";
import { derive } from "@cowboy/web/derive";
import { latestPlan, pendingPermissions } from "@cowboy/web/deriveTailSelectors";
import { usageLimits } from "@cowboy/web/usageLimits";
import {
  DEMO_PROVIDERS,
  DEMO_PROVIDER_IDS,
  DEMO_SUBSCRIPTIONS,
  demoPreset,
} from "../fixtures/providerFacts";
import {
  COCKPIT_CASES,
  COCKPIT_IDS,
  COCKPIT_SCENARIOS,
  createCockpitScenario,
  STREAM_TOOL_ID,
} from "./cockpitWireFixtures";
import {
  createDesktopMock,
  DESKTOP_REVIEW_BAR,
  DESKTOP_RUNTIME_SCHEMA,
  reduceDesktopSettings,
  resetDesktopMock,
  runDesktopAction,
} from "./desktopMockModel";
import { DEMO_NOW } from "./mockCowboyFixtures";
import {
  projectPending,
  pendingToWire,
  projectQuotas,
  projectTargetMeta,
  projectWorkspaces,
  runConfigFromWire,
} from "../stories/Drafts/desktopCockpitData";
const seed = { scenario: "workspace", provider: "antigravity", transcriptCase: "full" };
const main = COCKPIT_IDS.main;
test("deterministic wire world: session/placement/provider/account/queue/call references agree", () => {
  for (const provider of DEMO_PROVIDER_IDS) {
    for (const scenario of COCKPIT_SCENARIOS) {
      const configured = { ...seed, provider, scenario };
      const state = createCockpitScenario(configured);
      assert.deepEqual(state, createCockpitScenario(configured));
      const ids = new Set(state.sessions.map((s) => s.id));
      assert.equal(ids.size, state.sessions.length);
      assert.equal(state.activeSessionId, main);
      for (const session of state.sessions) {
        const machine = state.machines.find((m) => m.id === session.machine_id);
        assert.ok(
          machine?.workspaces.some(
            (w) =>
              w.id === session.workspace_id && w.canonical_path === session.workspace_source_path,
          ),
        );
        assert.ok(machine?.components.some((c) => c.id.slot === session.provider));
        assert.ok(
          DEMO_SUBSCRIPTIONS.accounts.some(
            (a) => a.id === session.provider_account_id && a.provider_id === session.provider,
          ),
        );
        assert.ok((session.context_used ?? 0) <= (session.context_size ?? 0));
        const timeline = state.timelines.get(session.id);
        assert.deepEqual(
          timeline.map((event) => event.seq),
          timeline.map((_, index) => index + 1),
        );
        assert.ok(timeline.every((event) => event.session_id === session.id));
        const requests = pendingPermissions(timeline);
        assert.equal(requests.length, session.attention?.approvals ?? 0);
        for (const event of timeline) {
          if (event.kind === "turn_end" && event.usage) {
            assert.equal(
              event.usage.total_tokens,
              event.usage.input_tokens + event.usage.output_tokens,
            );
            assert.equal(
              (event.usage.cached_input_tokens ?? 0) + (event.usage.uncached_input_tokens ?? 0),
              event.usage.input_tokens,
            );
          }
        }
        const queue = state.queues.get(session.id);
        assert.ok(queue.queue.every((item) => !item.schedule));
        assert.ok(
          queue.drafts.every((item) => !item.schedule || item.schedule.fire_at_ms > DEMO_NOW),
        );
        for (const kind of ["queue", "drafts"]) {
          const label = kind === "queue" ? "queued" : "draft";
          assert.deepEqual(pendingToWire(projectPending(queue[kind], label), label), queue[kind]);
        }
      }
      for (const call of state.managedCalls ?? []) {
        assert.ok(ids.has(call.placement.parent_session_id));
        assert.ok(ids.has(call.child_session_id));
        assert.ok(
          call.created_at_ms <= call.started_at_ms && call.started_at_ms <= call.finished_at_ms,
        );
        assert.ok(
          state.timelines
            .get(main)
            .some(
              (e) =>
                e.kind === "update" &&
                e.update.sessionUpdate === "cowboy_call_anchor" &&
                e.update.callId === call.call_id,
            ),
        );
      }
      for (const machine of state.machines) {
        assert.equal(
          machine.active_sessions,
          state.sessions.filter(
            (s) =>
              s.machine_id === machine.id &&
              s.trashed_at_ms === undefined &&
              ["running", "busy", "starting"].includes(s.status),
          ).length,
        );
      }
      const meta = projectTargetMeta(state, main).conv;
      assert.equal(meta.provider, provider);
      assert.equal(meta.model, runConfigFromWire(state, main).model);
      const visible = projectWorkspaces(state).flatMap((w) => w.items);
      assert.ok(
        visible.some(
          (item) =>
            item.id === main && item.title === state.sessions.find((s) => s.id === main).title,
        ),
      );
    }
  }
});
test("all transcript cases are real ACP folds, with distinct history sizes and real widget/diff/error rows", () => {
  const counts = {};
  for (const transcriptCase of COCKPIT_CASES) {
    const state = createCockpitScenario({ ...seed, transcriptCase });
    const rows = derive(state.timelines.get(main));
    counts[transcriptCase] = rows.length;
    if (transcriptCase === "empty" || transcriptCase === "loading") {
      assert.equal(rows.length, 0);
      assert.equal(state.queues.get(main)?.queue.length, 0);
      assert.equal(state.managedCalls?.length, 0);
      continue;
    }
    assert.ok(rows.some((row) => row.kind === "tool" && row.toolName === "Read"));
    assert.ok(rows.some((row) => row.kind === "tool" && row.toolName === "Edit"));
    assert.ok(rows.some((row) => row.kind === "tool" && row.toolName.startsWith("mcp__")));
    assert.ok(rows.some((row) => row.kind === "tool" && row.status === "failed"));
    assert.ok(rows.some((row) => row.kind === "notice" && row.widget?.handle === "v3-gate"));
    assert.ok(
      rows.some(
        (row) =>
          row.kind === "message" &&
          row.chunks.some((chunk) => chunk.type === "text" && /暂时|兼容/.test(chunk.text)),
      ),
    );
    if (transcriptCase === "recovery") {
      assert.ok(rows.some((row) => row.kind === "compaction" && row.status === "completed"));
      assert.ok(rows.some((row) => row.kind === "lifecycle" && row.turnFailure));
    }
  }
  assert.ok(counts.full > counts.short);
});
test("collector snapshots project real remaining percentages and reset windows", () => {
  const state = createCockpitScenario(seed);
  const agy = state.usage.providers.find((u) => u.provider === "antigravity");
  assert.ok(
    usageLimits(agy).some((limit) => limit.label === "Gemini · 5h" && limit.remaining === 74),
  );
  const quotas = projectQuotas(state);
  assert.ok(
    quotas
      .find((q) => q.id === DEMO_PROVIDERS.antigravity.account)
      ?.groups?.some(
        (g) =>
          g.label === "Gemini" && g.windows.some((w) => w.resetIn === "53m" && w.remaining === 74),
      ),
  );
  assert.equal(quotas.length, 5);
  // Metered DeepSeek shows its balance, never an invented rate-limit window.
  const deepseek = quotas.find((q) => q.id === DEMO_PROVIDERS["deepseek-harness"].account);
  assert.equal(deepseek?.groups, undefined);
  assert.match(deepseek?.balance ?? "", /18\.42/);
});
test("Story Bar settings and actions have declared bindings, validate patches, support actual presets", () => {
  const current = {
    scenario: "workspace",
    provider: "antigravity",
    preset: demoPreset("antigravity").id,
    transcript: "full",
    layout: "1",
    stage: "none",
  };
  const next = reduceDesktopSettings(current, {
    provider: "claude-code",
    layout: "2x2",
    transcript: "short",
    stage: "runconfig",
  });
  assert.equal(next.preset, "opus-high");
  assert.deepEqual(next, {
    ...current,
    provider: "claude-code",
    preset: "opus-high",
    layout: "2x2",
    transcript: "short",
    stage: "runconfig",
  });
  assert.equal(reduceDesktopSettings(next, { preset: "astra-max" }).provider, "codex");
  assert.deepEqual(
    reduceDesktopSettings(next, { provider: "made-up", layout: "random", scenario: false }),
    next,
  );
  assert.equal(reduceDesktopSettings(next, { scenario: "empty" }).transcript, "empty");
  for (const item of DESKTOP_REVIEW_BAR) {
    if ("bind" in item)
      assert.ok(DESKTOP_RUNTIME_SCHEMA.settings.some((s) => "settings." + s.key === item.bind));
    if ("action" in item)
      assert.ok(DESKTOP_RUNTIME_SCHEMA.actions.some((a) => a.key === item.action));
  }
  const reset = DESKTOP_REVIEW_BAR.find((item) => item.id === "reset");
  assert.ok(reset && reset.pin === "menu" && reset.tone === "danger" && reset.confirm);
});
test("shared mock stream steps pending envelopes, resolves approval, injects failure and resets", () => {
  const mock = createDesktopMock(seed);
  try {
    assert.ok(mock.stream.isPaused);
    const initial = mock.snapshotPreview();
    const count = initial.timelines.get(main).length;
    const revision = mock.previewVersion();
    assert.ok(
      derive(initial.timelines.get(main)).some(
        (row) => row.kind === "tool" && row.id === STREAM_TOOL_ID && row.status === "in_progress",
      ),
    );
    runDesktopAction(mock, "step");
    const stepped = mock.snapshotPreview();
    assert.equal(stepped.timelines.get(main).length, count + 1);
    assert.ok(mock.previewVersion() > revision);
    assert.ok(
      derive(stepped.timelines.get(main)).some(
        (row) => row.kind === "tool" && row.id === STREAM_TOOL_ID && row.status === "completed",
      ),
    );
    assert.equal(initial.timelines.get(main).length, count); // snapshot stayed immutable
    runDesktopAction(mock, "step");
    assert.equal(
      latestPlan(mock.snapshotPreview().timelines.get(main))?.entries.filter(
        (entry) => entry.status === "completed",
      ).length,
      3,
    );
    runDesktopAction(mock, "toolError");
    const error = derive(mock.snapshotPreview().timelines.get(main))
      .filter((item) => item.kind === "tool")
      .at(-1);
    assert.ok(error?.kind === "tool" && error.status === "failed");
    runDesktopAction(mock, "approval");
    const approvalState = mock.snapshotPreview();
    const approval = pendingPermissions(approvalState.timelines.get(main))[0];
    assert.ok(approval);
    assert.equal(
      approvalState.sessions.find((session) => session.id === main)?.attention?.approvals,
      1,
    );
    mock.resolvePreviewPermission(main, approval.requestId, "reject_once");
    assert.equal(pendingPermissions(mock.snapshotPreview().timelines.get(main)).length, 0);
    runDesktopAction(mock, "turnError");
    assert.ok(
      derive(mock.snapshotPreview().timelines.get(main)).some(
        (row) => row.kind === "lifecycle" && row.turnFailure,
      ),
    );
    resetDesktopMock(mock, seed);
    assert.deepEqual(mock.snapshotPreview(), initial);
  } finally {
    mock.disposePreview();
  }
});
test("headless seeded approval is resolved with its real tool id; fresh mock can start a turn", () => {
  const mock = createDesktopMock({ ...seed, scenario: "approval" });
  try {
    const request = pendingPermissions(mock.snapshotPreview().timelines.get(main))[0];
    mock.resolvePreviewPermission(main, request.requestId, "allow_once");
    const approved = mock.snapshotPreview();
    assert.equal(pendingPermissions(approved.timelines.get(main)).length, 0);
    assert.ok(
      derive(approved.timelines.get(main)).some(
        (row) =>
          row.kind === "tool" && row.id === "tc-staging-dry-run" && row.status === "completed",
      ),
    );
    resetDesktopMock(mock, { ...seed, scenario: "empty", transcriptCase: "empty" });
    assert.equal(mock.snapshotPreview().timelines.get(main).length, 0);
    runDesktopAction(mock, "step");
    assert.ok(mock.snapshotPreview().timelines.get(main).length > 0);
  } finally {
    mock.disposePreview();
  }
});

test("managed review ledger exposes completed and failed results through the shared HTTP mock", async () => {
  const mock = createDesktopMock(seed);
  try {
    const root = `http://storybook.invalid/api/sessions/${main}/calls`;
    const listed = await mock.handleHttp(new URL(root));
    assert.equal(listed.status, 200);
    const { calls } = await listed.json();
    assert.deepEqual(
      calls.map((call) => call.state),
      ["completed", "failed"],
    );
    assert.equal(calls[0].finding_count, 1);
    assert.equal(calls[1].has_result, false);
    const detail = await mock.handleHttp(new URL(`${root}/${calls[1].call_id}`));
    assert.equal((await detail.json()).call.error.code, "provider-overloaded");
  } finally {
    mock.disposePreview();
  }
});

test("play/pause share the held stream, and scenario settings cannot imply a phantom approval", async () => {
  const current = {
    scenario: "workspace",
    provider: "codex",
    preset: demoPreset("codex").id,
    transcript: "full",
    layout: "1",
    stage: "none",
  };
  const approval = reduceDesktopSettings(current, { scenario: "approval", transcript: "recovery" });
  assert.equal(approval.transcript, "full");
  assert.equal(reduceDesktopSettings(approval, { transcript: "recovery" }).scenario, "workspace");
  const mock = createDesktopMock(seed);
  try {
    runDesktopAction(mock, "play");
    assert.equal(mock.stream.isPaused, false);
    runDesktopAction(mock, "pause");
    assert.equal(mock.stream.isPaused, true);
    const count = mock.snapshotPreview().timelines.get(main).length;
    await Bun.sleep(10);
    assert.equal(mock.snapshotPreview().timelines.get(main).length, count);
    runDesktopAction(mock, "step");
    assert.equal(mock.snapshotPreview().timelines.get(main).length, count + 1);
  } finally {
    mock.disposePreview();
  }
});
