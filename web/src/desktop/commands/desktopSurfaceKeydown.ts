import {
  clearDesktopCount,
  consumeDesktopCount,
  feedDesktopCountDigit,
} from "./desktopCountBuffer";
import type React from "react";
import { isMac } from "../../platform";
import { captureLegacyJumpPosition } from "../stage/legacyJumplistCommands";
import { handleBackgroundDockMotion } from "../reader/backgroundDockKeys";
import type { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { tryHandleTranscriptYank } from "../transcriptYank";
import {
  conversationWidgets,
  type DesktopCommand,
  desktopCommandInScope,
  isModifierKey,
  nearestConversationWidget,
  SESSIONS_ROW_EVENTS,
} from "./desktopCommandHelpers";
import {
  handlePendingListKey,
  isPendingModEnter,
  listPageTarget,
  listScroller,
  listScrollFor,
  listViewKey,
} from "./listNavigation";
import { focusAdjacentOutsideRegion, isInteractiveControl } from "./modalGuard";
import { isTextEditingTarget, matchesShortcut, parseShortcut } from "./shortcut";
import { workspaceCommandKey } from "./workspaceCommandKey";
import { vimSinkAwaitsInput } from "../vim/vimSinkInput";
import { getTopDesktopFocusLayer } from "../desktopLayerFocusStore";
import { inOwnKeysRegion, isEditableTarget, regionClaimsKey } from "./desktopKeyOwnership";
import { shortcutKey } from "./imeShortcut";
import type { createSpatialGChord } from "./spatialHintJump";
import { applySessionChildFold, sessionChildFoldAction } from "../../sessions/sessionChildFoldKeys";
import { closeFocusedSidebarPeek } from "../../sessions/useSidebarPeekCommands";

// This preflight is installed alongside the hub module, not by a late lazy
// child. It has no behavior until a Desktop hint host binds it. Active hint
// keys and gs must win even when the hub mounted before the lazy cockpit.
interface SpatialHintKeyCapture {
  keydown: (event: KeyboardEvent) => void;
  keyup: (event: KeyboardEvent) => void;
}
let spatialHintCapture: SpatialHintKeyCapture | null = null;

export function bindSpatialHintKeyCapture(capture: SpatialHintKeyCapture): () => void {
  spatialHintCapture = capture;
  return () => {
    if (spatialHintCapture === capture) spatialHintCapture = null;
  };
}

if (typeof window !== "undefined") {
  window.addEventListener("keydown", (event) => spatialHintCapture?.keydown(event), true);
  window.addEventListener("keyup", (event) => spatialHintCapture?.keyup(event), true);
}

type ItemChord = SurfaceKeydownContext["itemChord"];
// The original gg timers stay with their existing list/reader owner. The
// spatial mode can supersede a pending g without leaving a stale gg behind.
let pendingSurfaceG: { owner: ItemChord; timer: number; target: EventTarget | null } | null = null;

export function clearSpatialSurfaceG(): void {
  const pending = pendingSurfaceG;
  pendingSurfaceG = null;
  if (pending && pending.owner.current === pending.timer) {
    globalThis.clearTimeout(pending.timer);
    pending.owner.current = null;
  }
}

function armSurfaceG(owner: ItemChord, target: EventTarget | null): void {
  clearSpatialSurfaceG();
  const timer = globalThis.setTimeout(() => {
    if (owner.current === timer) owner.current = null;
    if (pendingSurfaceG?.timer === timer) pendingSurfaceG = null;
  }, 900);
  owner.current = timer;
  pendingSurfaceG = { owner, timer, target };
}

function clearItemChord(owner: ItemChord): void {
  if (owner.current !== null) globalThis.clearTimeout(owner.current);
  if (pendingSurfaceG?.owner === owner) pendingSurfaceG = null;
  owner.current = null;
}

/** Observe gs before the hub consumes list/reader motions. The first g is
 * still delivered to its normal owner, so gg, G, Vim counts and every other
 * continuation retain their meaning. Native editable controls and scoped
 * widgets with their own grammar never donate an input stroke. */
export function observeSpatialHintG(
  event: KeyboardEvent,
  workspace: Pick<ReturnType<typeof useDesktopWorkspace>, "mode" | "selectedSplitter">,
  chord: ReturnType<typeof createSpatialGChord>,
  key = shortcutKey(event),
): boolean {
  if (key !== "g" && !chord.pending()) return false;
  const target = event.target instanceof Element ? event.target : null;
  const sink = !!target?.matches("[data-vim-command-sink]");
  const eligible =
    key !== null &&
    workspace.mode === "normal" &&
    workspace.selectedSplitter === null &&
    !event.defaultPrevented &&
    !getTopDesktopFocusLayer() &&
    !target?.closest("[data-ui-exclusive-layer], [role='dialog'], [role='menu']") &&
    !target?.closest("input, textarea, select, [role='textbox']") &&
    !isEditableTarget(event.target) &&
    !inOwnKeysRegion(event.target) &&
    !regionClaimsKey(event.target, key) &&
    (!sink ||
      (target?.getAttribute("data-vim-mode") === "normal" &&
        target?.closest("[data-desktop-region]")?.getAttribute("data-desktop-focused") ===
          "true")) &&
    !document.querySelector("[data-desktop-hint-layer]");
  return chord.feed({
    key,
    at: event.timeStamp || performance.now(),
    owner: event.target,
    eligible,
    canArm:
      (!pendingSurfaceG || pendingSurfaceG.owner.current !== pendingSurfaceG.timer) &&
      (!sink || !vimSinkAwaitsInput(event.target)),
    repeat: event.repeat,
    modified: event.ctrlKey || event.metaKey || event.altKey || event.shiftKey,
    modifierOnly: key !== null && isModifierKey(key),
  });
}

export interface SurfaceKeydownContext {
  event: KeyboardEvent;
  workspace: ReturnType<typeof useDesktopWorkspace>;
  region: HTMLElement | null;
  items: HTMLElement[];
  scrollNavigation: boolean;
  textEditorOwnsKey: boolean;
  normalCommandSink: boolean;
  itemChord: React.MutableRefObject<number | null>;
  viewChord: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  armPendingJumpChord: (region: string, items: readonly HTMLElement[]) => void;
  commands: Iterable<DesktopCommand>;
}

function handleCountPrefix(event: KeyboardEvent, key: string): boolean {
  if ((key === "Escape" && clearDesktopCount()) || feedDesktopCountDigit(event)) {
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  return false;
}

export function handleConversationReaderKeyDown(ctx: SurfaceKeydownContext): boolean {
  const { event, workspace, region, scrollNavigation, textEditorOwnsKey, itemChord } = ctx;
  if (!scrollNavigation || !region) return false;
  if (workspace.mode === "normal" && !textEditorOwnsKey && handleBackgroundDockMotion(event, region)) {
    clearItemChord(itemChord);
    clearDesktopCount();
    return true;
  }
  const widgets = conversationWidgets(region);
  const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const activeWidget = activeEl?.closest<HTMLElement>("[data-desktop-widget-toggle]") ?? null;
  const activeActionStop = activeEl?.closest<HTMLElement>("[data-desktop-transcript-stop]") ?? null;
  const activeOtherControl =
    activeEl !== null && !activeWidget && !activeActionStop && isInteractiveControl(activeEl);

  if (
    workspace.mode === "normal" &&
    workspaceCommandKey(event) === "Tab" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  ) {
    const stops = conversationWidgets(region, true);
    const activeStop =
      (activeEl && stops.includes(activeEl) ? activeEl : null) ?? activeWidget ?? activeActionStop;
    const current = activeStop ? stops.indexOf(activeStop) : -1;
    const nearest = nearestConversationWidget(region, stops, true);
    const next =
      current >= 0 ? current + (event.shiftKey ? -1 : 1) : nearest ? stops.indexOf(nearest) : -1;
    const stop = next >= 0 && next < stops.length ? stops[next] : undefined;
    if (stop) {
      event.preventDefault();
      event.stopPropagation();
      stop.focus({ preventScroll: true });
      stop.scrollIntoView({ block: "nearest", inline: "nearest" });
      return true;
    }
    if (current >= 0 && focusAdjacentOutsideRegion(region, event.shiftKey ? -1 : 1)) {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
  }

  if (!(workspace.mode === "normal" && !textEditorOwnsKey && !event.metaKey && !event.altKey)) {
    return false;
  }

  let action: string | null = null;
  const key = workspaceCommandKey(event);
  if (itemChord.current === null && handleCountPrefix(event, key)) return true;
  if (itemChord.current !== null && !isModifierKey(key)) {
    if (event.repeat && key === "g") {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    clearItemChord(itemChord);
    if (!event.ctrlKey) {
      event.preventDefault();
      event.stopPropagation();
      if (key !== "g") return true;
      action = "oldest";
    }
  }
  if (action === null) {
    if (
      !event.ctrlKey &&
      !activeActionStop &&
      !activeOtherControl &&
      (key === "h" || key === "l" || key === "Enter")
    ) {
      const widget = activeWidget ?? nearestConversationWidget(region, widgets);
      if (widget) {
        event.preventDefault();
        event.stopPropagation();
        clearDesktopCount();
        const expanded = widget.getAttribute("aria-expanded") === "true";
        const toggle = key === "Enter" || (key === "h" && expanded) || (key === "l" && !expanded);
        if (toggle) widget.click();
        widget.focus({ preventScroll: true });
        widget.scrollIntoView({ block: "nearest", inline: "nearest" });
        return true;
      }
    }
    if (event.ctrlKey) {
      action =
        (
          {
            d: "half-page-down",
            u: "half-page-up",
            f: "page-down",
            b: "page-up",
          } as Record<string, string>
        )[key.toLowerCase()] ?? null;
    } else if (key.toLowerCase() === "f") {
      action = "toggle-following";
    } else if (tryHandleTranscriptYank(event, region, key, activeOtherControl)) {
      return true;
    } else if (!event.shiftKey || key === "G") {
      if (key === "g") {
        event.preventDefault();
        if (!event.repeat) armSurfaceG(itemChord, event.target);
        return true;
      }
      action =
        (
          {
            j: "line-down",
            k: "line-up",
            ArrowDown: "line-down",
            ArrowUp: "line-up",
            G: "latest",
          } as Record<string, string>
        )[key] ?? null;
    }
  }
  if (action) {
    const scroller = region.querySelector<HTMLElement>("[data-desktop-transcript-scroller]");
    if (scroller) {
      event.preventDefault();
      event.stopPropagation();
      const count = consumeDesktopCount();
      const repetitions = /^(line|half-page|page)-/.test(action) ? count : 1;
      for (let i = 0; i < repetitions; i++) {
        scroller.dispatchEvent(
          new CustomEvent("cowboy:desktop-transcript-nav", { detail: { action } }),
        );
      }
      return true;
    }
  }
  return false;
}

/** Sample nearby row heights, not the entire (potentially skipped) list. */
export function estimateListPageSize(items: HTMLElement[], active: number, height: number): number {
  const start = Math.max(0, active);
  const samples = items
    .slice(start, start + 3)
    .map((item) => item.getBoundingClientRect().height)
    .filter((size) => size > 0);
  const average = samples.length
    ? samples.reduce((sum, size) => sum + size, 0) / samples.length
    : 0;
  return average > 0 ? Math.max(1, Math.min(items.length, Math.round(height / average))) : 1;
}

/** gg owns the prefix, gs is taken by the spatial preflight, and registered
 * list-local continuations may only use a still-owned g. */
function registeredListGCommand(ctx: SurfaceKeydownContext, key: string): DesktopCommand | undefined {
  if (
    ctx.region?.dataset.desktopRegion !== "sessions.list" ||
    pendingSurfaceG?.owner !== ctx.itemChord ||
    pendingSurfaceG.target !== ctx.event.target ||
    ctx.event.repeat ||
    ctx.event.ctrlKey
  )
    return;
  return [...ctx.commands].find(
    (command) =>
      command.vimSequence?.length === 2 &&
      command.vimSequence[0] === "g" &&
      command.vimSequence[1] === key &&
      desktopCommandInScope(command, ctx.workspace.focusedPane, ctx.workspace.focusedRegion) &&
      command.when?.() !== false,
  );
}

function handleListViewAndChords(
  ctx: SurfaceKeydownContext,
  args: {
    key: string;
    active: number;
    sessionsList: boolean;
    pinned: boolean;
    reordering: boolean;
    viewMotion: ReturnType<typeof listViewKey>;
  },
): boolean {
  const { event, region, items, itemChord, viewChord, armPendingJumpChord } = ctx;
  const { key, active, sessionsList, pinned, reordering, viewMotion } = args;
  if (itemChord.current !== null && !isModifierKey(key)) {
    if (event.repeat && key === "g") {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    const continuation = registeredListGCommand(ctx, key);
    clearItemChord(itemChord);
    if (!event.ctrlKey) {
      event.preventDefault();
      event.stopPropagation();
      if (key === "g") {
        items[0]?.focus({ preventScroll: true });
        items[0]?.scrollIntoView({ block: "nearest" });
      } else continuation?.run();
      return true;
    }
  }
  if (viewMotion && !reordering && !pinned) {
    event.preventDefault();
    event.stopPropagation();
    const scroller = listScroller(items[0]!);
    const height = scroller?.clientHeight ?? 0;
    const visible = scroller ? estimateListPageSize(items, active, height) : items.length;
    const count = consumeDesktopCount();
    const next = listPageTarget(active, items.length, visible, viewMotion, count);
    if (scroller) {
      const share = viewMotion.startsWith("half") ? 0.5 : 1;
      const direction = viewMotion.endsWith("down") ? 1 : -1;
      scroller.scrollTop += direction * share * height * count;
    }
    items[next]?.focus({ preventScroll: true });
    items[next]?.scrollIntoView({ block: "nearest" });
    return true;
  }
  if (viewChord.current !== null && !event.repeat) {
    globalThis.clearTimeout(viewChord.current);
    viewChord.current = null;
    event.preventDefault();
    event.stopPropagation();
    const where = ({ z: "center", t: "top", b: "bottom" } as const)[key as "z" | "t" | "b"];
    const row = items[Math.max(0, active)];
    const scroller = row ? listScroller(row) : null;
    if (where && row && scroller) {
      const rect = row.getBoundingClientRect();
      const view = scroller.getBoundingClientRect();
      scroller.scrollTop = listScrollFor(
        where,
        { top: rect.top - view.top, height: rect.height },
        { scrollTop: scroller.scrollTop, height: scroller.clientHeight },
      );
    } else if (sessionsList && applySessionChildFold(row, sessionChildFoldAction(key))) {
      // The focused parent's own fold wins over the general fold button.
    } else if (sessionsList && (key === "a" || key === "M" || key === "R")) {
      region?.querySelector<HTMLElement>("ul")?.dispatchEvent(
        new CustomEvent("cowboy:desktop-folders", {
          cancelable: true,
          detail: {
            action: key === "a" ? "fold" : key === "M" ? "collapseAll" : "expandAll",
            row: null,
          },
        }),
      );
    }
    return true;
  }
  if (key === "z" && !reordering && !pinned && !event.repeat) {
    event.preventDefault();
    event.stopPropagation();
    viewChord.current = globalThis.setTimeout(() => {
      viewChord.current = null;
    }, 1200);
    return true;
  }
  if (key === "'" && !reordering && !pinned) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && region?.dataset.desktopRegion) {
      armPendingJumpChord(region.dataset.desktopRegion, items);
    }
    return true;
  }
  if (sessionsList && key.toLowerCase() === "o" && !event.repeat) {
    event.preventDefault();
    event.stopPropagation();
    region
      ?.querySelector<HTMLElement>("ul")
      ?.dispatchEvent(new CustomEvent("cowboy:desktop-toggle-pin"));
    items[active]?.focus({ preventScroll: true });
    return true;
  }
  if (sessionsList && pinned && key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    region
      ?.querySelector<HTMLElement>("ul")
      ?.dispatchEvent(new CustomEvent("cowboy:desktop-release-pin"));
    return true;
  }
  if (sessionsList && key === "Escape" && closeFocusedSidebarPeek()) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  }
  if (sessionsList && pinned && (key === "j" || key === "k")) {
    event.preventDefault();
    event.stopPropagation();
    items[active]?.dispatchEvent(
      new CustomEvent("cowboy:desktop-reorder", {
        bubbles: true,
        detail: { delta: key === "j" ? 1 : -1 },
      }),
    );
    return true;
  }
  return false;
}

function handleListRowActionsAndCursor({
  event,
  workspace,
  region,
  items,
  itemChord,
  key,
  horizontal,
  active,
  sessionsList,
}: {
  event: KeyboardEvent;
  workspace: ReturnType<typeof useDesktopWorkspace>;
  region: HTMLElement | null;
  items: HTMLElement[];
  itemChord: React.MutableRefObject<number | null>;
  key: string;
  horizontal: boolean;
  active: number;
  sessionsList: boolean;
}): boolean {
  if (
    sessionsList &&
    region?.dataset.desktopPinned !== "true" &&
    (key === "l" || key === "h") &&
    applySessionChildFold(items[active], key === "l" ? "expand" : "collapse")
  ) {
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  const rowEvent =
    sessionsList && !event.repeat ? SESSIONS_ROW_EVENTS[key.toLowerCase()] : undefined;
  if (rowEvent) {
    const item = items[active];
    if (item) {
      event.preventDefault();
      event.stopPropagation();
      item.dispatchEvent(new CustomEvent(rowEvent, { bubbles: true, cancelable: true }));
      return true;
    }
  }
  if (
    sessionsList &&
    items[active]?.dataset.desktopFolderRow === "true" &&
    (key === "Enter" || key.toLowerCase() === "l")
  ) {
    event.preventDefault();
    event.stopPropagation();
    items[active]?.dispatchEvent(
      new CustomEvent("cowboy:desktop-tree-right", {
        bubbles: true,
        cancelable: true,
        detail: { toggle: key === "Enter" },
      }),
    );
    return true;
  }
  if (region?.dataset.desktopRegion === "sessions.rail" && !event.repeat) {
    const target = key.toLowerCase() === "l" ? items[active] : undefined;
    if (target) {
      event.preventDefault();
      event.stopPropagation();
      target.focus({ preventScroll: true });
      target.click();
      return true;
    }
  }
  if (key === "g") {
    event.preventDefault();
    if (!event.repeat) armSurfaceG(itemChord, event.target);
    return true;
  }
  let next = -1;
  if (key === "G") next = Math.min(items.length - 1, consumeDesktopCount(items.length) - 1);
  else if (key === "j" || key === "ArrowDown" || (horizontal && key === "l"))
    next = Math.min(items.length - 1, Math.max(0, active + consumeDesktopCount()));
  else if (key === "k" || key === "ArrowUp" || (horizontal && key === "h"))
    next = Math.max(0, (active < 0 ? items.length : active) - consumeDesktopCount());
  if (next >= 0) {
    event.preventDefault();
    items[next]?.focus({ preventScroll: true });
    items[next]?.scrollIntoView({ block: "nearest" });
    return true;
  }
  const opensSession =
    region?.dataset.desktopRegion === "sessions.list" &&
    (key === "Enter" || key.toLowerCase() === "l");
  if ((key === "Enter" || opensSession) && active >= 0) {
    const item = items[active];
    const action = item?.matches("button,[role='button']")
      ? item
      : item?.querySelector<HTMLElement>("[data-desktop-item-action='default']");
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      if (opensSession) captureLegacyJumpPosition();
      action.click();
      if (opensSession) {
        requestAnimationFrame(() => workspace.focusRegion("prompt.composer"));
      }
      return true;
    }
  }
  return false;
}

export function handleListRegionKeyDown(ctx: SurfaceKeydownContext): boolean {
  const { event, workspace, region, items, scrollNavigation, textEditorOwnsKey, itemChord } = ctx;
  if (
    workspace.mode === "normal" &&
    event.shiftKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !textEditorOwnsKey &&
    document.querySelector("[role='dialog'], [role='menu']") === null &&
    region?.dataset.desktopReorderable === "true" &&
    ["j", "k"].includes(workspaceCommandKey(event).toLowerCase())
  ) {
    const active =
      document.activeElement instanceof HTMLElement
        ? document.activeElement.closest<HTMLElement>("[data-desktop-item]")
        : null;
    if (active && items.includes(active)) {
      event.preventDefault();
      event.stopPropagation();
      active.dispatchEvent(
        new CustomEvent("cowboy:desktop-reorder", {
          bubbles: true,
          detail: { delta: workspaceCommandKey(event).toLowerCase() === "j" ? 1 : -1 },
        }),
      );
      return true;
    }
  }

  const countRegion = region?.dataset.desktopRegion;
  if (
    workspace.mode === "normal" &&
    !textEditorOwnsKey &&
    (countRegion === "sessions.list" ||
      countRegion === "sessions.rail" ||
      countRegion === "prompt.queued" ||
      countRegion === "prompt.draft") &&
    itemChord.current === null &&
    ctx.viewChord.current === null &&
    handleCountPrefix(event, workspaceCommandKey(event))
  )
    return true;

  const pendingList =
    region?.dataset.desktopRegion === "prompt.queued" ||
    region?.dataset.desktopRegion === "prompt.draft";
  if (
    workspace.mode === "normal" &&
    !textEditorOwnsKey &&
    pendingList &&
    region &&
    (isPendingModEnter(event) || items.length === 0) &&
    handlePendingListKey({
      event,
      key: workspaceCommandKey(event),
      region,
      items,
      active:
        document.activeElement instanceof HTMLElement
          ? items.indexOf(
              document.activeElement.closest<HTMLElement>("[data-desktop-item]") as HTMLElement,
            )
          : -1,
      reordering: region.dataset.desktopReordering === "true",
      focusComposer: () => workspace.focusRegion("prompt.composer"),
    })
  ) {
    return true;
  }

  const viewMotion = listViewKey(event);
  if (
    workspace.mode !== "normal" ||
    textEditorOwnsKey ||
    (event.ctrlKey && viewMotion === null) ||
    event.metaKey ||
    event.altKey ||
    scrollNavigation ||
    items.length === 0
  ) {
    return false;
  }

  const key = workspaceCommandKey(event);
  const horizontal = region?.dataset.desktopAxis === "horizontal";
  let active =
    document.activeElement instanceof HTMLElement
      ? items.indexOf(
          document.activeElement.closest<HTMLElement>("[data-desktop-item]") as HTMLElement,
        )
      : -1;
  if (
    active < 0 &&
    (region?.dataset.desktopRegion === "sessions.list" ||
      region?.dataset.desktopRegion === "sessions.rail")
  ) {
    active = items.findIndex((item) => item.dataset.desktopCurrent === "true");
    if (active < 0) active = 0;
  }
  const sessionsList = region?.dataset.desktopRegion === "sessions.list";
  const pinned = sessionsList && region?.dataset.desktopPinned === "true";
  const reordering = pendingList && region?.dataset.desktopReordering === "true";

  if (
    !viewMotion &&
    !["j", "k", "ArrowDown", "ArrowUp", "h", "l", "G"].includes(key) &&
    !isModifierKey(key)
  )
    clearDesktopCount();
  if (handleListViewAndChords(ctx, { key, active, sessionsList, pinned, reordering, viewMotion })) {
    return true;
  }
  if (
    pendingList &&
    region &&
    handlePendingListKey({
      event,
      key,
      region,
      items,
      active,
      reordering,
      focusComposer: () => workspace.focusRegion("prompt.composer"),
    })
  ) {
    return true;
  }
  return handleListRowActionsAndCursor({
    event,
    workspace,
    region,
    items,
    itemChord,
    key,
    horizontal,
    active,
    sessionsList,
  });
}

export function handleDirectCommandKeyDown({
  event,
  workspace,
  commands,
  textEditorOwnsKey,
  normalCommandSink,
}: {
  event: KeyboardEvent;
  workspace: ReturnType<typeof useDesktopWorkspace>;
  commands: React.MutableRefObject<Map<string, DesktopCommand>>;
  textEditorOwnsKey: boolean;
  normalCommandSink: boolean;
}): boolean {
  if (event.defaultPrevented || event.repeat) return false;
  for (const command of commands.current.values()) {
    if (!command.shortcut) continue;
    if (command.contexts && !command.contexts.includes(workspace.focusedPane)) continue;
    if (
      command.regions &&
      (!workspace.focusedRegion || !command.regions.includes(workspace.focusedRegion))
    ) {
      continue;
    }
    const allowedInEditor =
      typeof command.allowInEditor === "function"
        ? command.allowInEditor(event.target)
        : command.allowInEditor === true;
    if (!allowedInEditor && textEditorOwnsKey) continue;
    const physicalBare = normalCommandSink || !isTextEditingTarget(event.target);
    if (!matchesShortcut(parseShortcut(command.shortcut), event, isMac, physicalBare)) {
      continue;
    }
    const disabled = command.when?.() === false;
    if (disabled && !command.consumeWhenDisabled) continue;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!disabled) command.run();
    return true;
  }
  return false;
}
