import { useCallback, useEffect, useRef, useState } from "react";
import type { LeaderSpotlightState } from "../../ui/primitives/LeaderSpotlight";
import type { DesktopLeaderLayer } from "./leaderContext";
import { desktopLeaderLabel } from "./workspaceShortcuts";

const REST: LeaderSpotlightState = { armed: false, typed: "", hit: null };
const HIT_MS = 240;

export function spotlightPrefix(layer: DesktopLeaderLayer): string {
  if (layer === "sessions") return "␣";
  return layer.startsWith("group:") ? layer.slice(6).toUpperCase() : "";
}

/** Unlike the prototype mirror, the live dispatcher reports what it
 * actually accepted. No additional keydown listener, no flash for a blocked
 * or unknown command, no stale prefix on Backspace/pointer/IME cancellation. */
export function useLeaderSpotlightState() {
  const [state, setState] = useState<LeaderSpotlightState>(REST);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetTimer = useCallback(() => {
    if (timer.current !== null) globalThis.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => resetTimer, [resetTimer]);
  const arm = useCallback(
    (layer: DesktopLeaderLayer) => {
      resetTimer();
      if (layer === "modal" || layer === "move") setState(REST);
      else setState({ armed: true, typed: spotlightPrefix(layer), hit: null });
    },
    [resetTimer],
  );
  const clear = useCallback(() => {
    resetTimer();
    setState(REST);
  }, [resetTimer]);
  const hit = useCallback(
    (path: string) => {
      resetTimer();
      setState({ armed: false, typed: "", hit: desktopLeaderLabel(path) });
      timer.current = globalThis.setTimeout(() => {
        timer.current = null;
        setState(REST);
      }, HIT_MS);
    },
    [resetTimer],
  );
  return { state, arm, clear, hit };
}
