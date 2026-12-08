import { useEffect, useRef } from "react";
import { shortcutKey } from "../commands/imeShortcut";
import { modalHandlerShouldSkip } from "../commands/modalGuard";

export function useResilienceModalKeys(
  confirm: () => void,
  retry: (() => void) | undefined,
  enabled: boolean,
) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (
        !enabled ||
        !ref.current ||
        event.defaultPrevented ||
        event.repeat ||
        modalHandlerShouldSkip(event, ref.current)
      )
        return;
      const key = shortcutKey(event);
      if (key === null) return;
      const action =
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        key === "Enter"
          ? confirm
          : !event.metaKey && !event.ctrlKey && !event.altKey && key.toLowerCase() === "r"
            ? retry
            : undefined;
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        action();
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [confirm, retry, enabled]);
  return ref;
}
