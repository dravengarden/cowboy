// Layer 2: `#input=<child>:<request>` focus for the parent transcript. A push
// notification for an executor's owner input opens the parent with this
// fragment (web/public/sw.js). Once the row it names is rendered, scroll to
// it, highlight it briefly, then remove only the `input=` parameter from the
// address so a reload or Back does not repeat it; `#task=` is untouched.

import { type RefObject, useEffect, useState } from "react";
import { getActiveSessionId } from "../controlPlane";
import { type DelegatedInput, matchesInputTarget } from "./delegatedInputsModel";
import { addressWithoutInputFocus, type InputFocusTarget, inputFocusTarget } from "./inputFocusFragment";

/** How long a focused row stays highlighted. */
export const INPUT_FOCUS_HIGHLIGHT_MS = 2_400;
/** How long the shown parent waits for the named row before letting the
 *  fragment go: the watch list loads after the transcript, and the request
 *  may already have been answered elsewhere. */
export const INPUT_FOCUS_WAIT_MS = 15_000;

function readTarget(): InputFocusTarget | null {
  return inputFocusTarget(globalThis.location?.hash ?? "");
}

function sameTarget(a: InputFocusTarget | null, b: InputFocusTarget | null): boolean {
  return a?.child === b?.child && a?.request === b?.request;
}

/** Drop `input=` from the address without a navigation or history entry. */
export function clearInputFocusFragment(): void {
  const location = globalThis.location;
  const next = location ? addressWithoutInputFocus(location) : null;
  if (next !== null) globalThis.history?.replaceState(globalThis.history.state, "", next);
}

function revealRow(container: HTMLElement | null, key: string): void {
  const row = [...(container?.querySelectorAll<HTMLElement>("[data-delegated-input]") ?? [])]
    .find((element) => element.dataset.delegatedInput === key);
  const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  row?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
}

/** The key of the row to highlight now, or null. */
export function useInputFocusFragment(
  sessionId: string,
  inputs: readonly DelegatedInput[],
  container: RefObject<HTMLElement | null>,
): string | null {
  const [target, setTarget] = useState(readTarget);
  const [focused, setFocused] = useState<string | null>(null);
  useEffect(() => {
    const read = (): void => setTarget(readTarget());
    globalThis.addEventListener("hashchange", read);
    return () => globalThis.removeEventListener("hashchange", read);
  }, []);
  const matchKey = target === null
    ? null
    : (inputs.find((entry) => matchesInputTarget(entry, target))?.key ?? null);
  useEffect(() => {
    if (target === null) return undefined;
    // Another surface (or a newer notification) may have changed the address.
    const current = readTarget();
    if (!sameTarget(current, target)) {
      setTarget(current);
      return undefined;
    }
    if (matchKey !== null) {
      setFocused(matchKey);
      setTarget(null);
      clearInputFocusFragment();
      return undefined;
    }
    if (getActiveSessionId() !== sessionId) return undefined;
    const timer = globalThis.setTimeout(() => {
      setTarget(null);
      clearInputFocusFragment();
    }, INPUT_FOCUS_WAIT_MS);
    return () => globalThis.clearTimeout(timer);
  }, [matchKey, sessionId, target]);
  useEffect(() => {
    if (focused === null) return undefined;
    const frame = globalThis.requestAnimationFrame(() => revealRow(container.current, focused));
    const timer = globalThis.setTimeout(() => setFocused(null), INPUT_FOCUS_HIGHLIGHT_MS);
    return () => {
      globalThis.cancelAnimationFrame(frame);
      globalThis.clearTimeout(timer);
    };
  }, [container, focused]);
  return focused;
}
