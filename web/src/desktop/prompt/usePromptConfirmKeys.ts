import { useLayoutEffect, useRef } from "react";
import { isMac } from "../../platform";
import { exclusiveLayers, isBrowserChord } from "../commands/desktopKeyOwnership";
import { shortcutKey } from "../commands/imeShortcut";
import { matchesShortcut, parseShortcut } from "../commands/shortcut";

export interface RepeatConfirm {
  label: string;
  shortcut?: string;
  sequence?: readonly [string, string];
}
export const REPEAT_STOP = { label: "⌘.", shortcut: "Mod+." };
export const REPEAT_COMPACT = { label: "⌘⇧.", shortcut: "Mod+Shift+." };
export const REPEAT_CLEAR = { label: "⌘⇧L", shortcut: "Mod+Shift+L" };
export const REPEAT_REMOVE = { label: "X", shortcut: "X" };
export const REPEAT_DISCARD = { label: "ZQ", sequence: ["Z", "Q"] as const };

const isStroke = (event: KeyboardEvent, stroke: string): boolean =>
  matchesShortcut(parseShortcut(stroke), event, isMac, true);

/** Pure transition, including the opening chord's fresh repeat. Held keys
 * and a lone Q cannot accept the destructive action. */
export function confirmKey(
  event: KeyboardEvent,
  repeat: RepeatConfirm | undefined,
  prefix: string | null,
  alternativeShortcut = "Shift+Enter",
) {
  const key = shortcutKey(event);
  if (key === null || event.repeat) return { prefix: null, action: null } as const;
  if (["Control", "Meta", "Shift", "Alt"].includes(key)) return { prefix, action: null } as const;
  if (isStroke(event, "Escape")) return { prefix: null, action: "cancel" } as const;
  if (isStroke(event, "Mod+Enter") || (repeat?.shortcut && isStroke(event, repeat.shortcut)))
    return { prefix: null, action: "confirm" } as const;
  if (isStroke(event, alternativeShortcut)) return { prefix: null, action: "alternative" } as const;
  if (repeat?.sequence && !event.metaKey && !event.ctrlKey && !event.altKey) {
    if (prefix === repeat.sequence[0] && key === repeat.sequence[1])
      return { prefix: null, action: "confirm" } as const;
    if (key === repeat.sequence[0]) return { prefix: key, action: null } as const;
  }
  return { prefix: null, action: null } as const;
}

export function usePromptConfirmKeys(handlers: {
  repeat?: RepeatConfirm | undefined;
  onConfirm: () => void;
  onCancel: () => void;
  alternative?:
    | { run: () => void; shortcut?: string; disabledReason?: string | undefined }
    | undefined;
  /** A form may have native fields whose ordinary keys must pass through. */
  form?: boolean;
}) {
  const latest = useRef(handlers);
  latest.current = handlers;
  const nodeRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    let prefix: string | null = null;
    let prefixAt = 0;
    const keydown = (event: KeyboardEvent): void => {
      const root = nodeRef.current;
      const top = exclusiveLayers().at(-1);
      if (!root || !top || !root.contains(top) || event.defaultPrevented) return;
      if (shortcutKey(event) === null || isBrowserChord(event)) {
        prefix = null;
        return;
      }
      const cur = latest.current;
      const next = confirmKey(
        event,
        cur.repeat,
        Date.now() - prefixAt <= 900 ? prefix : null,
        cur.alternative?.shortcut === "M" ? "M" : "Shift+Enter",
      );
      prefix = next.prefix;
      prefixAt = Date.now();
      const run =
        next.action === "confirm"
          ? cur.onConfirm
          : next.action === "cancel"
            ? cur.onCancel
            : next.action === "alternative"
              ? cur.alternative?.disabledReason
                ? undefined
                : cur.alternative?.run
              : undefined;
      if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) return;
      if (cur.form && !run) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      run?.();
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, []);
  return nodeRef;
}
