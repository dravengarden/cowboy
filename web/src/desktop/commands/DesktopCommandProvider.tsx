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
import {
  desktopShouldBlockStaleVimSink,
  desktopVimSinkShouldHandleKeys,
} from "../desktopComposerOwnership";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { isImeComposing } from "../vim/imeStatusStore";
import { handleInputVimKey, installInputVim, isInputVimNormal } from "../vim/inputVim";
import { assertChromeShortcutAllowed } from "./chromeShortcutPolicy";
import {
  createCommandRegistryStore,
  DESKTOP_FIELD_CURSOR_STYLES,
  DesktopCommandContext,
  type DesktopCommandInternalContextValue,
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
  desktopSurfaceCommandOwnsKey,
  interceptImeEscape,
  type PendingJumpChord,
  regionMotionAllowed,
} from "./desktopCommandHelpers";
import { dispatchDesktopCommandPostIme } from "./desktopLeaderKeydown";
import {
  codeMirrorOwnsPrintableKey,
  desktopOverlayOwnsShortcuts,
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
import { assertMacShortcutAllowed } from "./macShortcutPolicy";
import { desktopMenuNavigationKey } from "./menuNavigation";
import { handleDesktopModalKey } from "./modalNavigation";
import { regionMotionKey } from "./regionNavigation";
import { isTextEditingTarget } from "./shortcut";
import { assertShortcutRegistrationAllowed } from "./shortcutRegistrationPolicy";
import { desktopWorkspaceSequenceOwnsKey } from "./workspaceShortcuts";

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
    setHints: (next: readonly DesktopHint[]) => void;
  }>;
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
    const onKeyDown = (event: KeyboardEvent): void => {
      if (remoteViewerOwnsKey(event)) return;
      const workspace = workspaceRef.current;
      const { clearPendingJumpChord, clearWorkspaceCommand } = handlersRef.current;
      if (
        interceptImeEscape(event, leaderArmed.current, clearWorkspaceCommand, clearPendingJumpChord)
      ) {
        return;
      }
      if (
        !leaderArmed.current &&
        desktopKeyIntent(event).owner !== "ime" &&
        handleInputVimKey(event)
      ) {
        clearPendingJumpChord();
        return;
      }
      const motion = regionMotionKey(event);
      if (
        motion &&
        !leaderArmed.current &&
        !event.repeat &&
        desktopKeyIntent(event).owner !== "ime" &&
        !desktopOverlayOwnsShortcuts(document) &&
        workspace.selectedSplitter === null &&
        regionMotionAllowed(event.target)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        clearPendingJumpChord();
        if (workspace.focusedRegion === "topbar.controls" && motion === "j") {
          workspace.focusAdjacentRegion(1);
          return;
        }
        const next = desktopRegionInDirection(workspace.focusedRegion, motion);
        if (next) workspace.focusRegion(next);
        return;
      }
      const eventElement = event.target instanceof Element ? event.target : null;
      const normalCommandSink = eventElement?.matches("[data-vim-command-sink]") ?? false;
      const vimSinkRegionFocused = normalCommandSink
        ? eventElement?.closest<HTMLElement>("[data-desktop-region]")?.dataset.desktopFocused ===
          "true"
        : false;
      const textEditorOwnsKey =
        isTextEditingTarget(event.target) &&
        !isInputVimNormal(event.target) &&
        !(
          normalCommandSink &&
          !desktopVimSinkShouldHandleKeys({
            targetIsVimSink: normalCommandSink,
            targetRegionFocused: vimSinkRegionFocused,
          })
        );
      const workspaceSequenceOwnsKey = desktopWorkspaceSequenceOwnsKey(
        event,
        leaderArmed.current,
        isImeComposing(),
      );
      if (!leaderArmed.current && desktopMenuNavigationKey(event)) {
        clearPendingJumpChord();
        return;
      }
      if (desktopKeyIntent(event).owner !== "ime" && handleDeliveryPickerKey(event)) {
        clearPendingJumpChord();
        return;
      }
      if (
        textEditorOwnsKey &&
        !leaderArmed.current &&
        pendingJumpChord.current === null &&
        workspace.selectedSplitter === null &&
        desktopKeyIntent(event).owner === "text" &&
        codeMirrorOwnsPrintableKey(event, commands.current.values(), isMac)
      ) {
        return;
      }
      const overlayOwnsKeys = desktopOverlayOwnsShortcuts(document);
      if (!leaderArmed.current && overlayOwnsKeys && desktopKeyIntent(event).owner !== "ime") {
        const modal = popupOwnsKeys() ? null : topmostModal();
        if (modal && handleDesktopModalKey(event, modal)) {
          clearPendingJumpChord();
          return;
        }
      }
      if (desktopImeOwnsKey(event) && !workspaceSequenceOwnsKey) {
        if (
          desktopShouldBlockStaleVimSink({
            targetIsVimSink: normalCommandSink,
            targetRegionFocused: vimSinkRegionFocused,
          })
        ) {
          event.stopPropagation();
        }
        if (leaderArmed.current) clearWorkspaceCommand();
        if (itemChord.current !== null) {
          globalThis.clearTimeout(itemChord.current);
          itemChord.current = null;
        }
        clearPendingJumpChord();
        return;
      }

      dispatchDesktopCommandPostIme({
        ...args,
        ...handlersRef.current,
        event,
        workspace,
        normalCommandSink,
        vimSinkRegionFocused,
        textEditorOwnsKey,
        overlayOwnsKeys,
      });
    };
    const onKeyUp = swallowLeaderSpaceKeyUp(swallowSpaceKeyUp);
    globalThis.addEventListener("keydown", onKeyDown, true);
    globalThis.addEventListener("keyup", onKeyUp, true);
    return () => {
      globalThis.removeEventListener("keydown", onKeyDown, true);
      globalThis.removeEventListener("keyup", onKeyUp, true);
      if (itemChord.current !== null) {
        globalThis.clearTimeout(itemChord.current);
        itemChord.current = null;
      }
    };
  }, []);
}

export function DesktopCommandProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const storeRef = useRef<ReturnType<typeof createCommandRegistryStore<DesktopCommand>> | null>(
    null,
  );
  if (storeRef.current === null) storeRef.current = createCommandRegistryStore<DesktopCommand>();
  const store = storeRef.current;
  const commands = useRef(store.map);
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
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const clearWorkspaceCommand = useCallback((): void => {
    unlockEditableForLeader();
    leaderArmed.current = false;
    leaderLayerRef.current = "root";
    setLeaderLayer("root");
    if (pendingJumpChord.current === null) setHints([]);
    workspace.setMode("normal");
  }, [setHints, workspace.setMode]);
  const armWorkspaceCommand = useCallback(
    (layer: DesktopLeaderLayer = "root"): void => {
      lockEditableForLeader();
      leaderArmed.current = true;
      leaderLayerRef.current = layer;
      setLeaderLayer(layer);
      workspace.setMode("command");
    },
    [workspace.setMode],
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
  const register = useCallback(
    (command: DesktopCommand): (() => void) => {
      assertMacShortcutAllowed(command.id, command.shortcut);
      assertChromeShortcutAllowed(command.id, command.shortcut, isMac);
      const prefixStroke = command.sequence?.[0];
      if (prefixStroke) {
        assertMacShortcutAllowed("workspace.prefix", prefixStroke);
        assertChromeShortcutAllowed("workspace.prefix", prefixStroke, isMac);
      }
      assertShortcutRegistrationAllowed(command, store.map.values());
      store.map.set(command.id, command);
      store.notify();
      return () => {
        if (store.map.get(command.id) === command) {
          store.map.delete(command.id);
          store.notify();
        }
      };
    },
    [store],
  );
  const execute = useCallback(
    (id: string, { anyScope = false }: { anyScope?: boolean } = {}): boolean => {
      const command = store.map.get(id);
      if (!command || command.when?.() === false) return false;
      if (
        !anyScope &&
        !desktopCommandInScope(
          command,
          workspaceRef.current.focusedPane,
          workspaceRef.current.focusedRegion,
        )
      ) {
        return false;
      }
      command.run();
      return true;
    },
    [store],
  );
  const value = useMemo<DesktopCommandInternalContextValue>(
    () => ({
      register,
      execute,
      list: store.list,
      subscribe: store.subscribe,
      getSnapshot: store.getSnapshot,
    }),
    [execute, register, store],
  );

  useEffect(() => installInputVim(), []);
  useEffect(() => {
    installNativeCompositionTracker();
    const dismiss = (event: Event): void => {
      if (event.target instanceof Element && event.target.closest("[data-desktop-leader-menu]")) {
        return;
      }
      if (leaderArmed.current) clearWorkspaceCommand();
      clearPendingJumpChord();
      if (event.type === "blur") swallowSpaceKeyUp.current = false;
    };
    globalThis.addEventListener("pointerdown", dismiss, true);
    globalThis.addEventListener("blur", dismiss);
    return () => {
      globalThis.removeEventListener("pointerdown", dismiss, true);
      globalThis.removeEventListener("blur", dismiss);
    };
  }, [clearPendingJumpChord, clearWorkspaceCommand]);

  useEffect(() => {
    const chord = pendingJumpChord.current;
    if (chord && (workspace.mode !== "normal" || workspace.focusedRegion !== chord.region)) {
      clearPendingJumpChord();
    }
  }, [clearPendingJumpChord, workspace.focusedRegion, workspace.mode]);

  const handlersRef = useRef({
    armPendingJumpChord,
    armWorkspaceCommand,
    clearPendingJumpChord,
    clearWorkspaceCommand,
    setHints,
  });
  handlersRef.current = {
    armPendingJumpChord,
    armWorkspaceCommand,
    clearPendingJumpChord,
    clearWorkspaceCommand,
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
    }),
    [armWorkspaceCommand, clearWorkspaceCommand, leaderLayer, workspace.mode],
  );

  return (
    <DesktopCommandContext.Provider value={value}>
      <DesktopLeaderContext.Provider value={leader}>
        <DesktopHintContext.Provider value={hints}>
          <DesktopListJumpContext.Provider value={pendingJumpRegion}>
            <GlobalStyles styles={DESKTOP_FIELD_CURSOR_STYLES} />
            {children}
          </DesktopListJumpContext.Provider>
        </DesktopHintContext.Provider>
      </DesktopLeaderContext.Provider>
    </DesktopCommandContext.Provider>
  );
}

export function useDesktopListJumpChord(region: string): boolean {
  return useContext(DesktopListJumpContext) === region;
}
