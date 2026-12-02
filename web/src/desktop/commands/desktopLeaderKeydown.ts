import type React from "react";
import {
  adjacentDesktopSplitter,
  DESKTOP_SPLITTER_ADJUST_EVENT,
  DESKTOP_SPLITTER_LARGE_STEP,
  DESKTOP_SPLITTER_STEP,
  visibleDesktopSplitterIds,
} from "../desktopSplitterKeyboard";
import { desktopShouldBlockStaleVimSink } from "../desktopComposerOwnership";
import type { DesktopSplitterId, useDesktopWorkspace } from "../DesktopWorkspaceController";
import { vimSinkAwaitsInput } from "../vim/vimSinkInput";
import {
  handleConversationReaderKeyDown,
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
import { desktopKeyIntent } from "./keyIntent";
import type { DesktopLeaderLayer } from "./leaderContext";
import { DESKTOP_MOVE_PICK_EVENT, DESKTOP_SESSION_JUMP_EVENT } from "./sessionJump";
import { workspaceCommandKey } from "./workspaceCommandKey";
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
  clearPendingJumpChord: () => void;
  setHints: (next: readonly DesktopHint[]) => void;
}

export interface PostImeDispatchArgs {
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
  setHints: (next: readonly DesktopHint[]) => void;
}

export function dispatchDesktopCommandPostIme(args: PostImeDispatchArgs): void {
  const {
    event,
    workspace,
    commands,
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
    clearPendingJumpChord,
    setHints,
  };
  if (overlayOwnsKeys) {
    handleOverlayKeyDown(leaderCtx);
    return;
  }
  if (matchesDesktopWorkspacePrefix(event)) {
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
    desktopKeyIntent(event).owner === "command"
  ) {
    event.preventDefault();
    event.stopImmediatePropagation();
    swallowSpaceKeyUp.current = true;
    clearPendingJumpChord();
    armWorkspaceCommand();
    return;
  }
  if (leaderArmed.current && handleLeaderArmedKeyDown(leaderCtx)) return;
  if (handleSplitterKeyDown(event, workspace)) return;
  if (handlePendingJumpChordKeyDown(leaderCtx)) return;

  const region = workspace.focusedRegion
    ? document.querySelector<HTMLElement>(
        `[data-desktop-region="${CSS.escape(workspace.focusedRegion)}"]`,
      )
    : null;
  const items = visibleRegionItems(region);
  const scrollNavigation = region?.dataset.desktopNavigation === "scroll";
  const surfaceCtx = {
    event,
    workspace,
    region,
    items,
    scrollNavigation,
    textEditorOwnsKey,
    normalCommandSink,
    itemChord,
    viewChord,
    armPendingJumpChord,
  };
  if (handleConversationReaderKeyDown(surfaceCtx)) return;
  if (handleListRegionKeyDown(surfaceCtx)) return;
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
  if (modal) {
    const armedHere = leaderArmed.current && leaderLayerRef.current === "modal";
    if (!armedHere) {
      const arm =
        matchesDesktopWorkspacePrefix(event) ||
        (isDesktopLeaderSpace(event) &&
          !textEditorOwnsKey &&
          desktopKeyIntent(event).owner === "command");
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
      const key = desktopWorkspaceContinuationKey(event);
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
          if (isHintActionable(target.element, modal)) activateHint(target.element);
        });
      }
      return;
    }
  }
  if (leaderArmed.current) clearWorkspaceCommand();
}

export function handleLeaderArmedKeyDown(ctx: LeaderKeydownContext): boolean {
  const {
    event,
    workspace,
    commands,
    leaderArmed,
    leaderLayerRef,
    swallowSpaceKeyUp,
    armWorkspaceCommand,
    clearWorkspaceCommand,
  } = ctx;
  if (leaderArmed.current) {
    const key = desktopWorkspaceContinuationKey(event);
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
      armWorkspaceCommand("root");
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
      const group = layer.slice("group:".length);
      const command = desktopLeaderGroupCommands(
        commands.current.values(),
        group,
        workspace.focusedPane,
        workspace.focusedRegion,
      ).find((candidate) => desktopLeaderGroupKey(candidate)?.key === key.toLowerCase());
      if (command && command.when?.() !== false) {
        afterLeaderKey(event, () => command.run());
      }
      return true;
    }
    if (layer === "sessions") {
      afterLeaderKey(event, () => {
        const list = document.querySelector<HTMLElement>(
          "[data-desktop-region='sessions.list'] ul",
        );
        const jumped =
          list !== null &&
          !list.dispatchEvent(
            new CustomEvent(DESKTOP_SESSION_JUMP_EVENT, {
              cancelable: true,
              detail: { label: key.toLowerCase() },
            }),
          );
        if (jumped) {
          const target = workspace.collapsedPanes.prompt
            ? "conversation.transcript"
            : "prompt.composer";
          requestAnimationFrame(() => workspace.focusRegion(target));
        }
      });
      return true;
    }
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
      return true;
    }
    const scoped = (command: DesktopCommand): boolean =>
      desktopCommandInScope(command, workspace.focusedPane, workspace.focusedRegion);
    const registered = [...commands.current.values()].filter(
      (command) => desktopLeaderKey(command) === leader,
    );
    const fallbackId = DESKTOP_WORKSPACE_COMMANDS[leader];
    const fallback = fallbackId ? commands.current.get(fallbackId) : undefined;
    const runnable = registered.filter((c) => scoped(c) && c.when?.() !== false);
    const command =
      runnable.find((c) => c.fallback !== true) ??
      runnable[0] ??
      registered.find(scoped) ??
      (fallback && scoped(fallback) ? fallback : undefined);
    if (command && command.when?.() !== false) {
      if (workspace.selectedSplitter !== null && command.id !== "workspace.enterResize") {
        workspace.setSelectedSplitter(null);
      }
      afterLeaderKey(event, () => command.run());
    }
    return true;
  }
  return false;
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
  const key = workspaceCommandKey(event);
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
  const key = workspaceCommandKey(event);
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
