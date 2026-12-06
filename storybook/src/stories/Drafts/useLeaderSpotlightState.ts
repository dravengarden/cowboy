import { useEffect, useRef, useState, type RefObject } from "react";
import type { LeaderSpotlightState } from "@cowboy/web/ui";
import { exclusiveLayerOpen, imeOwnsKey } from "./desktopKeyOwnership";

const REST: LeaderSpotlightState = { armed: false, typed: "", hit: null };
const HIT_MS = 260;

/**
 * Leader spotlight state (L67) for the cockpit hub, derived without touching
 * the hub's key handler: `leaderOpen` says whether `␣` is armed, a capture
 * listener mirrors the letters typed while it is, and when the leader closes
 * after a key the full slot (`␣TR`) is reported once as the hit.
 *
 * `pendingChordRef` seeds the typed prefix when a click opens a group
 * directly (the status-bar Answer chip opens `␣A`).
 */
export function useLeaderSpotlightState(
  leaderOpen: boolean,
  pendingChordRef: RefObject<string | null>,
): LeaderSpotlightState {
  const [state, setState] = useState<LeaderSpotlightState>(REST);
  const typedRef = useRef("");
  const openRef = useRef(leaderOpen);

  useEffect(() => {
    const wasOpen = openRef.current;
    openRef.current = leaderOpen;
    if (leaderOpen && !wasOpen) {
      typedRef.current = (pendingChordRef.current ?? "").toUpperCase();
      setState({ armed: true, typed: typedRef.current, hit: null });
      return;
    }
    if (!leaderOpen && wasOpen) {
      const typed = typedRef.current;
      typedRef.current = "";
      setState({ armed: false, typed: "", hit: typed ? `␣${typed}` : null });
      if (!typed) return;
      const timer = window.setTimeout(() => setState(REST), HIT_MS);
      return () => window.clearTimeout(timer);
    }
    return;
  }, [leaderOpen, pendingChordRef]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!openRef.current || e.metaKey || e.ctrlKey || e.altKey) return;
      // L82: the shared ownership rule — an IME owns every key, and a key
      // under another exclusive layer never reaches the hub's leader.
      if (e.isComposing || imeOwnsKey(e) || exclusiveLayerOpen()) return;
      // The hub ignores a held key and bare modifiers (K-09); so does the mirror.
      if (e.repeat || e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return;
      if (e.key === "Escape") {
        typedRef.current = "";
        return;
      }
      if (e.key === "Backspace") {
        // R3-15: `Backspace` returns a group to the root layer — re-render the
        // spotlight at the root, not just the mirror.
        typedRef.current = "";
        setState({ armed: true, typed: "", hit: null });
        return;
      }
      // Physical key, so IME and layout don't change the slot (FOCUS.md N5).
      const match = /^(Key([A-Z])|Digit([0-9]))$/.exec(e.code);
      const ch = match?.[2] ?? match?.[3] ?? (e.key.length === 1 && e.key !== " " ? e.key : null);
      if (!ch) return;
      typedRef.current += ch.toUpperCase();
      const typed = typedRef.current;
      // The hub may close the leader on this same key; only show the narrowed
      // group while it is still open on the next frame.
      requestAnimationFrame(() => {
        if (openRef.current) setState({ armed: true, typed, hit: null });
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return state;
}
