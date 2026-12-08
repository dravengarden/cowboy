import { Box, Button, CssBaseline } from "@mui/material";
import { useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { BrowserProductTheme } from "../../browserProductTheme";
import { SurfaceProvider } from "../../surface/SurfaceProfile";
import { DesktopApprovalDock } from "../DesktopApprovalDock";
import { DesktopWorkspaceProvider } from "../DesktopWorkspaceController";
import { DesktopCommandProvider, useDesktopCommand } from "../commands/DesktopCommandProvider";
import { desktopLeaderSequence } from "../commands/workspaceShortcuts";
import type { JumpLocation } from "../stage/jumplistStore";
import { DesktopAttentionBanner } from "./DesktopAttentionBanner";
import { DesktopAttentionProvider } from "./DesktopAttentionProvider";
import { DesktopDelegatedQuestions } from "./DesktopDelegatedQuestions";
import { useDesktopAttentionSummary } from "./attentionContext";
import { useAttentionSources } from "./useAttentionSources";
import { attentionBrowserFixtureState } from "./attentionBrowserFixtureState";

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(label);
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 25));

async function key(key: string, code: string): Promise<void> {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      code,
      bubbles: true,
      cancelable: true,
    }),
  );
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keyup", {
      key,
      code,
      bubbles: true,
      cancelable: true,
    }),
  );
  await settle();
}

async function leader(...letters: string[]): Promise<void> {
  await key(" ", "Space");
  for (const letter of letters)
    await key(letter, /^[a-z]$/i.test(letter) ? `Key${letter.toUpperCase()}` : `Digit${letter}`);
}

const noVisibleSessions: readonly string[] = [];

function Summary() {
  const { count, snoozedCount } = useDesktopAttentionSummary();
  const requests = useAttentionSources(noVisibleSessions, "worker");
  const call = requests.find((request) => request.kind === "call");
  return (
    <Box
      data-fixture-count={count}
      data-fixture-snoozed={snoozedCount}
      data-fixture-call={call?.approval.request_ids?.join(",") ?? ""}
    />
  );
}

const place = (sessionId: string): JumpLocation => ({
  sessionId,
  paneId: 1,
  itemId: sessionId,
  scrollTop: sessionId === "main" ? -37 : 0,
});

function FixtureStage({ tabs, jumps }: { tabs: string[]; jumps: JumpLocation[] }) {
  const [location, setLocation] = useState(place("main"));
  const [context, setContext] = useState(false);
  const tab = useMemo(
    () => ({
      id: "tabs.open.1",
      title: "First tab",
      group: "Tabs",
      sequence: desktopLeaderSequence("1"),
      run: () => tabs.push("first"),
    }),
    [tabs],
  );
  useDesktopCommand(tab);
  return (
    <DesktopAttentionProvider
      visiblePanes={[{ sessionId: location.sessionId!, paneId: 1 }]}
      navigation={{
        location,
        captureLocation: () => location,
        openSession: (id) => setLocation(place(id)),
        restoreLocation: (saved) => {
          jumps.push(saved);
          setLocation(saved);
        },
        focusRequest: (_key, sessionId) => {
          document.querySelector<HTMLElement>(`[data-approval-session="${sessionId}"]`)?.focus();
        },
      }}
    >
      <Box
        data-desktop-workspace-root=""
        sx={{ display: "flex", flexDirection: "column", width: 1100, height: 700 }}
      >
        <Box data-desktop-tab={location.itemId} aria-selected="true">
          Fixture {location.itemId}
        </Box>
        <DesktopAttentionBanner />
        <Box
          data-desktop-pane="conversation"
          data-desktop-stage-pane="1"
          sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
        >
          <Box
            data-desktop-region="conversation.transcript"
            tabIndex={-1}
            data-fixture-reader=""
            sx={{ flex: 1, minHeight: 0, outline: "none" }}
          >
            Reader
          </Box>
          <DesktopApprovalDock paneId={1} sessionId={location.sessionId!} />
        </Box>
        <Box data-delegated-inputs-strip="desktop">Legacy delegated row</Box>
        <Summary />
        <Button data-fixture-open-context="" onClick={() => setContext(true)}>
          Open Context
        </Button>
        {context ? (
          <Box data-ui-exclusive-layer="" role="dialog" tabIndex={-1}>
            <DesktopDelegatedQuestions sessionId="main" />
          </Box>
        ) : null}
      </Box>
    </DesktopAttentionProvider>
  );
}

function read(selector: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(selector);
}

function ownerInDock(sessionId: string): boolean {
  return !!read(`[data-desktop-pane] [data-approval-session="${sessionId}"]`);
}

async function checkCallAndContext(
  state: ReturnType<typeof attentionBrowserFixtureState>,
): Promise<string[]> {
  state.callApproval();
  await settle();
  check(
    read("[data-fixture-count]")?.dataset.fixtureCall === "call-1",
    "initial call batch is visible",
  );
  state.workerStatus("exited");
  await settle();
  check(
    read("[data-fixture-count]")?.dataset.fixtureCall === "",
    "terminal session retires cached call approval",
  );
  state.workerStatus("busy");
  await settle();
  check(
    read("[data-fixture-count]")?.dataset.fixtureCall === "call-1",
    "waiting again restores the pending batch",
  );
  state.callApproval(3);
  await settle();
  check(
    read("[data-fixture-count]")?.dataset.fixtureCall === "call-2",
    "same-session revision replaces the displayed batch",
  );
  read("[data-fixture-reader]")?.focus();
  await leader("a", "y");
  check(
    JSON.stringify(state.callDecisions) ===
      JSON.stringify([
        {
          decision: "once",
          presented: ["call-2"],
          prompt_revision: 3,
        },
      ]),
    "call approval binds to the presented set",
  );
  await settle();
  state.addQuestion();
  await settle();
  read("[data-fixture-open-context]")?.click();
  await settle();
  const question = read("[data-ui-exclusive-layer] [data-approval-session='child']");
  check(
    question && !read("[data-desktop-attention-banner]"),
    "Context claims its exact delegated question",
  );
  question.focus();
  await key("r", "KeyR");
  check(
    state.answers.some(
      (answer) =>
        answer.type === "permission" &&
        answer.session_id === "child" &&
        answer.request_id === "question" &&
        answer.option_id === "remote",
    ),
    "Context letter answers the child's actual option",
  );
  state.resolve("child", "remote", "question", 4);
  await settle();
  state.addQuestion("numbered-question", 5);
  await settle();
  const numbered = read("[data-ui-exclusive-layer] [data-approval-session='child']");
  check(numbered, "A new question appears in Context");
  check(
    numbered.querySelector('kbd[aria-label="1"]') && numbered.querySelector('kbd[aria-label="2"]'),
    "Context choices advertise local ordinal keys",
  );
  numbered.focus();
  await key("2", "Digit2");
  check(
    state.answers.some(
      (answer) =>
        answer.type === "permission" &&
        answer.session_id === "child" &&
        answer.request_id === "numbered-question" &&
        answer.option_id === "remote",
    ),
    "Context digit answers the exact new request",
  );
  return [
    "call status invalidation",
    "call batch revision",
    "presented call approval",
    "Context local letter answer",
    "Context numbered choice",
  ];
}

/** Real hub, store selectors, dock and attention host. Only the backing
 * in-page data and navigation ports are fixtures. */
export async function runAttentionBrowserConformance(): Promise<string[]> {
  const state = attentionBrowserFixtureState();
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  const tabs: string[] = [];
  const jumps: JumpLocation[] = [];
  const passed: string[] = [];
  try {
    flushSync(() =>
      root.render(
        <SurfaceProvider>
          <BrowserProductTheme>
            <CssBaseline />
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <FixtureStage tabs={tabs} jumps={jumps} />
              </DesktopCommandProvider>
            </DesktopWorkspaceProvider>
          </BrowserProductTheme>
        </SurfaceProvider>,
      ),
    );
    await settle();
    check(read('[data-desktop-approval-layout="row"]'), "Read-only compacts");
    state.addForeign();
    await settle();
    read("[data-fixture-reader]")?.focus();
    check(ownerInDock("main") && !ownerInDock("child"), "a child never draws in the parent's dock");
    check(
      read('[data-desktop-attention-banner="line"]')?.textContent?.includes("child of main"),
      "foreign banner names the child",
    );
    check(
      getComputedStyle(read("[data-delegated-inputs-strip]")!).display === "none",
      "legacy actionable row hidden",
    );
    passed.push("separate owners and read-only row");

    await leader("1");
    check(tabs.length === 1 && state.answers.length === 0, "tab digit cannot answer");
    await leader("a", "e");
    check(read('[data-desktop-approval-layout="card"]'), "AE unfolds local row");
    await leader("a", "y");
    check(
      state.answers.some(
        (answer) =>
          answer.type === "permission" &&
          answer.session_id === "main" &&
          answer.option_id === "allow",
      ),
      "AY targets oldest local request",
    );
    state.resolve("main", "allow");
    await settle();
    passed.push("tab digit, unfold and semantic answer");

    await leader("a");
    check(
      read("[data-desktop-attention-peek] [data-approval-session='child']"),
      "A opens the foreign Peek",
    );
    check(
      read("[data-desktop-attention-peek] [data-desktop-approval-risk='production']"),
      "production risk card",
    );
    await key("Escape", "Escape");
    check(read("[data-desktop-attention-peek]"), "first Escape disarms the Answer group");
    await leader("a", "c");
    check(read("[data-approval-course] textarea"), "AC opens Change course");
    await key("Escape", "Escape");
    check(
      !read("[data-approval-course]") && read("[data-desktop-attention-peek]"),
      "field Escape returns to the Peek card",
    );
    check(
      state.answers.filter((answer) => answer.type === "permission").length === 1,
      "opening/backing out of course never answers",
    );
    passed.push("Peek, production card and change-course back");

    await leader("a", "g");
    await settle();
    check(
      ownerInDock("child") &&
        !read("[data-desktop-attention-peek] [data-approval-session='child']"),
      "Go moves the request into its own dock",
    );
    await leader("a", "n");
    check(
      state.answers.some(
        (answer) =>
          answer.type === "permission" &&
          answer.session_id === "child" &&
          answer.option_id === "reject",
      ),
      "AN addresses the visited child",
    );
    check(jumps.length === 0, "no auto-return before the echo");
    state.resolve("child", "reject");
    await settle();
    check(
      jumps[0]?.sessionId === "main" && jumps[0].scrollTop === -37,
      "confirmed answer restores exact origin",
    );
    passed.push("go and confirmed auto-return");

    read("[data-fixture-reader]")?.focus();
    await leader("a", "z");
    check(!read("[data-desktop-attention-banner]"), "snooze removes banner");
    check(
      read("[data-fixture-count]")?.dataset.fixtureCount === "1" &&
        read("[data-fixture-count]")?.dataset.fixtureSnoozed === "1",
      "snooze remains counted",
    );
    passed.push("snooze count");
    passed.push(...(await checkCallAndContext(state)));
    return passed;
  } finally {
    root.unmount();
    element.remove();
    state.dispose();
  }
}
