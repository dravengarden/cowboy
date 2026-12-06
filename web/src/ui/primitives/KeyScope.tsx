import { createContext, type ReactNode, useContext } from "react";

/**
 * Key scope (requirements L70): a region's own keys — bare letters, `/`,
 * `Esc`, `J/K`… — only work while that region holds focus, so their keycaps
 * render `inactive` whenever it does not. Leader slots (`␣…`) and modifier
 * chords (`⌘`, `⌃`, `⌥`, `⇧+…`) are global and stay available. Provided by
 * every `FocusFrame`; read by `Keycap`.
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

/** Global keys work from anywhere; everything else belongs to its region. */
export function isGlobalKey(keys: string): boolean {
  return /^[␣⌘⌃⌥]/.test(keys) || /^⇧./.test(keys);
}
