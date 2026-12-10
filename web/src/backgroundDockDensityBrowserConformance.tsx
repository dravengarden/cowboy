/** Product-themed, transport-isolated density fixture. Used for before/after
 * screenshots as well as the background-tasks conformance suite. */
import { Box, CssBaseline } from "@mui/material";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import codex from "../../plugins/codex/provider.json";
import claude from "../../plugins/claude-code/provider.json";
import { BackgroundTasksBarView, BackgroundWorkOverlay } from "./BackgroundTasksBar";
import {
  buildTaskSummaries,
  setAcknowledgementTransport,
  receiveTaskAcknowledgements,
  type TaskSummary,
} from "./backgroundTaskSummaries";
import { priorityFixture } from "./backgroundPriorityFixture.test-support";
import { observedRow, observedSnapshot } from "./tasks/observedTaskFixture.test-support";
import { mergeUnifiedTasks } from "./tasks/unifiedTasks";
import type { RenderItem } from "./derive";
import { ToolCard, ToolRunCard } from "./TranscriptItems";
import { closeBackgroundTasks } from "./backgroundTaskInspectorState";
import { BrowserProductTheme } from "./browserProductTheme";
import {
  DesktopCommandProvider,
  useDesktopCommand,
} from "./desktop/commands/DesktopCommandProvider";
import { focusedSubagentStop, SUBAGENT_STOP_KEY } from "./subagents";
import { DesktopWorkspaceProvider } from "./desktop/DesktopWorkspaceController";
import { BackgroundWorkChip } from "./desktop/reader/BackgroundWorkChip";
import type { ManagedCallSummary } from "./managedCalls";
import type { SessionMeta, Envelope } from "./protocol";
import { loadProviderCatalog, resetProviderCatalog } from "./providerCatalogRegistry";
import { managementEntryFixture } from "./providerManagement.fixture";
import { rt, flushNotify, setState } from "./store/state";
import { commitSessions } from "./store/workspace";
import { classifySurface } from "./surface/profile";
import { SurfaceContext } from "./surface/SurfaceProfile";
import { PaneControlDock } from "./ui/workbench/PaneControlDock";

const SESSION = "density-parent";
const CHILD = "density-executor";
const NOW = 1_800_000_000_000;

function failedCalls(): ManagedCallSummary[] {
  return Array.from(
    { length: 15 },
    (_, i): ManagedCallSummary => ({
      call_id: "attempt-" + i,
      request_id: "fixture-" + i,
      purpose: "review",
      labels: {
        title:
          [
            "Review sidebar geometry",
            "Check composer layout",
            "Audit focus motion",
            "Verify tab icons",
            "Check narrow panes",
          ][i % 5]! +
          " · " +
          (i + 1),
      },
      provider: i % 2 === 0 ? "codex" : "claude-code",
      configuration: {
        model: i % 2 === 0 ? "sol-6-2" : "claude-opus-4-8",
        reasoning_effort: i % 2 === 0 ? "max" : "high",
      },
      placement: {
        parent_session_id: SESSION,
        machine_id: i % 3 === 0 ? "falcon" : "hawk",
        workspace_id: "matrix",
      },
      runtime_machine_id: "hawk",
      child_session_id: "attempt-child-" + i,
      state: "failed",
      created_at_ms: NOW - 60_000 * (17 + i),
      updated_at_ms: NOW - 60_000 * (3 + i),
      started_at_ms: NOW - 60_000 * (17 + i),
      finished_at_ms: NOW - 60_000 * (3 + i),
      provider_version: null,
      input_revision: null,
      has_result: false,
      notice_delivery:
        i === 0
          ? { state: "unknown", reason: "parent_unavailable" }
          : { state: i === 1 ? "enqueued" : "consumed" },
      cancel_requested: false,
      usage: {
        total_tokens: 18_000 + i * 2400,
        input_tokens: 16_000 + i * 2400,
        output_tokens: 2000,
        cached_input_tokens: null,
        uncached_input_tokens: null,
        cache_write_tokens: null,
        reasoning_tokens: null,
      },
      error: {
        code: i % 2 ? "structured_output_invalid" : "deadline_exceeded",
        detail:
          i % 2
            ? "Structured result did not match the expected schema"
            : "Verification did not finish within the allocated time",
      },
    }),
  );
}

function fixtureProvider(source: typeof codex | typeof claude) {
  const entry = managementEntryFixture(source.id);
  entry.publisher = entry.manifest.publisher;
  entry.manifest.display.name = source.display.name;
  const asset = entry.manifest.ui.assets.find((candidate) => candidate.id === "icon")!;
  asset.accessible_label = source.display.name;
  asset.content = {
    kind: "vector_path",
    view_box: source.display.mark_view_box,
    path: source.display.mark_path,
  };
  return entry;
}

export async function mountBackgroundDockDensityFixture() {
  const parent: SessionMeta = {
    id: SESSION,
    provider: "codex",
    title: "Cowboy redesign",
    cwd: "/work/matrix",
    machine_id: "hawk",
    status: "busy",
  };
  const executor: SessionMeta = {
    ...parent,
    id: CHILD,
    title: "Improve popup motion",
    machine_id: "falcon",
    context_used: 60_000,
    context_size: 200_000,
  };
  const previousState = rt.state;
  const previousSessions = rt.rawSessions;
  rt.rawSessions = [parent, executor];
  commitSessions();
  const timeline: Envelope[] = [
    {
      session_id: CHILD,
      seq: 1,
      kind: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "verify",
        title: "Run browser conformance · narrow pane keyboard",
        status: "in_progress",
      },
    },
  ];
  const setCached = (cached: boolean) => {
    const timelines = new Map(rt.state.timelines);
    const hydrated = new Set(rt.state.hydrated);
    const transcriptSources = new Map(rt.state.transcriptSources);
    if (cached) {
      timelines.set(CHILD, timeline);
      hydrated.add(CHILD);
      transcriptSources.set(CHILD, { source: "live", syncedAt: Date.now() });
    } else {
      timelines.delete(CHILD);
      hydrated.delete(CHILD);
      transcriptSources.delete(CHILD);
    }
    setState({ ...rt.state, timelines, hydrated, transcriptSources, connected: true });
    flushNotify();
  };
  setCached(true);
  const originalFetch = globalThis.fetch;
  let activityReads = 0;
  const providers = [fixtureProvider(codex), fixtureProvider(claude)];
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/plugins")
      return Promise.resolve(
        Response.json({ providers, authentications: [], authentication_executors: [] }),
      );
    if (url === `/api/sessions/${CHILD}/info?activity_only=true`) {
      activityReads++;
      return Promise.resolve(
        Response.json({ activity_preview: "Server observed verification step" }),
      );
    }
    return Promise.resolve(new Response("not found", { status: 404 }));
  }) as typeof fetch;
  resetProviderCatalog();
  await loadProviderCatalog();
  const baseTasks = buildTaskSummaries({
    subagents: [],
    calls: failedCalls(),
    pending: [],
    approval: null,
    watchTargets: [executor],
    watches: [
      {
        sender: SESSION,
        target: CHILD,
        prompt: "Improve keyboard motion",
        kind: "create",
        task_id: "t12-popup-hjkl",
        preset: "codex/sol-6-2-max",
        model: "sol-6-2",
        reasoning: "max",
        started_at_ms: NOW - 372_000,
        state: "running",
        attention: null,
        last_reminder: null,
      },
    ],
  });

  let tasks = baseTasks;
  let transcriptItems: RenderItem[] = [];
  let scenario: "density" | "sync" | "mixed" | "quiet" = "density";
  let barSession = SESSION;
  let selected: string | undefined;
  let now = NOW;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let desktopSurface = true;
  let width: number | undefined;
  const render = (desktop = true, paneWidth?: number) => {
    desktopSurface = desktop;
    width = paneWidth;
    flushSync(() =>
      root.render(
        <SurfaceContext.Provider
          value={classifySurface({
            finePointer: desktop,
            hover: desktop,
            tabletWidth: desktop,
            touchCapable: !desktop,
            desktopHost: desktop,
          })}
        >
          <BrowserProductTheme>
            <CssBaseline />
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <FixtureStopCommand />
                <BackgroundWorkOverlay sessionId={barSession} tasks={tasks} activity={0} now={now}>
                  <Box
                    data-ui-conversation-reader
                    data-desktop-pane="conversation"
                    data-desktop-region="conversation.transcript"
                    data-desktop-navigation="scroll"
                    tabIndex={-1}
                    sx={{
                      width: paneWidth ?? "100%",
                      maxWidth: "100%",
                      height: "100dvh",
                      position: "relative",
                      bgcolor: "background.default",
                      borderRight: 1,
                      borderColor: "divider",
                    }}
                  >
                    <Box
                      data-background-density-scroller
                      data-desktop-transcript-scroller="true"
                      sx={{
                        height: "100%",
                        overflow: "auto",
                        px: desktop ? 1.5 : 1,
                        pb: desktop ? 6 : 1,
                        scrollPaddingBottom: desktop ? "54px" : 0,
                        display: "flex",
                        flexDirection: "column-reverse",
                        "& > *": { flexShrink: 0 },
                      }}
                    >
                      <BackgroundTasksBarView
                        sessionId={barSession}
                        desktop={desktop}
                        tasks={tasks}
                        transcriptItems={transcriptItems}
                        now={now}
                        onSelectSession={(id) => {
                          selected = id;
                        }}
                      />
                      {transcriptItems.length > 0 && (
                        <ToolRunCard>
                          {transcriptItems.flatMap((item) =>
                            item.kind === "tool"
                              ? [
                                  <Box key={item.key} data-key={item.key}>
                                    <ToolCard
                                      item={item}
                                      desktop={desktop}
                                      selected={false}
                                      onOpen={() => {}}
                                      grouped
                                    />
                                  </Box>,
                                ]
                              : [],
                          )}
                        </ToolRunCard>
                      )}
                      <Box
                        sx={{
                          height: 1150,
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "flex-end",
                          gap: 2,
                          p: 2,
                          maxWidth: 720,
                        }}
                      >
                        <Box>
                          {scenario === "sync"
                            ? "Two foreground commands failed; the failures belong to their transcript rows."
                            : "Show useful information without opening another card."}
                        </Box>
                        <Box sx={{ color: "text.secondary" }}>
                          {scenario === "mixed"
                            ? "Two delegated tasks, a completed review and three actual background commands."
                            : scenario === "sync"
                              ? "Both commands completed within the provider’s five-second synchronous wait window."
                              : "The keyboard task is still running. These reviews are the prior attempts."}
                        </Box>
                      </Box>
                    </Box>
                    {desktop && (
                      <PaneControlDock>
                        <span>−/31 M · V · T · F</span>
                        <BackgroundWorkChip />
                        <span data-fixture-clear>Clear</span>
                      </PaneControlDock>
                    )}
                  </Box>
                </BackgroundWorkOverlay>
              </DesktopCommandProvider>
            </DesktopWorkspaceProvider>
          </BrowserProductTheme>
        </SurfaceContext.Provider>,
      ),
    );
  };
  render();
  return {
    render,
    container,
    setCached,
    get activityReads() {
      return activityReads;
    },
    get selected() {
      return selected;
    },
    setTime(value: number) {
      now = value;
      render(desktopSurface, width);
    },
    setAcknowledged(count: number) {
      tasks = baseTasks.map((task) =>
        task.call && Number(task.call.call_id.split("-").at(-1)) >= 15 - count
          ? { ...task, attention: "none" }
          : task,
      );
      render(desktopSurface, width);
    },
    setPriorityScenario(mode: "sync" | "mixed" | "quiet") {
      scenario = mode;
      ({ tasks, transcriptItems } = priorityFixture(mode, baseTasks, now));
      render(desktopSurface, width);
    },
    setBarSession(sessionId: string) {
      barSession = sessionId;
      render(desktopSurface, width);
    },
    setTasks(value: (tasks: readonly TaskSummary[]) => TaskSummary[]) {
      tasks = value(baseTasks);
      render(desktopSurface, width);
    },
    close() {
      closeBackgroundTasks();
      root.unmount();
      container.remove();
      globalThis.fetch = originalFetch;
      resetProviderCatalog();
      rt.rawSessions = previousSessions;
      setState(previousState);
      flushNotify();
    },
  };
}

const STOP_COMMAND = {
  id: "conversation.stopSubagent",
  title: "Stop the focused task",
  group: "Conversation",
  shortcut: SUBAGENT_STOP_KEY,
  contexts: ["conversation"],
  regions: ["conversation.transcript"],
  when: () => focusedSubagentStop() !== null,
  run: () => focusedSubagentStop()?.click(),
} as const;

function FixtureStopCommand() {
  useDesktopCommand({
    ...STOP_COMMAND,
    contexts: [...STOP_COMMAND.contexts],
    regions: [...STOP_COMMAND.regions],
  });
  return null;
}

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(label);
}

async function settle() {
  await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

async function waitFor(ready: () => unknown, label: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (ready()) return;
    await settle();
  }
  throw new Error(label);
}

function press(node: HTMLElement, key: string, extra: KeyboardEventInit = {}) {
  node.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      code: key.length === 1 ? "Key" + key.toUpperCase() : key,
      bubbles: true,
      cancelable: true,
      ...extra,
    }),
  );
}

export async function runBackgroundDockDensityConformance() {
  const previousFont = document.documentElement.style.fontSize;
  const online = Object.getOwnPropertyDescriptor(navigator, "onLine");
  // The pinned browser runs in a loopback-only network namespace. Its actual
  // transport is the fixture above, not the operating system's link state.
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  document.documentElement.style.fontSize = "10.4px";
  const fixture = await mountBackgroundDockDensityFixture();
  const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
    fixture.container.querySelector<T>(selector)!;
  const rows = () => [
    ...fixture.container.querySelectorAll<HTMLElement>("[data-background-work-row]"),
  ];
  const row = () => find("[data-background-work-row][data-work-status=running]");
  const visible = (selector: string) =>
    Boolean(row().querySelector(selector)?.getClientRects().length);
  const text = (selector: string) => row().querySelector(selector)?.textContent ?? "";
  const chip = () => find("[data-background-work-chip-slot] button");
  try {
    fixture.render(true, 1220);
    await waitFor(() => rows().length === 14, "one attention, one running, twelve recent tiles");
    check(rows()[0]?.dataset.workStatus === "needs_you", "actor attention precedes live work");
    check(rows()[1] === row(), "running follows attention");
    check(
      find('[data-background-work-row="call:attempt-1"]').dataset.workStatus === "failed",
      "enqueued notice stays in finished work",
    );
    check(
      find('[data-background-work-row="call:attempt-1"]').closest("[data-background-dock-tile]"),
      "pending delivery is a tile",
    );
    fixture.setTasks((tasks) => [
      ...tasks,
      ...mergeUnifiedTasks(
        [],
        observedSnapshot(
          observedRow({
            task_id: "native-failure",
            kind: "subagent",
            task_kind: "subagent",
            status: "failed",
            result_delivery: "delivered",
            ended_at_ms: NOW - 1000,
            child_session_id: "native-child",
          }),
        ),
      ),
    ]);
    await settle();
    check(
      find('[data-background-work-row="native-failure"]').dataset.workStatus === "failed",
      "native failed result does not pin",
    );
    check(
      rows().filter((candidate) => candidate.dataset.workStatus === "needs_you").length === 1,
      "only definite non-delivery pins",
    );
    fixture.setTasks((tasks) => [...tasks]);
    await settle();
    check(
      fixture.container.querySelectorAll("[data-background-dock-tile]").length === 12,
      "recent tiles",
    );
    const initialAttention = rows()[0]!;
    initialAttention.focus();
    await settle();
    const ack = find("[data-background-dock-ack]").getBoundingClientRect();
    const bounds = initialAttention.getBoundingClientRect();
    check(
      ack.right <= bounds.right && ack.left >= bounds.left,
      "acknowledge action stays within focus row",
    );
    check(
      initialAttention.querySelector("[data-work-title]")!.getBoundingClientRect().width >= 200,
      "wide title gets flexible share",
    );
    check(
      getComputedStyle(find("[data-background-dock-tile]")).borderTopWidth === "0px",
      "finished tiles are borderless",
    );
    const header = find("[data-background-dock-summary=history]");
    header.click();
    await waitFor(() => rows().length === 16, "older results expand inline");
    header.click();
    await waitFor(() => rows().length === 14, "history collapses");
    const tile = find("[data-background-dock-tile] [data-background-work-row]");
    tile.click();
    await waitFor(
      () => find("[data-background-conversation-details]"),
      "finished tile opens inline",
    );
    check(tile.getAttribute("aria-expanded") === "true", "tile details are expanded");
    tile.click();
    await waitFor(
      () => !find("[data-background-conversation-details]"),
      "finished tile collapses inline",
    );

    await waitFor(
      () => text("[data-work-activity]").includes("Run browser conformance"),
      "local activity",
    );
    check(text("[data-work-model]").includes("Sol 6.2 · max"), "model and effort");
    check(text("[data-work-time]") === "6m 12s", "elapsed");
    fixture.setTasks((tasks) => [
      ...tasks,
      ...mergeUnifiedTasks(
        [],
        observedSnapshot(
          observedRow({
            task_id: "mixed-subagent",
            kind: "subagent",
            task_kind: "subagent",
            status: "running",
            child_session_id: "child-fixture",
            started_at_ms: NOW - 1000,
          }),
        ),
      ),
      {
        ...tasks[1]!,
        key: "mixed-running-call",
        group: "active",
        attention: "none",
        call: {
          ...tasks[1]!.call!,
          state: "running",
          finished_at_ms: null,
          usage: null,
          runtime_machine_id: "hawk",
          placement: { ...tasks[1]!.call!.placement, machine_id: "hawk" },
        },
      },
    ]);
    await settle();
    for (const width of [1500, 900, 420]) {
      fixture.render(true, width);
      await settle();
      const activeRows = rows().filter((candidate) =>
        candidate.closest("[data-background-dock-entry]"),
      );
      check(activeRows.length >= 4, "mixed active row kinds");
      for (const selector of ["[data-work-title]", "[data-work-model]", "[data-work-time]"]) {
        const x = activeRows[0]!.querySelector(selector)!.getBoundingClientRect().x;
        check(
          activeRows.every(
            (candidate) =>
              Math.abs(candidate.querySelector(selector)!.getBoundingClientRect().x - x) <= 1,
          ),
          "aligned " + selector + " at " + width,
        );
      }
      check(
        visible("[data-work-title]") && visible("[data-work-time]"),
        "invariant facts " + width,
      );
    }
    fixture.setTasks((tasks) => [...tasks]);
    await settle();
    fixture.render(true, 1220);
    await settle();
    row().focus();
    await settle();
    press(row(), "k");
    await waitFor(() => document.activeElement === rows()[0], "k selects attention");
    press(rows()[0]!, "j");
    await waitFor(() => document.activeElement === row(), "j returns to running");
    press(row(), "l", { isComposing: true });
    check(fixture.selected === undefined, "IME owns key");
    press(row(), "l");
    await waitFor(() => fixture.selected === CHILD, "l opens child");
    document.documentElement.style.fontSize = "16px";
    fixture.render(false, 390);
    await settle();
    check(
      getComputedStyle(find("[data-background-dock-rows=rail]")).scrollSnapType.includes("x"),
      "mobile snap rail",
    );
    check(rows()[0]?.dataset.workStatus === "needs_you", "mobile attention first");
    document.documentElement.style.fontSize = "10.4px";
    fixture.render(true, 1220);
    await waitFor(() => !chip(), "visible dock hides recovery chip");
    find('[aria-label="Fold background work"]').click();
    await waitFor(() => rows().length === 0 && chip(), "explicit fold");
    chip().click();
    await waitFor(() => rows().length === 14 && !chip(), "chip reveals dock");

    // Without a local tail, fetch only the opt-in preview. Multiple watches
    // of the same executor share one read; no history/subscription is opened.
    const initialReads = fixture.activityReads;
    fixture.setCached(false);
    fixture.setTasks((tasks) => {
      const watch = tasks.find((task) => task.watch)!;
      return [
        ...tasks,
        { ...watch, key: "second-watch", watch: { ...watch.watch!, taskId: "Second watch" } },
      ];
    });
    await waitFor(
      () =>
        rows()
          .filter((candidate) => candidate.dataset.workStatus === "running")
          .every((candidate) =>
            candidate
              .querySelector("[data-work-activity]")
              ?.textContent?.includes("Server observed verification step"),
          ),
      "uncached delegate uses cheap activity read",
    );
    check(
      fixture.activityReads === initialReads + 1,
      "one shared preview request for duplicate watches",
    );
    fixture.setCached(true);
    fixture.setTasks((tasks) => [...tasks]);
    await waitFor(
      () => text("[data-work-activity]").includes("Run browser conformance"),
      "local live data supersedes the fallback",
    );

    // A granted Stop is the existing confirmation; x never dispatches it
    // without human confirmation. No action is sent by this fixture.
    fixture.setTasks((tasks) =>
      tasks.map((task) =>
        task.call?.call_id === "attempt-0"
          ? {
              ...task,
              group: "active",
              attention: "none",
              chip: "Working",
              canStop: true,
              call: { ...task.call, state: "running", finished_at_ms: null, error: null },
            }
          : task,
      ),
    );
    const stoppable = find('[data-background-work-row="call:attempt-0"]');
    stoppable.focus();
    await settle();
    press(stoppable, "x");
    await waitFor(
      () => document.querySelector("[data-subagent-stop-confirm]"),
      "x opens the granted Stop confirmation",
    );
    const cancel = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("Keep running"),
    );
    check(cancel, "Stop confirmation offers a safe cancel");
    cancel.click();
    await waitFor(
      () => !document.querySelector("[data-subagent-stop-confirm]"),
      "cancel keeps the task running",
    );
    fixture.setTasks((tasks) => [...tasks]);
    const attention = find('[data-work-status="needs_you"]');
    const sent: string[] = [];
    setAcknowledgementTransport(async (_session, ack) => {
      sent.push(ack.task_key);
      receiveTaskAcknowledgements(SESSION, [ack]);
      return true;
    });
    try {
      attention.focus();
      await settle();
      check(
        attention
          .closest("[data-background-dock-entry]")
          ?.querySelector("[data-background-dock-ack]")
          ?.textContent?.includes("Acknowledge"),
        "selected human blocker exposes explicit acknowledge",
      );
      press(attention, "a");
      await waitFor(
        () => sent.includes("call:attempt-0"),
        "acknowledgement reaches account transport",
      );
      await waitFor(
        () => !find('[data-work-status="needs_you"]'),
        "acknowledged work moves out of attention",
      );
    } finally {
      setAcknowledgementTransport(null);
    }
    return "dense background table, width tiers, live preview, elapsed, mobile rail, focus/Stop, inline history and chip recovery";
  } finally {
    fixture.close();
    document.documentElement.style.fontSize = previousFont;
    if (online) Object.defineProperty(navigator, "onLine", online);
    else Reflect.deleteProperty(navigator, "onLine");
  }
}
