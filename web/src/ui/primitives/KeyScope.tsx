import { createContext, type ReactNode, useContext } from "react";

/**
 * Key scope (requirements L70): a region's own keys only work while that
 * region holds focus, so their keycaps render `inactive` whenever it does not.
 * Provided by every `FocusFrame`; read by `Keycap`.
 *
 * Scope is a property of the binding, not of its glyphs: `⇧J`, `⌃D`, `⌘B`,
 * `⌘⇧.` and `⌘↵` in a pane are as region-bound as `j` or `Esc`. Only two
 * kinds of keys are global and never dim:
 *
 * - leader slots (`␣…`), which the leader routes from any focus;
 * - the app-global direct chords declared in `GLOBAL_CHORDS` (FOCUS.md
 *   "Direct chords" and the workspace prefix).
 *
 * Anything else that is global must say so at the call site
 * (`<Keycap scope="global">`, `ChromeAction scope="global"`).
 */
const KeyScopeContext = createContext<{ focused: boolean } | null>(null);

export function KeyScope({
  focused,
  children,
}: {
  focused: boolean;
  children: ReactNode;
}): React.JSX.Element {
  return <KeyScopeContext.Provider value={{ focused }}>{children}</KeyScopeContext.Provider>;
}

export function useKeyScope(): { focused: boolean } | null {
  return useContext(KeyScopeContext);
}

/** Where a binding fires: from any focus, or only while its region has focus. */
export type KeyScopeKind = "global" | "region";

/**
 * App-global direct chords: they run from any focus, so their keycaps never
 * dim. Keep in sync with FOCUS.md ("Direct chords", workspace prefix, jump
 * list): `Mod+K` / `Alt+K` prefix, `Mod+.` stop from anywhere, `Mod+Shift+P`
 * palette, `Mod+/` help, `Ctrl-O` / `Ctrl-I` jump back / forward, and
 * `Mod+Shift+Esc` to release a captured browser.
 */
export const GLOBAL_CHORDS: ReadonlySet<string> = new Set([
  "⌘K",
  "⌥K",
  "⌘.",
  "⌘⇧P",
  "⌘/",
  // Jumplist back / forward (L78/L81; ⌃O is Chrome's Open File).
  "⌃-",
  "⌃⇧-",
  // …and their Windows/Linux form (Chrome zooms on Ctrl+-).
  "⌥-",
  "⌥⇧-",
  "⌘⇧Esc",
]);

/**
 * Global keys work from anywhere; everything else belongs to its region.
 * An explicit `scope` always wins over the glyph-based default.
 */
export function isGlobalKey(keys: string, scope?: KeyScopeKind): boolean {
  if (scope !== undefined) return scope === "global";
  const k = keys.trim();
  if (k.startsWith("␣")) return true;
  return GLOBAL_CHORDS.has(k.toUpperCase().replace("ESC", "Esc"));
}

/**
 * The one marker every popup / overlay primitive sets on its root while open
 * (`ModalLayer`, `Overlay` dialogs, `ChoiceMenu` popups, `TabStrip` menus): the
 * layer owns the keyboard, so page-level key handlers must stand down for any
 * key whose target is outside it (L72/L74, FOCUS.md "nothing leaking behind
 * modals/popovers"). App key routing keys on this selector, never on a list
 * of component names.
 */
export const EXCLUSIVE_LAYER_ATTRIBUTE = "data-ui-exclusive-layer";
export const EXCLUSIVE_LAYER_SELECTOR = `[${EXCLUSIVE_LAYER_ATTRIBUTE}]`;
