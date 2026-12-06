import { isMac } from "@cowboy/web/platform";
import { EXCLUSIVE_LAYER_SELECTOR } from "@cowboy/web/ui";
import { desktopKeyIntent } from "@cowboy/web/desktop/commands/keyIntent";

/**
 * One key-ownership rule for every cockpit `window` keydown router (audit C-02).
 *
 * The hub, the sidebar flows, the tiling stage and the artifact browser each
 * listen on `window`. Instead of each inventing its own "is something else
 * holding this key?" test, they all ask `isKeyOwnedElsewhere(event)`:
 *
 * 1. IME composition owns every key (`desktopKeyIntent` → `ime`, FOCUS N5).
 * 2. An exclusive layer owns every key unless the router itself lives inside
 *    that layer (`owner`). Nothing acts behind a modal or popup (L72/L74).
 *    The generic marker is the popup's own ARIA role — every modal, menu and
 *    popover sets `role="dialog" | "alertdialog" | "menu"` — plus
 *    `[data-ui-exclusive-layer]` (lane C's `EXCLUSIVE_LAYER_SELECTOR`), which
 *    every primitive popup and every hand-rolled layer sets (Pick scrim,
 *    group key panel, keyboard Resize mode).
 * 3. A focused text field / `contenteditable` (CodeMirror) owns unmodified
 *    keys; modified chords stay available to the caller.
 * 4. A focused region with its own keymap (`[data-desktop-keys="own"]`) owns
 *    its bare keys unless the router is that region (`owner`). It does NOT
 *    own app-level keys: the leader (`Space`, the hub's decision), the
 *    attention Peek's `Esc` and the agent-child sequences `[g`/`]g` still
 *    reach their router (R2-03). A region that binds one of those keys itself
 *    declares it with `data-desktop-claims` (space-separated, e.g. `"[ ]"` for
 *    Code Review's `]c`, `"Esc"` while a reader widget is entered); the
 *    innermost focused claim wins (L74). Use `regionClaimsKey`.
 */

/**
 * The one exclusive-layer marker is `data-ui-exclusive-layer`
 * (`EXCLUSIVE_LAYER_SELECTOR` from `@cowboy/web/ui`), set by `ModalLayer`,
 * `Overlay`, `ChoiceMenu`, the `TabStrip` overflow and every hand-rolled popup
 * here. The ARIA popup roles are the generic fallback for hand-rolled popups
 * that do not carry it yet (they are popups by definition); the legacy
 * confirm-layer attribute and open MUI modals stay until they do too.
 */
const LAYER_SELECTOR = [
  EXCLUSIVE_LAYER_SELECTOR,
  "[data-ui-confirm-layer]",
  "[data-desktop-exclusive]", // legacy (DesktopArtifactBrowser) until it sets the marker
  ".MuiModal-root:not(.MuiModal-hidden)",
  "[role='dialog']",
  "[role='alertdialog']",
  "[role='menu']",
].join(", ");

/**
 * Own-keys regions known to bind `[`/`]` prefixes before they carried
 * `data-desktop-claims` (Code Review `]c`/`[c`, the artifact browser's file
 * step). Kept so `[g` never shadows them.
 */
const LEGACY_BRACKET_OWNERS = "[data-ui-code-review], [data-artifact-browser]";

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

/**
 * An exclusive layer is open that does not contain `owner`. With
 * `ownsDescendantLayers`, a layer inside `owner` is the router's own popup
 * too (a modal whose root wraps its `Overlay`, a browser whose root wraps its
 * switcher, R3-04) — that router handles those keys itself.
 */
export function exclusiveLayerOpen(owner?: Element | null, ownsDescendantLayers = false): boolean {
  if (typeof document === "undefined") return false;
  const layers = document.querySelectorAll(LAYER_SELECTOR);
  for (const layer of Array.from(layers)) {
    // A closed-but-mounted layer (`hidden`, a hidden MUI modal) owns nothing.
    if (layer.closest("[hidden], .MuiModal-hidden")) continue;
    if (!owner) return true;
    if (layer.contains(owner)) continue;
    if (ownsDescendantLayers && owner.contains(layer)) continue;
    return true;
  }
  return false;
}

/**
 * An exclusive layer is stacked above `owner` (L74/L82): open, not an
 * ancestor of `owner`, and later in document order (a portalled popup, a
 * confirm or menu the modal opened). Unlike `exclusiveLayerOpen`, a layer
 * *beneath* a modal (the BTW overlay, a sentinel) never silences it, so a
 * modal's own `window` router yields only to what is on top of it.
 * `scope: "subtree"` — popups inside `owner` are its own (a confirm's menus),
 * the same idea as `exclusiveLayerOpen(owner, true)`.
 */
export function layerAbove(owner: Element | null | undefined, scope: "self" | "subtree" = "self"): boolean {
  if (typeof document === "undefined" || !owner) return false;
  for (const layer of Array.from(document.querySelectorAll(LAYER_SELECTOR))) {
    if (layer.closest("[hidden], .MuiModal-hidden")) continue;
    if (layer.contains(owner)) continue;
    if (scope === "subtree" && owner.contains(layer)) continue;
    if (owner.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING) return true;
  }
  return false;
}

/**
 * R3-01: one spelling per key in `data-desktop-claims` and every router that
 * compares against it. `KeyboardEvent.key` says `"Escape"`, keycaps and claims
 * say `"Esc"`; both (and `" "` / `"Spacebar"` → `"Space"`, `"Return"` →
 * `"Enter"`) normalise to the keycap spelling. Everything else is returned
 * unchanged, so `"["`, `"]"` and letters stay case-sensitive.
 */
export function canonicalKeyName(key: string): string {
  switch (key.toLowerCase()) {
    case "esc":
    case "escape":
      return "Esc";
    case " ":
    case "space":
    case "spacebar":
      return "Space";
    case "enter":
    case "return":
      return "Enter";
    default:
      return key;
  }
}

/** The `data-desktop-claims` value for `keys`, in the canonical spelling (R3-01). */
export function desktopClaims(...keys: ReadonlyArray<string | false | null | undefined>): string | undefined {
  const out = keys.filter((k): k is string => typeof k === "string" && k.length > 0).map(canonicalKeyName);
  return out.length > 0 ? Array.from(new Set(out)).join(" ") : undefined;
}

/**
 * The focused own-keys region (or an ancestor up to it) declares that it binds
 * `key` itself (`data-desktop-claims`, space-separated; `[`/`]` also match the
 * legacy bracket owners). Lets app-level keys pass through every other region.
 */
export function regionClaimsKey(target: EventTarget | null, key: string): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  const wanted = canonicalKeyName(key);
  if ((wanted === "[" || wanted === "]") && target.closest(LEGACY_BRACKET_OWNERS)) return true;
  for (let el: Element | null = target.closest("[data-desktop-claims]"); el; ) {
    const claims = (el.getAttribute("data-desktop-claims") ?? "").split(/\s+/).map(canonicalKeyName);
    if (claims.includes(wanted)) return true;
    el = el.parentElement?.closest("[data-desktop-claims]") ?? null;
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

/**
 * A browser / OS chord (`⌘R` reload, `⌘W` close, `⌘C` copy, `⌘[` back, `⌘1`
 * tab, `⌘+` zoom, `⌘,` browser Settings, `⌃⇥` next tab, `⌥⌘I` DevTools,
 * `⇧Esc` Task Manager, …) that every router — and every exclusive layer —
 * must let through without `preventDefault()` / `stopPropagation()`
 * (chromeShortcutPolicy / macShortcutPolicy, R2-08, R3-06). This is the one
 * shared test: overlays import it instead of keeping a local copy.
 * `⌘↵` and `⌘.` are not browser chords: confirms own them (L65).
 */
export function isBrowserChord(event: KeyboardEvent): boolean {
  // Layout-independent letter (⌥⌘I reports "ˆ" on macOS).
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase();
  const key = letter ?? event.key.toLowerCase();
  const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
  // ⇧Esc: Chrome Task Manager.
  if (plain && event.shiftKey && key === "escape") return true;
  // ⌃⇥ / ⌃⇧⇥: next / previous tab (every platform).
  if (key === "tab" && event.ctrlKey && !event.metaKey && !event.altKey) return true;
  // ⌥⌘I / ⌥⌘J / ⌥⌘U / ⌥⌘← → (macOS DevTools, console, source, tabs).
  if (event.altKey && event.metaKey && !event.ctrlKey) {
    return ["i", "j", "u", "arrowleft", "arrowright"].includes(key);
  }
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return false;
  // ⌘⇧T reopen tab, ⌘⇧W close window, ⌘⇧R hard reload, ⌘⇧N private window,
  // ⌘⇧[ / ⌘⇧] previous / next tab, ⌘⇧J/I/C DevTools, ⌘⇧B bookmarks bar,
  // ⌘⇧O bookmark manager, ⌘⇧Delete clear data.
  if (event.shiftKey) {
    return ["t", "w", "r", "n", "[", "]", "{", "}", "j", "i", "c", "b", "o", "delete"].includes(key);
  }
  if (/^[0-9]$/.test(key) || key === "=" || key === "+" || key === "-") return true;
  return ["c", "v", "x", "a", "z", "r", "w", "q", "t", "n", "l", "h", "m", "f", "p", "e", "o", "g", ",", "[", "]"].includes(key);
}

export function imeOwnsKey(event: KeyboardEvent): boolean {
  return desktopKeyIntent(event).owner === "ime";
}

export interface KeyOwnershipOptions {
  /** The router's own root, when it lives inside a layer or own-keys region. */
  readonly owner?: Element | null | undefined;
  /** Layers inside `owner` are the router's own popups (see `exclusiveLayerOpen`). */
  readonly ownsDescendantLayers?: boolean | undefined;
  /** Also yield modified chords to a focused text field (default: only bare keys). */
  readonly yieldChordsInText?: boolean | undefined;
  /** Ignore `[data-desktop-keys="own"]` regions (the caller handles them). */
  readonly ignoreOwnRegions?: boolean | undefined;
  /**
   * The key is app-level (Peek `Esc`, `[g`/`]g`): own-keys regions do not
   * hold it unless they claim it (`regionClaimsKey`). Text fields still do.
   */
  readonly appLevelKey?: string | undefined;
}

/** True when this keydown belongs to someone other than the calling router. */
export function isKeyOwnedElsewhere(event: KeyboardEvent, options: KeyOwnershipOptions = {}): boolean {
  if (event.isComposing || imeOwnsKey(event)) return true;
  if (exclusiveLayerOpen(options.owner, options.ownsDescendantLayers)) return true;
  const bare = isBareKey(event);
  if (isEditableTarget(event.target) && (bare || options.yieldChordsInText)) return true;
  if (options.ignoreOwnRegions || !bare || !inOwnKeysRegion(event.target, options.owner)) return false;
  if (options.appLevelKey !== undefined) return regionClaimsKey(event.target, options.appLevelKey);
  return true;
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
 * R2-02: a surface that consumed the leader's continuation itself (Plan's
 * local leader, the artifact browser) disarms the hub's leader with this
 * event — never a synthetic `window` `Escape`, which other routers would see
 * as a real key (Peek, toasts). The hub closes the leader and its group;
 * `<html data-desktop-leader>` flips to `idle` synchronously.
 */
export const LEADER_DISARM_EVENT = "cockpit:leader-disarm";

export function dispatchLeaderDisarm(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(LEADER_DISARM_EVENT));
}

/**
 * R3-08: the sidebar's leader continuations, dispatched by the hub (the one
 * leader dispatcher) instead of a second capture-phase leader in the sidebar
 * flows. FOCUS.md "Leader": `␣␣` switch session (letter labels), `␣O` Recent,
 * `␣⇥` previous session, `␣B` tabs group, `␣R` rename, `␣[`/`␣]` previous /
 * next tab, `␣1…␣9`/`␣0` nth tab, `␣SM` move, `␣SN` new folder, `␣SZ` fold
 * all. The event is cancelable: the sidebar calls `preventDefault()` when it
 * ran the chord, so the hub can fall back (or no-op) when it did not.
 */
export const SIDEBAR_LEADER_EVENT = "cockpit:sidebar-leader";
export type SidebarLeaderChord =
  | { readonly kind: "jump" | "recent" | "previous" | "tabs-group" | "rename" | "move" | "new-folder" | "fold-all" }
  | { readonly kind: "step-tab"; readonly dir: -1 | 1 }
  | { readonly kind: "nth-tab"; readonly index: number };

/** Returns true when the sidebar flows ran `chord`. */
export function dispatchSidebarLeader(chord: SidebarLeaderChord): boolean {
  const event = new CustomEvent<SidebarLeaderChord>(SIDEBAR_LEADER_EVENT, { detail: chord, cancelable: true });
  return !window.dispatchEvent(event);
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
