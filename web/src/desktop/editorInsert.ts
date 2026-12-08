import { useMemo, useRef } from "react";
import { getActiveSessionId, subscribeActiveSession } from "../controlPlane";
import { exclusiveLayers } from "./commands/desktopKeyOwnership";
import {
  type DesktopCommand,
  useDesktopCommand,
} from "./commands/DesktopCommandProvider";
import {
  DESKTOP_WORKSPACE_KEYS,
  desktopLeaderSequence,
} from "./commands/workspaceShortcuts";

/**
 * `␣I`: the Prompt's editor, ready to type at its caret. The command only
 * knows the region; a Vim editor in it answers this event (imeAutoInsertVim)
 * and cancels it, entering Insert as Vim's `i`. Without Vim the editor is
 * focused directly: there, focus is already Insert.
 */
export const DESKTOP_EDITOR_INSERT_EVENT = "cowboy:desktop-editor-insert";

/**
 * Dispatched before `␣I` focuses the Prompt composer so a Session Prompt
 * workbench currently displaying a Queue/Draft buffer can switch back to the
 * New Prompt buffer first.
 */
export const DESKTOP_FOCUS_NEW_PROMPT_EVENT = "cowboy:desktop-focus-new-prompt";

const PROMPT_REGION = "[data-desktop-region='prompt.composer']";

/** The currently visible editor wrapper inside `prompt.composer`, when dual
 *  buffers (hidden New Prompt + active Queue/Draft) are mounted side by side. */
export function activeDesktopComposerScope(region: HTMLElement): HTMLElement {
  return region.querySelector<HTMLElement>("[data-desktop-active-editor='true']") ?? region;
}

export function requestDesktopEditorInsert(): void {
  const region = document.querySelector<HTMLElement>(PROMPT_REGION);
  if (!region) return;
  const scope = activeDesktopComposerScope(region);
  const handled = !scope.dispatchEvent(
    new CustomEvent(DESKTOP_EDITOR_INSERT_EVENT, {
      bubbles: true,
      cancelable: true,
    }),
  );
  if (!handled) scope.querySelector<HTMLElement>(".cm-content")?.focus();
}

const INSERT_TTL_MS = 3000;
let pendingInsert: (() => void) | undefined;

export function cancelPendingDesktopEditorInsert(): void {
  pendingInsert?.();
}

/** The create dialog may still be exiting and the new editor mounting. Never
 * transfer focus to the old session or steal it after another interaction. */
export function scheduleDesktopEditorInsertForSession(sessionId: string): void {
  cancelPendingDesktopEditorInsert();
  const request = { sessionId, armedAt: Date.now() };
  const closingLayers = new Set(exclusiveLayers());
  let frame = 0;
  const onPointerDown = (event: PointerEvent) => {
    if (!(event.target instanceof Element) || !event.target.closest(PROMPT_REGION)) {
      cancelPendingDesktopEditorInsert();
    }
  };
  const onSessionChange = () => {
    if (getActiveSessionId() !== request.sessionId) cancelPendingDesktopEditorInsert();
  };
  const unsubscribe = subscribeActiveSession(onSessionChange);
  const cleanup = () => {
    clearTimeout(timeout);
    observer?.disconnect();
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", onPointerDown, true);
    unsubscribe();
    pendingInsert = undefined;
  };
  const checkLayers = () => {
    const layers = exclusiveLayers();
    if (layers.some((layer) => !closingLayers.has(layer))) {
      cleanup();
      return null;
    }
    for (const layer of closingLayers) {
      if (!layers.includes(layer)) closingLayers.delete(layer);
    }
    return layers;
  };
  const observer = typeof MutationObserver !== "undefined" && document.body
    ? new MutationObserver(checkLayers)
    : undefined;
  const timeout = setTimeout(cleanup, INSERT_TTL_MS);
  pendingInsert = cleanup;
  document.addEventListener("pointerdown", onPointerDown, true);
  observer?.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["hidden", "aria-hidden", "inert", "class", "style", "role",
      "data-ui-exclusive-layer", "data-ui-modal-top", "data-desktop-shortcut-scope",
      "data-ui-confirm-layer", "data-desktop-exclusive"],
  });

  const tick = () => {
    if (Date.now() - request.armedAt >= INSERT_TTL_MS ||
        getActiveSessionId() !== request.sessionId) {
      cleanup();
      return;
    }
    const layers = checkLayers();
    if (!layers) return;
    const region = document.querySelector<HTMLElement>(PROMPT_REGION);
    const editor = region && activeDesktopComposerScope(region).querySelector<HTMLElement>(".cm-content");
    if (!layers.length && region?.dataset.desktopPromptSession === request.sessionId &&
        editor && editor.getClientRects().length > 0 &&
        getComputedStyle(editor).visibility === "visible") {
      cleanup();
      region.focus();
      requestDesktopEditorInsert();
      return;
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
}

/** Registers `␣I` beside `␣P` (Focus Prompt, which keeps the Vim mode). */
export function useDesktopInsertCommand(
  draftOpen: boolean,
  focusRegion: (region: string) => void,
): void {
  const focus = useRef(focusRegion);
  focus.current = focusRegion;
  const command = useMemo<DesktopCommand>(() => ({
    id: "workspace.insertPrompt",
    title: draftOpen ? "Write in Draft" : "Write to the Agent",
    description: "Focus the editor at its caret in Insert mode, as Vim's i",
    group: "Workspace",
    sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.insertPrompt),
    run: () => {
      const region = document.querySelector<HTMLElement>(PROMPT_REGION);
      const deferred = region
        ? !region.dispatchEvent(
          new CustomEvent(DESKTOP_FOCUS_NEW_PROMPT_EVENT, {
            bubbles: true,
            cancelable: true,
          }),
        )
        : false;
      if (deferred) return;
      focus.current("prompt.composer");
      // The region may be expanding or swapping editors this frame.
      requestAnimationFrame(requestDesktopEditorInsert);
    },
  }), [draftOpen]);
  useDesktopCommand(command);
}

/**
 * Hand focus to the session's New Prompt buffer via the workbench's guarded
 * buffer switch. Returns `"focused"` when the New Prompt buffer is active (or
 * switched synchronously), or `"deferred"` when a Queue / Session Draft edit
 * intercepted the switch (for example to ask before discarding unsaved edits).
 */
export function handoffToNewPrompt(
  focusRegion: (region: string) => void,
): "focused" | "deferred" {
  const region = document.querySelector<HTMLElement>(PROMPT_REGION);
  const deferred = region
    ? !region.dispatchEvent(
      new CustomEvent(DESKTOP_FOCUS_NEW_PROMPT_EVENT, {
        bubbles: true,
        cancelable: true,
      }),
    )
    : false;
  if (deferred) return "deferred";
  focusRegion("prompt.composer");
  return "focused";
}
