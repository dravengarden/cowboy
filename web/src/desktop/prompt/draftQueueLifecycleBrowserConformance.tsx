import { Box, CssBaseline } from "@mui/material";
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { BrowserProductTheme } from "../../browserProductTheme";
import { PlatformComposerEditor } from "../../composer/PlatformComposerEditor";
import type { ComposerEditorHandle } from "../../ComposerEditor";
import { isMac } from "../../platform";
import type { Inbound, SessionMeta } from "../../protocol";
import { syncRemoteQueueEditing } from "../../queueEditingHold";
import type { QueuedMessage } from "../../store/types";
import { rt, setInteractiveState } from "../../store/state";
import { SurfaceScope } from "../../surface/SurfaceProfile";
import { classifySurface } from "../../surface/profile";
import { DesktopPromptWorkbench } from "../DesktopPromptWorkbench";
import { DesktopWorkspaceProvider, useDesktopWorkspace } from "../DesktopWorkspaceController";
import { DesktopCommandProvider } from "../commands/DesktopCommandProvider";
import { getDesktopFocusLayerStack } from "../desktopLayerFocusStore";
import { getVimSetting, setVimSetting } from "../../vimSetting";
import { clearImeStatus } from "../vim/imeStatusStore";
import { DesktopHoldUnconfirmedNotice } from "../shell/ResilienceSurfaces";
import type { HeldMessage } from "../shell/resilienceModel";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 50));
const noop = () => {};
const mod = isMac ? { metaKey: true } : { ctrlKey: true };
const desktop = classifySurface({
  finePointer: true,
  hover: true,
  tabletWidth: true,
  touchCapable: false,
  desktopHost: true,
});
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
async function until(condition: () => unknown, message: string): Promise<void> {
  for (let tries = 0; tries < 60; tries++) {
    if (condition()) return;
    await tick();
  }
  throw new Error(message);
}
function press(key: string, code: string, extra: KeyboardEventInit = {}): void {
  flushSync(() =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        code,
        bubbles: true,
        cancelable: true,
        ...extra,
      }),
    ),
  );
}
const message = (id: string, patch: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id,
  text: id,
  attachments: [],
  serverOrigin: { kind: "owner" },
  ...patch,
});

/** Run with a disposable, loopback-only browser using the live product theme.
 * The capture/store mutation boundaries are independently covered by the
 * draftQueueLifecycle Bun suite; this fixture exercises their real chrome,
 * CM6/popup handoffs and actual Desktop command dispatch. */
export async function runDraftQueueLifecycleBrowserConformance(): Promise<string[]> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const prior = {
    state: rt.state,
    presented: rt.presentedState,
    abandoned: rt.productSessionAbandoned,
    fetch: globalThis.fetch,
    send: rt.ops.send,
    vim: getVimSetting(),
  };
  const editor = createRef<ComposerEditorHandle>();
  const sendRef = createRef<HTMLButtonElement>();
  const modes: string[] = [];
  const wire: Inbound[] = [];
  const results: string[] = [];
  const session: SessionMeta = {
    id: "draft-queue-lifecycle-fixture",
    title: "Lifecycle",
    provider: "codex",
    cwd: "/fixture",
    status: "running",
    paused: false,
  };
  let live = session;
  let sendable = true;
  let waiting: QueuedMessage[] = [];
  let drafts: QueuedMessage[] = [];
  let focusPrompt = noop;
  let focusRow = (_kind: "queued" | "draft") => {};
  rt.productSessionAbandoned = true;
  rt.ops.send = (command: Inbound) => {
    wire.push(command);
    return true;
  };
  setVimSetting(true);
  globalThis.fetch = (async (input, init) => {
    if (String(input) !== `/api/sessions/${session.id}/delivery-options`)
      return prior.fetch(input, init);
    const busy = live.status === "busy";
    return Response.json({
      target: busy ? { worker_epoch: "w1", turn_id: "t1" } : null,
      steer: busy,
      controls: { version: 1, next_checkpoint: busy },
      status: live.status,
      paused: live.paused,
      editing: false,
      hold: null,
      policy: { mode: "next_turn", revision: 0 },
    });
  }) as typeof fetch;

  function Harness() {
    const workspace = useDesktopWorkspace();
    focusPrompt = () => workspace.focusRegion("prompt.composer");
    focusRow = (kind) => workspace.focusRegion(`prompt.${kind}`);
    const busy = live.status === "busy";
    return (
      <Box
        data-desktop-pane="prompt"
        sx={{
          position: "fixed",
          left: 40,
          bottom: 44,
          width: 390,
          height: "min(480px, calc(100dvh - 100px))",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <DesktopPromptWorkbench
          sessionId={session.id}
          status={live.status}
          serverConnected
          paused={!!live.paused}
          currentTurnAvailable={busy}
          queue={waiting}
          drafts={drafts}
          handedOff={false}
          overlayOpen={false}
          commands={() => []}
          newPromptEditorRef={editor}
          sendButtonRef={sendRef}
          newPrompt={{
            sendable,
            canInsert: true,
            canJumpFront: waiting.length > 0,
            canForce: true,
            canCurrentTurn: busy,
            pending: false,
            progress: false,
            sendLabel: busy ? "Queue" : "Send",
            sendDescription: "Fixture prompt",
            unavailableReason: "",
            onAttach: noop,
            onJumpFront: noop,
            onForce: noop,
            onCurrentTurn: noop,
            onSubmit: noop,
            getText: () => editor.current?.getValue() ?? "",
            onDeliver: ({ mode }) => {
              modes.push(mode);
              return true;
            },
          }}
          beforeCanvas={null}
          newPromptCanvas={
            <PlatformComposerEditor
              ref={editor}
              value="Raw prompt"
              onChange={noop}
              sessionId={session.id}
              commands={() => []}
              vim
              fill
              borderless
            />
          }
          onOpenStop={noop}
        />
      </Box>
    );
  }

  const render = async () => {
    flushSync(() => {
      setInteractiveState({
        ...rt.state,
        connected: true,
        sessions: [live],
        sessionsById: new Map([[session.id, live]]),
        queues: new Map([[session.id, waiting]]),
        drafts: new Map([[session.id, drafts]]),
      });
      root.render(
        <SurfaceScope profile={desktop}>
          <BrowserProductTheme>
            <CssBaseline />
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <Harness />
              </DesktopCommandProvider>
            </DesktopWorkspaceProvider>
          </BrowserProductTheme>
        </SurfaceScope>,
      );
    });
    await tick();
  };
  const rows = () => Array.from(document.querySelectorAll<HTMLElement>("[data-delivery-command]"));
  const click = (selector: string) => {
    const element = document.querySelector<HTMLElement>(selector);
    assert(element, `Missing ${selector}`);
    flushSync(() => element.click());
  };
  const menuOpen = (gesture: string) =>
    until(() => rows().length > 0, `Delivery menu did not open after ${gesture}`);
  const menuClosed = () => until(() => rows().length === 0, "Delivery menu did not close");
  const focused = (id: string) =>
    document.activeElement?.getAttribute("data-delivery-command") === id;
  const clickSend = () => click('[data-composer-action="send"]');

  try {
    sendable = false;
    await render();
    const saveButton = () =>
      host.querySelector<HTMLButtonElement>('[data-composer-action="save-draft"]');
    assert(saveButton()?.disabled, "Empty New Prompt keeps a disabled Save to Draft");
    const emptySave = saveButton();
    sendable = true;
    await render();
    assert(
      saveButton() === emptySave && !saveButton()?.disabled,
      "Typing enables the fixed Save slot without remounting",
    );
    assert(
      !host.querySelector('[data-composer-action="overflow"]'),
      "There is no prompt action overflow",
    );
    flushSync(focusPrompt);
    editor.current?.focusEnd();
    press("Enter", "Enter", mod);
    await menuOpen("idle Mod+Enter");
    assert(
      modes.length === 0 && rows().length === 3,
      "Idle shortcut opens three choices without sending",
    );
    assert(
      focused("next") && rows()[0]?.textContent?.includes("Send now"),
      "Send now initially owns focus",
    );
    assert(
      rows()[1]?.textContent?.includes("Queue & pause drain"),
      "Idle pause option is explicit",
    );
    assert(rows()[2]?.textContent?.includes("Save to Draft"), "Idle save option is explicit");
    assert(
      getDesktopFocusLayerStack().length === 1 &&
        getDesktopFocusLayerStack().at(-1)?.kind === "popup",
      "One popup layer owns the focus stack",
    );
    assert(
      sendRef.current?.querySelector('kbd[data-shortcut-state="inactive"]'),
      "Covered Send keycap dims",
    );
    const paper = rows()[0]?.closest<HTMLElement>(".MuiPopover-paper");
    assert(
      paper && paper.getBoundingClientRect().bottom <= window.innerHeight - 36,
      "Delivery never intersects the bottom status bar",
    );
    press("j", "KeyJ", { ctrlKey: true });
    assert(focused("pause"), "Ctrl+J moves within delivery, not the workspace");
    press("k", "KeyK", { ctrlKey: true });
    assert(focused("next"), "Ctrl+K returns to Send now");
    press("d", "KeyD", { isComposing: true });
    assert(modes.length === 0, "IME cannot save or send");
    press("d", "KeyD");
    await menuClosed();
    assert(modes.join() === "save_draft", "D saves, never sends");
    await tick();
    press("Enter", "Enter", mod);
    await menuOpen("second idle Mod+Enter");
    press("Enter", "Enter", mod);
    await menuClosed();
    assert(modes.join() === "save_draft,send", "Double Mod+Enter sends once");
    await tick();
    press("s", "KeyS", mod);
    assert(modes.at(-1) === "save_draft", "New Prompt Mod+S saves to Drafts");
    click('[data-composer-action="save-draft"]');
    await tick();
    assert(
      modes.filter((mode) => mode === "save_draft").length === 3,
      "Footer Save uses the same capture handler",
    );
    clickSend();
    await menuOpen("idle Send click after direct Save");
    press("s", "KeyS", mod);
    await menuClosed();
    assert(
      modes.filter((mode) => mode === "save_draft").length === 4,
      "Mod+S in picker saves instead of browser Save",
    );
    results.push(
      "Idle popup, explicit Save and double Mod+Enter own exactly one action and one focus layer",
    );

    live = { ...live, status: "busy" };
    waiting = [message("waiting-first"), message("waiting-second")];
    await render();
    clickSend();
    await menuOpen("busy Send click");
    await until(
      () => rows().some((el) => el.getAttribute("data-delivery-command") === "checkpoint"),
      "Checkpoint choice appears",
    );
    for (const label of [
      "Steer now",
      "Next checkpoint",
      "Run next · queue first",
      "Queue at end",
      "Queue & pause drain",
      "Save to Draft",
      "Stop turn",
    ]) {
      assert(
        rows().some((el) => el.textContent?.includes(label)),
        `Busy picker is missing ${label}`,
      );
    }
    press("Escape", "Escape");
    await menuClosed();
    clickSend();
    await menuOpen("busy Send for run-next");
    const frontChoice = rows().find((el) => el.dataset.deliveryCommand === "front");
    assert(frontChoice?.querySelector("kbd"), "Priority action exposes its keyboard mnemonic");
    const before = modes.length;
    press("j", "KeyJ");
    assert(modes.length === before, "Lower-case j moves the cursor rather than sending");
    press("J", "KeyJ", { shiftKey: true, isComposing: true });
    assert(modes.length === before, "IME cannot run the priority action");
    press("J", "KeyJ", { shiftKey: true });
    await menuClosed();
    assert(
      modes.length === before + 1 && modes.at(-1) === "front",
      "Capital J submits queue first exactly once",
    );
    await tick();
    flushSync(focusPrompt);
    editor.current?.focusEnd();
    press("k", "KeyK", isMac ? { metaKey: true } : { altKey: true });
    press("j", "KeyJ");
    assert(
      modes.length === before + 2 && modes.at(-1) === "front",
      "Leader J retains direct priority delivery",
    );
    results.push(
      "Busy delivery routes stay explicit, capital J submits queue first, and Esc never submits",
    );

    live = { ...live, status: "running", paused: true };
    waiting = [
      message("native-receipt", { currentTurn: true, status: "pending" }),
      message("head"),
      message("tail"),
    ];
    drafts = [message("draft-1"), message("draft-2")];
    await render();
    click('[data-composer-action="companion-queue"]');
    await tick();
    assert(
      host.querySelector('[data-queue-badge="Drain paused"] [data-ui-status-glyph="interrupted"]'),
      "Paused drain has a warning glyph",
    );
    assert(
      host.querySelector('[data-composer-action="queue-step"]'),
      "Idle paused queue exposes Step 1",
    );
    assert(
      host.querySelector('[data-desktop-item="head"] [data-queue-badge="Next #1"]'),
      "Native receipt does not change head priority",
    );
    assert(
      host.querySelector('[data-desktop-item="tail"] [data-queue-badge="Queued #2"]'),
      "Tail is numbered #2",
    );
    assert(
      host.querySelector('[data-desktop-item="native-receipt"] [data-queue-badge="Steer"]'),
      "Native receipt has Steer badge",
    );
    flushSync(() => syncRemoteQueueEditing(session.id, "head"));
    await tick();
    assert(
      host.querySelector('[data-desktop-item="head"] [data-queue-badge="Held (editing)"]'),
      "Remote hold is explicit",
    );
    assert(
      !host.querySelector('[data-composer-action="queue-step"]'),
      "Held head cannot be stepped",
    );
    flushSync(() => syncRemoteQueueEditing(session.id, null));
    flushSync(() => focusRow("queued"));
    const tail = host.querySelector<HTMLElement>('[data-desktop-item="tail"]')!;
    flushSync(() => tail.focus());
    press("K", "KeyK", { shiftKey: true });
    assert(
      wire.some(
        (command) => command.type === "reorder_queue" && command.order.join() === "tail,head",
      ),
      "Shift+K directly reorders without drag mode",
    );
    press("p", "KeyP");
    assert(
      wire.some((command) => command.type === "set_paused" && command.paused === false),
      "P requests resume drain",
    );
    press("s", "KeyS");
    await menuOpen("Queue row S");
    const front = rows().find((el) => el.dataset.deliveryCommand === "front");
    assert(
      front && front.textContent?.includes("Move to #1"),
      "Queued row offers priority rather than Send now",
    );
    flushSync(() => front.click());
    await menuClosed();
    assert(
      wire.filter((command) => command.type === "request_send_queued").length === 0,
      "Priority movement never forces a paused send",
    );
    results.push(
      "Queue badges, hold, Step 1, direct reorder and pause controls render and route correctly",
    );

    click('[data-composer-action="companion-drafts"]');
    await tick();
    flushSync(() => focusRow("draft"));
    const draft = host.querySelector<HTMLElement>('[data-desktop-item="draft-1"]')!;
    flushSync(() => draft.focus());
    const body = draft.querySelector<HTMLElement>("[data-pending-row-body]")!;
    assert(body.innerText === "draft-1", "Expanded body shows the message once");
    assert(
      draft.innerText.split("draft-1").length === 2,
      "Collapsed preview is hidden when focused",
    );
    const actions = draft.querySelectorAll<HTMLButtonElement>("[data-pending-row-footer] button");
    assert(actions.length > 0, "Expanded card exposes actions");
    for (const action of actions) {
      assert(action.hasAttribute("data-ui-chrome-action"), "Row action uses chrome grammar");
      assert(action.querySelector("kbd"), "Row action carries its keycap");
    }
    assert(
      draft.querySelector('[data-desktop-item-action="default"][data-ui-chrome-action="primary"]'),
      "Delivery is primary",
    );
    press("Enter", "Enter", mod);
    await menuOpen("Draft row Mod+Enter");
    assert(
      rows().some((el) => el.textContent?.includes("Queue at end")),
      "Draft row Mod+Enter opens delivery",
    );
    press("Escape", "Escape");
    await menuClosed();
    await tick();
    assert(draft === document.activeElement, "Cancel returns to the focused Draft row");
    press("Enter", "Enter");
    await until(
      () => host.querySelector('[data-desktop-buffer-kind="draft"]'),
      "Draft editor opens",
    );
    await until(
      () =>
        sendRef.current &&
        !sendRef.current.disabled &&
        document.activeElement?.closest('[data-desktop-region="prompt.composer"]'),
      "Edited Draft becomes deliverable and owns keyboard focus",
    );
    assert(
      host.querySelector('[data-composer-action="save-edit"]:not(:disabled)') &&
        host.querySelector('[data-composer-delivery] [data-buffer-action="discard"]') &&
        !host.querySelector('[data-desktop-buffer-bar] [data-buffer-action="discard"]'),
      "Editing a Draft promotes Save changes and Discard into the fixed footer",
    );
    press("Enter", "Enter", mod);
    await menuOpen("Draft editor Mod+Enter");
    assert(
      rows().some((el) => el.textContent?.includes("Queue at end")),
      "Edited Draft Mod+Enter opens delivery, not Save",
    );
    press("Escape", "Escape");
    await menuClosed();
    await tick();
    press("s", "KeyS", mod);
    await until(
      () => host.querySelector('[data-desktop-prompt-state="browse"]'),
      "Mod+S returns to Drafts",
    );
    let checked = 0;
    let saved = 0;
    const renderHold = (held: HeldMessage) => flushSync(() => root.render(
      <SurfaceScope profile={desktop}>
        <BrowserProductTheme><CssBaseline />
          <DesktopHoldUnconfirmedNotice message={held} reason="stalled"
            retry={() => { checked += 1; }} draft={() => { saved += 1; }} discard={noop} />
        </BrowserProductTheme>
      </SurfaceScope>,
    ));
    const nativeHold = { id: "legacy-native", text: "Held message", attachments: 1, currentTurn: true };
    const action = (label: string) => [...host.querySelectorAll("button")].find((button) => button.textContent?.includes(label));
    renderHold(nativeHold);
    assert(!action("Retry send") && action("Check receipt")?.hasAttribute("data-held-retry"), "Native hold offers observation, never Retry send");
    action("Check receipt")!.click();
    action("Return to drafts")!.click();
    assert(checked === 1 && saved === 1, "Native hold actions route to the selected receipt and recovery callback");
    renderHold({ ...nativeHold, nativeReceipt: "not_delivered" });
    assert(!action("Check receipt") && host.textContent?.includes("choose Next turn"), "Definite refusal offers an explicit next-turn recovery path");
    renderHold({ ...nativeHold, nativeReceipt: "unknown", nativeConsumeSource: { kind: "queued", id: "source" } });
    assert(!action("Check receipt") && !action("Return to drafts") && host.textContent?.includes("server-owned"), "Unknown source-bound receipt cannot clone its reserved source");
    results.push(
      "Draft row and drill-down share delivery; explicit Save restores the originating list; native holds expose truthful recovery actions",
    );
  } finally {
    root.unmount();
    host.remove();
    syncRemoteQueueEditing(session.id, null);
    setVimSetting(prior.vim);
    rt.ops.send = prior.send;
    globalThis.fetch = prior.fetch;
    rt.productSessionAbandoned = prior.abandoned;
    rt.state = prior.state;
    rt.presentedState = prior.presented;
    clearImeStatus();
  }
  return results;
}
