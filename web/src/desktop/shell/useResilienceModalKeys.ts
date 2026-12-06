import { useEffect, useRef } from "react";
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
      const action =
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key === "Enter"
          ? confirm
          : !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "r"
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
