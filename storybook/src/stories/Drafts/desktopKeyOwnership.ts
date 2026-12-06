import { isMac } from "@cowboy/web/platform";
import { desktopKeyIntent } from "@cowboy/web/desktop/commands/keyIntent";

/**
 * One key-ownership rule for every cockpit `window` keydown router (audit C-02).
 *
 * The hub, the sidebar flows, the tiling stage and the artifact browser each
 * listen on `window`. Instead of each inventing its own "is something else
 * holding this key?" test, they all ask `isKeyOwnedElsewhere(event)`:
 *
 * 1. IME composition owns every key (`desktopKeyIntent` → `ime`, FOCUS N5).
 * 2. An exclusive layer — any `ModalLayer` (`[data-ui-modal-layer]`), an open
 *    MUI menu/popover (`.MuiModal-root` that is not hidden) or a surface
 *    marked `[data-desktop-exclusive]` — owns every key unless the router
 *    itself lives inside that layer (`owner`). Nothing acts behind a modal.
 * 3. A focused text field / `contenteditable` (CodeMirror) owns unmodified
 *    keys; modified chords stay available to the caller.
 * 4. A focused region with its own keymap (`[data-desktop-keys="own"]`) owns
 *    unmodified keys unless the router is that region (`owner`). The leader
 *    (`Space`) is the caller's decision, not this helper's.
 */

const EXCLUSIVE_LAYER_SELECTOR =
  "[data-ui-modal-layer], [data-ui-confirm-layer], .MuiModal-root:not(.MuiModal-hidden), [data-desktop-exclusive]";

export function isBareKey(event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey">): boolean {
  return !event.metaKey && !event.ctrlKey && !event.altKey;
}

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** A native text field, a `<select>`, or a `contenteditable` (CodeMirror 6). */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const input = target as HTMLInputElement;
    // A read-only input is a picker, not a field (FOCUS.md "Modals").
    return !NON_TEXT_INPUT_TYPES.has(input.type) && !input.readOnly;
  }
  return target.closest("[contenteditable='true'], [contenteditable='']") !== null;
}

/** An exclusive layer is open that does not contain `owner`. */
export function exclusiveLayerOpen(owner?: Element | null): boolean {
  if (typeof document === "undefined") return false;
  const layers = document.querySelectorAll(EXCLUSIVE_LAYER_SELECTOR);
  for (const layer of Array.from(layers)) {
    if (!owner || !layer.contains(owner)) return true;
  }
  return false;
}

/** The target sits in a `[data-desktop-keys="own"]` region other than `owner`. */
export function inOwnKeysRegion(target: EventTarget | null, owner?: Element | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  const region = target.closest("[data-desktop-keys='own']");
  if (!region) return false;
  return !owner || !owner.contains(region);
}

export function imeOwnsKey(event: KeyboardEvent): boolean {
  return desktopKeyIntent(event).owner === "ime";
}

export interface KeyOwnershipOptions {
  /** The router's own root, when it lives inside a layer or own-keys region. */
  readonly owner?: Element | null | undefined;
  /** Also yield modified chords to a focused text field (default: only bare keys). */
  readonly yieldChordsInText?: boolean | undefined;
  /** Ignore `[data-desktop-keys="own"]` regions (the caller handles them). */
  readonly ignoreOwnRegions?: boolean | undefined;
}

/** True when this keydown belongs to someone other than the calling router. */
export function isKeyOwnedElsewhere(event: KeyboardEvent, options: KeyOwnershipOptions = {}): boolean {
  if (event.isComposing || imeOwnsKey(event)) return true;
  if (exclusiveLayerOpen(options.owner)) return true;
  const bare = isBareKey(event);
  if (isEditableTarget(event.target) && (bare || options.yieldChordsInText)) return true;
  if (!options.ignoreOwnRegions && bare && inOwnKeysRegion(event.target, options.owner)) return true;
  return false;
}

/**
 * The physical key for a letter/digit (so non-Latin layouts keep Vim
 * positions), else `event.key`. Case follows Shift for letters.
 */
export function physicalKey(event: KeyboardEvent): string {
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1];
  if (letter) return event.shiftKey ? letter : letter.toLowerCase();
  const digit = /^Digit(\d)$/.exec(event.code)?.[1];
  if (digit !== undefined && !event.shiftKey) return digit;
  return event.key;
}

/**
 * The hub is the one leader dispatcher (C-02). Leader continuations that the
 * tiling stage executes are handed over as an event instead of the stage
 * shadowing the leader with its own `Space` tracking:
 * - `g`  — `␣G` opens the Agents flyout (its `P` returns a pinned child: `␣GP`)
 * - `wo` — `␣WO` opens the focused pane's work-tab overflow
 * - `wd` — `␣WD` detaches the focused pane's surface
 */
export const STAGE_LEADER_EVENT = "cockpit:stage-leader";
export type StageLeaderChord = "g" | "wo" | "wd";

export function dispatchStageLeader(chord: StageLeaderChord): void {
  window.dispatchEvent(new CustomEvent<{ chord: StageLeaderChord }>(STAGE_LEADER_EVENT, { detail: { chord } }));
}

/**
 * Jumplist (L78/L81): macOS `⌃-` back / `⌃⇧-` forward (VS Code Go Back /
 * Forward); Windows/Linux `Alt+-` / `Alt+⇧-`, because Chrome zooms out on
 * `Ctrl+-` there.
 */
export function jumplistDirection(event: KeyboardEvent, mac = isMac): -1 | 1 | null {
  const chord = mac
    ? event.ctrlKey && !event.metaKey && !event.altKey
    : event.altKey && !event.ctrlKey && !event.metaKey;
  if (!chord) return null;
  if (event.code !== "Minus" && event.key !== "-" && event.key !== "_") return null;
  return event.shiftKey ? 1 : -1;
}
