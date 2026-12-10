import { expectUiResponse, presentUiResponse } from "@cowboy/app-shell";
import { GlobalStyles } from "@mui/material";
import type React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { handleDeliveryPickerKey } from "../../deliveryPickerCommands";
import { isMac } from "../../platform";
import { DesktopExclusiveLayerContext, useDesktopExclusiveLayer } from "./desktopLayerState";
import { KeyClaimRoot } from "../../ui/primitives/KeyClaim";
import { LeaderSpotlightProvider } from "../../ui/primitives/LeaderSpotlight";
import { InputPickerKeymapContext } from "../../ui/workbench/InputPickerChrome";
import { desktopInputPickerKeymap } from "./inputPickerNavigation";
import {
  exclusiveLayers,
  isBrowserChord,
  isEditableTarget,
  LEADER_DISARM_EVENT,
  regionClaimsKey,
} from "./desktopKeyOwnership";
import { useDesktopCommandRegistry } from "./useDesktopCommandRegistry";
import { useLeaderSpotlightState } from "./useLeaderSpotlightState";
import { clearSpatialSurfaceG, handleDirectCommandKeyDown } from "./desktopSurfaceKeydown";
import {
  desktopShouldBlockStaleVimSink,
  desktopVimSinkShouldHandleKeys,
} from "../desktopComposerOwnership";
import { captureLegacyJumpPosition } from "../stage/legacyJumplistCommands";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { handleInputVimKey, installInputVim, isInputVimNormal } from "../vim/inputVim";
import {
  DESKTOP_FIELD_CURSOR_STYLES,
  DesktopCommandContext,
  useDesktopCommand,
  useDesktopCommandActions,
  useDesktopCommands,
  useDesktopCommandSelector,
  useOptionalDesktopCommands,
} from "./commandRegistryStore";
import {
  type DesktopCommand,
  desktopCommandInScope,
  desktopLeaderGroupAvailable,
  desktopLeaderGroupCommands,
  desktopRegionInDirection,
  desktopRegionTargetInDirection,
  desktopSurfaceCommandOwnsKey,
  interceptImeEscape,
  type PendingJumpChord,
  regionMotionAllowed,
} from "./desktopCommandHelpers";
import { dispatchDesktopCommandPostIme } from "./desktopLeaderKeydown";
import { createScopedVimDispatcher, installVimSequenceReset } from "./scopedVimCommands";
import {
  codeMirrorOwnsPrintableKey,
  remoteViewerOwnsKey,
  swallowLeaderSpaceKeyUp,
} from "./desktopShortcutScope";
import { type DesktopHint, listHints, popupOwnsKeys, topmostModal } from "./hintTargets";
import { desktopImeOwnsKey } from "./imeShortcut";
import { desktopKeyIntent, installNativeCompositionTracker } from "./keyIntent";
import {
  DesktopHintContext,
  DesktopLeaderContext,
  type DesktopLeaderLayer,
  type DesktopLeaderState,
} from "./leaderContext";
import { lockEditableForLeader, unlockEditableForLeader } from "./leaderInputLock";
import { clearMenuNavigationChord, clearPopupKeyboardCursor, desktopMenuNavigationKey, releasePopupActionKey } from "./menuNavigation";
import { handleDesktopModalKey } from "./modalNavigation";
import { regionMotionKey } from "./regionNavigation";

export {
  type DesktopCommand,
  desktopCommandInScope,
  desktopLeaderGroupAvailable,
  desktopLeaderGroupCommands,
  desktopRegionInDirection,
  desktopSurfaceCommandOwnsKey,
  useDesktopCommand,
  useDesktopCommandActions,
  useDesktopCommands,
  useDesktopCommandSelector,
  useOptionalDesktopCommands,
};

const DesktopListJumpContext = createContext<string | null>(null);

function DesktopPickerSpotlightProvider(props: React.ComponentProps<typeof LeaderSpotlightProvider>) {
  return (
    <InputPickerKeymapContext.Provider value={desktopInputPickerKeymap}>
      <LeaderSpotlightProvider {...props} />
    </InputPickerKeymapContext.Provider>
  );
}

interface DesktopCommandKeydownBridgeArgs {
  workspaceRef: React.MutableRefObject<ReturnType<typeof useDesktopWorkspace>>;
  commands: React.MutableRefObject<Map<string, DesktopCommand>>;
  itemChord: React.MutableRefObject<number | null>;
  viewChord: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  pendingJumpChord: React.MutableRefObject<PendingJumpChord | null>;
  leaderArmed: React.MutableRefObject<boolean>;
  leaderLayerRef: React.MutableRefObject<DesktopLeaderLayer>;
  swallowSpaceKeyUp: React.MutableRefObject<boolean>;
  hintsRef: React.MutableRefObject<readonly DesktopHint[]>;
  handlersRef: React.MutableRefObject<{
    armPendingJumpChord: (region: string, items: readonly HTMLElement[]) => void;
    armWorkspaceCommand: (layer?: DesktopLeaderLayer) => void;
    clearPendingJumpChord: () => void;
    clearWorkspaceCommand: () => void;
    hitLeaderCommand: (path: string) => void;
    setHints: (next: readonly DesktopHint[]) => void;
  }>;
}

function focusedKeyOwner(event: KeyboardEvent) {
  const eventElement = event.target instanceof Element ? event.target : null;
  const normalCommandSink = eventElement?.matches("[data-vim-command-sink]") ?? false;
  const vimSinkRegionFocused = normalCommandSink
    ? eventElement?.closest<HTMLElement>("[data-desktop-region]")?.dataset.desktopFocused === "true"
    : false;
  const textEditorOwnsKey =
    isEditableTarget(event.target) ||
    (normalCommandSink &&
      desktopVimSinkShouldHandleKeys({
        targetIsVimSink: normalCommandSink,
        targetRegionFocused: vimSinkRegionFocused,
      }));
  return { eventElement, normalCommandSink, vimSinkRegionFocused, textEditorOwnsKey };
}

// A text-owned printable stroke cannot dispatch a workspace command, so it
// need not discover visible modal layers. Browser chords still use the
// ordinary layer-aware dispatch below.
function codeMirrorOwnsTextKey(
  event: KeyboardEvent,
  commands: Iterable<DesktopCommand>,
  normal: boolean,
): boolean {
  return (
    desktopKeyIntent(event).owner === "text" &&
    codeMirrorOwnsPrintableKey(event, commands, isMac) &&
    !isBrowserChord(event, { normal })
  );
}

function leaderSpaceKeyUpHandler(
  armed: React.MutableRefObject<boolean>,
): (event: KeyboardEvent) => void {
  const consume = swallowLeaderSpaceKeyUp(armed);
  return (event) => {
    releasePopupActionKey(event);
    if (event.code !== "Space" || !armed.current) return;
    if (desktopImeOwnsKey(event)) {
      armed.current = false;
      return;
    }
    consume(event);
  };
}

function withUiResponseKeydown(
  dispatch: (event: KeyboardEvent) => void,
  leaderArmed: React.MutableRefObject<boolean>,
): (event: KeyboardEvent) => void {
  return (event) => {
    const prevented = event.defaultPrevented;
    const armed = leaderArmed.current;
    dispatch(event);
    if (prevented || !event.defaultPrevented || !event.isTrusted || event.isComposing) return;
    if (!armed && leaderArmed.current) expectUiResponse("overlay", event);
    else presentUiResponse("action", event);
  };
}

function bindCommandKeyEvents(
  onKeyDown: (event: KeyboardEvent) => void,
  onKeyUp: (event: KeyboardEvent) => void,
  clearVim: () => void,
  itemChord: React.MutableRefObject<number | null>,
) {
  globalThis.addEventListener("keydown", onKeyDown, true);
  globalThis.addEventListener("keyup", onKeyUp, true);
  const resetVim = installVimSequenceReset(() => {
    clearVim();
    clearSpatialSurfaceG();
  });
  return () => {
    globalThis.removeEventListener("keydown", onKeyDown, true);
    globalThis.removeEventListener("keyup", onKeyUp, true);
    resetVim();
    if (itemChord.current !== null) {
      globalThis.clearTimeout(itemChord.current);
      itemChord.current = null;
    }
  };
}

function handleRegionMotionKey(
  event: KeyboardEvent,
  motion: ReturnType<typeof regionMotionKey>,
  workspace: ReturnType<typeof useDesktopWorkspace>,
  overlayOwnsKeys: boolean,
  leaderArmed: boolean,
  clearPendingJumpChord: () => void,
): boolean {
  if (
    !motion ||
    leaderArmed ||
    event.repeat ||
    overlayOwnsKeys ||
    workspace.selectedSplitter !== null ||
    !regionMotionAllowed(event.target) ||
    regionClaimsKey(event.target, motion)
  ) return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  clearPendingJumpChord();
  if (workspace.focusedRegion === "topbar.controls" && motion === "j") {
    workspace.focusAdjacentRegion(1);
  } else {
    const next = desktopRegionTargetInDirection(workspace.focusedRegion, motion);
    if (next) workspace.focusRegion(next.region, next.paneId);
  }
  return true;
}

function useDesktopCommandKeydownBridge(args: DesktopCommandKeydownBridgeArgs): void {
  const {
    workspaceRef,
    commands,
    itemChord,
    pendingJumpChord,
    leaderArmed,
    swallowSpaceKeyUp,
    handlersRef,
  } = args;
  useEffect(() => {
    const vim = createScopedVimDispatcher();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        vim.clear();
        clearSpatialSurfaceG();
      }
      if (remoteViewerOwnsKey(event) || event.defaultPrevented) {
        vim.clear();
        // gs preflight clears the list prefix itself; other exclusive
        // owners must not leave a list-local gh armed behind them.
        clearSpatialSurfaceG();
        return;
      }
      const workspace = workspaceRef.current;
      const { clearPendingJumpChord, clearWorkspaceCommand } = handlersRef.current;
      const { eventElement, normalCommandSink, vimSinkRegionFocused, textEditorOwnsKey } =
        focusedKeyOwner(event);
      // A MUI popup is a keyboard scope of its own, even when its portal
      // sits inside a modal that owns its form keys. Resolve it before the
      // underlying layer, browser chords or workspace navigation.
      if (desktopMenuNavigationKey(event)) {
        vim.clear();
        clearSpatialSurfaceG();
        if (leaderArmed.current) clearWorkspaceCommand();
        clearPendingJumpChord();
        return;
      }
      if (
        interceptImeEscape(event, leaderArmed.current, clearWorkspaceCommand, clearPendingJumpChord)
      )
        return;
      // Locking the editor for an armed leader makes it a command surface.
      // It never overrides the classifier once the input method owns a key.
      if (desktopImeOwnsKey(event)) {
        vim.clear();
        clearSpatialSurfaceG();
        if (
          desktopShouldBlockStaleVimSink({
            targetIsVimSink: normalCommandSink,
            targetRegionFocused: vimSinkRegionFocused,
          })
        )
          event.stopPropagation();
        if (leaderArmed.current) clearWorkspaceCommand();
        if (itemChord.current !== null) globalThis.clearTimeout(itemChord.current);
        itemChord.current = null;
        clearPendingJumpChord();
        return;
      }

      const normal = !textEditorOwnsKey || normalCommandSink || isInputVimNormal(event.target);
      if (
        textEditorOwnsKey &&
        !leaderArmed.current &&
        pendingJumpChord.current === null &&
        workspace.selectedSplitter === null &&
        codeMirrorOwnsTextKey(event, commands.current.values(), normal)
      )
        return;
      const layers = exclusiveLayers();
      const top = layers.at(-1);
      const overlayOwnsKeys = top !== undefined;
      if (overlayOwnsKeys || textEditorOwnsKey || workspace.mode !== "normal" || workspace.selectedSplitter !== null) {
        vim.clear();
        clearSpatialSurfaceG();
      }
      // Browser/OS chords are never translated into modal motions or label
      // continuations. Only registered matching workspace semantics (Save,
      // Reload etc.) may take one, and never behind a layer.
      if (isBrowserChord(event, { normal })) {
        if (leaderArmed.current) clearWorkspaceCommand();
        clearPendingJumpChord();
        if (!overlayOwnsKeys)
          handleDirectCommandKeyDown({
            event,
            workspace,
            commands,
            textEditorOwnsKey,
            normalCommandSink,
          });
        return;
      }
      if (top && (!eventElement || !top.contains(eventElement))) {
        if (leaderArmed.current) clearWorkspaceCommand();
        clearPendingJumpChord();
        return;
      }
      // v4 primitives route their local claims and modes themselves. The
      // legacy modal grammar below remains only for old MUI dialogs.
      if (top?.closest("[data-ui-exclusive-layer]")) {
        if (leaderArmed.current) clearWorkspaceCommand();
        clearPendingJumpChord();
        return;
      }
      if (!leaderArmed.current && handleInputVimKey(event)) {
        clearPendingJumpChord();
        return;
      }
      if (handleRegionMotionKey(event, regionMotionKey(event), workspace, overlayOwnsKeys, leaderArmed.current, clearPendingJumpChord)) return;
      if (handleDeliveryPickerKey(event)) {
        clearPendingJumpChord();
        return;
      }
      if (!leaderArmed.current && overlayOwnsKeys) {
        const modal = popupOwnsKeys() ? null : topmostModal();
        if (modal && handleDesktopModalKey(event, modal)) {
          clearPendingJumpChord();
          return;
        }
      }

      dispatchDesktopCommandPostIme({
        ...args,
        ...handlersRef.current,
        vim,
        event,
        workspace,
        normalCommandSink,
        vimSinkRegionFocused,
        textEditorOwnsKey,
        overlayOwnsKeys,
      });
    };
    return bindCommandKeyEvents(withUiResponseKeydown(onKeyDown, leaderArmed), leaderSpaceKeyUpHandler(swallowSpaceKeyUp), () => {
      vim.clear();
      clearMenuNavigationChord();
      clearPopupKeyboardCursor();
    }, itemChord);
  }, []);
}

function useDesktopLeaderDismissal(
  leaderArmed: React.MutableRefObject<boolean>,
  swallowSpaceKeyUp: React.MutableRefObject<boolean>,
  clearPendingJumpChord: () => void,
  clearWorkspaceCommand: () => void,
): void {
  useEffect(() => installInputVim(), []);
  useEffect(() => {
    installNativeCompositionTracker();
    const dismiss = (event: Event): void => {
      if (
        event.target instanceof Element &&
        (event.target.closest("[data-desktop-leader-menu]") ||
          (event.type === "pointerdown" &&
            event.target.closest("[data-move-pick-strip], [data-move-picking]")))
      ) {
        return;
      }
      if (
        event.type === "pointerdown" &&
        event.target instanceof Element &&
        event.target.closest(
          "[data-desktop-tab], [data-desktop-region='sessions.list'], [data-desktop-pane='sessions']",
        )
      )
        captureLegacyJumpPosition();
      if (leaderArmed.current) clearWorkspaceCommand();
      clearPendingJumpChord();
      if (event.type === "blur") swallowSpaceKeyUp.current = false;
    };
    globalThis.addEventListener("pointerdown", dismiss, true);
    globalThis.addEventListener("compositionstart", dismiss, true);
    globalThis.addEventListener("blur", dismiss);
    globalThis.addEventListener(LEADER_DISARM_EVENT, dismiss);
    return () => {
      globalThis.removeEventListener("pointerdown", dismiss, true);
      globalThis.removeEventListener("compositionstart", dismiss, true);
      globalThis.removeEventListener("blur", dismiss);
      globalThis.removeEventListener(LEADER_DISARM_EVENT, dismiss);
      unlockEditableForLeader();
      delete document.documentElement.dataset.desktopLeader;
    };
  }, [clearPendingJumpChord, clearWorkspaceCommand]);
}

export function DesktopCommandProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const itemChord = useRef<number | null>(null);
  const viewChord = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingJumpChord = useRef<PendingJumpChord | null>(null);
  const leaderArmed = useRef(false);
  const leaderLayerRef = useRef<DesktopLeaderLayer>("root");
  const [leaderLayer, setLeaderLayer] = useState<DesktopLeaderLayer>("root");
  const swallowSpaceKeyUp = useRef(false);
  const [pendingJumpRegion, setPendingJumpRegion] = useState<string | null>(null);
  const hintsRef = useRef<readonly DesktopHint[]>([]);
  const [hints, setHintsState] = useState<readonly DesktopHint[]>([]);
  const setHints = useCallback((next: readonly DesktopHint[]): void => {
    if (hintsRef.current.length === 0 && next.length === 0) return;
    hintsRef.current = next;
    setHintsState(next);
  }, []);
  const workspace = useDesktopWorkspace();
  const topLayer = useDesktopExclusiveLayer();
  const spotlight = useLeaderSpotlightState();
  const { arm: armSpotlight, clear: clearSpotlight, hit: hitLeaderCommand } = spotlight;
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const { commands, value } = useDesktopCommandRegistry(workspaceRef);
  const clearWorkspaceCommand = useCallback((): void => {
    unlockEditableForLeader();
    leaderArmed.current = false;
    document.documentElement.dataset.desktopLeader = "idle";
    clearSpotlight();
    leaderLayerRef.current = "root";
    setLeaderLayer("root");
    if (pendingJumpChord.current === null) setHints([]);
    workspace.setMode("normal");
  }, [clearSpotlight, setHints, workspace.setMode]);
  const armWorkspaceCommand = useCallback(
    (layer: DesktopLeaderLayer = "root"): void => {
      lockEditableForLeader();
      leaderArmed.current = true;
      document.documentElement.dataset.desktopLeader = "armed";
      armSpotlight(layer);
      leaderLayerRef.current = layer;
      setLeaderLayer(layer);
      workspace.setMode("command");
    },
    [armSpotlight, workspace.setMode],
  );
  const clearPendingJumpChord = useCallback((): void => {
    if (pendingJumpChord.current === null) return;
    pendingJumpChord.current = null;
    setPendingJumpRegion(null);
    if (!leaderArmed.current) setHints([]);
  }, [setHints]);
  const armPendingJumpChord = useCallback(
    (region: string, items: readonly HTMLElement[]): void => {
      pendingJumpChord.current = { region };
      setPendingJumpRegion(region);
      setHints(listHints(items));
    },
    [setHints],
  );

  useDesktopLeaderDismissal(
    leaderArmed,
    swallowSpaceKeyUp,
    clearPendingJumpChord,
    clearWorkspaceCommand,
  );

  useEffect(() => {
    const chord = pendingJumpChord.current;
    if (chord && (workspace.mode !== "normal" || workspace.focusedRegion !== chord.region)) {
      clearPendingJumpChord();
    }
  }, [clearPendingJumpChord, workspace.focusedRegion, workspace.mode]);

  const leaderModalRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (workspace.mode !== "command") {
      leaderModalRef.current = null;
      return;
    }
    if (leaderLayer === "modal" && leaderModalRef.current === null)
      leaderModalRef.current = topmostModal();
    if (
      leaderArmed.current &&
      ((topLayer && leaderLayer !== "modal") ||
        (leaderLayer === "modal" && leaderModalRef.current !== topmostModal()))
    )
      clearWorkspaceCommand();
  }, [workspace.mode, leaderLayer, topLayer, clearWorkspaceCommand]);

  const handlersRef = useRef({
    armPendingJumpChord,
    armWorkspaceCommand,
    clearPendingJumpChord,
    clearWorkspaceCommand,
    hitLeaderCommand,
    setHints,
  });
  handlersRef.current = {
    armPendingJumpChord,
    armWorkspaceCommand,
    clearPendingJumpChord,
    clearWorkspaceCommand,
    hitLeaderCommand,
    setHints,
  };

  useDesktopCommandKeydownBridge({
    workspaceRef,
    commands,
    itemChord,
    viewChord,
    pendingJumpChord,
    leaderArmed,
    leaderLayerRef,
    swallowSpaceKeyUp,
    hintsRef,
    handlersRef,
  });

  const leader = useMemo<DesktopLeaderState>(
    () => ({
      armed: workspace.mode === "command",
      layer: leaderLayer,
      open: (layer = "root") => armWorkspaceCommand(layer),
      close: clearWorkspaceCommand,
      hit: hitLeaderCommand,
    }),
    [armWorkspaceCommand, clearWorkspaceCommand, hitLeaderCommand, leaderLayer, workspace.mode],
  );

  return (
    <DesktopCommandContext.Provider value={value}>
      <DesktopLeaderContext.Provider value={leader}>
        <DesktopHintContext.Provider value={hints}>
          <DesktopListJumpContext.Provider value={pendingJumpRegion}>
            <GlobalStyles styles={DESKTOP_FIELD_CURSOR_STYLES} />
            <KeyClaimRoot>
              <DesktopExclusiveLayerContext.Provider value={topLayer}>
                <DesktopPickerSpotlightProvider state={spotlight.state}>
                  {children}
                </DesktopPickerSpotlightProvider>
              </DesktopExclusiveLayerContext.Provider>
            </KeyClaimRoot>
          </DesktopListJumpContext.Provider>
        </DesktopHintContext.Provider>
      </DesktopLeaderContext.Provider>
    </DesktopCommandContext.Provider>
  );
}

export function useDesktopListJumpChord(region: string): boolean {
  return useContext(DesktopListJumpContext) === region;
}
