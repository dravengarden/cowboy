import { handleInputVimKey } from "../vim/inputVim";
import {
  exclusiveLayers,
  isBrowserChord,
  isEditableTarget,
  layerVisible,
} from "./desktopKeyOwnership";
import { inputPickerControlMotion, optionHalfPageSize } from "../../ui/workbench/InputPickerChrome";
import { desktopKeyIntent, physicalCommandKey } from "./keyIntent";

/** FOCUS.md: option popups take their keys before the dialog/workspace
 * routers. MUI supplies the actual roving focus and selection; this port
 * supplies the Vim aliases, even in a portal inside a self-managed modal. */
export const DESKTOP_MENU_SELECTOR = "[role='menu'], [role='listbox'], [role='menubar']";
const LIST_SELECTOR =
  ".MuiList-root[role='menu'], .MuiList-root[role='listbox'], .MuiList-root[role='menubar'], [data-desktop-option-list]";
const OPTION_SELECTOR =
  "[role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='option'], [data-desktop-option]";
const OWN_KEYS =
  "[data-desktop-keys='own'], [data-desktop-modal-keys='own'], [data-delivery-picker]";
const POPOVER = ".MuiPopover-root";

type NativeMotion = "ArrowDown" | "ArrowUp" | "Home" | "End" | "Enter" | "Escape";
type PopupMotion = NativeMotion | "halfDown" | "halfUp" | "g";

const CONTROL_MOTIONS = {
  j: "ArrowDown",
  k: "ArrowUp",
  h: "Escape",
  l: "Enter",
  halfDown: "halfDown",
  halfUp: "halfUp",
} as const;

/** A search keeps plain letters (and its Vim editing mode). Only the exact
 * Control motion is a picker shortcut there. Horizontal choice lists use
 * h/l for left/right rather than exit/activate. */
export function popupListMotion(
  event: KeyboardEvent,
  { search = false, horizontal = false } = {},
): PopupMotion | null {
  const intent = desktopKeyIntent(event);
  if (intent.owner === "ime") return null;
  const control = inputPickerControlMotion(event);
  if (control) return CONTROL_MOTIONS[control];
  if (search || intent.owner !== "command" || intent.modified) return null;
  switch (intent.key) {
    case "j":
      return "ArrowDown";
    case "k":
      return "ArrowUp";
    case "h":
      return horizontal ? "ArrowUp" : "Escape";
    case "l":
      return horizontal ? "ArrowDown" : "Enter";
    case "ArrowLeft":
      return horizontal && !event.shiftKey ? "ArrowUp" : null;
    case "ArrowRight":
      return horizontal && !event.shiftKey ? "ArrowDown" : null;
    case "g":
      return "g";
    case "G":
      return "End";
    case "Enter":
      return event.shiftKey ? null : "Enter";
    case "Escape":
      return event.shiftKey ? null : "Escape";
    default:
      return null;
  }
}

interface ListScope {
  list: HTMLElement;
  host: HTMLElement;
  focused: HTMLElement;
  /** A custom (non-MUI) list declares its ARIA options, not a second keymap. */
  custom: boolean;
}

function controlledList(trigger: HTMLElement): HTMLElement | null {
  const id = trigger.getAttribute("aria-controls");
  return id ? trigger.ownerDocument.getElementById(id) : null;
}

/** Test ownership at the popup boundary, not all its ancestors. For example,
 * Settings owns the settings form, not an ordinary Select portaled into it. */
function listScope(focused: HTMLElement): ListScope | null {
  const popup = focused.closest<HTMLElement>(POPOVER);
  const list =
    focused.closest<HTMLElement>(LIST_SELECTOR) ??
    // A focus trap can park focus on its paper until the first motion.
    (popup && focused.matches(".MuiPopover-paper, .MuiModal-root")
      ? popup.querySelector<HTMLElement>(LIST_SELECTOR)
      : null) ??
    (focused.matches("[role='combobox'][aria-expanded='true']:not(input)")
      ? controlledList(focused)
      : null);
  if (!list?.matches(LIST_SELECTOR)) return null;
  const host = list.closest<HTMLElement>(POPOVER) ?? list;
  const custom = list.hasAttribute("data-desktop-option-list");
  for (const own of [focused.closest(OWN_KEYS), list.closest(OWN_KEYS)]) {
    if (own && (host.contains(own) || (host === list && !custom))) return null;
  }
  return { list, host, focused, custom };
}

function ownsTop(host: HTMLElement, top: Element | undefined): boolean {
  return layerVisible(host) && (!top || top.contains(host) || host.contains(top));
}

/** MUI MenuList's own wrapping/disabledItemsFocusable rules apply to the
 * one-row motions. Page motions are clamped and skip unavailable options. */
function menuOptions(list: HTMLElement): HTMLElement[] {
  return [...list.querySelectorAll<HTMLElement>(OPTION_SELECTOR)].filter(
    (row) =>
      !row.matches(":disabled, [aria-disabled='true']") &&
      row.closest(DESKTOP_MENU_SELECTOR) === list &&
      layerVisible(row),
  );
}

// The translated key is synthetic. Firefox (and a pointer-opened menu in
// some engines) need not infer keyboard modality from it. Paint the real
// focused row explicitly, independently of its selected value.
let keyboardCursor: HTMLElement | null = null;

export function clearPopupKeyboardCursor(): void {
  keyboardCursor?.removeAttribute("data-desktop-popup-cursor");
  keyboardCursor = null;
}

function paintPopupKeyboardCursor(list: HTMLElement): void {
  const row = list.ownerDocument.activeElement?.closest<HTMLElement>(OPTION_SELECTOR);
  if (row === keyboardCursor) return;
  clearPopupKeyboardCursor();
  if (!row || !list.contains(row)) return;
  keyboardCursor = row;
  row.setAttribute("data-desktop-popup-cursor", "");
}

function focusOption(row: HTMLElement | undefined): void {
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function stepOptionIndex(list: HTMLElement, count: number, current: number, down: boolean): number {
  if (current < 0) return down ? 0 : count - 1;
  const next = current + (down ? 1 : -1);
  return list.getAttribute("data-desktop-list-wrap") === "false"
    ? Math.max(0, Math.min(count - 1, next))
    : (next + count) % count;
}

function pageIndex(list: HTMLElement, rows: HTMLElement[], current: number, down: boolean): number {
  const step = optionHalfPageSize(list, rows[current] ?? rows[0]);
  return current < 0
    ? down
      ? 0
      : rows.length - 1
    : Math.max(0, Math.min(rows.length - 1, current + (down ? step : -step)));
}

/** Also usable by a menu with its own action mnemonics. */
export function moveMenuHalfPage(list: HTMLElement, down: boolean): void {
  const rows = menuOptions(list);
  const current = rows.indexOf(list.ownerDocument.activeElement as HTMLElement);
  focusOption(rows[pageIndex(list, rows, current, down)]);
  paintPopupKeyboardCursor(list);
}

/** Native MUI handlers intentionally honour cancelled Arrow/Home/End/Escape
 * events. Mark the forwarded stroke default-prevented so the Desktop hub and
 * other capture listeners never interpret it as a new workspace command. */
function redispatch(target: HTMLElement, key: NativeMotion): void {
  const native = new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true });
  native.preventDefault();
  target.dispatchEvent(native);
}

const G_CHORD_MS = 1200;

/** A picker owns its own prefix. Neither a new popup nor a held g can
 * complete another list's chord. */
export function popupListChordMotion(
  event: KeyboardEvent,
  go: { current: number | null },
  options: Parameters<typeof popupListMotion>[1] = {},
  now = Date.now(),
): PopupMotion | null {
  const motion = popupListMotion(event, options);
  if (motion === "g") {
    if (event.repeat) return "g";
    const armed = go.current !== null && now - go.current <= G_CHORD_MS;
    go.current = armed ? null : now;
    return armed ? "Home" : "g";
  }
  if (!["Shift", "Control", "Alt", "Meta"].includes(physicalCommandKey(event))) go.current = null;
  return motion;
}

let chordList: HTMLElement | null = null;
const pendingG = { current: null as number | null };

export function clearMenuNavigationChord(): void {
  chordList = null;
  pendingG.current = null;
}

function listMotion(event: KeyboardEvent, scope: ListScope, now: number): PopupMotion | null {
  const { list } = scope;
  if (chordList !== list) {
    clearMenuNavigationChord();
    chordList = list;
  }
  const horizontal =
    list.getAttribute("aria-orientation") === "horizontal" || list.matches("[role='menubar']");
  return popupListChordMotion(event, pendingG, { horizontal }, now);
}

function applyListMotion(scope: ListScope, motion: PopupMotion, repeat: boolean): void {
  const { list, focused, custom } = scope;
  if (motion === "g") return;
  if (motion === "Escape") {
    if (!repeat) redispatch(list, "Escape");
    return;
  }
  if (motion === "Enter") {
    const row = focused.closest<HTMLElement>(OPTION_SELECTOR);
    // Some option regions have an actual nested disclosure/action button.
    // Enter/L activate that focus target, not its enclosing choice.
    const control = focused.closest<HTMLElement>(
      "button, a[href], [role='button'], input, [role='checkbox'], [role='switch']",
    );
    const target =
      control && list.contains(control) && (!row || row.contains(control)) ? control : row;
    if (
      !repeat &&
      target &&
      list.contains(target) &&
      layerVisible(target) &&
      !row?.matches(":disabled, [aria-disabled='true']") &&
      !target.matches(":disabled, [aria-disabled='true']")
    )
      target.click();
    return;
  }
  if (motion === "halfDown" || motion === "halfUp") {
    moveMenuHalfPage(list, motion === "halfDown");
    return;
  }
  if (custom) {
    const rows = menuOptions(list);
    const index = rows.indexOf(focused.closest<HTMLElement>(OPTION_SELECTOR)!);
    const next =
      motion === "Home"
        ? 0
        : motion === "End"
          ? rows.length - 1
          : stepOptionIndex(list, rows.length, index, motion === "ArrowDown");
    focusOption(rows[next]);
    paintPopupKeyboardCursor(list);
    return;
  }
  if (!list.contains(list.ownerDocument.activeElement)) list.focus();
  redispatch(list, motion);
  paintPopupKeyboardCursor(list);
}

// An activation/dismissal can synchronously expose the form beneath it.
// The held stroke still belongs to the popup until its physical key is up.
const heldPopupActions = new Set<string>();

export function releasePopupActionKey(event: KeyboardEvent): void {
  heldPopupActions.delete(event.code);
}

function rememberPopupAction(event: KeyboardEvent): void {
  if (!event.repeat && event.code) heldPopupActions.add(event.code);
}

function consume(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/** Autocomplete keeps real DOM focus on the input and MUI's virtual cursor
 * in aria-activedescendant. Drive that cursor through the input, never focus
 * a portaled option or replace its state. */
function autocompleteKey(event: KeyboardEvent, input: HTMLElement): boolean {
  if (input.matches(OWN_KEYS) || input.closest(".MuiAutocomplete-root")?.matches(OWN_KEYS))
    return false;
  const list = controlledList(input);
  const top = exclusiveLayers().at(-1);
  const popup = list?.closest(".MuiAutocomplete-popper");
  // When the query has no matches MUI displays a Popper but no listbox or
  // aria-controls. The focused Autocomplete still owns its Control motions.
  const open = !!popup || (!list && !!top?.matches(".MuiAutocomplete-popper"));
  if (
    !layerVisible(input) ||
    (top &&
      !top.contains(input) &&
      !(popup?.contains(top) || (!list && top.matches(".MuiAutocomplete-popper"))))
  )
    return false;
  const motion = popupListMotion(event, { search: true });
  if (!open && !motion) return false;
  clearMenuNavigationChord();
  if (desktopKeyIntent(event).owner === "ime") {
    // Keep native marked text and the configured Vim Insert-escape mapping.
    // Prevent MUI interpreting a candidate-confirming structural key as a
    // selection/close, without cancelling the browser's composition default.
    if (
      ["Enter", "Escape", "ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(
        physicalCommandKey(event),
      )
    )
      event.stopImmediatePropagation();
    return true;
  }
  if (!motion) {
    const key = physicalCommandKey(event);
    if (
      open &&
      (key === "Enter" || key === "Escape") &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey
    )
      rememberPopupAction(event);
    if (
      key === "Escape" &&
      (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
    ) {
      event.stopImmediatePropagation();
    } else if (key === "Enter" && event.repeat) consume(event);
    else if (
      !["Enter", "Escape", "ArrowDown", "ArrowUp", "PageDown", "PageUp"].includes(key) &&
      !isBrowserChord(event)
    )
      handleInputVimKey(event);
    return true;
  }
  consume(event);
  if (motion === "Enter" || motion === "Escape") {
    if (!event.repeat && (motion === "Escape" || input.hasAttribute("aria-activedescendant"))) {
      rememberPopupAction(event);
      redispatch(input, motion);
    }
  } else if (motion === "halfDown" || motion === "halfUp") {
    if (!list) return true;
    const rows = menuOptions(list);
    const current = rows.findIndex((row) => row.id === input.getAttribute("aria-activedescendant"));
    const down = motion === "halfDown";
    const next = pageIndex(list, rows, current, down);
    const count = current < 0 ? 1 : Math.abs(next - current);
    for (let n = 0; n < count; n++) redispatch(input, down ? "ArrowDown" : "ArrowUp");
  } else if (motion !== "g") redispatch(input, motion);
  return true;
}

interface SearchCursor {
  row: HTMLElement;
  clear: () => void;
}
const searchCursors = new WeakMap<HTMLInputElement, SearchCursor>();
let searchOptionId = 0;

/** A plain filter paired with a MenuList keeps the caret in its input.
 * Use a real ARIA active descendant and the same MUI focus paint, rather
 * than focusing a row (which would take the user out of Insert). */
function paintSearchCursor(input: HTMLInputElement, row: HTMLElement | undefined): void {
  searchCursors.get(input)?.clear();
  if (!row) return;
  if (!row.id) row.id = `desktop-search-option-${++searchOptionId}`;
  input.setAttribute("aria-activedescendant", row.id);
  row.setAttribute("data-desktop-search-cursor", "");
  row.scrollIntoView({ block: "nearest", inline: "nearest" });
  const clear = () => {
    row.removeAttribute("data-desktop-search-cursor");
    input.removeAttribute("aria-activedescendant");
    input.removeEventListener("blur", clear);
    input.removeEventListener("input", clear);
    searchCursors.delete(input);
  };
  searchCursors.set(input, { row, clear });
  input.addEventListener("blur", clear);
  input.addEventListener("input", clear);
}

function linkedSearchKey(event: KeyboardEvent, input: HTMLInputElement): boolean {
  const list = controlledList(input);
  if (
    !list?.matches(LIST_SELECTOR) ||
    input.matches(OWN_KEYS) ||
    list.matches(OWN_KEYS) ||
    (!isEditableTarget(input) && !input.matches("[data-vim-input-mode='normal']"))
  )
    return false;
  const intent = desktopKeyIntent(event);
  if (intent.owner === "ime") return false;
  const alias = popupListMotion(event, { search: true });
  const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  const raw = bare ? intent.key : null;
  const previous = searchCursors.get(input)?.row;
  const motion =
    alias ??
    (raw === "ArrowDown" ||
    raw === "ArrowUp" ||
    (raw === "Enter" && previous && list.contains(previous))
      ? raw
      : null);
  if (!motion || !ownsTop(list.closest<HTMLElement>(POPOVER) ?? list, exclusiveLayers().at(-1)))
    return false;
  clearMenuNavigationChord();
  consume(event);
  const rows = menuOptions(list);
  const index = previous ? rows.indexOf(previous) : -1;
  if (motion === "Escape") {
    if (event.repeat) return true;
    rememberPopupAction(event);
    if (input.value) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } else focusOption(rows[index] ?? rows[0]);
  } else if (motion === "Enter") {
    if (!event.repeat && index >= 0) {
      rememberPopupAction(event);
      rows[index]?.click();
    }
  } else {
    const down = motion === "ArrowDown" || motion === "halfDown";
    const next =
      motion === "halfDown" || motion === "halfUp"
        ? pageIndex(list, rows, index, down)
        : stepOptionIndex(list, rows.length, index, down);
    paintSearchCursor(input, rows[next]);
  }
  return true;
}

/** True means the popup owns the keystroke, even when the native event is
 * left untouched (Space, text, Tab, ordinary typeahead, browser chords).
 * Keep this before the modal/region dispatch, not behind an ancestor's
 * exclusive-layer check. Opt out only at a specific self-managed picker. */
export function desktopMenuNavigationKey(event: KeyboardEvent, now = Date.now()): boolean {
  if (event.defaultPrevented) return false;
  if (event.repeat && heldPopupActions.has(event.code)) {
    if (desktopKeyIntent(event).owner === "ime") {
      releasePopupActionKey(event);
      return false;
    }
    consume(event);
    return true;
  }
  if (!event.repeat) releasePopupActionKey(event);
  const focused = event.target instanceof HTMLElement ? event.target : null;
  if (focused?.matches("input.MuiAutocomplete-input[role='combobox']"))
    return autocompleteKey(event, focused);
  if (
    focused?.matches("input[aria-controls]") &&
    linkedSearchKey(event, focused as HTMLInputElement)
  )
    return true;
  const scope = focused && listScope(focused);
  if (!scope || !ownsTop(scope.host, exclusiveLayers().at(-1))) {
    clearMenuNavigationChord();
    return false;
  }
  const intent = desktopKeyIntent(event);
  if (intent.owner === "ime") {
    clearMenuNavigationChord();
    // MUI can otherwise typeahead or activate a row during composition.
    if (!isEditableTarget(focused)) event.stopImmediatePropagation();
    return true;
  }
  if (isEditableTarget(focused)) {
    clearMenuNavigationChord();
    if (!isBrowserChord(event)) handleInputVimKey(event);
    return true;
  }
  const motion = listMotion(event, scope, now);
  // An inline MenuList is a region of the form. Keep the enclosing
  // surface's Esc path; h returns to its linked filter, not typeahead.
  if (motion === "Escape" && scope.host === scope.list) {
    if (physicalCommandKey(event) === "Escape") return false;
    consume(event);
    if (!event.repeat && scope.list.getAttribute("data-desktop-list-dismiss") === "modal") {
      rememberPopupAction(event);
      redispatch(scope.list, "Escape");
    } else if (!event.repeat && scope.list.id) {
      const input = scope.list.ownerDocument.querySelector<HTMLElement>(
        `input[aria-controls="${CSS.escape(scope.list.id)}"]`,
      );
      if (input && layerVisible(input)) input.focus();
    }
    return true;
  }
  if (motion) {
    consume(event);
    if (motion === "Enter" || motion === "Escape") rememberPopupAction(event);
    applyListMotion(scope, motion, event.repeat);
  } else if (
    intent.owner === "command" &&
    !intent.modified &&
    !event.shiftKey &&
    (intent.key === "ArrowDown" ||
      intent.key === "ArrowUp" ||
      intent.key === "Home" ||
      intent.key === "End")
  ) {
    consume(event);
    applyListMotion(scope, intent.key, event.repeat);
  } else if (intent.owner === "command" && intent.key === "Enter") {
    // Modifier+Enter belongs to the form only once the popup is closed.
    consume(event);
  } else if (intent.owner === "command" && intent.key === "Escape") {
    // A modified Escape must not dismiss a lower layer. Keep browser/OS
    // defaults (e.g. Chrome's Shift+Esc).
    event.stopImmediatePropagation();
  } else if (
    intent.owner === "command" &&
    !intent.modified &&
    ["H", "J", "K", "L"].includes(intent.key)
  ) {
    // Vim letters are case-sensitive, but these are not typeahead shortcuts.
    consume(event);
  }
  return true;
}
