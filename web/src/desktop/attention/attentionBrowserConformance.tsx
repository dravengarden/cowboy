import { Box, Button, CssBaseline } from "@mui/material";
import { useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { isMac } from "../../platform";
import { applyDocumentFontScale, LINE_HEIGHT_DEFAULT } from "../../readingSettings";
import { UI_FONT_FAMILY } from "../../ui";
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
import { DesktopEscapeGuardFixture } from "../DesktopEscapeGuardFixture";

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(label);
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 25));

async function key(key: string, code: string, extra: KeyboardEventInit = {}): Promise<void> {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      code,
      bubbles: true,
      cancelable: true,
      ...extra,
    }),
  );
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keyup", {
      key,
      code,
      bubbles: true,
      cancelable: true,
      ...extra,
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
        <Button data-fixture-open-context="" onClick={() => setContext((previous) => !previous)}>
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

function modEnter() {
  return key("Enter", "Enter", isMac ? { metaKey: true } : { ctrlKey: true });
}

function optionsOf(root: HTMLElement, role: "radiogroup" | "group"): HTMLInputElement[] {
  return [
    ...root.querySelectorAll<HTMLInputElement>(
      `[role="${role}"][data-widget-options] input[data-widget-option-input]`,
    ),
  ];
}

async function checkContextForm(
  state: ReturnType<typeof attentionBrowserFixtureState>,
): Promise<string> {
  state.resolve("child", "remote", "numbered-question", 6);
  await settle();
  state.addChildForm();
  await settle();
  const card = read("[data-ui-exclusive-layer] [data-desktop-approval-dock='question']");
  check(card, "Context form is mounted");
  check(
    card.querySelector('[data-desktop-approval-choice="1"] kbd[aria-label="Y"]') &&
      card.querySelector('[data-desktop-approval-choice="2"] kbd[aria-label="N"]'),
    "Context form answers show local letters",
  );
  const count = state.answers.length;
  card.focus();
  await key("2", "Digit2");
  check(state.answers.length === count, "outside a list, a digit never answers a form");
  const radios = optionsOf(card, "radiogroup");
  radios[0]!.focus();
  await key("2", "Digit2");
  check(
    radios[1]!.checked && state.answers.length === count,
    "Context digit picks the scoped option, not a wire answer",
  );
  // A short viewport pins the answer bar before the later options' screen
  // rectangles. The form cursor must follow the entire scroll body first.
  const body = card.querySelector<HTMLElement>("[data-widget-scroll-body]")!;
  const previousMaxHeight = body.style.maxHeight;
  body.style.maxHeight = "112px";
  await settle();
  check(body.scrollHeight > body.clientHeight, "Context form exercises a clipped scroll body");
  const note = card.querySelector<HTMLTextAreaElement>('[aria-label="Other"]')!;
  note.focus();
  await key("Escape", "Escape");
  check(
    document.activeElement?.matches("[data-ui-widget-field]") &&
      !document.activeElement.hasAttribute("data-desktop-field-cursor"),
    "Context field Normal cursor remains in the card's own key scope",
  );
  await key("i", "KeyI");
  check(document.activeElement === note, "I edits the Context note");
  await key("Escape", "Escape");
  await key("j", "KeyJ");
  check(
    optionsOf(card, "group").includes(document.activeElement as HTMLInputElement),
    `J leaves the Context note for the next question; focus=${document.activeElement?.outerHTML.slice(0, 400)}`,
  );
  await key("k", "KeyK");
  check(document.activeElement?.contains(note), "K returns from the later question to the note");
  body.style.maxHeight = previousMaxHeight;
  read("[data-fixture-open-context]")!.click();
  await settle();
  read("[data-fixture-reader]")!.focus();
  await leader("a", "f");
  const peek = read("[data-desktop-attention-peek] [data-desktop-approval-dock='question']");
  check(
    peek?.contains(document.activeElement) &&
      document.activeElement?.matches("[data-widget-option-input]"),
    "AF opens a foreign Peek and focuses its form",
  );
  await key("Process", "BracketLeft", { ctrlKey: true });
  if (!isMac) {
    check(read("[data-desktop-attention-peek]"), "Linux browser Ctrl-[ stays reserved from Normal");
    await key("Escape", "Escape");
  }
  check(!read("[data-desktop-attention-peek]"), "Normal Esc (macOS also Ctrl-[) unwinds Peek");
  return "Context form keeps letter answers and scoped option digits; Peek AF enters, Esc collapses";
}

async function checkFormGeometry(card: HTMLElement): Promise<string> {
  const root = document.documentElement;
  const saved = root.style.cssText;
  try {
    const title = card.querySelector<HTMLElement>(
      "[data-elicitation-choice] .MuiFormControlLabel-label",
    );
    const prose = card.querySelector<HTMLElement>("[data-elicitation]")?.firstElementChild;
    const probe = document.createElement("span");
    probe.style.fontFamily = UI_FONT_FAMILY.ui;
    document.body.append(probe);
    const family = getComputedStyle(probe).fontFamily;
    probe.remove();
    check(
      prose &&
        title &&
        getComputedStyle(prose).fontFamily === family &&
        getComputedStyle(title).fontFamily === family,
      "question prose and option labels use only the UI face",
    );
    for (const scale of [1, 1.25, 1.5]) {
      applyDocumentFontScale(root, scale, LINE_HEIGHT_DEFAULT);
      await settle();
      const row = card.querySelector<HTMLElement>("[data-elicitation-choice]")!;
      const chip = card.querySelector<HTMLElement>("[data-desktop-approval-choice]")!;
      const height = row.getBoundingClientRect().height;
      const chipHeight = chip.getBoundingClientRect().height;
      check(
        Math.abs(height - 28 * scale) <= 2,
        `compact option row: ${height}px at scale ${scale}`,
      );
      check(
        Math.abs(chipHeight - 24 * scale) <= 2,
        `choice chip: ${chipHeight}px at scale ${scale}`,
      );
      check(
        card.getBoundingClientRect().width <= 760 * scale + 1 &&
          card.scrollWidth <= card.clientWidth + 1,
        `request measure and horizontal containment at scale ${scale}`,
      );
    }
    check(
      card.querySelector("[data-widget-options] + [data-widget-note-row]"),
      "Codex note follows its question's options",
    );
    check(!card.textContent?.includes("Writes"), "a question has no risk word");
    return "UI face, row and chip geometry, measures and note placement at root 10.4/13/15.6";
  } finally {
    root.style.cssText = saved;
    // The keyboard checks use the production default.
    applyDocumentFontScale(root, 1, LINE_HEIGHT_DEFAULT);
  }
}

async function checkFormKeys(
  state: ReturnType<typeof attentionBrowserFixtureState>,
): Promise<string[]> {
  state.mainForm();
  await settle();
  const card = read("[data-desktop-approval-dock='question']");
  check(card, "main form in its own dock");
  const results = [await checkFormGeometry(card)];
  const radios = optionsOf(card, "radiogroup");
  const boxes = optionsOf(card, "group");
  const first = radios[0]!,
    second = radios[1]!;
  const reader = read("[data-fixture-reader]")!;
  const count = state.answers.length;
  reader.focus();
  await leader("a", "f");
  check(
    document.activeElement === first && first.hasAttribute("data-desktop-focus-default"),
    "AF lands on the first unanswered option",
  );
  check(
    first.closest("[data-widget-options]")?.querySelector('kbd[data-shortcut-state="available"]'),
    "only the cursor's list has live digits",
  );
  check(
    boxes[0]!
      .closest("[data-widget-options]")
      ?.querySelector('kbd[data-shortcut-state="inactive"]'),
    "the other list's digits are inactive",
  );
  await key("j", "KeyJ");
  check(document.activeElement === second && !second.checked, "j moves without picking");
  await key("k", "KeyK");
  check(document.activeElement === first, "k moves back");
  await key("2", "Digit2");
  check(document.activeElement === second && second.checked, "scoped digit picks and moves cursor");
  check(card.querySelector('[data-widget-question-answered="true"]'), "valid answer marked");
  await key("Process", "Digit1", { isComposing: true });
  check(second.checked, "active IME owns the digit");
  await modEnter();
  check(state.answers.length === count, "incomplete form cannot submit");
  const note = card.querySelector<HTMLTextAreaElement>('[aria-label="Other"]')!;
  note.focus();
  await key("1", "Digit1");
  check(
    second.checked && state.answers.length === count,
    "digits in a text field are not option keys",
  );
  await key("Escape", "Escape");
  check(
    document.activeElement?.hasAttribute("data-desktop-field-cursor"),
    "field Escape returns to Normal cursor",
  );
  await key("Escape", "Escape");
  check(document.activeElement === reader, "Normal Escape leaves the dock for the same transcript");
  await key("j", "KeyJ", { ctrlKey: true });
  check(
    document.activeElement === boxes[0] && boxes[0]!.hasAttribute("data-desktop-focus-default"),
    "Ctrl+J enters the next unanswered question",
  );
  await key("2", "Digit2");
  check(boxes[1]!.checked, "multi digit toggles");
  await key("Enter", "Enter");
  check(!boxes[1]!.checked, "Enter toggles the focused checkbox");
  await key("2", "Digit2");
  await modEnter();
  check(
    state.answers.some(
      (answer) =>
        answer.type === "permission" &&
        answer.request_id === "form" &&
        answer.option_id === 'accept:{"database":"remote","checks":["tests"]}',
    ),
    "complete Mod+Enter submits the checked fields",
  );
  results.push(
    "AF and Ctrl+J entry, geometry motions, scoped digits/Enter, IME, two-stage Escape, and complete Mod+Enter",
  );
  return results;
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
            <DesktopEscapeGuardFixture>
              <DesktopWorkspaceProvider>
                <DesktopCommandProvider>
                  <FixtureStage tabs={tabs} jumps={jumps} />
                </DesktopCommandProvider>
              </DesktopWorkspaceProvider>
            </DesktopEscapeGuardFixture>
          </BrowserProductTheme>
        </SurfaceProvider>,
      ),
    );
    await settle();
    check(read('[data-desktop-approval-layout="row"]'), "Read-only compacts");
    read('[data-desktop-approval-choice="1"]')!.focus();
    await modEnter();
    check(state.answers.length === 0, "Mod+Enter cannot approve a permission");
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
    passed.push(await checkContextForm(state));
    passed.push(...(await checkFormKeys(state)));
    return passed;
  } finally {
    root.unmount();
    element.remove();
    state.dispose();
  }
}

/** Trusted-input runner uses the same real dock/hub and fake wire as CDP
 * conformance. A separate page keeps the older permission scenario intact. */
export function mountAttentionFormAcceptance(): void {
  const state = attentionBrowserFixtureState();
  const element = document.body.appendChild(document.createElement("div"));
  applyDocumentFontScale(document.documentElement, 1, LINE_HEIGHT_DEFAULT);
  Object.assign(globalThis, {
    __widgetAcceptance: { answers: state.answers, form: state.mainForm },
  });
  flushSync(() =>
    createRoot(element).render(
      <SurfaceProvider>
        <BrowserProductTheme>
          <CssBaseline />
          <DesktopEscapeGuardFixture>
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <FixtureStage tabs={[]} jumps={[]} />
              </DesktopCommandProvider>
            </DesktopWorkspaceProvider>
          </DesktopEscapeGuardFixture>
        </BrowserProductTheme>
      </SurfaceProvider>,
    ),
  );
}
