import { Box, CssBaseline } from "@mui/material";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { BackgroundTasksBarView } from "./BackgroundTasksBar";
import { SurfaceContext } from "./surface/SurfaceProfile";
import { classifySurface } from "./surface/profile";
import { BrowserProductTheme } from "./browserProductTheme";
import {
  callSummary,
  type TaskSummary,
  setAcknowledgementTransport,
  receiveTaskAcknowledgements,
} from "./backgroundTaskSummaries";
import { backgroundLineItems } from "./backgroundLineModel";
import { ackMarker } from "./backgroundTaskAcknowledgements";
import { inspectorState, closeBackgroundTasks } from "./backgroundTaskInspectorState";
import { handleBackgroundDockMotion } from "./desktop/reader/backgroundDockKeys";
import { revealBackgroundWork } from "./backgroundWorkNavigation";

const now = Date.now();
const minute = 60_000;
function task(
  id: string,
  state: "running" | "completed" | "failed",
  age: number,
  blocker = false,
): TaskSummary {
  return callSummary({
    call_id: id,
    request_id: id,
    provider: "codex",
    purpose: "review",
    labels: { title: id },
    placement: { parent_session_id: "line-fixture", machine_id: "hawk", workspace_id: "fixture" },
    child_session_id: id,
    state,
    created_at_ms: now - age * minute,
    started_at_ms: now - age * minute,
    updated_at_ms: now - minute,
    ...(state === "running" ? {} : { finished_at_ms: now - minute }),
    input_revision: null,
    runtime_machine_id: "hawk",
    provider_version: null,
    cancel_requested: false,
    has_result: state === "completed",
    error:
      state === "failed" ? { code: blocker ? "native_login_required" : "deadline_exceeded" } : null,
    notice_delivery: { state: "consumed" },
  });
}
const running = [
  task("webkit-stall-capture", "running", 22),
  task("hub-lazy-residency", "running", 36),
  task("Lazy session residency phase 2 – implementation", "running", 8),
];
const done = task("Map Hub eager restore architecture", "completed", 18);
const failed = task("ordinary failed call", "failed", 4);
const blocker = task("Claude · Lynx", "failed", 45, true);
const { call: _call, ...agentSeed } = running[2]!;
const olderAgent = {
  ...agentSeed,
  key: "delegate-fixture",
  source: "watch" as const,
  watch: {
    target: "delegate",
    provider: "codex",
    providerVersion: undefined,
    providerDigest: undefined,
    startedAt: now - 2 * minute,
    taskId: "delegate-fixture",
    state: "running" as const,
  },
};
const many = [
  ...running,
  ...Array.from({ length: 14 }, (_, i) =>
    task("Additional long-running review " + i, "running", i + 1),
  ),
];
const variants: Record<string, TaskSummary[]> = {
  running,
  finished: [done],
  failure: [failed],
  attention: [blocker],
  mixed: [blocker, ...running, done, failed],
  overflow: [blocker, ...many, done, failed],
  acknowledged: [blocker, ...running],
  focused: [blocker, ...running, done],
  all: [blocker, task("Another blocker", "failed", 50, true), ...running],
  idle: [],
};

const frame = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
const check = (ok: unknown, detail: string): void => {
  if (!ok) throw new Error(detail);
};

export function mountBackgroundLineFixture() {
  const host = document.createElement("div");
  document.body.append(host);
  let renderError: unknown;
  const previousFont = document.documentElement.style.fontSize;
  const previousUiUnit = document.documentElement.style.getPropertyValue("--cowboy-ui-unit");
  const root = createRoot(host, {
    onUncaughtError: (error) => {
      renderError = error;
    },
  });
  const render = (desktop: boolean, width: number, variant: string) => {
    document.documentElement.style.fontSize = desktop ? "10.4px" : "16px";
    document.documentElement.style.setProperty("--cowboy-ui-unit", desktop ? "10.4px" : "16px");
    const sessionId = "line-" + variant;
    if (variant === "acknowledged")
      receiveTaskAcknowledgements(sessionId, [
        { task_key: blocker.key, marker: ackMarker(blocker) + ":" + Date.now() },
      ]);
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
            <Box sx={{ width, maxWidth: width, mx: "auto", mt: 3 }}>
              <BackgroundTasksBarView
                sessionId={sessionId}
                desktop={desktop}
                tasks={variants[variant] ?? []}
                now={now}
              />
              <Box
                sx={{
                  border: 1,
                  borderColor: "divider",
                  borderRadius: 1,
                  minHeight: 100,
                  p: 1,
                  color: "text.secondary",
                }}
              >
                Prompt…
              </Box>
            </Box>
          </BrowserProductTheme>
        </SurfaceContext.Provider>,
      ),
    );
    if (renderError) throw renderError;
  };
  return {
    host,
    render,
    dispose: () => {
      root.unmount();
      host.remove();
      document.documentElement.style.fontSize = previousFont;
      if (previousUiUnit)
        document.documentElement.style.setProperty("--cowboy-ui-unit", previousUiUnit);
      else document.documentElement.style.removeProperty("--cowboy-ui-unit");
    },
  };
}

export async function runBackgroundLineBrowserConformance(): Promise<string[]> {
  const fixture = mountBackgroundLineFixture();
  const select = () => fixture.host.querySelector<HTMLElement>("[data-background-line]")!;
  const chips = () => [...select().querySelectorAll<HTMLElement>("[data-background-line-chip]")];
  const passed: string[] = [];
  setAcknowledgementTransport(async () => true);
  try {
    for (const desktop of [true, false]) {
      for (const width of [200, 300, 420, 640, 1300]) {
        fixture.render(desktop, width, "overflow");
        await frame();
        const line = select();
        const items = chips();
        const pin = line.querySelector<HTMLElement>('[aria-label="Background tasks (Space G)"]');
        check(items[0]?.dataset.lineKind === "attention", "attention first");
        check(
          new Set(items.map((el) => el.offsetTop)).size <= (desktop ? 3 : 2),
          "line cap " + width,
        );
        check(line.scrollWidth <= line.clientWidth + 1, "horizontal overflow " + width);
        if (!desktop)
          check(
            items.every(
              (el) =>
                el.getBoundingClientRect().width >= 44 && el.getBoundingClientRect().height >= 44,
            ),
            "mobile physical targets",
          );
        check(
          items.every(
            (el) => el.getBoundingClientRect().right <= line.getBoundingClientRect().right + 1,
          ),
          "chip bounds",
        );
        if (pin)
          check(
            items.every(
              (el) => el.getBoundingClientRect().right <= pin.getBoundingClientRect().left,
            ),
            "keycap overlap",
          );
        const overflow = items.find((el) => el.dataset.lineKind === "overflow");
        if (width <= 640) check(overflow?.textContent?.includes("⟳"), "hidden running count");
      }
    }
    const priority = backgroundLineItems(
      [running[0]!, olderAgent, running[1]!, blocker, done],
      now,
      () => false,
    );
    check(
      priority
        .slice(0, 4)
        .map((item) => ("task" in item ? item.task.key : ""))
        .join(",") === [blocker.key, olderAgent.key, running[1]!.key, running[0]!.key].join(","),
      "attention, delegate tier, longest-running call first",
    );
    passed.push("priority, line cap, hidden running and containment at five widths");
    fixture.render(true, 1300, "failure");
    await frame();
    check(
      chips()[0]?.dataset.lineKind === "recent" &&
        !select().querySelector('[data-line-kind="attention"]'),
      "ordinary failure",
    );
    fixture.render(true, 1300, "idle");
    await frame();
    check(!select(), "idle hidden");
    passed.push("ordinary failure and idle");
    fixture.render(true, 1300, "acknowledged");
    await frame();
    check(
      chips().some((el) => el.textContent?.includes("⚠1")),
      "acknowledged tally",
    );
    check(!chips().some((el) => el.dataset.lineKind === "attention"), "ack leaves needs you");
    receiveTaskAcknowledgements("line-acknowledged", [
      { task_key: blocker.key, marker: ackMarker(blocker) + ":" + (Date.now() - 31 * minute) },
    ]);
    await frame();
    check(chips()[0]?.dataset.lineKind === "attention", "expired ack re-escalates");
    passed.push("account acknowledgement and expiry");
    fixture.render(true, 640, "overflow");
    await frame();
    check(revealBackgroundWork("line-overflow"), "focus line");
    check(document.activeElement === chips()[0], "first chip focus");
    check(!revealBackgroundWork("line-overflow"), "second reveal falls through to Agents");
    const prompt = { count: 0 },
      transcript = { count: 0 };
    const key = (key: string, code = "") => {
      const event = new KeyboardEvent("keydown", {
        key,
        code,
        bubbles: true,
        cancelable: true,
        shiftKey: key === "A" || key === "L",
      });
      const target = document.activeElement!;
      Object.defineProperty(event, "target", { value: target });
      check(
        handleBackgroundDockMotion(
          event,
          () => prompt.count++,
          () => transcript.count++,
        ),
        "handled " + key,
      );
    };
    key("2", "Digit2");
    key("l", "KeyL");
    check(document.activeElement === chips()[2], "count next");
    key("2", "Digit2");
    key("h", "KeyH");
    check(document.activeElement === chips()[0], "count previous");
    key("l", "KeyL");
    check(document.activeElement === chips()[1], "next");
    key("h", "KeyH");
    check(document.activeElement === chips()[0], "previous");
    key("k", "KeyK");
    check(transcript.count === 1, "above first");
    key("j", "KeyJ");
    check(document.activeElement !== chips()[0], "visual below");
    key("Escape", "Escape");
    check(prompt.count === 1, "Esc prompt");
    chips()[0]!.focus();
    key("a", "KeyA");
    await frame();
    check(!chips().some((el) => el.dataset.lineKind === "attention"), "a acknowledges");
    chips()[0]!.focus();
    key("x", "KeyX");
    await frame();
    const stop = document.querySelector<HTMLElement>("[data-subagent-stop-confirm]");
    check(stop, "x opens existing confirmation");
    const keep = [...document.querySelectorAll<HTMLButtonElement>("button")].find((el) =>
      el.textContent?.includes("Keep running"),
    );
    keep?.click();
    await frame();
    chips()[0]!.focus();
    key("Enter", "Enter");
    check(inspectorState().sessionId === "line-overflow", "Enter opens details");
    closeBackgroundTasks();
    fixture.render(true, 1300, "all");
    await frame();
    chips()[0]!.focus();
    key("A", "KeyA");
    await frame();
    check(
      !chips().some((el) => el.dataset.lineKind === "attention"),
      "A acknowledges all blockers",
    );
    check(
      chips().some((el) => el.textContent?.includes("⚠2")),
      "all tally",
    );
    passed.push("keyboard focus, navigation, acknowledgement and open");
    check(
      backgroundLineItems([done], now + 11 * minute, () => false).length === 0,
      "recent timeout",
    );
    passed.push("ten minute window");
  } catch (error) {
    throw new Error(error instanceof Error ? error.stack : String(error));
  } finally {
    closeBackgroundTasks();
    fixture.dispose();
    setAcknowledgementTransport(null);
  }
  return passed;
}
