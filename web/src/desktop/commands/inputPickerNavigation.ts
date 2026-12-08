import { isImeKeyEvent } from "../../imeKey";
import { desktopImeOwnsKey, shortcutKey } from "./imeShortcut";

import {
  consumeInputPickerKey,
  inputPickerControlMotion,
  inputPickerMotionDelta,
  type InputPickerKeymap,
  type InputPickerMotion,
} from "../../ui/workbench/InputPickerChrome";

export {
  consumeInputPickerKey,
  INPUT_PICKER_CLAIMS,
  inputPickerMotionDelta,
} from "../../ui/workbench/InputPickerChrome";
export type { InputPickerMotion } from "../../ui/workbench/InputPickerChrome";

/** Resolve IME ownership before the shared exact-Control physical mapping. */
export function inputPickerMotionKey(event: KeyboardEvent): InputPickerMotion | null {
  if (desktopImeOwnsKey(event)) return null;
  return inputPickerControlMotion(event);
}

/** Inject into standalone workbench views in the live Desktop product, rather
 * than making those lower-layer views import the Desktop command router. */
export const desktopInputPickerKeymap: InputPickerKeymap = {
  desktopImeOwnsKey,
  shortcutKey,
  inputPickerMotionKey,
};

/** A legacy tree already implements the Normal grammar, including sequences.
 * Forward an idle CJK-labelled chrome key in the physical form it expects.
 * Never redispatch actual composition or a modified/browser chord. */
export function redispatchInputPickerTreeKey(event: KeyboardEvent, target: HTMLElement): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || !isImeKeyEvent(event)) return false;
  const key = shortcutKey(event);
  if (
    key === null ||
    ![
      "h",
      "j",
      "k",
      "l",
      "g",
      "G",
      "/",
      "Enter",
      "Escape",
      "ArrowDown",
      "ArrowUp",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
    ].includes(key)
  )
    return false;
  consumeInputPickerKey(event);
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      code: event.code,
      shiftKey: event.shiftKey,
      repeat: event.repeat,
      bubbles: true,
      cancelable: true,
    }),
  );
  return true;
}

/** Keep the real tree's roving cursor and, if requested, its search caret. */
export function focusInputPickerOption(
  row: HTMLElement | undefined,
  search?: HTMLInputElement,
): void {
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: "nearest" });
  search?.focus({ preventScroll: true });
}

/** Apply a Control motion to an existing ARIA tree via its ownership of
 * row activation and roving focus. No second tree or expansion state. */
export function moveInputPickerTree(
  motion: InputPickerMotion,
  {
    rows,
    current,
    search,
    keepSearch,
    repeat,
  }: {
    rows: readonly HTMLElement[];
    current: HTMLElement | undefined;
    search: HTMLInputElement;
    keepSearch: boolean;
    repeat: boolean;
  },
): void {
  const index = current ? rows.indexOf(current) : 0;
  const level = (row: HTMLElement) => Number(row.getAttribute("aria-level"));
  const focus = (row: HTMLElement | undefined) =>
    focusInputPickerOption(row, keepSearch ? search : undefined);
  if (motion === "h" || motion === "l") {
    if (repeat) return;
    if (motion === "l") {
      if (!current) return;
      if (current.getAttribute("aria-expanded") === "true") {
        const child = rows[index + 1];
        if (child && level(child) > level(current)) focus(child);
      } else current.click();
    } else if (current?.getAttribute("aria-expanded") === "true" && !search.value.trim()) {
      current.click();
    } else {
      const parent = current && rows.slice(0, index).findLast((row) => level(row) < level(current));
      if (parent) focus(parent);
      else if (search.value) {
        // A controlled search owns the query; use its native setter/event
        // instead of mutating its component's state from outside.
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, "");
        search.dispatchEvent(new Event("input", { bubbles: true }));
        search.focus({ preventScroll: true });
      } else if (keepSearch) focusInputPickerOption(current);
    }
    return;
  }
  const scroller = current?.closest("[role='tree']")?.parentElement;
  const halfPage =
    current && scroller
      ? Math.max(1, Math.floor(scroller.clientHeight / Math.max(1, current.offsetHeight) / 2))
      : 8;
  const delta = inputPickerMotionDelta(motion, halfPage);
  focus(rows[Math.max(0, Math.min(rows.length - 1, index + delta))]);
}
