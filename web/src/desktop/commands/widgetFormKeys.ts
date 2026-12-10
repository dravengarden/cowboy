// Widget form grammar (FOCUS.md): the dialog's geometry over the widget's
// own controls, with list-scoped digits rather than a second global router.
import { type KeyboardEvent as ReactKeyboardEvent, useCallback } from "react";
import { isMac } from "../../platform";
import { isBrowserChord } from "./desktopKeyOwnership";
import { desktopImeOwnsKey, shortcutKey } from "./imeShortcut";
import {
  enterModalNormal,
  fieldCursorHost,
  focusModalStop,
  isModalTextField,
  type ModalBox,
  modalRows,
  modalStops,
} from "./modalNavigation";

export const WIDGET_FORM_CLAIMS = "Mod+Enter";
const OPTION_INPUT = "input[data-widget-option-input]";
const goPending = new WeakMap<HTMLElement, { at: number; target: HTMLElement }>();

type Submit = () => boolean;
export interface WidgetFormKeyOptions {
  onLeave?: (() => void) | undefined;
  /** Return true only if the scoped submit actually ran. */
  onSubmit?: Submit | undefined;
}
export interface OptionListKeyOptions {
  onPick: (index: number) => void;
  onSubmit?: Submit | undefined;
}

function consume(event: KeyboardEvent): true {
  event.preventDefault();
  event.stopPropagation();
  return true;
}

function modEnter(event: KeyboardEvent, key: string): boolean {
  return (
    key === "Enter" &&
    !event.altKey &&
    !event.shiftKey &&
    (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  );
}

export function isWidgetSubmitKey(event: KeyboardEvent): boolean {
  const key = shortcutKey(event);
  return key !== null && modEnter(event, key);
}

function escapeKey(event: KeyboardEvent, key: string): boolean {
  return (
    !event.repeat &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    (event.ctrlKey ? key === "[" && !isBrowserChord(event) : key === "Escape")
  );
}

export function isWidgetEscapeKey(event: KeyboardEvent): boolean {
  const key = shortcutKey(event);
  return key !== null && escapeKey(event, key);
}

/** Run Configuration uses the modal field marker to mean an OUTER pane
 * cursor. A widget field in Context is still inside the card's own grammar;
 * its InputBase paints focus-within even without the outer marker. */
export function keepWidgetFieldInOwnRegion(target: HTMLElement): void {
  if (
    target.hasAttribute("data-ui-widget-field") &&
    target.closest("[data-desktop-approval-framing='context']")
  ) {
    target.removeAttribute("data-desktop-field-cursor");
  }
}

function focusWidgetStop(stop: HTMLElement): void {
  focusModalStop(stop);
  if (isModalTextField(stop)) keepWidgetFieldInOwnRegion(fieldCursorHost(stop));
}

function inside(event: KeyboardEvent, root: HTMLElement): HTMLElement | null {
  return event.target instanceof HTMLElement && root.contains(event.target) ? event.target : null;
}

/** Only the list that contains its actual native option cursor owns digits.
 * The note field, preview disclosure, action bar and other lists do not. */
export function handleOptionListKey(
  event: KeyboardEvent,
  list: HTMLElement,
  { onPick, onSubmit }: OptionListKeyOptions,
): boolean {
  if (event.defaultPrevented || desktopImeOwnsKey(event)) return false;
  const target = inside(event, list);
  if (!target?.matches(OPTION_INPUT) || target.closest("[data-widget-options]") !== list)
    return false;
  const key = shortcutKey(event);
  if (key === null) return false;
  const picked = () => {
    const form = list.closest<HTMLElement>("[data-desktop-keys='own']");
    if (form) goPending.delete(form);
    return consume(event);
  };
  if (modEnter(event, key)) return !event.repeat && onSubmit?.() === true ? picked() : false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat)
    return false;
  const options = [...list.querySelectorAll<HTMLInputElement>(OPTION_INPUT)];
  const option = /^[1-9]$/.test(key) ? options[Number(key) - 1] : key === "Enter" ? target : null;
  if (!option || option.matches(":disabled, [aria-disabled='true']")) return false;
  const index = options.indexOf(option as HTMLInputElement);
  if (index < 0) return false;
  focusModalStop(option);
  onPick(index);
  return picked();
}

function cursorFor(stops: readonly HTMLElement[], target: HTMLElement): HTMLElement | undefined {
  return stops.find(
    (stop) =>
      stop === target ||
      stop.contains(target) ||
      (isModalTextField(stop) && fieldCursorHost(stop) === target),
  );
}

function rect(stop: HTMLElement) {
  if (isModalTextField(stop)) return fieldCursorHost(stop).getBoundingClientRect();
  // Use the option row's vertical band, but keep the mark's x-position so
  // moving down from a radio follows the actual cursor toward the footer.
  const cursor = stop.getBoundingClientRect();
  const row = stop.closest<HTMLElement>("[data-widget-option]")?.getBoundingClientRect();
  return row
    ? { top: row.top, bottom: row.bottom, left: cursor.left, right: cursor.right }
    : cursor;
}

/** The request card keeps its answer footer outside the bounded form body.
 * Offscreen controls can paint behind/below that footer; using their screen
 * rectangles alone would move J from a note into Decline before the next
 * question. Reconstruct the body's unscrolled geometry and place subsequent
 * controls after its full content. The actual focus still scrolls into view. */
function widgetStopRects(root: HTMLElement, stops: HTMLElement[]): Map<HTMLElement, ModalBox> {
  const body = root.querySelector<HTMLElement>("[data-widget-scroll-body]");
  const overflow = body ? Math.max(0, body.scrollHeight - body.clientHeight) : 0;
  let passedBody = false;
  return new Map(stops.map((stop) => {
    const box = rect(stop);
    const inBody = body?.contains(stop) ?? false;
    if (inBody) passedBody = true;
    const offset = inBody ? body!.scrollTop : passedBody ? overflow : 0;
    return [stop, { top: box.top + offset, bottom: box.bottom + offset, left: box.left, right: box.right }];
  }));
}

function moveRow(
  root: HTMLElement,
  stops: HTMLElement[],
  current: HTMLElement | undefined,
  key: string,
): HTMLElement | undefined {
  const boxes = widgetStopRects(root, stops);
  const box = (stop: HTMLElement) => boxes.get(stop)!;
  const rows = modalRows(stops, box);
  const rowIndex = current ? rows.findIndex((row) => row.includes(current)) : -1;
  if (key === "j" || key === "k") {
    const next =
      rowIndex < 0 ? (key === "j" ? 0 : rows.length - 1) : rowIndex + (key === "j" ? 1 : -1);
    const row = rows[Math.max(0, Math.min(rows.length - 1, next))];
    if (!row) return undefined;
    const centre = (stop: HTMLElement) => (box(stop).left + box(stop).right) / 2;
    const x = current ? centre(current) : 0;
    return row.reduce((best, candidate) =>
      Math.abs(centre(candidate) - x) < Math.abs(centre(best) - x) ? candidate : best,
    );
  }
  if (key !== "h" && key !== "l") return undefined;
  const row = rows[rowIndex];
  if (!row || !current || row.length < 2) return undefined;
  return row[Math.max(0, Math.min(row.length - 1, row.indexOf(current) + (key === "l" ? 1 : -1)))];
}

function editField(field: HTMLElement, append: boolean): void {
  field.focus({ preventScroll: true });
  // Number inputs do not support setSelectionRange.
  if (
    append &&
    (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
    field.selectionStart !== null
  ) {
    field.setSelectionRange(field.value.length, field.value.length);
  }
}

/** Returns true only for a handled local key. Native Space, window motions,
 * the leader, and keys belonging to another layer remain with their owner. */
export function handleWidgetFormKey(
  event: KeyboardEvent,
  root: HTMLElement,
  { onLeave, onSubmit }: WidgetFormKeyOptions,
): boolean {
  if (desktopImeOwnsKey(event)) return false;
  const target = inside(event, root);
  const key = shortcutKey(event);
  // Desktop's native fullscreen guard pre-cancels every plain Escape in
  // capture without consuming it; the form must still unwind, as the
  // transcript reader does. Any other cancelled key already has an owner.
  if (!target || key === null || (event.defaultPrevented && key !== "Escape")) return false;
  const pending = goPending.get(root);
  goPending.delete(root);
  if (modEnter(event, key)) {
    if (!event.repeat && onSubmit?.() === true) return consume(event);
    // A modified Enter must never turn into a native click on an Allow
    // or Decline chip (including the browser's button activation default).
    return target.matches("button, a[href], [role='button'], summary") ? consume(event) : false;
  }
  if (escapeKey(event, key)) {
    if (isModalTextField(target)) {
      enterModalNormal(target);
      keepWidgetFieldInOwnRegion(fieldCursorHost(target));
    } else if (onLeave) onLeave();
    else return false;
    return consume(event);
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const stops = modalStops(root);
  if (stops.length === 0) return false;
  const current = cursorFor(stops, target);
  if (key === "Tab") {
    const delta = event.shiftKey ? -1 : 1;
    const index = current ? stops.indexOf(current) : event.shiftKey ? 0 : -1;
    focusWidgetStop(stops[(index + delta + stops.length) % stops.length]!);
    return consume(event);
  }
  if (isModalTextField(target)) return false; // Insert keeps native typing.
  if (
    !event.repeat &&
    current &&
    isModalTextField(current) &&
    fieldCursorHost(current) === target &&
    (key === "i" || key === "a" || key === "Enter")
  ) {
    editField(current, key === "a");
    return consume(event);
  }
  if (key === "g" || key === "G") {
    if (event.repeat) return false;
    if (
      key === "G" ||
      (pending !== undefined && pending.target === target && Date.now() - pending.at <= 1000)
    ) {
      focusWidgetStop(key === "G" ? stops.at(-1)! : stops[0]!);
    } else goPending.set(root, { at: Date.now(), target });
    return consume(event);
  }
  const next = moveRow(root, stops, current, key);
  if (next) {
    focusWidgetStop(next);
    return consume(event);
  }
  // Usually native Enter activates a chip. Use its physical identity on
  // idle CJK chrome too, without replaying an Enter that already acted.
  if (
    !event.repeat &&
    key === "Enter" &&
    !event.shiftKey &&
    current === target &&
    target.matches(
      "button, a[href], [role='button'], summary, input[type='checkbox'], input[type='radio']",
    )
  ) {
    target.click();
    return consume(event);
  }
  return false;
}

export function useWidgetFormKeys(options: WidgetFormKeyOptions) {
  const { onLeave, onSubmit } = options;
  return useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (handleWidgetFormKey(event.nativeEvent, event.currentTarget, { onLeave, onSubmit })) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    [onLeave, onSubmit],
  );
}
