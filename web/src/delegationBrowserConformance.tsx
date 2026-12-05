import { Box, CssBaseline, Stack } from "@mui/material";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { PeerWatch } from "./api/peerWatchesApi";
import { BrowserProductTheme } from "./browserProductTheme";
import type { SessionMeta } from "./protocol";
import { SessionRowTitleView } from "./SessionRowTitle";
import { SurfaceContext } from "./surface/SurfaceProfile";
import { classifySurface } from "./surface/profile";
import { DelegationWaitLineView } from "./transcript/DelegationWaitLine";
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
                  <DelegationWaitLineView
                    watches={watches}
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
          container.textContent?.includes("1 delegated") === true,
        surface + " idle planner shows a busy ring and preserves other lifecycle marks",
      );
      const busyColor = ring && getComputedStyle(ring).color;
      render([first, second]);
      const attentionRing = container.querySelector('[aria-label="Delegated tasks need you"]');
      const line = container.querySelector("[data-delegation-wait-line]");
      check(
        attentionRing?.getAttribute("role") === "progressbar" &&
          attentionRing !== null &&
          ring !== null &&
          getComputedStyle(attentionRing).color !== busyColor,
        surface + " awaiting ring uses attention treatment",
      );
      const link = line?.querySelector("a[href='/?session=second']");
      const primary = new MouseEvent("click", { bubbles: true, cancelable: true });
      link?.dispatchEvent(primary);
      check(
        line?.textContent ===
          "Waiting for 2 delegated tasks · t3 running 14m · t4 waiting for your approval" &&
          line.querySelectorAll("a").length === 2 &&
          primary.defaultPrevented &&
          selected === "second",
        surface + " transcript links select the executor without reloading",
      );
      render([]);
      check(
        container.querySelector("[data-delegation-wait-line], [data-session-activity]") === null,
        surface + " awaiting presentation clears",
      );
    }
  } finally {
    root.unmount();
    container.remove();
  }
  return results;
}
