import { exclusiveLayers } from "./commands/desktopKeyOwnership";
import { desktopImeOwnsKey, shortcutKey } from "./commands/imeShortcut";

export type DesktopEscapeGuardAction =
  | "ignore"
  | "defer-to-editor"
  | "defer-to-layer"
  | "prevent-native";

/**
 * Decide who owns a Desktop Escape before it reaches the native window.
 *
 * CodeMirror/Vim must see an untouched keydown because its keymaps skip events
 * that are already default-prevented. Every other Desktop surface can safely
 * cancel the native default in capture: MUI deliberately ignores
 * `defaultPrevented` for Escape and still closes the top modal. An open modal
 * wins even if focus has momentarily remained inside the editor underneath it.
 * The v4 ModalLayer and ChoiceMenu require an untouched event just like
 * CodeMirror, and consume their own Escape. Preclaiming it would stop their
 * own close handler from running.
 */
export function desktopEscapeGuardAction({
  key,
  ime,
  modalOpen,
  editorOwnsEscape,
  v4LayerOpen = false,
}: {
  key: string;
  ime: boolean;
  modalOpen: boolean;
  editorOwnsEscape: boolean;
  v4LayerOpen?: boolean;
}): DesktopEscapeGuardAction {
  if (key !== "Escape" || ime) return "ignore";
  if (v4LayerOpen) return "defer-to-layer";
  if (editorOwnsEscape && !modalOpen) return "defer-to-editor";
  return "prevent-native";
}

function editorOwnsEscape(target: EventTarget | null): boolean {
  return (
    target instanceof Element && target.closest(".cm-content, [data-vim-command-sink]") !== null
  );
}

/**
 * Keep Escape inside Cowboy instead of letting AppKit/native standalone-window
 * handling exit macOS full screen after a component stops propagation.
 *
 * Capture owns the native default for ordinary Desktop UI. The bubble fallback
 * covers editor events after CodeMirror/Vim has had the first chance to process
 * an unmodified keydown. Editor handlers that stop propagation also consume
 * their owned Escape themselves.
 */
function v4OwnsEscape(): boolean {
  return Boolean(exclusiveLayers().at(-1)?.closest("[data-ui-exclusive-layer]"));
}

function plainEscape(event: KeyboardEvent): boolean {
  return (
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (shortcutKey(event) ?? event.key) === "Escape"
  );
}

export function installDesktopNativeEscapeGuard(): () => void {
  const capture = (event: KeyboardEvent): void => {
    if (!plainEscape(event)) return;
    const ime = desktopImeOwnsKey(event);
    const key = ime ? event.key : (shortcutKey(event) ?? event.key);
    const action = desktopEscapeGuardAction({
      key,
      ime,
      modalOpen: document.querySelector(".MuiModal-root") !== null,
      editorOwnsEscape: editorOwnsEscape(event.target),
      v4LayerOpen: v4OwnsEscape(),
    });
    if (action === "prevent-native") event.preventDefault();
  };
  const bubble = (event: KeyboardEvent): void => {
    if (plainEscape(event) && !desktopImeOwnsKey(event) && !v4OwnsEscape()) {
      event.preventDefault();
    }
  };
  globalThis.addEventListener("keydown", capture, true);
  globalThis.addEventListener("keydown", bubble);
  return (): void => {
    globalThis.removeEventListener("keydown", capture, true);
    globalThis.removeEventListener("keydown", bubble);
  };
}
