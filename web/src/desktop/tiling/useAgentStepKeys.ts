import { useEffect, useRef } from "react";
import {
  exclusiveLayerOpen,
  isKeyOwnedElsewhere,
  physicalKey,
  regionClaimsKey,
} from "../commands/desktopKeyOwnership";
import { useDesktopLeaderOptional } from "../commands/leaderContext";
import type { AgentsGroupController } from "./useAgentsGroupController";

/** Local grammar for the bracket chord in the stage (L53). The hub still
 * owns every leader and direct command. Only claim the pending 'g', and let
 * editor/Review/overlay keymaps keep their own bracket motions. */
export function useAgentStepKeys(agents: AgentsGroupController | null) {
  const root = useRef<HTMLDivElement>(null);
  const prefix = useRef<-1 | 1 | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leader = useDesktopLeaderOptional();
  function reset() {
    prefix.current = null;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    root.current?.setAttribute("data-desktop-claims", "[ ]");
  }
  useEffect(() => {
    if (leader?.armed) reset();
  }, [leader?.armed]);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const onKeyDownCapture = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      !agents ||
      !agents.rows.length ||
      leader?.armed ||
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      exclusiveLayerOpen() ||
      isKeyOwnedElsewhere(event.nativeEvent, {
        owner: root.current,
        appLevelKey: physicalKey(event.nativeEvent),
      })
    ) {
      reset();
      return;
    }
    const key = physicalKey(event.nativeEvent);
    if (prefix.current !== null) {
      const dir = prefix.current;
      reset();
      if (key.toLowerCase() === "g") {
        event.preventDefault();
        event.stopPropagation();
        agents.step(dir);
        return;
      }
    }
    if (
      (key === "[" || key === "]") &&
      !regionClaimsKey(event.target, key, root.current) &&
      !(
        event.target instanceof Element &&
        event.target.closest(".cm-editor, [data-vim-command-sink], [data-cockpit-splitter]")
      )
    ) {
      event.preventDefault();
      event.stopPropagation();
      prefix.current = key === "[" ? -1 : 1;
      root.current?.setAttribute("data-desktop-claims", "[ ] g");
      timer.current = setTimeout(reset, 900);
    }
  };
  return { ref: root, "data-desktop-claims": "[ ]", onKeyDownCapture };
}
