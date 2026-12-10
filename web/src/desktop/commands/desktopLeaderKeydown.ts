import { handleBackgroundDockMotion } from "../reader/backgroundDockKeys";
import type React from "react";
import type { createScopedVimDispatcher } from "./scopedVimCommands";
import {
  adjacentDesktopSplitter,
  DESKTOP_SPLITTER_ADJUST_EVENT,
  DESKTOP_SPLITTER_LARGE_STEP,
  DESKTOP_SPLITTER_STEP,
  visibleDesktopSplitterIds,
} from "../desktopSplitterKeyboard";
import { captureLegacyJumpPosition } from "../stage/legacyJumplistCommands";
import { resolveVisibleRegionElement } from "../desktopFocusResolution";
import { desktopShouldBlockStaleVimSink } from "../desktopComposerOwnership";
import type { DesktopSplitterId, useDesktopWorkspace } from "../DesktopWorkspaceController";
import { vimSinkAwaitsInput } from "../vim/vimSinkInput";
import {
  handleConversationReaderKeyDown,
  clearSpatialSurfaceG,
  handleDirectCommandKeyDown,
  handleListRegionKeyDown,
} from "./desktopSurfaceKeydown";
import {
  afterLeaderKey,
  type DesktopCommand,
  desktopCommandInScope,
  desktopLeaderGroupAvailable,
  desktopLeaderGroupCommands,
  desktopSurfaceCommandOwnsKey,
  isModifierKey,
  type PendingJumpChord,
  visibleRegionItems,
} from "./desktopCommandHelpers";
import {
  activateHint,
  type DesktopHint,
  isHintActionable,
  modalHints,
  popupOwnsKeys,
  topmostModal,
} from "./hintTargets";
import {
  isKeyOwnedElsewhere,
  nativeToggleOwnsSpace,
  regionClaimsKey,
  isBareKey,
  inOwnKeysRegion,
  dispatchSidebarLeader,
  type SidebarLeaderChord,
  exclusiveLayerOpen,
} from "./desktopKeyOwnership";
import type { DesktopLeaderLayer } from "./leaderContext";
import { desktopCompositionActive, physicalCommandKey } from "./keyIntent";
import {
  currentSessionJumpTargets,
  DESKTOP_MOVE_PICK_EVENT,
  DESKTOP_SESSION_JUMP_EVENT,
} from "./sessionJump";
import {
  DESKTOP_LEADER_GROUPS,
  DESKTOP_WORKSPACE_COMMANDS,
  desktopLeaderGroupKey,
  desktopLeaderKey,
  desktopWorkspaceContinuationKey,
  isDesktopLeaderSpace,
  matchesDesktopWorkspacePrefix,
} from "./workspaceShortcuts";

export interface LeaderKeydownContext {
  event: KeyboardEvent;
  workspace: ReturnType<typeof useDesktopWorkspace>;
  commands: React.MutableRefObject<Map<string, DesktopCommand>>;
  leaderArmed: React.MutableRefObject<boolean>;
  leaderLayerRef: React.MutableRefObject<DesktopLeaderLayer>;
  swallowSpaceKeyUp: React.MutableRefObject<boolean>;
  pendingJumpChord: React.MutableRefObject<PendingJumpChord | null>;
  hintsRef: React.MutableRefObject<readonly DesktopHint[]>;
  textEditorOwnsKey: boolean;
  armWorkspaceCommand: (layer?: DesktopLeaderLayer) => void;
  clearWorkspaceCommand: () => void;
  hitLeaderCommand: (path: string) => void;
  clearPendingJumpChord: () => void;
  setHints: (next: readonly DesktopHint[]) => void;
}

export interface PostImeDispatchArgs {
  vim: ReturnType<typeof createScopedVimDispatcher>;
  event: KeyboardEvent;
  workspace: ReturnType<typeof useDesktopWorkspace>;
  commands: React.MutableRefObject<Map<string, DesktopCommand>>;
  itemChord: React.MutableRefObject<number | null>;
  viewChord: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  pendingJumpChord: React.MutableRefObject<PendingJumpChord | null>;
  leaderArmed: React.MutableRefObject<boolean>;
  leaderLayerRef: React.MutableRefObject<DesktopLeaderLayer>;
  swallowSpaceKeyUp: React.MutableRefObject<boolean>;
  hintsRef: React.MutableRefObject<readonly DesktopHint[]>;
  normalCommandSink: boolean;
  vimSinkRegionFocused: boolean;
  textEditorOwnsKey: boolean;
  overlayOwnsKeys: boolean;
  armPendingJumpChord: (region: string, items: readonly HTMLElement[]) => void;
  armWorkspaceCommand: (layer?: DesktopLeaderLayer) => void;
  clearPendingJumpChord: () => void;
  clearWorkspaceCommand: () => void;
  hitLeaderCommand: (path: string) => void;
  setHints: (next: readonly DesktopHint[]) => void;
}

export function dispatchDesktopCommandPostIme(args: PostImeDispatchArgs): void {
  const {
    event,
    workspace,
    commands,
    vim,
    itemChord,
    viewChord,
    pendingJumpChord,
    leaderArmed,
    leaderLayerRef,
    swallowSpaceKeyUp,
    hintsRef,
    normalCommandSink,
    vimSinkRegionFocused,
    textEditorOwnsKey,
    overlayOwnsKeys,
    armPendingJumpChord,
    armWorkspaceCommand,
    clearPendingJumpChord,
    clearWorkspaceCommand,
    hitLeaderCommand,
    setHints,
  } = args;
  const leaderCtx = {
    event,
    workspace,
    commands,
    leaderArmed,
    leaderLayerRef,
    swallowSpaceKeyUp,
    pendingJumpChord,
    hintsRef,
    textEditorOwnsKey,
    armWorkspaceCommand,
    clearWorkspaceCommand,
    hitLeaderCommand,
    clearPendingJumpChord,
    setHints,
  };
  if (overlayOwnsKeys) {
    handleOverlayKeyDown(leaderCtx);
    return;
  }
  if (matchesDesktopWorkspacePrefix(event) && workspace.selectedSplitter === null) {
    vim.clear();
    clearSpatialSurfaceG();
    event.preventDefault();
    event.stopImmediatePropagation();
    clearPendingJumpChord();
    if (!event.repeat) armWorkspaceCommand();
    return;
  }
  const vimNormalLeader =
    normalCommandSink && vimSinkRegionFocused && !vimSinkAwaitsInput(event.target);
  if (
    !leaderArmed.current &&
    isDesktopLeaderSpace(event) &&
    (!textEditorOwnsKey || vimNormalLeader) &&
    workspace.selectedSplitter === null &&
    !nativeToggleOwnsSpace(event.target) &&
    !isKeyOwnedElsewhere(event, { appLevelKey: "Space", layerChecked: true })
  ) {
    vim.clear();
    clearSpatialSurfaceG();
    event.preventDefault();
    event.stopImmediatePropagation();
    swallowSpaceKeyUp.current = true;
    clearPendingJumpChord();
    armWorkspaceCommand();
    return;
  }
  if (leaderArmed.current && handleLeaderArmedKeyDown(leaderCtx)) return;
  if (handleSplitterKeyDown(event, workspace)) return;
  if (workspace.mode === "normal" && handleBackgroundDockMotion(event, () => { workspace.focusRegion("prompt.composer"); }, () => { workspace.focusRegion("conversation.transcript"); })) return;
  if (workspace.mode === "normal" && !textEditorOwnsKey && !pendingJumpChord.current &&
      vim.feed(event, commands.current.values(), workspace.focusedPane, workspace.focusedRegion)) {
    clearPendingJumpChord();
    return;
  }
  // The leader is the only global dispatcher. A focused own-region or
  // explicitly claimed key wins over the generic list/reader shortcuts.
  if (
    isBareKey(event) &&
    (inOwnKeysRegion(event.target) || regionClaimsKey(event.target, physicalCommandKey(event)))
  ) {
    clearPendingJumpChord();
    return;
  }
  if (handlePendingJumpChordKeyDown(leaderCtx)) return;

  const readerTab =
    workspace.mode === "normal" &&
    physicalCommandKey(event) === "Tab" &&
    !event.ctrlKey && !event.metaKey && !event.altKey;
  const region = workspace.focusedRegion && (!textEditorOwnsKey || readerTab)
    ? resolveVisibleRegionElement(workspace.focusedRegion)
    : null;
  const scrollNavigation = region?.dataset.desktopNavigation === "scroll";
  const surfaceCtx = {
    event,
    workspace,
    region,
    items: [],
    scrollNavigation,
    textEditorOwnsKey,
    normalCommandSink,
    itemChord,
    viewChord,
    armPendingJumpChord,
    commands: commands.current.values(),
  };
  if (handleConversationReaderKeyDown(surfaceCtx)) return;
  if (!textEditorOwnsKey && !scrollNavigation && workspace.mode === "normal" &&
      handleListRegionKeyDown({ ...surfaceCtx, items: visibleRegionItems(region) })) return;
  if (
    handleDirectCommandKeyDown({
      event,
      workspace,
      commands,
      textEditorOwnsKey,
      normalCommandSink,
    })
  ) {
    return;
  }
  if (
    desktopShouldBlockStaleVimSink({
      targetIsVimSink: normalCommandSink,
      targetRegionFocused: vimSinkRegionFocused,
    })
  ) {
    event.stopPropagation();
  }
}

export function handleOverlayKeyDown(ctx: LeaderKeydownContext): void {
  const {
    event,
    leaderArmed,
    leaderLayerRef,
    swallowSpaceKeyUp,
    hintsRef,
    textEditorOwnsKey,
    armWorkspaceCommand,
    clearWorkspaceCommand,
    clearPendingJumpChord,
    setHints,
  } = ctx;
  clearPendingJumpChord();
  const modal = popupOwnsKeys() ? null : topmostModal();
  // Settings, tool inspectors and destructive receipts own their complete
  // keymap. Run Configuration owns its field motions but uses the shared
  // modal label mode (FOCUS.md).
  if (
    modal &&
    ((modal.matches("[data-desktop-shortcut-scope='exclusive']") &&
      !modal.matches("[data-run-config-panel]")) ||
      modal.querySelector(
        "[data-desktop-modal-keys='own'], [data-delete-session-name], [data-delete-folder-item]",
      ))
  ) {
    if (leaderArmed.current) clearWorkspaceCommand();
    return;
  }
  if (modal) {
    const armedHere = leaderArmed.current && leaderLayerRef.current === "modal";
    if (!armedHere) {
      const arm =
        matchesDesktopWorkspacePrefix(event) ||
        (isDesktopLeaderSpace(event) &&
          !textEditorOwnsKey &&
          !nativeToggleOwnsSpace(event.target) &&
          !isKeyOwnedElsewhere(event, { owner: modal, layerChecked: true, appLevelKey: "Space" }));
      if (arm) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.code === "Space") swallowSpaceKeyUp.current = true;
        if (!event.repeat) {
          armWorkspaceCommand("modal");
          setHints(modalHints(modal));
        }
        return;
      }
    } else {
      const key = desktopWorkspaceContinuationKey(event) === null ? null : physicalCommandKey(event);
      if (key !== null && isModifierKey(key)) return;
      if (key === null) {
        clearWorkspaceCommand();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.code === "Space") swallowSpaceKeyUp.current = true;
      if (event.repeat) return;
      const target = hintsRef.current.find(
        (hint) => hint.label === key.toLowerCase() && isHintActionable(hint.element, modal),
      );
      clearWorkspaceCommand();
      if (target) {
        afterLeaderKey(event, () => {
          if (!desktopCompositionActive() && isHintActionable(target.element, modal))
            activateHint(target.element);
        });
      }
      return;
    }
  }
  if (leaderArmed.current) clearWorkspaceCommand();
}

/** One cancelable delivery to the sidebar controller; legacy callbacks
 * remain the fallback until the v4 Navigator mounts. */
export function sidebarLeaderChord(path: string): SidebarLeaderChord | null {
  const key = path.toLowerCase();
  switch (key) {
    case " ":
      return { kind: "jump" };
    case "o":
      return { kind: "recent" };
    case "tab":
      return { kind: "previous" };
    case "r":
      return { kind: "rename" };
    case "sm":
      return { kind: "move" };
    case "sn":
      return { kind: "new-folder" };
    case "sz":
      return { kind: "fold-all" };
    case "s1":
      return { kind: "view", view: "workspace" };
    case "s2":
      return { kind: "view", view: "automations" };
    case "s3":
      return { kind: "view", view: "trash" };
    case "[":
      return { kind: "step-tab", dir: -1 };
    case "]":
      return { kind: "step-tab", dir: 1 };
    default:
      return /^[0-9]$/.test(key) ? { kind: "nth-tab", index: (Number(key) + 9) % 10 } : null;
  }
}

function desktopCommandOrigin(): string | null {
  return (
    document
      .querySelector("[data-desktop-tab][aria-selected='true']")
      ?.getAttribute("data-desktop-tab") ??
    document
      .querySelector("[data-desktop-region='sessions.list'] [data-desktop-current='true']")
      ?.getAttribute("data-desktop-item") ??
    null
  );
}

export function executeLeaderAction(command: DesktopCommand, path: string): void {
  captureLegacyJumpPosition();
  const sidebar = command.surface === "document" ? null : sidebarLeaderChord(path);
  if (sidebar && dispatchSidebarLeader(sidebar)) return;
  command.run();
}

function runLeaderCommand(ctx: LeaderKeydownContext, command: DesktopCommand, path: string): void {
  const origin = desktopCommandOrigin();
  afterLeaderKey(ctx.event, () => {
    // Process/229 continuations can finish on keyup. A late approval or
    // a composition or surface/session change must not run a stale action.
    if (
      desktopCompositionActive() ||
      ctx.commands.current.get(command.id) !== command ||
      command.when?.() === false ||
      exclusiveLayerOpen() ||
      ctx.leaderArmed.current ||
      desktopCommandOrigin() !== origin
    )
      return;
    ctx.hitLeaderCommand(path);
    executeLeaderAction(command, path);
  });
}

function runGroupContinuation(ctx: LeaderKeydownContext, group: string, key: string): void {
  const { workspace, commands } = ctx;
  const path = group + key.toLowerCase();
  if (
    DESKTOP_LEADER_GROUPS[path] &&
    desktopLeaderGroupAvailable(
      commands.current.values(),
      path,
      workspace.focusedPane,
      workspace.focusedRegion,
    )
  ) {
    ctx.armWorkspaceCommand(`group:${path}`);
    return;
  }
  const command = desktopLeaderGroupCommands(
    commands.current.values(),
    group,
    workspace.focusedPane,
    workspace.focusedRegion,
  ).find((candidate) => desktopLeaderGroupKey(candidate)?.key === key.toLowerCase());
  if (command && command.when?.() !== false) runLeaderCommand(ctx, command, path);
}

function runSessionLabel(ctx: LeaderKeydownContext, key: string): void {
  afterLeaderKey(ctx.event, () => {
    if (desktopCompositionActive() || exclusiveLayerOpen() || ctx.leaderArmed.current) return;
    const list = document.querySelector<HTMLElement>("[data-desktop-region='sessions.list'] ul");
    captureLegacyJumpPosition();
    const jumped =
      list !== null &&
      currentSessionJumpTargets().some((target) => target.label === key.toLowerCase()) &&
      !list.dispatchEvent(
        new CustomEvent(DESKTOP_SESSION_JUMP_EVENT, {
          cancelable: true,
          detail: { label: key.toLowerCase() },
        }),
      );
    if (!jumped) {
      const fuzzy = ctx.commands.current.get("session.fuzzy");
      if (fuzzy?.when?.() !== false) fuzzy?.run();
      return;
    }
    const target = ctx.workspace.collapsedPanes.prompt
      ? "conversation.transcript"
      : "prompt.composer";
    requestAnimationFrame(() => ctx.workspace.focusRegion(target));
  });
}

function runRootContinuation(ctx: LeaderKeydownContext, key: string): void {
  const { workspace, commands, armWorkspaceCommand } = ctx;
  const leader = key.toLowerCase();
  if (
    DESKTOP_LEADER_GROUPS[leader] &&
    !desktopSurfaceCommandOwnsKey(commands.current.values(), leader) &&
    desktopLeaderGroupAvailable(
      commands.current.values(),
      leader,
      workspace.focusedPane,
      workspace.focusedRegion,
    )
  ) {
    armWorkspaceCommand(`group:${leader}`);
    return;
  }
  const scoped = (command: DesktopCommand): boolean =>
    desktopCommandInScope(command, workspace.focusedPane, workspace.focusedRegion);
  const registered = [...commands.current.values()].filter(
    (command) => desktopLeaderKey(command) === leader,
  );
  const fallbackId = DESKTOP_WORKSPACE_COMMANDS[leader];
  const fallback = fallbackId ? commands.current.get(fallbackId) : undefined;
  const runnable = registered.filter((command) => scoped(command) && command.when?.() !== false);
  const command =
    runnable.find((candidate) => candidate.fallback !== true) ??
    runnable[0] ??
    registered.find(scoped) ??
    (fallback && scoped(fallback) ? fallback : undefined);
  if (command && command.when?.() !== false) {
    if (workspace.selectedSplitter !== null && command.id !== "workspace.enterResize") {
      workspace.setSelectedSplitter(null);
    }
    runLeaderCommand(ctx, command, key);
  }
}

export function handleLeaderArmedKeyDown(ctx: LeaderKeydownContext): boolean {
  const {
    event,
    leaderArmed,
    leaderLayerRef,
    swallowSpaceKeyUp,
    armWorkspaceCommand,
    clearWorkspaceCommand,
  } = ctx;
  if (!leaderArmed.current) return false;
  const key = desktopWorkspaceContinuationKey(event) === null ? null : physicalCommandKey(event);
  if (key !== null && isModifierKey(key)) return true;
  if (key === null) {
    clearWorkspaceCommand();
    return false;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.code === "Space") swallowSpaceKeyUp.current = true;
  if (event.repeat) return true;
  const layer = leaderLayerRef.current;
  if (key === "Backspace" && layer !== "root" && layer !== "move") {
    const parent = layer.startsWith("group:") ? layer.slice(6, -1) : "";
    armWorkspaceCommand(parent ? `group:${parent}` : "root");
    return true;
  }
  clearWorkspaceCommand();
  if (key === "Escape") return true;
  if (layer === "move") {
    const detail = { key, pending: false };
    document
      .querySelector<HTMLElement>("[data-desktop-region='sessions.list'] ul")
      ?.dispatchEvent(new CustomEvent(DESKTOP_MOVE_PICK_EVENT, { detail }));
    if (detail.pending) armWorkspaceCommand("move");
    return true;
  }
  if (layer.startsWith("group:")) {
    runGroupContinuation(ctx, layer.slice(6), key);
    return true;
  }
  if (layer === "sessions") {
    runSessionLabel(ctx, key);
    return true;
  }
  runRootContinuation(ctx, key);
  return true;
}

export function handleSplitterKeyDown(
  event: KeyboardEvent,
  workspace: ReturnType<typeof useDesktopWorkspace>,
): boolean {
  if (workspace.selectedSplitter === null) return false;
  const selectSplitter = (splitter: DesktopSplitterId | null): void => {
    if (splitter === null) return;
    workspace.setSelectedSplitter(splitter);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-desktop-splitter="${CSS.escape(splitter)}"]`)
        ?.focus({ preventScroll: true }),
    );
  };
  const visible = visibleDesktopSplitterIds();
  const splitter = document.querySelector<HTMLElement>(
    `[data-desktop-splitter="${CSS.escape(workspace.selectedSplitter)}"]`,
  );
  if (!splitter || !visible.includes(workspace.selectedSplitter)) {
    workspace.setSelectedSplitter(null);
    return true;
  }
  const key = physicalCommandKey(event);
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (key === "Escape" || key === "Enter") {
    event.preventDefault();
    event.stopPropagation();
    workspace.setSelectedSplitter(null);
    if (workspace.focusedRegion) {
      requestAnimationFrame(() => workspace.focusRegion(workspace.focusedRegion as string));
    }
    return true;
  }
  if (key === "Tab") {
    event.preventDefault();
    event.stopPropagation();
    selectSplitter(
      adjacentDesktopSplitter(visible, workspace.selectedSplitter, event.shiftKey ? -1 : 1),
    );
    return true;
  }
  const lower = key.toLowerCase();
  if (lower === "h" || lower === "l" || key === "ArrowLeft" || key === "ArrowRight") {
    event.preventDefault();
    event.stopPropagation();
    const left = lower === "h" || key === "ArrowLeft";
    const step = event.shiftKey ? DESKTOP_SPLITTER_LARGE_STEP : DESKTOP_SPLITTER_STEP;
    globalThis.dispatchEvent(
      new CustomEvent(DESKTOP_SPLITTER_ADJUST_EVENT, {
        detail: {
          splitter: workspace.selectedSplitter,
          delta: left ? -step : step,
        },
      }),
    );
    return true;
  }
  // Resize mode is exclusive: unrelated bare keys must not leak.
  event.preventDefault();
  event.stopPropagation();
  return true;
}

export function handlePendingJumpChordKeyDown(ctx: LeaderKeydownContext): boolean {
  const { event, workspace, pendingJumpChord, hintsRef, textEditorOwnsKey, clearPendingJumpChord } =
    ctx;
  const pendingChord = pendingJumpChord.current;
  if (!pendingChord) return false;
  const stillOwned =
    workspace.mode === "normal" &&
    workspace.focusedRegion === pendingChord.region &&
    !textEditorOwnsKey;
  if (!stillOwned) {
    clearPendingJumpChord();
    return false;
  }
  const key = physicalCommandKey(event);
  if (isModifierKey(key)) return true;
  const modified = event.metaKey || event.ctrlKey || event.altKey;
  if (modified) {
    clearPendingJumpChord();
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return true;
  const target = hintsRef.current.find(
    (hint) => hint.label === key.toLowerCase() && isHintActionable(hint.element),
  )?.element;
  clearPendingJumpChord();
  if (target && isHintActionable(target)) {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
  }
  return true;
}
