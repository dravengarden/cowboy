import { IME_COMPOSITION_END_HOLD_MS, imeOwnsEditable, isImeKeyEvent } from "../../imeKey";
import { isImeComposing } from "../vim/imeStatusStore";
import { workspaceCommandKey } from "./workspaceCommandKey";

/**
 * The one ownership decision for a Desktop keydown.
 *
 * - `ime`: a composition (or its post-commit hold) owns the key. Do not act,
 *   and never `preventDefault()`: that aborts candidate confirmation.
 * - `text`: an unmodified key aimed at native text input. The field owns it;
 *   a surface may still claim structural keys such as `Escape`.
 * - `command`: a key the surface may bind. `key` is the physical identity
 *   (`j`, `G`, `1`, `[`, `Escape`, `ArrowLeft`) so a CJK input source that
 *   reports `Process`, 229 or a translated character keeps Vim positions.
 *
 * Modified chords are commands once no composition exists: an idle input
 * source may still label them Process/229. Unmodified keys in editable text
 * that carry an IME marker belong to the IME. Non-editable chrome cannot hold
 * marked text, so its keys resolve physically.
 */
export type DesktopKeyIntent =
  | { readonly owner: "ime" }
  | { readonly owner: "text"; readonly key: string }
  | {
      readonly owner: "command";
      readonly key: string;
      readonly modified: boolean;
    };

export type DesktopKeyIntentEvent = Pick<
  KeyboardEvent,
  | "key"
  | "code"
  | "keyCode"
  | "isComposing"
  | "metaKey"
  | "ctrlKey"
  | "altKey"
  | "shiftKey"
  | "target"
>;

const IME: DesktopKeyIntent = { owner: "ime" };

/** Physical key identity, extending workspace keys with shifted number-row
 * symbols and the keypad Enter. Idle input methods can relabel these too. */
export function physicalCommandKey(
  event: Pick<KeyboardEvent, "code" | "key" | "shiftKey">,
): string {
  const digit = /^Digit(\d)$/.exec(event.code)?.[1];
  if (digit !== undefined && event.shiftKey) return ")!@#$%^&*("[Number(digit)]!;
  if (event.code === "NumpadEnter") return "Enter";
  return workspaceCommandKey(event);
}

/** Only a target capable of holding marked text can claim idle IME markers.
 * A native toggle, select or temporarily locked CodeMirror host is chrome. */
function acceptsMarkedText(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  if (
    (target as { readOnly?: boolean }).readOnly === true ||
    target.hasAttribute?.("readonly") ||
    target.matches("[data-vim-command-sink], [data-vim-input-mode='normal']")
  )
    return false;
  if (target.matches("input")) {
    return !target.matches(
      "input[type='button'], input[type='checkbox'], input[type='color'], input[type='file'], input[type='hidden'], input[type='image'], input[type='radio'], input[type='range'], input[type='reset'], input[type='submit']",
    );
  }
  return (
    target.matches(
      "textarea, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only']",
    ) || (target as HTMLElement).isContentEditable === true
  );
}

export function desktopKeyIntent(
  event: DesktopKeyIntentEvent,
  { composing = desktopCompositionActive() }: { composing?: boolean } = {},
): DesktopKeyIntent {
  // A CM6 command sink cannot host marked text. Some CJK IMEs still mark
  // its physical keys isComposing/229. The tracked composition lifecycle,
  // not that per-key label, is authoritative there (including the commit hold).
  if (
    composing ||
    (event.isComposing &&
      !(
        typeof Element !== "undefined" &&
        event.target instanceof Element &&
        event.target.matches("[data-vim-command-sink]")
      ))
  )
    return IME;
  const key = physicalCommandKey(event);
  const modified = event.metaKey || event.ctrlKey || event.altKey;
  if (modified) return { owner: "command", key, modified };
  if (acceptsMarkedText(event.target)) {
    return isImeKeyEvent(event) ? IME : { owner: "text", key };
  }
  return { owner: "command", key, modified };
}

// Native inputs (MUI TextField, Autocomplete) do not report into the CM6
// composition store, so one document-level tracker covers them. It mirrors
// CM6: composition owns input from start until shortly after end, because
// macOS Pinyin may dispatch the committing keydown after compositionend.
let nativeComposing = false;
let nativeComposingTarget: EventTarget | null = null;
let nativeCompositionEndedAt = 0;
const trackedDocuments = new WeakSet<Document>();

export function installNativeCompositionTracker(
  root = typeof document === "undefined" ? undefined : document,
): void {
  if (!root || trackedDocuments.has(root)) return;
  trackedDocuments.add(root);
  root.addEventListener(
    "compositionstart",
    (event) => {
      nativeComposing = true;
      nativeComposingTarget = event.target;
      nativeCompositionEndedAt = 0;
    },
    true,
  );
  root.addEventListener(
    "compositionend",
    () => {
      nativeComposing = false;
      nativeComposingTarget = null;
      nativeCompositionEndedAt = Date.now();
    },
    true,
  );
}

/** Clear the post-composition hold after Matrix deliberately aborts a
 *  composition (e.g. Vim `jj` Insert escape under CJK IME) so Normal-mode keys
 *  such as Space work immediately. */
export function clearNativeCompositionHold(): void {
  nativeComposing = false;
  nativeComposingTarget = null;
  nativeCompositionEndedAt = 0;
}

export function desktopCompositionActive(now = Date.now()): boolean {
  if (nativeComposing) {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    const targetDisconnected =
      typeof Node !== "undefined" &&
      nativeComposingTarget instanceof Node &&
      !nativeComposingTarget.isConnected;
    const movedIntoNonEditableModal =
      typeof Element !== "undefined" &&
      active instanceof Element &&
      active !== nativeComposingTarget &&
      !acceptsMarkedText(active) &&
      active.closest("[role='dialog'][aria-modal='true']") !== null;
    if (targetDisconnected || movedIntoNonEditableModal) {
      nativeComposing = false;
      nativeComposingTarget = null;
    }
  }
  return (
    isImeComposing() ||
    imeOwnsEditable(nativeComposing, nativeCompositionEndedAt, now, IME_COMPOSITION_END_HOLD_MS)
  );
}
