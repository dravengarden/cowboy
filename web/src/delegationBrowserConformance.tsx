import { Box, CssBaseline, Stack } from "@mui/material";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { PeerWatch } from "./api/peerWatchesApi";
import { BrowserProductTheme } from "./browserProductTheme";
import type { SessionMeta } from "./protocol";
import { SessionRowTitleView } from "./SessionRowTitle";
import { SurfaceContext } from "./surface/SurfaceProfile";
import { classifySurface } from "./surface/profile";
import { BackgroundTasksBarView } from "./BackgroundTasksBar";
import { buildTaskSummaries } from "./backgroundTaskSummaries";
import { runDelegatedInputsBrowserConformance } from "./delegatedInputsBrowserConformance";

const now = 14 * 60_000;
const planner: SessionMeta = {
  id: "planner",
  provider: "codex",
  title: "Planner",
  cwd: "/worktree",
  status: "running",
};
const first: PeerWatch = {
  sender: "planner",
  target: "first",
  prompt: "first-prompt",
  task_id: "t3",
  kind: "create",
  started_at_ms: 0,
  state: "running",
  attention: null,
  last_reminder: null,
  preset: null,
};
const second: PeerWatch = {
  ...first,
  target: "second",
  prompt: "second-prompt",
  task_id: "t4",
  attention: "approval",
};

export async function runDelegationBrowserConformance(): Promise<string[]> {
  const views = runDelegationViewChecks();
  return [...views, ...(await runDelegatedInputsBrowserConformance())];
}

function runDelegationViewChecks(): string[] {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const results: string[] = [];
  const check = (condition: boolean, label: string): void => {
    if (!condition) throw new Error(label);
    results.push(label);
  };
  try {
    for (const desktop of [true, false]) {
      const surface = desktop ? "Desktop" : "Mobile";
      let selected: string | undefined;
      const render = (watches: PeerWatch[], status = planner.status): void => {
        const awaiting = watches.length
          ? {
              delegations: watches.length,
              oldest_started_at_ms: 0,
              needs_owner: watches.some((watch) => watch.attention !== null),
            }
          : undefined;
        flushSync(() =>
          root.render(
            <BrowserProductTheme>
              <CssBaseline />
              <SurfaceContext.Provider
                value={classifySurface({
                  finePointer: desktop,
                  hover: desktop,
                  tabletWidth: desktop,
                  touchCapable: !desktop,
                  desktopHost: false,
                })}
              >
                <Stack sx={{ width: desktop ? 560 : 340, maxWidth: "100%" }}>
                  <SessionRowTitleView
                    session={awaiting ? { ...planner, status, awaiting } : { ...planner, status }}
                    providerIcon={<Box />}
                  />
                  <BackgroundTasksBarView
                    sessionId="planner" desktop={desktop}
                    tasks={buildTaskSummaries({ watches, watchTargets: watches.map((watch) => ({ ...planner, id: watch.target, title: watch.task_id ?? watch.target })), subagents: [], calls: [], approval: null, pending: [] })}
                    now={now}
                    onSelectSession={(id): void => {
                      selected = id;
                    }}
                  />
                </Stack>
              </SurfaceContext.Provider>
            </BrowserProductTheme>,
          ),
        );
      };
      const preservesLifecycle = (["crashed", "interrupted", "starting"] as const).every(
        (status) => {
          render([first], status);
          return container.querySelector('[aria-label="Waiting for delegated tasks"]') === null;
        },
      );
      render([first]);
      const ring = container.querySelector('[aria-label="Waiting for delegated tasks"]');
      check(
        preservesLifecycle &&
          ring?.getAttribute("role") === "progressbar" &&
          container.querySelector("[data-work-status=running]") !== null,
        surface + " idle planner shows a busy ring and preserves other lifecycle marks",
      );
      const busyColor = ring && getComputedStyle(ring).color;
      render([first, second]);
      const attentionRing = container.querySelector('[aria-label="Delegated tasks need you"]');
      const line = container.querySelector("[data-background-tasks-bar]");
      check(
        attentionRing?.getAttribute("role") === "progressbar" &&
          attentionRing !== null &&
          ring !== null &&
          getComputedStyle(attentionRing).color !== busyColor,
        surface + " awaiting ring uses attention treatment",
      );
      const link = line?.querySelector<HTMLButtonElement>("[data-work-status=needs_you]");
      link?.click();
      check(
        line?.querySelectorAll("[data-background-work-row]").length === 2 &&
          link?.textContent?.includes("approval") === true &&
          selected === "second",
        surface + " transcript links select the executor without reloading",
      );
      render([]);
      check(
        container.querySelector("[data-background-tasks-bar], [data-session-activity]") === null,
        surface + " awaiting presentation clears",
      );
    }
  } finally {
    root.unmount();
    container.remove();
  }
  return results;
}
