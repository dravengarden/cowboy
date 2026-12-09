import type { DesktopCommand } from "./desktopCommandHelpers";
import { desktopCommandInScope } from "./desktopCommandHelpers";
import type { DesktopPane } from "../DesktopWorkspaceController";
import { desktopKeyIntent } from "./keyIntent";

interface PendingSequence {
  region: HTMLElement;
  keys: readonly string[];
  until: number;
}

/** Unlike the product-letter matcher, case is significant. Prefixes belong
 * to one actual focus region, not just its name (several panes can host Docs).
 * Never continue a prefix after focus, composition, a leader or overlay changes. */
export function createScopedVimDispatcher() {
  let pending: PendingSequence | undefined;
  const clear = () => {
    pending = undefined;
  };
  function feed(
    event: KeyboardEvent,
    commands: Iterable<DesktopCommand>,
    pane: DesktopPane,
    focusedRegion: string | null,
    now = performance.now(),
  ): boolean {
    if (focusedRegion !== "cockpit.doc" && focusedRegion !== "cockpit.artifact") {
      clear();
      return false;
    }
    const region =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-desktop-region]")
        : null;
    const intent = desktopKeyIntent(event);
    if (
      !region ||
      region.dataset.desktopRegion !== focusedRegion ||
      region.dataset.desktopFocused !== "true" ||
      intent.owner !== "command" ||
      intent.modified ||
      event.defaultPrevented ||
      (event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable], [role='textbox']"))
    ) {
      clear();
      return false;
    }
    if (event.shiftKey && ["[", "]"].includes(intent.key)) {
      clear();
      return false;
    }
    const scoped = [...commands].filter(
      (c) =>
        c.vimSequence &&
        desktopCommandInScope(c, pane, focusedRegion) &&
        (c.consumeWhenDisabled || c.when?.() !== false),
    );
    const hadPrefix = pending?.region === region && pending.until >= now;
    if (!hadPrefix) clear();
    if (["Shift", "Control", "Alt", "Meta"].includes(intent.key)) return false;
    const keys = [...(pending?.keys ?? []), intent.key];
    const matches = scoped.filter((c) => keys.every((key, i) => c.vimSequence?.[i] === key));
    if (!matches.length) {
      clear();
      // An invalid continuation is not a second, unrelated item verb.
      if (!hadPrefix) return false;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat && (hadPrefix || matches.some((c) => c.vimSequence!.length > 1))) return true;
    const exact = matches.find((c) => c.vimSequence!.length === keys.length);
    clear();
    if (exact) {
      if (exact.when?.() !== false) exact.run();
    } else if (matches.length) {
      pending = { region, keys, until: now + 1000 };
    }
    return true;
  }
  return { feed, clear };
}

/** Modals, pointer changes, and composing/focus transitions must not leave
 * an armed non-leader prefix behind. */
export function installVimSequenceReset(clear: () => void) {
  const events = ["focusin", "pointerdown", "compositionstart", "blur"] as const;
  for (const type of events) globalThis.addEventListener(type, clear, true);
  return () => {
    for (const type of events) globalThis.removeEventListener(type, clear, true);
  };
}
