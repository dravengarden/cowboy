import { desktopKeyIntent } from "./keyIntent";

/** Keep Desktop commands layout-independent without stealing native text input.
 *  Active composition and its post-commit hold own every stroke, including
 *  modified chords. Outside composition, only unmodified IME markers in
 *  editable fields belong to the input method. */
export function desktopImeOwnsKey(event: KeyboardEvent): boolean {
  return desktopKeyIntent(event).owner === "ime";
}

/** The key a component-local shortcut handler reads: `null` while an IME owns
 *  it, otherwise the physical identity (`j`, `G`, `Enter`, `ArrowDown`, ` `).
 *  The caller must still respect text ownership and its shortcut scope. */
export function shortcutKey(event: KeyboardEvent): string | null {
  const intent = desktopKeyIntent(event);
  return intent.owner === "ime" ? null : intent.key;
}
