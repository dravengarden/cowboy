import {
  DESKTOP_FOCUS_LAYER_ATTRIBUTE,
  DESKTOP_MODAL_HOST_ATTRIBUTE,
  getDesktopFocusLayerStack,
  type DesktopFocusLayerEntry,
} from "../desktopLayerFocusStore";
import { focusLayerStore } from "../../ui/primitives/KeyScope";
import type { DesktopCommand } from "./desktopCommandHelpers";
import {
  DESKTOP_JUMP_LABELS,
  DESKTOP_WORKSPACE_KEYS,
  desktopLeaderSequence,
} from "./workspaceShortcuts";

export const SPATIAL_HINT_LAYER_ID = "desktop-spatial-hint";
export const SPATIAL_HINT_EVENT = "cowboy:desktop-spatial-hint";
export const SPATIAL_G_CHORD_MS = 600;
export const SPATIAL_HINT_KEYS = [
  { keys: "Esc", label: "Cancel" },
  { keys: "Backspace", label: "Back" },
] as const;

export function requestSpatialHintJump(): void {
  window.dispatchEvent(new Event(SPATIAL_HINT_EVENT));
}

export const spatialHintJumpCommand: DesktopCommand = {
  id: "workspace.spatialHintJump",
  title: "Spatial hint jump",
  description: "Label visible controls, nearest first, then focus or activate one",
  group: "Workspace",
  sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.spatialHintJump),
  leaderAnywhere: true,
  run: requestSpatialHintJump,
};

export interface HintPoint {
  readonly x: number;
  readonly y: number;
}

export interface HintRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function rectCenter(rect: HintRect): HintPoint {
  return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
}

/** Reserve only as many tail letters as necessary as two-stroke prefixes.
 *  Every remaining single letter is a leaf; nobody waits to disambiguate an
 *  exact match. There are at most 26² two-stroke targets on one screen. */
export function spatialHintLabels(count: number): string[] {
  const alphabet = DESKTOP_JUMP_LABELS;
  const n = alphabet.length;
  const size = Math.max(0, Math.min(Math.floor(count), n * n));
  if (size <= n) return Array.from(alphabet.slice(0, size));
  const reserved = Math.ceil((size - n) / (n - 1));
  const singles = Array.from(alphabet.slice(0, n - reserved));
  const doubles = Array.from(alphabet.slice(n - reserved)).flatMap((first) =>
    [...alphabet].map((second) => first + second),
  );
  return [...singles, ...doubles].slice(0, size);
}

/** Euclidean order (squared distance has the same ordering), with stable
 *  screen-position ties. The shortest labels go to the closest controls. */
export function assignSpatialHints<T extends { rect: HintRect }>(
  targets: readonly T[],
  focus: HintPoint,
): (T & { label: string })[] {
  const distance = (rect: HintRect) => {
    const { x, y } = rectCenter(rect);
    return (x - focus.x) ** 2 + (y - focus.y) ** 2;
  };
  const ordered = targets
    .map((target) => ({ target, distance: distance(target.rect) }))
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        a.target.rect.top - b.target.rect.top ||
        a.target.rect.left - b.target.rect.left,
    );
  return spatialHintLabels(ordered.length).map((label, index) => ({
    ...ordered[index]!.target,
    label,
  }));
}

export type SpatialHintInput =
  | { kind: "cancel" }
  | { kind: "prefix"; prefix: string }
  | { kind: "pick"; label: string };

export function matchingSpatialHints<T extends { label: string }>(
  hints: readonly T[],
  prefix: string,
): T[] {
  return hints.filter((hint) => hint.label.startsWith(prefix));
}

/** An impossible prefix does not strand the user. Keep the last useful
 *  prefix (Backspace and Escape always remain available). */
export function spatialHintInput(
  hints: readonly { label: string }[],
  prefix: string,
  key: string,
): SpatialHintInput {
  if (key === "Escape" || (key === "Backspace" && !prefix)) return { kind: "cancel" };
  if (key === "Backspace") return { kind: "prefix", prefix: prefix.slice(0, -1) };
  const lower = key.toLowerCase();
  if (lower.length !== 1 || !DESKTOP_JUMP_LABELS.includes(lower)) return { kind: "prefix", prefix };
  const next = prefix + lower;
  const matching = matchingSpatialHints(hints, next);
  if (matching.length === 1 && matching[0]!.label === next) return { kind: "pick", label: next };
  return { kind: "prefix", prefix: matching.length > 0 ? next : prefix };
}

interface GStroke {
  key: string | null;
  at: number;
  owner: unknown;
  eligible: boolean;
  canArm: boolean;
  repeat: boolean;
  modified: boolean;
  modifierOnly: boolean;
}

/** Observe g without consuming it: gg, gt, G and counted Vim motions
 *  continue to their existing owners. Only an exact, timely gs is claimed. */
export function createSpatialGChord() {
  let pending: { at: number; owner: unknown } | null = null;
  return {
    reset: () => {
      pending = null;
    },
    pending: () => pending !== null,
    feed(stroke: GStroke): boolean {
      if (!stroke.eligible || stroke.key === null) {
        pending = null;
        return false;
      }
      if (stroke.modifierOnly) return false;
      if (stroke.modified) {
        pending = null;
        return false;
      }
      if (stroke.repeat) return false;
      const previous = pending;
      pending = null;
      const armed =
        previous !== null &&
        previous.owner === stroke.owner &&
        stroke.at - previous.at >= 0 &&
        stroke.at - previous.at <= SPATIAL_G_CHORD_MS;
      if (armed) return stroke.key === "s";
      if (stroke.key === "g" && stroke.canArm) pending = { at: stroke.at, owner: stroke.owner };
      return false;
    },
  };
}

export const SPATIAL_TARGET_SELECTOR = [
  "button",
  "a[href]",
  "[role='button']",
  "[role='tab']",
  "[role='option']",
  "[role='menuitem']",
  "[role='menuitemcheckbox']",
  "[role='menuitemradio']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='switch']",
  "[role='combobox']",
  "[role='textbox']",
  "[data-desktop-item]",
  "[data-session-id]",
  "input:not([type='hidden'])",
  "select",
  "textarea",
  "[contenteditable='true']",
  "[contenteditable='']",
  "[contenteditable='plaintext-only']",
  "[data-desktop-pane]",
].join(", ");

const POPUP_SELECTOR = [
  "[data-ui-choice-menu-popup]",
  "[data-message-jump-popover]",
  ".MuiPopover-root",
  ".MuiAutocomplete-popper",
  "[role='menu']",
].join(", ");
const MODAL_SELECTOR = [
  `[${DESKTOP_FOCUS_LAYER_ATTRIBUTE}]`,
  `[${DESKTOP_MODAL_HOST_ATTRIBUTE}]`,
  "[data-desktop-exclusive-layer]",
  "[role='dialog']",
  "[role='alertdialog']",
  ".MuiModal-root",
  "[data-ui-confirm-layer]",
  "[data-desktop-shortcut-scope='exclusive']",
].join(", ");
const LAYER_SELECTOR = `${POPUP_SELECTOR}, ${MODAL_SELECTOR}, [data-ui-exclusive-layer], [data-desktop-exclusive]`;
const TRANSIENT_SELECTOR =
  "[data-desktop-leader-menu], [data-desktop-hint-layer], [data-desktop-spatial-hint-overlay]";
const ROW_SELECTOR = "[data-desktop-item], [data-session-id]";
const ROW_ACTION_SELECTOR = "button, [role='button']";
const HORIZONTAL_CHROME_SELECTOR =
  "[role='tab'], [role='tablist'], [role='toolbar'], [data-ui-chrome-bar], [data-desktop-region='topbar.controls']";
const STATUS_ACTION_SELECTOR = "[data-desktop-answer-slot], [data-desktop-sync-slot]";
const CLIPPED_OVERFLOW = /^(auto|scroll|hidden|clip)$/;

export interface SpatialHintPlane {
  /** A popup over a modal still cannot reach the workspace behind the modal. */
  readonly modal: HTMLElement | null;
  readonly popup: HTMLElement | null;
  readonly popupPortal: HTMLElement | null;
  readonly blocked: boolean;
}

function hasPaint(element: HTMLElement): boolean {
  if (
    !element.isConnected ||
    !element.getClientRects().length ||
    element.closest("[hidden], .MuiModal-hidden, [data-ui-overlay-surface='mobile']")
  )
    return false;
  const style = getComputedStyle(element);
  return (
    style.visibility !== "hidden" &&
    style.visibility !== "collapse" &&
    style.display !== "none" &&
    style.opacity !== "0"
  );
}

function domLayerKind(
  element: HTMLElement,
  entries: readonly DesktopFocusLayerEntry[],
): "modal" | "popup" | null {
  const id =
    element.getAttribute(DESKTOP_FOCUS_LAYER_ATTRIBUTE) ??
    element.getAttribute(DESKTOP_MODAL_HOST_ATTRIBUTE);
  const declared = entries.find((entry) => entry.id === id);
  if (declared && declared.kind !== "leader") return declared.kind;
  if (element.matches(POPUP_SELECTOR)) {
    // An embedded MenuList is part of its dialog, not a separate plane.
    if (
      element.matches("[role='menu']") &&
      !element.closest(".MuiPopover-root") &&
      !element.matches("[data-ui-exclusive-layer]") &&
      element.closest("[role='dialog']")
    )
      return null;
    return "popup";
  }
  if (element.closest(".MuiPopover-root, .MuiAutocomplete-popper")) return null;
  if (element.matches(MODAL_SELECTOR)) return "modal";
  if (element.querySelector(LAYER_SELECTOR)) return null;
  return "popup";
}

function layerRoot(
  candidates: readonly HTMLElement[],
  entry: DesktopFocusLayerEntry,
): HTMLElement | null {
  return (
    candidates.find(
      (element) =>
        element.getAttribute(DESKTOP_FOCUS_LAYER_ATTRIBUTE) === entry.id ||
        element.getAttribute(DESKTOP_MODAL_HOST_ATTRIBUTE) === entry.id ||
        focusLayerStore.contains(entry.id, element),
    ) ?? null
  );
}

function popupSurface(root: HTMLElement): HTMLElement {
  // MUI Popover's root spans the viewport, but only its paper occludes
  // the shared host plane. ChoiceMenu and inline popups already are surfaces.
  return root.matches(".MuiPopover-root")
    ? (root.querySelector<HTMLElement>(".MuiPopover-paper, .MuiPaper-root") ?? root)
    : root;
}

function modalPaintRoot(element: HTMLElement): HTMLElement {
  const host = element.closest<HTMLElement>(
    `[${DESKTOP_MODAL_HOST_ATTRIBUTE}], .MuiModal-root:not(.MuiPopover-root)`,
  );
  if (!host || host === element) return element;
  const innerId = element.getAttribute(DESKTOP_FOCUS_LAYER_ATTRIBUTE);
  const hostId = host.getAttribute(DESKTOP_MODAL_HOST_ATTRIBUTE);
  if (innerId && hostId && innerId !== hostId) return element;
  // Normalize the host's own semantic paper, but never an independently
  // nested dialog to its lower parent's wall.
  const dialog = "[role='dialog'], [role='alertdialog']";
  if (element.matches(dialog) && host.querySelector(dialog) !== element) return element;
  return host;
}

function lastDomRoot(
  candidates: readonly HTMLElement[],
  kind: "modal" | "popup",
  entries: readonly DesktopFocusLayerEntry[],
): HTMLElement | null {
  const last = candidates.findLast((candidate) => domLayerKind(candidate, entries) === kind);
  if (!last) return null;
  if (kind === "popup") {
    return last.closest<HTMLElement>(".MuiPopover-root, .MuiAutocomplete-popper") ?? last;
  }
  // The outer modal host also includes the header and close action.
  return modalPaintRoot(last);
}

/** Read the actual registered stack, not just the focused DOM element:
 *  ChoiceMenu can keep its anchor focused outside the popup. DOM discovery
 *  covers legacy layers and the commit before the registry observer runs. */
export function resolveSpatialHintPlane(doc: Document = document): SpatialHintPlane {
  const candidates = [...doc.querySelectorAll<HTMLElement>(LAYER_SELECTOR)].filter(
    (element) => !element.closest(TRANSIENT_SELECTOR) && hasPaint(element),
  );
  const entries = getDesktopFocusLayerStack().filter(
    (entry) => entry.id !== SPATIAL_HINT_LAYER_ID && entry.kind !== "leader",
  );
  const top = entries.at(-1);
  const modalEntry = entries.findLast((entry) => entry.kind === "modal");
  const domModal = lastDomRoot(candidates, "modal", entries);
  const modal = modalEntry ? layerRoot(candidates, modalEntry) : domModal;
  const domTop = candidates.findLast((element) => domLayerKind(element, entries) !== null);
  const popupRoot =
    top?.kind === "popup"
      ? (layerRoot(candidates, top) ?? lastDomRoot(candidates, "popup", entries))
      : !top && domTop && domLayerKind(domTop, entries) === "popup"
        ? lastDomRoot(candidates, "popup", entries)
        : null;
  const popup = popupRoot ? popupSurface(popupRoot) : null;
  const knownModals = entries
    .filter((entry) => entry.kind === "modal")
    .map((entry) => layerRoot(candidates, entry))
    .filter((root): root is HTMLElement => root !== null)
    .map(modalPaintRoot);
  // A modal may have committed before the registry's DOM observer ran.
  // During that ambiguous interval never expose the previously active plane.
  const unknownModal =
    !!domModal &&
    entries.length > 0 &&
    !knownModals.includes(domModal) &&
    !popupRoot?.contains(domModal);
  const blocked = (!!modalEntry && !modal) || unknownModal;
  return {
    modal,
    popup,
    popupPortal: popup?.closest<HTMLElement>(".MuiPopover-root, .MuiAutocomplete-popper") ?? null,
    blocked: blocked || (top?.kind === "popup" && !popup),
  };
}

export function sameSpatialHintPlane(a: SpatialHintPlane, b: SpatialHintPlane): boolean {
  return a.modal === b.modal && a.popup === b.popup && a.blocked === b.blocked;
}

/** The modal wall is structural, not a z-index or hit-testing heuristic.
 *  A popup's own portal belongs to that modal's plane, too. */
export function spatialHintDisposition(
  element: HTMLElement,
  plane: SpatialHintPlane,
): "inside" | "dismiss-popup" | null {
  if (plane.blocked) return null;
  if (plane.popup?.contains(element)) return "inside";
  if (plane.modal && !plane.modal.contains(element)) return null;
  return plane.popup ? "dismiss-popup" : "inside";
}

function viewport(doc: Document): HintRect {
  return {
    left: 0,
    top: 0,
    right: doc.defaultView!.innerWidth,
    bottom: doc.defaultView!.innerHeight,
  };
}

function positiveRect(rect: HintRect): boolean {
  return rect.right > rect.left && rect.bottom > rect.top;
}

function visibleRect(element: HTMLElement, view: HintRect): HintRect | null {
  if (!hasPaint(element)) return null;
  const raw = element.getBoundingClientRect();
  const rect = {
    left: Math.max(raw.left, view.left),
    top: Math.max(raw.top, view.top),
    right: Math.min(raw.right, view.right),
    bottom: Math.min(raw.bottom, view.bottom),
  };
  for (
    let parent = element.parentElement;
    parent && positiveRect(rect);
    parent = parent.parentElement
  ) {
    const style = getComputedStyle(parent);
    if (style.opacity === "0" || style.display === "none") return null;
    const clipX = CLIPPED_OVERFLOW.test(style.overflowX);
    const clipY = CLIPPED_OVERFLOW.test(style.overflowY);
    if (!clipX && !clipY) continue;
    const box = parent.getBoundingClientRect();
    if (clipX) {
      rect.left = Math.max(rect.left, box.left + parent.clientLeft);
      rect.right = Math.min(rect.right, box.left + parent.clientLeft + parent.clientWidth);
    }
    if (clipY) {
      rect.top = Math.max(rect.top, box.top + parent.clientTop);
      rect.bottom = Math.min(rect.bottom, box.top + parent.clientTop + parent.clientHeight);
    }
  }
  return positiveRect(rect) ? rect : null;
}

function enabled(element: HTMLElement, plane: SpatialHintPlane): boolean {
  if (
    element.closest(
      ":disabled, [aria-disabled='true'], [inert], [hidden], [data-leader-ignore], [data-spatial-hint='ignore']",
    ) ||
    element.closest(TRANSIENT_SELECTOR)
  )
    return false;
  // The status line is a reading, not a second toolbar. Answer and explicit
  // recovery actions remain reachable; quota/mode/shortcut instruments do not.
  if (element.closest("[data-desktop-status-line]") && !element.closest(STATUS_ACTION_SELECTOR))
    return false;
  const hidden = element.closest("[aria-hidden='true']");
  if (!hidden) return true;
  // MUI's ModalManager aria-hides the *root sibling* while a Popover is
  // open. It is still visible in the shared host plane. Never relax an
  // element's own hidden state or any other hidden subtree.
  return (
    !!plane.popupPortal?.matches(".MuiPopover-root") &&
    hidden !== element &&
    hidden.parentElement === plane.popupPortal.parentElement &&
    !hidden.parentElement?.closest("[aria-hidden='true']")
  );
}

function containsPoint(rect: HintRect, point: HintPoint): boolean {
  return (
    point.x >= rect.left && point.x < rect.right && point.y >= rect.top && point.y < rect.bottom
  );
}

function samplePoints(rect: HintRect): HintPoint[] {
  const { x, y } = rectCenter(rect);
  const dx = Math.min(4, (rect.right - rect.left) / 2);
  const dy = Math.min(4, (rect.bottom - rect.top) / 2);
  return [rect.top + dy, y, rect.bottom - dy].flatMap((py) =>
    [rect.left + dx, x, rect.right - dx].map((px) => ({ x: px, y: py })),
  );
}

function visiblePoints(
  element: HTMLElement,
  rect: HintRect,
  plane: SpatialHintPlane,
  dismissPopup: boolean,
  popupRect: HintRect | null,
): HintPoint[] {
  const doc = element.ownerDocument;
  return samplePoints(rect).filter((point) => {
    if (dismissPopup && popupRect && containsPoint(popupRect, point)) return false;
    // Inspect the painted hit owner. A sticky bar, another pane, or an
    // independent nested button owns its own point, not its enclosing row.
    // Ignore only a popup's transparent portal shield and retiring leader UI.
    const hit = doc
      .elementsFromPoint(point.x, point.y)
      .find(
        (el) =>
          !el.closest(TRANSIENT_SELECTOR) &&
          !(dismissPopup && plane.popupPortal?.contains(el) && !plane.popup?.contains(el)),
      );
    return hit?.closest(SPATIAL_TARGET_SELECTOR) === element;
  });
}

export interface SpatialHintTarget {
  readonly element: HTMLElement;
  readonly rect: HintRect;
  readonly points: readonly HintPoint[];
  readonly dismissPopup: boolean;
  /** A composite list row paints one label on its leading edge, even when
   *  its actual activation target is a button inside the row. */
  readonly rowRect?: HintRect;
}

export type SpatialHint = SpatialHintTarget & { readonly label: string };

function rowActionRank(target: SpatialHintTarget, row: HTMLElement, rect: HintRect): number {
  const { element, rect: action } = target;
  if (element === row || !element.matches(ROW_ACTION_SELECTOR)) return 0;
  // The transcript's tool/task/widget toggle explicitly owns its row's
  // primary action. Do not replace the real activation with a click on
  // the surrounding (often focus-only) cursor wrapper.
  if (element.matches("[data-desktop-widget-toggle]")) return 3;
  if (
    element.hasAttribute("data-desktop-item-action") &&
    !element.matches("[data-desktop-item-action='default']")
  )
    return 0;
  const width = action.right - action.left;
  const height = action.bottom - action.top;
  const rowWidth = rect.right - rect.left;
  const broad = width >= rowWidth * 0.55;
  const rowIsControl = row.matches(`${ROW_ACTION_SELECTOR}, [role='tab'], a[href]`);
  // A compact icon/menu/close button remains a distinct action, even if
  // the row is narrow. A broad title/header in the first line is primary.
  if (width < height * 1.8 && (!broad || rowIsControl)) return 0;
  if (action.top > rect.top + height) return 0;
  if (broad) return 2;
  return element.matches("[data-desktop-item-action='default']") ||
    (!rowIsControl && action.left < rect.left + rowWidth * 0.35)
    ? 1
    : 0;
}

function deduplicateTargets(
  targets: readonly SpatialHintTarget[],
  view: HintRect,
): SpatialHintTarget[] {
  const rows = new Map<HTMLElement, SpatialHintTarget[]>();
  for (const target of targets) {
    const row = target.element.closest<HTMLElement>(ROW_SELECTOR);
    if (!row) continue;
    const group = rows.get(row) ?? [];
    group.push(target);
    rows.set(row, group);
  }
  const suppressed = new Set<SpatialHintTarget>();
  const anchoredRows = new Map<SpatialHintTarget, HintRect>();
  for (const [row, group] of rows) {
    const outer = group.find((target) => target.element === row);
    const rect = outer?.rect ?? visibleRect(row, view);
    if (!rect) continue;
    let primary: SpatialHintTarget | undefined;
    let rank = 0;
    for (const target of group) {
      const next = rowActionRank(target, row, rect);
      if (next > rank || (next > 0 && next === rank && primary?.element.contains(target.element))) {
        rank = next;
        primary = target;
      }
    }
    if (primary) {
      if (outer) suppressed.add(outer);
      // Nested full-width role=button wrappers can contribute exposed
      // padding too. Keep the real primary, not another label for its shell.
      for (const target of group) {
        if (
          target !== primary &&
          rowActionRank(target, row, rect) > 0 &&
          (target.element.contains(primary.element) || primary.element.contains(target.element))
        )
          suppressed.add(target);
      }
    }
    const main = primary ?? outer;
    // Tabs and other horizontal chrome carry item markers for Vim
    // navigation, but should retain the ordinary corner anchoring.
    if (main && !row.closest(HORIZONTAL_CHROME_SELECTOR)) anchoredRows.set(main, rect);
  }
  const visible = targets.filter((target) => !suppressed.has(target));
  return visible
    .filter(
      (target) =>
        !target.element.matches("[data-desktop-pane]") ||
        !visible.some((other) => other !== target && target.element.contains(other.element)),
    )
    .map((target) => {
      const rowRect = anchoredRows.get(target);
      return rowRect ? { ...target, rowRect } : target;
    });
}

function readTargets(
  doc: Document,
  plane: SpatialHintPlane,
  only?: HTMLElement,
): SpatialHintTarget[] {
  if (plane.blocked) return [];
  const view = viewport(doc);
  const popupRect = plane.popup?.getBoundingClientRect() ?? null;
  // Modal isolation also bounds the DOM scan; portaled popups are the only
  // other roots in that plane.
  const roots = plane.modal ? [plane.modal, ...(plane.popup ? [plane.popup] : [])] : [doc];
  const candidates = only
    ? [only]
    : [
        ...new Set(
          roots.flatMap((root) => [...root.querySelectorAll<HTMLElement>(SPATIAL_TARGET_SELECTOR)]),
        ),
      ];
  const targets = candidates.flatMap((element): SpatialHintTarget[] => {
    const disposition = spatialHintDisposition(element, plane);
    if (!disposition || !enabled(element, plane)) return [];
    const rect = visibleRect(element, view);
    if (!rect) return [];
    const dismissPopup = disposition === "dismiss-popup";
    const points = visiblePoints(element, rect, plane, dismissPopup, popupRect);
    if (!points.length) return [];
    return [{ element, rect, points, dismissPopup }];
  });
  // The single-target path revalidates the already chosen activation
  // element without rescanning all rows on every selection.
  return only ? targets : deduplicateTargets(targets, view);
}

export function spatialHintFocusAnchor(doc: Document = document): HintPoint {
  const view = viewport(doc);
  const active = doc.activeElement;
  if (active instanceof HTMLElement && active !== doc.body && active !== doc.documentElement) {
    const rect = visibleRect(active, view);
    if (rect) return rectCenter(rect);
  }
  const focused = doc.querySelector<HTMLElement>(
    "[data-desktop-pane-focused='true'], [data-cockpit-focused='true'], [data-desktop-focused='true']",
  );
  const rect = focused
    ? visibleRect(focused.closest<HTMLElement>("[data-desktop-pane]") ?? focused, view)
    : null;
  return rectCenter(rect ?? view);
}

export function collectSpatialHints(
  plane = resolveSpatialHintPlane(),
  doc: Document = document,
): SpatialHint[] {
  return assignSpatialHints(readTargets(doc, plane), spatialHintFocusAnchor(doc));
}

/** Revalidate before activation: streaming rows can disappear, become
 *  disabled, or be covered by a newer modal while hints are painted. */
export function spatialHintStillVisible(
  element: HTMLElement,
  plane = resolveSpatialHintPlane(),
): boolean {
  return readTargets(element.ownerDocument, plane, element).length > 0;
}

export function activateSpatialHint(element: HTMLElement): void {
  const pane = element.matches("[data-desktop-pane]");
  if (element.tabIndex < 0 && !element.hasAttribute("tabindex")) element.tabIndex = -1;
  element.focus({ preventScroll: true });
  if (
    pane ||
    element.matches(
      "textarea, [role='textbox'], [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only'], input:not([type='button']):not([type='submit']):not([type='reset']):not([type='checkbox']):not([type='radio']):not([type='color']):not([type='file'])",
    )
  )
    return;
  if (element.matches("[role='combobox']:not(input)")) {
    // MUI Select opens with primary mousedown, not click.
    element.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }),
    );
    return;
  }
  element.click();
}
