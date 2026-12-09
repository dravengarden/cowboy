import { Box, CssBaseline } from "@mui/material";
import { createRef, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { BrowserProductTheme } from "../../browserProductTheme";
import { SurfaceScope } from "../../surface/SurfaceProfile";
import { classifySurface } from "../../surface/profile";
import {
  PlatformComposerEditor,
  type ComposerEditorHandle,
} from "../../composer/PlatformComposerEditor";
import { DesktopWorkspaceProvider } from "../DesktopWorkspaceController";
import { DesktopCommandProvider } from "../commands/DesktopCommandProvider";
import { DesktopCommandHost } from "../commands/DesktopCommandHost";
import { DesktopPromptWorkbench } from "../DesktopPromptWorkbench";
import { getVimSetting, setVimSetting } from "../../vimSetting";
import { isMac } from "../../platform";
import { NonMainPromptConfirmation } from "./NonMainPromptConfirmation";
import { requestPromptDelivery, usePromptDestination } from "./nonMainSend";
import { DesktopStageContext } from "../tiling/stageContext";
import type { DesktopStageController } from "../tiling/useDesktopStageController";
import { DesktopPromptTargetMenu } from "../tiling/DesktopStageMenus";
import { PromptChip } from "./PromptChip";
import type { SessionMeta } from "../../protocol";
import type { QueuedMessage } from "../../store/types";

// Headless Chromium does not guarantee fine-pointer media queries.
const desktopProfile = classifySurface({
  finePointer: true,
  hover: true,
  tabletWidth: true,
  touchCapable: false,
  desktopHost: true,
});

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 70));
function assert(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new Error(detail);
}
function key(key: string, code: string, extra: Partial<KeyboardEventInit> = {}): void {
  flushSync(() => {
    (document.activeElement ?? window).dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        code,
        bubbles: true,
        cancelable: true,
        ...extra,
      }),
    );
  });
}
function leader(letter: string): void {
  key("k", "KeyK", isMac ? { metaKey: true } : { altKey: true });
  key(letter, `Key${letter.toUpperCase()}`);
}
const mod = isMac ? { metaKey: true } : { ctrlKey: true };
const queue: QueuedMessage[] = Array.from({ length: 28 }, (_, index) => ({
  id: `fixture-q${index + 1}`,
  text: `Queued prompt ${index + 1}`,
  attachments: [],
}));
const drafts: QueuedMessage[] = [{ id: "fixture-d1", text: "Parked draft", attachments: [] }];
const commands = () => [];
const noop = () => {};

function Harness({
  editor,
  captureQueue,
  captureDrafts,
}: {
  editor: React.RefObject<ComposerEditorHandle | null>;
  captureQueue: (update: (rows: QueuedMessage[]) => void) => void;
  captureDrafts: (update: (rows: QueuedMessage[]) => void) => void;
}) {
  const sendButtonRef = useRef<HTMLButtonElement>(null);
  const [rows, setRows] = useState(queue);
  const [draftRows, setDraftRows] = useState<QueuedMessage[]>([]);
  captureQueue(setRows);
  captureDrafts(setDraftRows);
  return (
    <>
      <DesktopCommandHost onNewSession={noop} onOpenSettings={noop} />
      <Box data-desktop-pane="conversation" sx={{ height: 0 }} />
      <Box
        data-desktop-pane="prompt"
        sx={{ width: 550, height: 600, display: "flex", flexDirection: "column" }}
      >
        <DesktopPromptWorkbench
          sessionId="prompt-workbench-fixture"
          status="busy"
          paused={false}
          serverConnected={false}
          currentTurnAvailable={false}
          queue={rows}
          drafts={draftRows}
          commands={commands}
          handedOff={false}
          nextAgentContext={undefined}
          overlayOpen={false}
          newPromptEditorRef={editor}
          sendButtonRef={sendButtonRef}
          newPrompt={{
            sendable: true,
            canInsert: true,
            canJumpFront: true,
            canForce: true,
            canCurrentTurn: false,
            pending: false,
            progress: false,
            sendLabel: "Queue",
            sendDescription: "Queue message",
            unavailableReason: "",
            onAttach: noop,
            onJumpFront: noop,
            onForce: noop,
            onCurrentTurn: noop,
            onSubmit: noop,
            getText: () => editor.current?.getValue() ?? "",
          }}
          planCount="1/2"
          planSlot={
            <Box data-desktop-item="plan-step" tabIndex={0}>
              Review next step
            </Box>
          }
          beforeCanvas={<></>}
          newPromptCanvas={
            <>
              <Box data-fixture-attachment>Unsent attachment</Box>
              <PlatformComposerEditor
                ref={editor}
                value="Unsent prompt survives"
                onChange={noop}
                sessionId="prompt-workbench-fixture"
                commands={commands}
                vim
                fill
                borderless
              />
            </>
          }
          onOpenStop={noop}
        />
      </Box>
    </>
  );
}

function workbenchControls(container: HTMLElement) {
  const find = (selector: string) => {
    const element = container.querySelector<HTMLElement>(selector);
    assert(element, `Missing ${selector}`);
    return element;
  };
  const canvas = () => find("[data-desktop-prompt-canvas-slot]");
  const companion = () => find("[data-desktop-prompt-companion-slot]");
  const layout = () => find("[data-desktop-prompt-layout]");
  const mode = () => layout().dataset.desktopPromptState;
  const click = (selector: string) => flushSync(() => find(selector).click());
  const chip = (id: string) => find(`[data-composer-action="companion-${id}"]`);
  const toggle = async (id: string) => {
    flushSync(() => chip(id).click());
    await tick();
  };
  const list = (kind: "queued" | "draft") =>
    find(`[data-desktop-region="prompt.${kind}"] [data-desktop-pending-list]`);
  const row = (id: string) => find(`[data-desktop-item="${id}"]`);
  const pending = () => container.querySelector<HTMLElement>("[data-desktop-buffer-kind]");
  const focusedRegion = () =>
    document.activeElement?.closest<HTMLElement>("[data-desktop-region]")?.dataset.desktopRegion;
  const focusedRow = () =>
    document.activeElement?.closest<HTMLElement>("[data-desktop-item]")?.dataset.desktopItem;
  const openEdit = async (id: string) => {
    const target = row(id);
    flushSync(() => {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest" });
    });
    key("Enter", "Enter");
    await tick();
    for (let i = 0; i < 25 && !pending()?.querySelector("[data-vim-command-sink]"); i++)
      await tick();
    const sink = pending()?.querySelector<HTMLElement>("[data-vim-command-sink]");
    assert(
      sink,
      `Real pending buffer has a Vim Normal sink for ${id} (state=${mode()}, region=${focusedRegion()}, pending=${!!pending()}, focus=${document.activeElement?.outerHTML.slice(0, 200)})`,
    );
    sink.focus({ preventScroll: true });
    assert(
      mode() === "edit" && companion().hidden && !canvas().hidden,
      "Edit is the sole visible body",
    );
    assert(
      canvas().clientHeight >= layout().clientHeight - 1,
      "Edit takes all height below breadcrumb",
    );
    return sink;
  };
  const expectReturned = (kind: "queued" | "draft", id: string) => {
    assert(!pending() && mode() === "browse", "Closed edit restores browsing");
    assert(
      focusedRegion() === `prompt.${kind}` && focusedRow() === id,
      `Restored ${kind} focus to ${id}, got ${focusedRow()}`,
    );
    const bounds = list(kind).getBoundingClientRect();
    const target = row(id).getBoundingClientRect();
    assert(
      target.top >= bounds.top - 1 && target.bottom <= bounds.bottom + 1,
      "Returned row is visible in the list scrollport",
    );
  };
  return {
    find,
    canvas,
    companion,
    layout,
    mode,
    click,
    chip,
    toggle,
    list,
    row,
    pending,
    focusedRegion,
    openEdit,
    expectReturned,
  };
}

async function checkEmptyDrafts(
  ctrl: ReturnType<typeof workbenchControls>,
  updateDrafts: (rows: QueuedMessage[]) => void,
): Promise<void> {
  const chip = ctrl.chip("drafts");
  const region = ctrl.find('[data-desktop-region="prompt.draft"]');
  assert(
    chip.getAttribute("aria-label") === "Drafts · saved prompts",
    "Drafts names saved prompts",
  );
  assert(
    chip.textContent === "0D" && chip.querySelector('kbd[aria-label="Space D"]'),
    "Empty Drafts has a visible zero count and leader D",
  );
  assert(ctrl.chip("queue").nextElementSibling === chip, "Drafts sits beside Queue");
  assert(chip.getClientRects().length > 0 && region.hidden, "Empty Drafts is reachable in Compose");
  await ctrl.toggle("drafts");
  const expectEmptyBrowse = (): void => {
    assert(
      ctrl.mode() === "browse" &&
        ctrl.canvas().hidden &&
        ctrl.focusedRegion() === "prompt.draft" &&
        !region.hidden,
      "Empty Drafts is the focused, full-pane companion",
    );
    assert(
      ctrl.list("draft").textContent?.includes("No drafts yet · press ⌘S in Composer to save"),
      "Empty Drafts explains how to save a prompt",
    );
  };
  expectEmptyBrowse();
  await ctrl.toggle("drafts");
  assert(ctrl.mode() === "compose", "The empty Drafts tab can be closed by clicking again");
  leader("d");
  await tick();
  expectEmptyBrowse();
  leader("d");
  await tick();
  assert(
    ctrl.mode() === "compose" && ctrl.focusedRegion() === "prompt.composer",
    "The empty Drafts tab can be toggled both ways with the leader",
  );
  leader("d");
  await tick();
  flushSync(() => updateDrafts(drafts));
  await tick();
  assert(
    ctrl.find('[data-desktop-region="prompt.draft"]') === region && !region.hidden,
    "Saving the first draft fills the mounted companion",
  );
  assert(ctrl.chip("drafts").textContent === "1D", "The count follows newly saved drafts");
  ctrl.row("fixture-d1").focus({ preventScroll: true });
  flushSync(() => updateDrafts([]));
  await tick();
  expectEmptyBrowse();
  flushSync(() => updateDrafts(drafts));
  await tick();
  key("Escape", "Escape");
  await tick();
  assert(
    ctrl.mode() === "compose" && ctrl.focusedRegion() === "prompt.composer",
    "Esc from Drafts restores Compose",
  );
}

async function checkCompanionBrowsing(
  ctrl: ReturnType<typeof workbenchControls>,
  editor: ComposerEditorHandle,
): Promise<void> {
  const original = ctrl.canvas().querySelector(".cm-content");
  const attachment = ctrl.find("[data-fixture-attachment]");
  editor.focusSelection({ anchor: 6, head: 6 });
  const caret = editor.getSelection();
  const height = ctrl.canvas().clientHeight;
  assert(ctrl.mode() === "compose" && ctrl.companion().hidden, "Compose is the initial sole body");

  await ctrl.toggle("queue");
  assert(
    ctrl.mode() === "browse" &&
      ctrl.canvas().hidden &&
      getComputedStyle(ctrl.canvas()).display === "none",
    "Browse hides but mounts New Prompt",
  );
  assert(
    Math.abs(ctrl.companion().clientHeight - height) <= 1,
    "Queue takes the former composer height",
  );
  assert(
    ctrl.find('[data-desktop-region="prompt.queued"]').clientHeight >=
      ctrl.companion().clientHeight - 1 &&
      ctrl.list("queued").clientHeight + ctrl.find("[data-queue-drain-strip]").offsetHeight >=
        ctrl.companion().clientHeight - 1,
    "Queue list and drain strip fill the companion",
  );
  assert(ctrl.focusedRegion() === "prompt.queued", "Queue owns focus");
  assert(
    ctrl.find("[data-desktop-unsent-prompt]"),
    "Unsent prompt is marked on the Compose return",
  );
  assert(
    ctrl.canvas().querySelector(".cm-content") === original &&
      ctrl.find("[data-fixture-attachment]") === attachment,
    "Hidden composer and attachment stay mounted",
  );

  leader("i");
  await tick();
  assert(
    ctrl.mode() === "compose" && ctrl.focusedRegion() === "prompt.composer",
    "Leader I reveals and focuses Compose in Insert",
  );
  assert(
    JSON.stringify(editor.getSelection()) === JSON.stringify(caret),
    "Browse preserved the composer caret",
  );
  await ctrl.toggle("queue");
  await ctrl.toggle("compose");
  await tick();
  assert(
    ctrl.mode() === "compose" && ctrl.focusedRegion() === "prompt.composer",
    "The Compose return chip also reveals the mounted editor",
  );
  key("Escape", "Escape");
  await ctrl.toggle("queue");
  key("Escape", "Escape");
  await tick();
  assert(
    ctrl.mode() === "compose" && ctrl.focusedRegion() === "prompt.composer",
    "Queue Esc returns Compose",
  );
  await ctrl.toggle("queue");
  leader("q");
  await tick();
  assert(ctrl.mode() === "compose", "Second Queue leader closes");

  await ctrl.toggle("drafts");
  assert(ctrl.mode() === "browse" && ctrl.focusedRegion() === "prompt.draft", "Drafts opens");
  assert(
    ctrl.list("draft").textContent?.includes("1 draft") &&
      !ctrl.list("draft").textContent?.includes("1 drafts"),
    "Draft summary uses singular grammar",
  );
  await ctrl.toggle("plan");
  assert(
    ctrl.chip("drafts").getAttribute("aria-expanded") === "false" &&
      ctrl.chip("plan").getAttribute("aria-expanded") === "true",
    "Plan replaces Drafts",
  );
  assert(
    ctrl.find('[data-desktop-region="prompt.plan"]').clientHeight >=
      ctrl.companion().clientHeight - 1,
    "Plan fills the companion",
  );
  key("Escape", "Escape");
  await tick();
  assert(
    ctrl.mode() === "compose" && ctrl.focusedRegion() === "prompt.composer",
    "Plan Esc returns Compose",
  );
  await ctrl.toggle("drafts");
  await ctrl.toggle("drafts");
  assert(ctrl.mode() === "compose", "Re-toggling the active tab returns Compose");
  assert(
    ctrl.canvas().querySelector(".cm-content") === original &&
      editor.getValue() === "Unsent prompt survives",
    "All tab switches preserve original CM6 document",
  );
}

async function checkPendingDrillDown(
  ctrl: ReturnType<typeof workbenchControls>,
  updateQueue: (rows: QueuedMessage[]) => void,
  updateDrafts: (rows: QueuedMessage[]) => void,
): Promise<void> {
  await ctrl.toggle("queue");
  const id = "fixture-q25";
  const sink = await ctrl.openEdit(id);
  assert(
    ctrl.pending()?.querySelector(".cm-content")?.textContent?.includes("Queued prompt 25"),
    "Queue edit mounts real CM6 document",
  );
  assert(
    ctrl
      .pending()
      ?.querySelector("[data-desktop-buffer-bar]")
      ?.textContent?.includes("Queue 25/28"),
    "Edit retains queue breadcrumb",
  );
  key("Escape", "Escape");
  await tick();
  ctrl.expectReturned("queued", id);
  assert(ctrl.list("queued").scrollTop > 0, "Return restores a scrolled list, not its top");

  await ctrl.openEdit(id);
  ctrl.click('[data-buffer-action="back"]');
  await tick();
  ctrl.expectReturned("queued", id);

  await ctrl.openEdit(id);
  key("s", "KeyS", mod);
  await tick();
  ctrl.expectReturned("queued", id);

  await ctrl.openEdit(id);
  key("Enter", "Enter", mod);
  await tick();
  const next = document.querySelector<HTMLElement>('[data-delivery-command="next"]');
  assert(next, "Queued edit's Send picker offers Next turn");
  flushSync(() => next.click());
  await tick();
  ctrl.expectReturned("queued", id);

  const discardSink = await ctrl.openEdit(id);
  key("Z", "KeyZ", { shiftKey: true });
  key("Q", "KeyQ", { shiftKey: true });
  await tick();
  assert(document.querySelector('[data-ui-overlay="confirm"]'), "ZQ requests discard confirmation");
  key("Escape", "Escape");
  await tick();
  assert(ctrl.pending(), "Cancel retains edit");
  discardSink.focus({ preventScroll: true });
  key("Z", "KeyZ", { shiftKey: true });
  key("Q", "KeyQ", { shiftKey: true });
  await tick();
  key("Z", "KeyZ", { shiftKey: true });
  key("Q", "KeyQ", { shiftKey: true });
  await tick();
  ctrl.expectReturned("queued", id);
  assert(!sink.isConnected, "Closed pending editors were retired");

  await ctrl.openEdit(id);
  flushSync(() => updateQueue(queue.filter((row) => row.id !== id)));
  await tick();
  ctrl.expectReturned("queued", "fixture-q26");
  flushSync(() => updateQueue(queue.filter((row) => row.id !== id && row.id !== "fixture-q26")));
  await tick();
  ctrl.expectReturned("queued", "fixture-q24");

  await ctrl.toggle("drafts");
  await ctrl.openEdit("fixture-d1");
  key("Enter", "Enter", mod);
  await tick();
  assert(
    document.querySelector('[data-delivery-command="next"]'),
    "Draft edit offers delivery choices",
  );
  key("Escape", "Escape");
  await tick();
  assert(ctrl.pending(), "Closing the picker retains the draft edit");
  key("s", "KeyS", mod);
  await tick();
  ctrl.expectReturned("draft", "fixture-d1");

  await ctrl.toggle("queue");
  await ctrl.openEdit("fixture-q24");
  flushSync(() => updateQueue([]));
  await tick();
  assert(
    ctrl.mode() === "compose" && !ctrl.pending() && ctrl.focusedRegion() === "prompt.composer",
    "Vanished final row returns to Compose",
  );

  await ctrl.toggle("drafts");
  await ctrl.openEdit("fixture-d1");
  flushSync(() => updateDrafts([]));
  await tick();
  assert(
    ctrl.mode() === "compose" && !ctrl.pending() && ctrl.focusedRegion() === "prompt.composer",
    "Vanished final draft returns to Compose without stranding focus",
  );
  leader("d");
  await tick();
  assert(
    ctrl.mode() === "browse" && ctrl.focusedRegion() === "prompt.draft",
    "The now-empty Drafts companion is still reachable",
  );
  key("Escape", "Escape");
  await tick();
}

/** Exercise the real unified CM6 Workbench. Queue sends in this fixture
 * commit unchanged edits while a turn is busy; no live message is sent. */
function ConfirmationFixture({ calls }: { calls: string[] }) {
  const destination = usePromptDestination();
  return (
    <PromptChip
      spec={{
        id: "send",
        icon: null,
        label: "Send",
        dropdown: true,
        shortcut: "Mod+Enter",
        onClick: () =>
          requestPromptDelivery(destination, {
            sessionId: "worker",
            text: "First line\nSecond line\nNot previewed",
            attachmentCount: 1,
            mode: "Next checkpoint",
            send: () => calls.push("worker"),
            sendMain: () => calls.push("main"),
            cancel: () => calls.push("cancel"),
          }),
      }}
    />
  );
}

async function checkConfirmationScale(dialog: HTMLElement) {
  const root = document.documentElement;
  const previous = root.style.getPropertyValue("font-size");
  const priority = root.style.getPropertyPriority("font-size");
  try {
    for (const scale of [10.4, 15.6]) {
      root.style.setProperty("font-size", `${scale}px`, "important");
      await tick();
      const bounds = dialog.getBoundingClientRect();
      assert(
        bounds.width <= innerWidth && bounds.height <= innerHeight,
        "Confirmation stays inside viewport",
      );
      assert(dialog.scrollWidth <= dialog.clientWidth + 1, "No horizontal modal overflow");
      const capture = (
        window as Window & { capturePromptConfirmation?: (scale: number) => Promise<void> }
      ).capturePromptConfirmation;
      await capture?.(scale);
    }
  } finally {
    if (previous) root.style.setProperty("font-size", previous, priority);
    else root.style.removeProperty("font-size");
  }
}

async function checkNonMainConfirmation(root: ReturnType<typeof createRoot>) {
  const main: SessionMeta = {
    id: "main",
    title: "Root task",
    provider: "codex",
    cwd: "/",
    status: "running",
  };
  const worker: SessionMeta = {
    ...main,
    id: "worker",
    title: "T1",
    provider: "claude",
    status: "busy",
  };
  const calls: string[] = [];
  const sessions = new Map([
    [main.id, main],
    [worker.id, worker],
  ]);
  const stage = {
    root: main,
    sessions,
    menu: null,
    setMenu: noop,
    prompt: {
      state: { pinned: true, target: { sessionId: worker.id, paneId: 1 } },
      targets: [
        { sessionId: main.id, paneId: 2 },
        { sessionId: worker.id, paneId: 1 },
      ],
      select: noop,
      togglePin: noop,
    },
  } as unknown as DesktopStageController;
  const render = (writable = true) =>
    flushSync(() =>
      root.render(
        <SurfaceScope profile={desktopProfile}>
          <BrowserProductTheme>
            <CssBaseline />
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <NonMainPromptConfirmation
                  main={main}
                  target={worker}
                  sessions={
                    new Map([
                      [main.id, main],
                      [worker.id, worker],
                    ])
                  }
                  writable={(id) => id === main.id || writable}
                >
                  <DesktopStageContext.Provider value={stage}>
                    <Box
                      sx={{ width: 520, p: 2, display: "flex", flexDirection: "column", gap: 2 }}
                    >
                      <DesktopPromptTargetMenu />
                      <Box sx={{ height: 136 }}>
                        First line
                        <br />
                        Second line
                        <br />
                        Not previewed
                      </Box>
                      <Box sx={{ alignSelf: "end" }}>
                        <ConfirmationFixture calls={calls} />
                      </Box>
                    </Box>
                  </DesktopStageContext.Provider>
                </NonMainPromptConfirmation>
              </DesktopCommandProvider>
            </DesktopWorkspaceProvider>
          </BrowserProductTheme>
        </SurfaceScope>,
      ),
    );
  const open = async () => {
    const send = document.querySelector<HTMLButtonElement>('[data-composer-action="send"]');
    assert(send?.textContent?.includes("Send to T1"), "Warn about target at rest");
    assert(
      document
        .querySelector('[data-ui-choice-menu="Prompt target"]')
        ?.getAttribute("data-ui-choice-tone") === "warning",
      "Target chip warning tone",
    );
    assert(
      document
        .querySelector('[data-ui-choice-menu="Prompt target"]')
        ?.textContent?.includes("not Main"),
      "Target chip identifies non-Main",
    );
    flushSync(() => send?.click());
    await tick();
    const dialog = document.querySelector<HTMLElement>('[data-ui-overlay="confirm"]');
    assert(
      dialog && dialog.textContent?.includes("Send to T1, not Main?"),
      "One wrong-target confirmation",
    );
    assert(dialog.textContent?.includes("Next checkpoint"), "Delivery mode is previewed");
    return dialog;
  };
  render();
  await tick();
  const dialog = await open();
  assert(calls.length === 0, "Opening modal never sends");
  await checkConfirmationScale(dialog);
  assert(
    document.activeElement === dialog.querySelector('[data-ui-action="primary"]'),
    `Primary receives focus (got ${document.activeElement?.outerHTML.slice(0, 200)})`,
  );
  key("Enter", "Enter");
  key(" ", "Space");
  assert(calls.length === 0, "Enter and Space cannot confirm");
  key("Enter", "Enter", mod);
  await tick();
  assert(calls.join() === "worker", "Mod+Enter confirms original target");
  await open();
  key("m", "KeyM");
  await tick();
  assert(calls.join() === "worker,main", "M explicitly redirects to Main");
  await open();
  key("Escape", "Escape");
  await tick();
  assert(calls.join() === "worker,main,cancel", "Escape cancels without delivery");
  await open();
  render(false);
  await tick();
  assert(
    document.querySelector<HTMLButtonElement>(
      '[data-ui-overlay="confirm"] [data-ui-action="primary"]',
    )?.disabled,
    "Lost write authority disables confirmation",
  );
  key("Enter", "Enter", mod);
  assert(calls.join() === "worker,main,cancel", "Disabled key cannot send");
  key("Escape", "Escape");
  await tick();
}

/** Isolated visual fixture also used by CDP screenshot acceptance. */
export async function runNonMainConfirmationConformance(): Promise<string[]> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await checkNonMainConfirmation(root);
    return ["Non-Main confirmation at both root sizes"];
  } finally {
    root.unmount();
    container.remove();
  }
}

export async function runPromptWorkbenchConformance(): Promise<string[]> {
  const previousVim = getVimSetting();
  const originalFetch = globalThis.fetch;
  const editor = createRef<ComposerEditorHandle>();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let updateQueue = (_rows: QueuedMessage[]) => {};
  let updateDrafts = (_rows: QueuedMessage[]) => {};
  globalThis.fetch = (async (input, init) =>
    String(input) === "/api/sessions/prompt-workbench-fixture/delivery-options"
      ? Response.json({
          target: null,
          steer: false,
          controls: { version: 1, next_checkpoint: false },
          status: "busy",
          paused: false,
          hold: null,
          policy: { mode: "next_turn", revision: 0 },
        })
      : originalFetch(input, init)) as typeof fetch;
  try {
    setVimSetting(true);
    flushSync(() =>
      root.render(
        <SurfaceScope profile={desktopProfile}>
          <BrowserProductTheme>
            <CssBaseline />
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <Harness
                  editor={editor}
                  captureQueue={(update) => {
                    updateQueue = update;
                  }}
                  captureDrafts={(update) => {
                    updateDrafts = update;
                  }}
                />
              </DesktopCommandProvider>
            </DesktopWorkspaceProvider>
          </BrowserProductTheme>
        </SurfaceScope>,
      ),
    );
    await tick();
    for (let i = 0; i < 25 && !container.querySelector("[data-vim-command-sink]"); ++i)
      await tick();
    assert(editor.current, "New Prompt CM6 editor mounted");
    const ctrl = workbenchControls(container);
    const original = ctrl.canvas().querySelector(".cm-content");
    const attachment = ctrl.find("[data-fixture-attachment]");
    await checkEmptyDrafts(ctrl, updateDrafts);
    await checkCompanionBrowsing(ctrl, editor.current);
    await checkPendingDrillDown(ctrl, updateQueue, updateDrafts);
    assert(
      ctrl.canvas().querySelector(".cm-content") === original &&
        ctrl.find("[data-fixture-attachment]") === attachment,
      "Pending edit preserves original editor and attachment identity",
    );
    assert(editor.current.getValue() === "Unsent prompt survives", "Original prompt remains");
    await checkNonMainConfirmation(root);
    return [
      "Full-pane exclusive companions preserve mounted New Prompt and caret; wrong-target modal requires fresh chord or M, Esc cancels, unavailable target disables, Enter/Space do not send",
      "Zero-count Drafts opens by click or leader D, remains mounted as drafts change; leader I, Esc and re-toggle return to Compose",
      "Real pending CM6/Vim editor fills pane; Escape, Back, Save, Send and confirmed Discard restore row focus and scroll",
      "Vanished row returns to nearest surviving neighbor or Compose",
    ];
  } finally {
    root.unmount();
    container.remove();
    setVimSetting(previousVim);
    globalThis.fetch = originalFetch;
  }
}
