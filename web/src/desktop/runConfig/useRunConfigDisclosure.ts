import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { SessionSettingsFocus } from "../../sessionSettingsOpen";
import { focusModalStop, modalStops } from "../commands/modalNavigation";

const CONTEXT_PANE = "[data-config-pane='context']";

export function useRunConfigDisclosure(
  initialFocus: SessionSettingsFocus,
  panelRef: RefObject<HTMLDivElement | null>,
) {
  const [cacheOpen, setCacheOpen] = useState(initialFocus === "cache");
  const frame = useRef(0);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const disclosureRef = useRef<(() => void) | null>(null);
  const reveal = useCallback(
    (selector: string): void => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        const pane = panelRef.current?.querySelector<HTMLElement>(CONTEXT_PANE);
        const target = pane?.querySelector<HTMLElement>(selector);
        if (!target) {
          pane?.focus();
          return;
        }
        const stop = modalStops(target)[0];
        if (stop) focusModalStop(stop);
        else {
          target.tabIndex = -1;
          target.focus({ preventScroll: true });
        }
        target.scrollIntoView({ block: "nearest" });
      });
    },
    [panelRef],
  );
  useEffect(() => {
    if (initialFocus === "cache") {
      setCacheOpen(true);
      reveal("[data-prompt-cache-card]");
    }
  }, [initialFocus, reveal]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const toggleCache = (): void => {
    setCacheOpen(!cacheOpen);
    if (!cacheOpen) reveal("[data-prompt-cache-card]");
  };
  const openReplace = (): void => {
    disclosureRef.current?.();
    if (!replaceOpen) reveal("[data-new-session-editor]");
    else reveal("[data-context-picker-inline]");
  };
  return { cacheOpen, toggleCache, openReplace, replaceOpen, setReplaceOpen, disclosureRef };
}
