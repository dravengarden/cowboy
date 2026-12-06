import { Box, CssBaseline } from "@mui/material";
import { createRef, useRef } from "react";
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
const queue: QueuedMessage[] = [
  { id: "fixture-q1", text: "First queued prompt", attachments: [] },
  { id: "fixture-q2", text: "Second queued prompt", attachments: [] },
];
const drafts: QueuedMessage[] = [{ id: "fixture-d1", text: "Parked draft", attachments: [] }];
const commands = () => [];
const noop = () => {};

function Harness({ editor }: { editor: React.RefObject<ComposerEditorHandle | null> }) {
  const sendButtonRef = useRef<HTMLButtonElement>(null);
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
          status="running"
          paused={false}
          serverConnected={false}
          currentTurnAvailable={false}
          queue={queue}
          drafts={drafts}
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
            sendLabel: "Send",
            sendDescription: "Send message",
            unavailableReason: "",
            onAttach: noop,
            onSaveDraft: noop,
            onSchedule: noop,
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
          }
          onScheduleDraft={noop}
          onOpenStop={noop}
        />
      </Box>
    </>
  );
}

/** Exercise the actual unified Workbench's companion focus and real pending
 * buffer editor, without delivering any message to a backend. */
export async function runPromptWorkbenchConformance(): Promise<string[]> {
  const previousVim = getVimSetting();
  const editor = createRef<ComposerEditorHandle>();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    setVimSetting(true);
    flushSync(() =>
      root.render(
        <SurfaceScope profile={desktopProfile}>
          <BrowserProductTheme>
            <CssBaseline />
            <DesktopWorkspaceProvider>
              <DesktopCommandProvider>
                <Harness editor={editor} />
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
    const original = container.querySelector('[data-desktop-active-editor="true"] .cm-content');
    assert(original, "New Prompt has real CM6 document");
    const chip = (id: string) =>
      container.querySelector<HTMLButtonElement>(`[data-composer-action="companion-${id}"]`)!;
    flushSync(() => chip("queue").click());
    await tick();
    assert(chip("queue").getAttribute("aria-expanded") === "true", "Queue expands");
    assert(
      document.activeElement?.closest('[data-desktop-region="prompt.queued"]'),
      "Queue owns focus",
    );
    leader("q");
    await tick();
    assert(chip("queue").getAttribute("aria-expanded") === "false", "Second Queue leader closes");
    flushSync(() => chip("drafts").click());
    await tick();
    assert(chip("drafts").getAttribute("aria-expanded") === "true", "Drafts opens");
    flushSync(() => chip("plan").click());
    await tick();
    assert(
      chip("drafts").getAttribute("aria-expanded") === "false" &&
        chip("plan").getAttribute("aria-expanded") === "true",
      "Plan replaces Drafts",
    );
    flushSync(() => chip("queue").click());
    await tick();
    const row = container.querySelector<HTMLElement>('[data-desktop-item="fixture-q1"]');
    assert(row, "Queue row visible");
    flushSync(() => row.focus());
    await tick();
    key("Enter", "Enter");
    await tick();
    for (
      let i = 0;
      i < 25 &&
      !container.querySelector('[data-desktop-buffer-kind="queued"] [data-vim-command-sink]');
      ++i
    )
      await tick();
    const pending = container.querySelector('[data-desktop-buffer-kind="queued"]');
    assert(pending, "Queue editor region not mounted");
    assert(
      pending.querySelector(".cm-content")?.textContent?.includes("First queued prompt"),
      "Queue edit mounts real CM6 document",
    );
    const sink = pending.querySelector<HTMLElement>("[data-vim-command-sink]");
    assert(sink, "Pending buffer has real Vim Normal sink");
    sink.focus({ preventScroll: true });
    key("Z", "KeyZ", { shiftKey: true });
    key("Q", "KeyQ", { shiftKey: true });
    await tick();
    assert(
      document.querySelector('[data-ui-overlay="confirm"]'),
      "ZQ requests discard confirmation",
    );
    key("Escape", "Escape");
    await tick();
    assert(container.querySelector('[data-desktop-buffer-kind="queued"]'), "Cancel retains edit");
    sink.focus({ preventScroll: true });
    key("Z", "KeyZ", { shiftKey: true });
    key("Q", "KeyQ", { shiftKey: true });
    await tick();
    key("Z", "KeyZ", { shiftKey: true });
    key("Q", "KeyQ", { shiftKey: true });
    await tick();
    assert(
      !container.querySelector('[data-desktop-buffer-kind="queued"]'),
      "Repeated ZQ confirms discard",
    );
    assert(
      container.querySelector('[data-desktop-active-editor="true"] .cm-content') === original,
      "Pending edit preserves original editor identity",
    );
    assert(editor.current.getValue() === "Unsent prompt survives", "Original prompt remains");
    return [
      "Symmetric Queue leader and exclusive companions",
      "Real pending CM6/Vim editor",
      "ZQ confirm/cancel/repeat",
      "New Prompt buffer survives pending editor",
    ];
  } finally {
    root.unmount();
    container.remove();
    setVimSetting(previousVim);
  }
}
