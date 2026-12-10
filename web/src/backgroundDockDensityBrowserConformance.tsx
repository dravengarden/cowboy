/** Product-themed, transport-isolated density fixture. Used for before/after
 * screenshots as well as the background-tasks conformance suite. */
import { Box, CssBaseline } from "@mui/material";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import codex from "../../plugins/codex/provider.json";
import claude from "../../plugins/claude-code/provider.json";
import { BackgroundTasksBarView, BackgroundWorkOverlay } from "./BackgroundTasksBar";
import { buildTaskSummaries, type TaskSummary } from "./backgroundTaskSummaries";
import { priorityFixture } from "./backgroundPriorityFixture.test-support";
import type { RenderItem } from "./derive";
import { ToolCard, ToolRunCard } from "./TranscriptItems";
import { closeBackgroundTasks, inspectorState } from "./backgroundTaskInspectorState";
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
    await waitFor(
      () => rows().length === 16,
      "all sixteen tasks stay unfolded without another card",
    );
    check(
      find("[data-background-work-dock]").dataset.backgroundFolded === "false",
      "more than three tasks never auto-fold",
    );
    check(rows()[0] === row(), "running work precedes failures");
    check(rows()[1]?.dataset.backgroundWorkRow === "call:attempt-0", "newest failure first");
    check(!fixture.container.textContent?.includes("+11 more"), "no five-row cutoff");
    const list = find("[data-background-dock-rows=table]");
    check(
      list.scrollHeight > list.clientHeight && list.clientHeight <= 261,
      "bounded scroll list with all rows",
    );
    check(Math.abs(row().getBoundingClientRect().height - 26) <= 1, "one dense 26px desktop line");
    await waitFor(
      () => text("[data-work-activity]").includes("Run browser conformance"),
      "local tool activity fills middle",
    );
    check(
      text("[data-work-model]").includes("Sol 6.2 · max"),
      "model and effort are directly visible",
    );
    check(row().querySelector("[data-work-provider] svg"), "Provider logo is present");
    check(
      text("[data-work-machine]") === "hawk → falcon" || text("[data-work-machine]") === "falcon",
      "remote Machine is visible",
    );
    check(
      rows()[2]?.querySelector("[data-work-machine]")?.textContent === "",
      "own Machine is not redundantly repeated",
    );
    check(text("[data-work-usage]") === "30% ctx", "known delegate context is directly visible");
    check(text("[data-work-time]") === "6m 12s", "live elapsed seconds");
    check(
      rows()[1]?.querySelector("[data-work-time]")?.textContent === "took 14m · 3m ago",
      "terminal duration + relative finish",
    );
    check(
      rows()[1]?.querySelector("[data-work-activity]")?.textContent?.includes("allocated time"),
      "failed task explains the failure",
    );
    check(
      rows()[1]?.querySelector("[data-work-usage]")?.textContent === "18k tok",
      "recorded call usage",
    );
    for (const selector of [
      "[data-work-title]",
      "[data-work-activity]",
      "[data-work-model]",
      "[data-work-time]",
    ]) {
      const x = row().querySelector(selector)!.getBoundingClientRect().x;
      check(
        rows().every(
          (candidate) =>
            Math.abs(candidate.querySelector(selector)!.getBoundingClientRect().x - x) <= 1,
        ),
        "shared grid aligns " + selector,
      );
    }
    check(
      row().querySelector("[data-work-activity]")!.getBoundingClientRect().width >= 200,
      "the middle is a useful flex column",
    );
    fixture.setTime(NOW + 1000);
    check(text("[data-work-time]") === "6m 13s", "elapsed advances on clock update");
    fixture.setTime(NOW);
    list.scrollTop = list.scrollHeight;
    await settle();
    check(
      rows().at(-1)!.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom + 1,
      "last failure is reachable by scrolling",
    );
    list.scrollTop = 0;

    // Focus-scoped motions use the same reader router as the product.
    row().focus();
    await settle();
    press(row(), "j");
    await waitFor(() => document.activeElement === rows()[1], "j selects the next dock row");
    press(rows()[1]!, "k");
    await waitFor(() => document.activeElement === row(), "k returns to the running task");
    press(row(), "l", { isComposing: true });
    check(fixture.selected === undefined, "IME owns its key");
    press(row(), "l");
    await waitFor(() => fixture.selected === CHILD, "l opens the delegate");
    check(
      row().parentElement?.querySelector("[data-background-dock-actions] button"),
      "focused row offers Open",
    );
    check(
      row().parentElement?.querySelector("[data-background-dock-stop]") === null,
      "no Stop without a grant",
    );

    // Width tiers and invariant facts, independent of the outer viewport.
    for (const [width, machine, usage, reasoning, twoLines] of [
      [1220, true, true, true, false],
      [940, false, true, true, false],
      [770, false, false, true, false],
      [620, false, false, false, false],
      [500, false, false, false, true],
      [320, false, false, false, true],
      [220, false, false, false, true],
    ] as const) {
      fixture.render(true, width);
      await settle();
      check(visible("[data-work-machine]") === machine, "Machine width tier " + width);
      check(visible("[data-work-usage]") === usage, "usage width tier " + width);
      check(visible("[data-work-reasoning]") === reasoning, "reasoning width tier " + width);
      const title = row().querySelector("[data-work-title]")!.getBoundingClientRect();
      const activity = row().querySelector("[data-work-activity]")!.getBoundingClientRect();
      check(
        activity.y > title.y + 10 === twoLines,
        "activity wraps below title only at narrow width " + width,
      );
      check(
        title.width > 0 && visible("[data-work-time]") && visible("[data-ui-status-glyph]"),
        "core facts survive " + width,
      );
      check(row().scrollWidth <= row().clientWidth + 1, "no horizontal table overflow at " + width);
    }
    for (const scale of [13, 15.6]) {
      document.documentElement.style.fontSize = scale + "px";
      fixture.render(true, 1220);
      await settle();
      check(
        row().scrollWidth <= row().clientWidth + 1,
        "table respects global font scale " + scale,
      );
      check(
        visible("[data-work-title]") && visible("[data-work-time]"),
        "identity and time at scale " + scale,
      );
    }
    document.documentElement.style.fontSize = "10.4px";

    // Mobile defaults to a single row of three-line cards, with older failed
    // work compacted into a sheet entry rather than a vertical deck.
    document.documentElement.style.fontSize = "16px";
    fixture.render(false, 390);
    await settle();
    const rail = find("[data-background-dock-rows=rail]");
    check(
      find("[data-background-work-dock]").dataset.backgroundFolded === "false",
      "mobile is expanded by default",
    );
    check(getComputedStyle(rail).scrollSnapType.includes("x"), "mobile is a snap rail");
    check(rail.scrollWidth > rail.clientWidth, "next card reachable horizontally");
    const card = row();
    check(card.getBoundingClientRect().height >= 44, "mobile card is a touch target");
    check(
      card.querySelector("[data-work-model]")!.getBoundingClientRect().y >
        card.querySelector("[data-work-title]")!.getBoundingClientRect().y,
      "mobile metadata is the second line",
    );
    check(
      card.querySelector("[data-work-activity]")!.getBoundingClientRect().y >
        card.querySelector("[data-work-model]")!.getBoundingClientRect().y,
      "mobile activity is the third line",
    );
    const summary = find("[data-background-dock-summary=mobile]");
    check(
      rail.children.length === 2 && summary.textContent?.includes("15"),
      "older failures grouped into final mobile card",
    );
    check(
      Math.abs(card.getBoundingClientRect().height - summary.getBoundingClientRect().height) <= 1,
      "rail takes one card height",
    );
    summary.click();
    check(
      inspectorState().sessionId === SESSION && inspectorState().key === null,
      "mobile history opens the existing sheet",
    );
    closeBackgroundTasks();

    document.documentElement.style.fontSize = "10.4px";
    fixture.render(true, 1220);
    await waitFor(() => !chip(), "visible expanded dock hides the duplicate count chip");
    const clearX = find("[data-fixture-clear]").getBoundingClientRect().x;
    find('[aria-label="Fold background work"]').click();
    await waitFor(() => rows().length === 0 && chip(), "explicit fold exposes the recovery chip");
    check(
      find("[data-fixture-clear]").getBoundingClientRect().x === clearX,
      "fold keeps the other controls in place",
    );
    chip().click();
    await waitFor(() => rows().length === 16 && !chip(), "chip reveals and unfolds the full list");
    await waitFor(() => document.activeElement === row(), "reveal focuses the first live row");
    const scroller = find("[data-background-density-scroller]");
    scroller.scrollTop = -scroller.scrollHeight;
    await waitFor(chip, "scrolling the dock out of view exposes the recovery chip");
    chip().click();
    await waitFor(() => !chip(), "reveal restores the visible dock without duplicate counts");

    // Seen earlier failures are an optional inline summary, not a new inspector.
    fixture.setAcknowledged(12);
    await waitFor(
      () => find("[data-background-dock-summary=failed]"),
      "older acknowledged failures are grouped",
    );
    check(rows().length === 4, "the three unseen failures remain individual");
    find("[data-background-dock-summary=failed]").click();
    await waitFor(() => rows().length === 16, "earlier failures expand inline");
    check(
      inspectorState().sessionId !== SESSION,
      "inline history expansion does not open an inspector",
    );
    find("[data-background-dock-summary=failed]").click();
    fixture.setAcknowledged(0);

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
    return "dense background table, width tiers, live preview, elapsed, mobile rail, focus/Stop, inline history and chip recovery";
  } finally {
    fixture.close();
    document.documentElement.style.fontSize = previousFont;
    if (online) Object.defineProperty(navigator, "onLine", online);
    else Reflect.deleteProperty(navigator, "onLine");
  }
}
