import { createContext, type ReactNode, useContext } from "react";

const NATIVE_TEXT_SERVICE_KEYS = new Set([
  "AllCandidates",
  "Alphanumeric",
  "CodeInput",
  "Compose",
  "Convert",
  "Dead",
  "Eisu",
  "FinalMode",
  "GroupFirst",
  "GroupLast",
  "GroupNext",
  "GroupPrevious",
  "Hankaku",
  "HangulMode",
  "HanjaMode",
  "Hiragana",
  "HiraganaKatakana",
  "JunjaMode",
  "KanaMode",
  "KanjiMode",
  "Katakana",
  "ModeChange",
  "NextCandidate",
  "NonConvert",
  "PreviousCandidate",
  "Process",
  "Romaji",
  "SingleCandidate",
  "Unidentified",
  "Zenkaku",
  "ZenkakuHankaku",
]);

// Some WebKit IMEs clear `isComposing` before dispatching the keydown that
// accepts a candidate. They retain either the legacy 229 keyCode or a native
// text-service key such as `Process`, so all three signals belong to the IME.
function isImeKeyEvent(event: Pick<KeyboardEvent, "isComposing" | "key" | "keyCode">): boolean {
  return event.isComposing || event.keyCode === 229 || NATIVE_TEXT_SERVICE_KEYS.has(event.key);
}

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

/**
 * Whether the modal layer around this point is the topmost one (L74, FOCUS.md
 * "Only the topmost modal is a focused region"). Set by `ModalLayer`; `true`
 * outside any modal. Unlike `KeyScope` it cannot be re-opened from inside: a
 * region that marks itself focused (`<KeyScope focused>`) inside a covered
 * modal still reads unfocused, and even global keycaps there dim — so a modal
 * opened from another component tree (a sibling `ModalLayer`) silences
 * everything underneath without the covered modal knowing about it.
 */
const KeyLayerLiveContext = createContext<boolean>(true);

export function KeyLayerGate({
  live,
  children,
}: {
  live: boolean;
  children: ReactNode;
}): React.JSX.Element {
  // A gate inside a covered layer stays shut.
  const outer = useContext(KeyLayerLiveContext);
  return (
    <KeyLayerLiveContext.Provider value={outer && live}>{children}</KeyLayerLiveContext.Provider>
  );
}

/** False inside a modal layer that another modal covers. */
export function useKeyLayerLive(): boolean {
  return useContext(KeyLayerLiveContext);
}

export function KeyScope({
  focused,
  children,
}: {
  focused: boolean;
  children: ReactNode;
}): React.JSX.Element {
  return <KeyScopeContext.Provider value={{ focused }}>{children}</KeyScopeContext.Provider>;
}

/**
 * The focus of the nearest region; `null` outside any. Inside a covered modal
 * layer every region reads unfocused, whatever its own `KeyScope` says.
 */
export function useKeyScope(): { focused: boolean } | null {
  const scope = useContext(KeyScopeContext);
  const live = useContext(KeyLayerLiveContext);
  if (live) return scope;
  return UNFOCUSED;
}

const UNFOCUSED = { focused: false } as const;

/**
 * A plain `Esc` press a layer or field may consume (L72/L82): no modifier (so
 * the app-global `⌘⇧Esc` and OS chords pass through), not an auto-repeat (a
 * held `Esc` never closes a stack of modals), and not an IME candidate key.
 */
export function isBareEscape(
  event: Pick<
    KeyboardEvent,
    "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "repeat" | "isComposing" | "keyCode"
  >,
): boolean {
  return (
    event.key === "Escape" &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.repeat &&
    !isImeKeyEvent(event)
  );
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
