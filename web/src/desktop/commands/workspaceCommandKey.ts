/**
 * Physical-key identity for Desktop workspace Vim commands.
 *
 * macOS input sources can report `Process`, marked text, or a translated
 * character through `event.key`. Workspace navigation is positional Vim input,
 * not text, so use the physical letter key while retaining Shift for `G`.
 */
export function workspaceCommandKey(event: {
  code: string;
  key: string;
  shiftKey: boolean;
}): string {
  const match = /^Key([A-Z])$/.exec(event.code);
  if (match?.[1]) {
    const key = match[1].toLowerCase();
    return event.shiftKey ? key.toUpperCase() : key;
  }
  // Numbered choices (`␣1`) are positional too: a CJK source may report a
  // full-width digit, and Shift keeps its own character.
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
  if (digit !== undefined && !event.shiftKey) return digit;
  if (event.code === "Minus") return event.shiftKey ? "_" : "-";
  if (event.code === "Equal") return event.shiftKey ? "+" : "=";
  if (event.code === "Comma") return event.shiftKey ? "<" : ",";
  if (event.code === "Period") return event.shiftKey ? ">" : ".";
  if (event.code === "Semicolon") return event.shiftKey ? ":" : ";";
  if (event.code === "Slash") return event.shiftKey ? "?" : "/";
  if (event.code === "Quote") return event.shiftKey ? '"' : "'";
  if (event.code === "Backquote") return event.shiftKey ? "~" : "`";
  const physical = (
    {
      BracketLeft: "[",
      BracketRight: "]",
      Backslash: "\\",
      Enter: "Enter",
      Escape: "Escape",
      Backspace: "Backspace",
      Tab: "Tab",
      Space: " ",
      ArrowUp: "ArrowUp",
      ArrowDown: "ArrowDown",
      ArrowLeft: "ArrowLeft",
      ArrowRight: "ArrowRight",
      Home: "Home",
      End: "End",
      PageUp: "PageUp",
      PageDown: "PageDown",
    } as Readonly<Record<string, string>>
  )[event.code];
  if (physical) return physical;
  if (event.key === "【") return "[";
  if (event.key === "】") return "]";
  return event.key;
}
