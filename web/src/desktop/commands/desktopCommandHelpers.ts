import { stagePaneId } from "../desktopFocusResolution";
import type { PaneSlotId } from "../stage/tilingStore";
import type { DesktopPane } from "../DesktopWorkspaceController";
import { vimSinkAwaitsInput } from "../vim/vimSinkInput";
import { desktopKeyIntent } from "./keyIntent";
import { type RegionDirection, regionInDirection } from "./regionNavigation";
import { desktopLeaderGroupKey, desktopLeaderKey } from "./workspaceShortcuts";

export interface DesktopCommand {
  id: string;
  title: string;
  description?: string;
  group: string;
  shortcut?: string;
  /** Ordered strokes for a prefix command. Sequences are not direct shortcuts. */
  sequence?: readonly string[];
  /** Case-sensitive Normal-mode strokes in the declared Vim command regions. */
  vimSequence?: readonly string[];
  contexts?: DesktopPane[];
  regions?: string[];
  /** Global commands skip text editors unless explicitly opted in. */
  allowInEditor?: boolean | ((target: EventTarget | null) => boolean);
  when?: () => boolean;
  disabledReason?: string | (() => string);
  /** A grouped leader command that runs from any focus (Top bar, an open
   *  Draft); others keep their own pane/region scope inside the group. */
  leaderAnywhere?: boolean;
  /** The surface that owns this key when one letter means different things
   *  on different pages (`␣H`: Schedule in a Session, History in a Draft).
   *  Commands of different surfaces never overlap; only one is mounted. */
  surface?: "session" | "document";
  /** which-key lists the current item's own actions first, under "Here". */
  contextual?: boolean;
  /** A compatibility fallback between disjoint command surfaces. Tab digits
   *  are never approval answers. */
  fallback?: boolean;
  /** Reserve a shortcut even while its target is temporarily unavailable. */
  consumeWhenDisabled?: boolean;
  run: () => void;
}

export interface PendingJumpChord {
  region: string;
}

/** A which-key group opens only when one of its commands can run now;
 *  otherwise its key keeps its root meaning (`␣D` focuses Drafts unless a
 *  Draft document is open). `leaderAnywhere` commands (Top bar, the open
 *  Draft) run from any focus; the rest (Markup in an editor, Interface in
 *  Prompt) keep their usual scope. */
export function desktopLeaderGroupCommands(
  commands: Iterable<DesktopCommand>,
  group: string,
  focusedPane: DesktopPane,
  focusedRegion: string | null,
): DesktopCommand[] {
  return [...commands].filter((command) => {
    const path = desktopLeaderGroupKey(command);
    return (
      path?.group === group &&
      (!command.contexts || command.contexts.includes(focusedPane)) &&
      (command.leaderAnywhere === true ||
        desktopCommandInScope(command, focusedPane, focusedRegion))
    );
  });
}

export function desktopLeaderGroupAvailable(
  commands: Iterable<DesktopCommand>,
  group: string,
  focusedPane: DesktopPane,
  focusedRegion: string | null,
): boolean {
  for (const command of commands) {
    const path = desktopLeaderGroupKey(command);
    if (!path || !path.group.startsWith(group) || command.when?.() === false) continue;
    if (desktopLeaderGroupCommands([command], path.group, focusedPane, focusedRegion).length > 0)
      return true;
  }
  return false;
}

/** A page's own root command (`␣R` Title on a Draft) takes its key over a
 *  group of the same letter, if one exists on another page. */
export function desktopSurfaceCommandOwnsKey(
  commands: Iterable<DesktopCommand>,
  key: string,
): boolean {
  for (const command of commands) {
    if (command.surface && desktopLeaderKey(command) === key && command.when?.() !== false) {
      return true;
    }
  }
  return false;
}

/**
 * Run a leader continuation's effect after its key has fully landed.
 */
export function afterLeaderKey(event: KeyboardEvent, run: () => void): void {
  if (event.keyCode !== 229 && event.key !== "Process") {
    run();
    return;
  }
  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    globalThis.removeEventListener("keyup", onKeyUp, true);
    globalThis.clearTimeout(timer);
    run();
  };
  const onKeyUp = (up: KeyboardEvent): void => {
    if (up.code === event.code) finish();
  };
  globalThis.addEventListener("keyup", onKeyUp, true);
  const timer = globalThis.setTimeout(finish, 250);
}

export function regionMotionAllowed(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : null;
  if (element?.matches("[data-vim-command-sink]")) {
    return !vimSinkAwaitsInput(element);
  }
  return true;
}

export function visibleRegions(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-desktop-region]")].filter((element) => {
    const rect = element.getBoundingClientRect();
    return (
      rect.width > 0 && rect.height > 0 && element.closest("[aria-hidden='true'], [inert]") === null
    );
  });
}

/** The region nearest the current one in a direction, by on-screen geometry. */
export interface DesktopRegionTarget {
  readonly region: string;
  readonly paneId?: PaneSlotId;
}

function focusTarget(element: HTMLElement | undefined | null): DesktopRegionTarget | null {
  const region = element?.dataset.desktopRegion;
  if (!region) return null;
  const paneId = stagePaneId(element!);
  return { region, ...(paneId === undefined ? {} : { paneId }) };
}

export function desktopRegionTargetInDirection(
  focusedRegion: string | null,
  direction: RegionDirection,
): DesktopRegionTarget | null {
  const regions = visibleRegions();
  const active = document.activeElement;
  const current =
    (active instanceof Element ? active.closest<HTMLElement>("[data-desktop-region]") : null) ??
    regions.find((element) => element.dataset.desktopFocused === "true") ??
    regions.find((element) => element.dataset.desktopRegion === focusedRegion) ??
    null;
  if (!current) {
    return focusTarget(
      regions.find((element) => element.dataset.desktopRegion === "prompt.composer") ?? regions[0],
    );
  }
  const candidates = regions.filter(
    (element) => element !== current && !element.contains(current) && !current.contains(element),
  );
  const index = regionInDirection(
    current.getBoundingClientRect(),
    candidates.map((element) => element.getBoundingClientRect()),
    direction,
  );
  return index === null ? null : focusTarget(candidates[index]);
}

export function desktopRegionInDirection(
  focusedRegion: string | null,
  direction: RegionDirection,
): string | null {
  return desktopRegionTargetInDirection(focusedRegion, direction)?.region ?? null;
}

/** The scope test shared by dispatch, which-key and live keycaps. */
export function desktopCommandInScope(
  command: DesktopCommand,
  focusedPane: DesktopPane,
  focusedRegion: string | null,
): boolean {
  return (
    (!command.contexts || command.contexts.includes(focusedPane)) &&
    (!command.regions || (!!focusedRegion && command.regions.includes(focusedRegion)))
  );
}

export const SESSIONS_ROW_EVENTS: Readonly<Record<string, string>> = {
  h: "cowboy:desktop-tree-left",
  s: "cowboy:desktop-session-settings",
  m: "cowboy:desktop-session-move",
  n: "cowboy:desktop-folder-new",
  i: "cowboy:desktop-rename",
};

export function visibleRegionItems(region: HTMLElement | null): HTMLElement[] {
  if (!region) return [];
  const horizontal = region.dataset.desktopAxis === "horizontal";
  const items = [...region.querySelectorAll<HTMLElement>("[data-desktop-item]")];
  const sidebar =
    region.dataset.desktopRegion === "sessions.list" ||
    region.dataset.desktopRegion === "sessions.rail";
  // Sidebar rows are in DOM order except during a sortable drag. Avoid
  // forcing layout of content-visibility:auto rows outside the viewport.
  if (
    sidebar &&
    !horizontal &&
    region.dataset.desktopReordering !== "true" &&
    !region.querySelector("[data-dragging='true'], [data-drag-pending='true']")
  ) {
    if (region.offsetParent === null) return [];
    return items.filter((element) => {
      if (element.closest("[hidden], [inert], [aria-hidden='true']")) return false;
      for (
        let node: HTMLElement | null = element;
        node && node !== region;
        node = node.parentElement
      ) {
        if (node.style.display === "none" || node.style.visibility === "hidden") return false;
      }
      return true;
    });
  }
  return items
    .filter((element) => element.offsetParent !== null)
    .map((element) => ({ element, rect: element.getBoundingClientRect() }))
    .sort(({ rect: a }, { rect: b }) =>
      horizontal ? a.left - b.left || a.top - b.top : a.top - b.top || a.left - b.left,
    )
    .map(({ element }) => element);
}

export function conversationWidgets(
  region: HTMLElement | null,
  includeActions = false,
): HTMLElement[] {
  const selector = includeActions
    ? "[data-desktop-widget-toggle], [data-desktop-transcript-stop], a[href], button, input:not([type='hidden']), select, textarea, summary, [contenteditable='true'], [tabindex]:not([tabindex='-1'])"
    : "[data-desktop-widget-toggle]";
  return [...(region?.querySelectorAll<HTMLElement>(selector) ?? [])]
    .filter((element) => {
      if (element.offsetParent === null || element.matches(":disabled, [aria-disabled='true']")) {
        return false;
      }
      if (element.hasAttribute("data-desktop-transcript-scroller")) return false;
      const marked = element.matches(
        "[data-desktop-widget-toggle], [data-desktop-transcript-stop]",
      );
      if (!marked && element.tabIndex < 0) return false;
      return !element.closest("[aria-hidden='true'], [inert]");
    })
    .map((element) => ({ element, rect: element.getBoundingClientRect() }))
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)
    .map(({ element }) => element);
}

export function nearestConversationWidget(
  region: HTMLElement,
  widgets: HTMLElement[],
  preferMarked = false,
): HTMLElement | null {
  if (widgets.length === 0) return null;
  const scroller = region.querySelector<HTMLElement>("[data-desktop-transcript-scroller]");
  const bounds = scroller?.getBoundingClientRect() ?? region.getBoundingClientRect();
  const pool = preferMarked
    ? widgets.filter((el) => {
        if (!el.matches("[data-desktop-widget-toggle], [data-desktop-transcript-stop]")) {
          return false;
        }
        const r = el.getBoundingClientRect();
        return r.bottom > bounds.top && r.top < bounds.bottom;
      })
    : [];
  const candidates = pool.length > 0 ? pool : widgets;
  const center = bounds.top + bounds.height / 2;
  return candidates.reduce((nearest, candidate) => {
    const candidateRect = candidate.getBoundingClientRect();
    const nearestRect = nearest.getBoundingClientRect();
    const candidateDistance = Math.abs(candidateRect.top + candidateRect.height / 2 - center);
    const nearestDistance = Math.abs(nearestRect.top + nearestRect.height / 2 - center);
    return candidateDistance < nearestDistance ? candidate : nearest;
  });
}

export function interceptImeEscape(
  event: KeyboardEvent,
  armed: boolean,
  clearLeader: () => void,
  clearJump: () => void,
): boolean {
  if (event.key !== "Escape" || desktopKeyIntent(event).owner !== "ime") return false;
  if (!event.isComposing) event.stopPropagation();
  if (armed) clearLeader();
  clearJump();
  return true;
}

export function isModifierKey(key: string): boolean {
  return ["Alt", "AltGraph", "CapsLock", "Control", "Fn", "FnLock", "Meta", "Shift"].includes(key);
}
