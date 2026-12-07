import { flushSync } from "react-dom";
import { type ReactNode, type RefObject, useContext, useRef, useState } from "react";
import { Box, Menu, MenuItem, ListItemIcon, ListItemText } from "@mui/material";
import {
  AlternateEmail,
  AttachFile,
  CallMergeRounded,
  CallSplitOutlined,
  CleaningServicesOutlined,
  Compress,
  EditNoteOutlined,
  MoreHoriz,
  Schedule,
  Send,
  Stop,
  SkipNextRounded,
} from "@mui/icons-material";
import type { ComposerEditorHandle } from "../ComposerEditor";
import type { SessionMeta, Status } from "../protocol";
import { useCallApproval } from "../callApproval";
import { sessionAttentionLabel } from "../sessionAttentionModel";
import { useConnected } from "../useDeliveryAndQueueStore";
import { COMPOSER_COMMANDS_BY_ID } from "../composerCommands";
import { toggleComposerSourceMode, useComposerSourceMode } from "../composerSourceMode";
import { DesktopCacheGlanceButton } from "../SessionCacheGlanceCue";
import { CacheImpactMark, KeyScope, Keycap, Progress, useUiTokens } from "../ui";
import { useDesktopWorkspace } from "./DesktopWorkspaceController";
import { DesktopExclusiveLayerContext } from "./commands/desktopLayerState";
import { DESKTOP_SHORTCUTS } from "./commands/workspaceShortcuts";
import { desktopCompositionActive } from "./commands/keyIntent";
import { DesktopEditorFormatRow } from "./DesktopEditorFormatRow";
import type { DesktopSessionActions } from "./useDesktopSessionActions";
import { usePromptSessionActions } from "./prompt/usePromptSessionActions";
import { PromptSessionConfirm } from "./prompt/PromptSessionConfirm";
import { usePromptToolbarCommands } from "./prompt/usePromptToolbarCommands";
import { guardToolbarClick, PromptChip, type PromptChipSpec, promptKey } from "./prompt/PromptChip";
import { PromptFoldRow } from "./prompt/PromptFoldRow";
import { shortcutKey } from "./commands/imeShortcut";
import { activePaneSurface } from "./stage/tilingStore";
import { useOptionalStage } from "./tiling/stageContext";
import { writableSession } from "./tiling/stageModel";
import type { DesktopStageController } from "./tiling/useDesktopStageController";
import { useDesktopPromptRailCounts, useDesktopSessionById } from "./useDesktopStoreControllers";

export interface DesktopComposerToolbarProps {
  sessionId: string;
  status: Status;
  editorRef: RefObject<ComposerEditorHandle | null>;
  sendButtonRef: RefObject<HTMLButtonElement | null>;
  canInsert: boolean;
  sendable: boolean;
  canSave?: boolean;
  canSchedule?: boolean;
  canJumpFront: boolean;
  /** Legacy contextual-force hint; explicit delivery is available whenever Send is ready. */
  canForce: boolean;
  canCurrentTurn?: boolean;
  onCurrentTurn?: () => void;
  pending: boolean;
  progress: boolean;
  primaryAction?: "submit" | "save";
  sendLabel: "Send" | "Send & switch" | "Queue" | "Send…" | "Enqueue" | "Save" | "Deliver…";
  sendIcon?: ReactNode;
  sendDescription: string;
  saveLabel?: string;
  saveTitle?: string;
  saveIcon?: ReactNode;
  scheduleLabel?: string;
  scheduleTitle?: string;
  unavailableReason: string;
  overlayOpen: boolean;
  onAttach: () => void;
  onSaveDraft: () => void;
  onSchedule: () => void;
  onJumpFront: () => void;
  onForce: () => void;
  onSubmit: () => void;
  onFork?: (() => void) | undefined;
}

/** Choose the primary action from the bound session's state, not from whether
 * the runtime offers Steer. The Workbench's onSubmit commits directly and
 * onForce opens its existing, source-pinned delivery picker. */
export function promptSubmitUsesPicker(
  props: Pick<DesktopComposerToolbarProps, "status" | "primaryAction" | "sendLabel">,
  {
    session,
    connected,
    queueCount,
    callApproval,
  }: {
    session: SessionMeta | undefined;
    connected: boolean;
    queueCount: number;
    callApproval: boolean;
  },
): boolean {
  if (props.primaryAction === "save") return false;
  const status = session?.status ?? props.status;
  return (
    status === "busy" ||
    status === "starting" ||
    props.sendLabel === "Queue" ||
    props.sendLabel === "Enqueue" ||
    props.sendLabel === "Send…" ||
    props.sendLabel === "Deliver…" ||
    queueCount > 0 ||
    callApproval ||
    // Standalone toolbar consumers without a loaded session supply their own
    // delivery presentation. A bound session must also account for connectivity
    // and attention, including requests that outlive the running turn.
    (!!session &&
      (!connected ||
        !!session.paused ||
        !!sessionAttentionLabel(
          session,
          false,
          session.awaiting?.inputs ?? Number(!!session.awaiting?.needs_owner),
        )))
  );
}

export function DesktopComposerToolbar(props: DesktopComposerToolbarProps): React.JSX.Element {
  const { actions, confirmation } = usePromptSessionActions(props.sessionId, props.status);
  const session = useDesktopSessionById(props.sessionId);
  const { queued } = useDesktopPromptRailCounts(props.sessionId);
  const connected = useConnected();
  const callApproval = useCallApproval(props.sessionId) !== null;
  const opensDelivery = promptSubmitUsesPicker(props, {
    session,
    connected,
    queueCount: queued,
    callApproval,
  });
  return (
    <DesktopComposerToolbarView
      {...props}
      sendLabel={opensDelivery ? "Deliver…" : props.sendLabel}
      sendDescription={opensDelivery ? "Choose delivery mode" : props.sendDescription}
      sendIcon={opensDelivery ? undefined : props.sendIcon}
      onSubmit={opensDelivery ? props.onForce : props.onSubmit}
      session={{ ...actions, dialogs: <PromptSessionConfirm data={confirmation} /> }}
      cacheCue={<DesktopCacheGlanceButton sessionId={props.sessionId} />}
    />
  );
}

type ToolbarViewProps = Omit<DesktopComposerToolbarProps, "sessionId" | "status"> & {
  session: DesktopSessionActions;
  cacheCue?: ReactNode;
};

function compactReading(compact: NonNullable<DesktopSessionActions["compact"]>) {
  if (compact.stale || compact.size <= 0) return undefined;
  return Math.max(0, Math.min(100, Math.round((compact.used * 100) / compact.size)));
}

function quietDeliveryActions(specs: readonly PromptChipSpec[]): PromptChipSpec[] {
  return specs.map((spec) => ({
    ...spec,
    ghost: spec.tone !== "primary",
    // At normal Prompt widths keep only context, overflow and Send (plus
    // Stop when its conversation dock isn't visible).
    // Wider panes recover the optional inline actions with their keys.
    foldBelow: spec.foldRank !== undefined && spec.id !== "compact" ? 500 : undefined,
  }));
}

/** Cockpit v4 reserves space for the Work Stage in its geometry. Check the
 * actual visible tiles, not the preferred pane widths: Zoom, a Review or
 * document tab, or a pinned target in another tab can hide the bound
 * conversation even though the stage itself is still visible. */
type ConversationDockStage = Pick<DesktopStageController, "root" | "sessions" | "visiblePanes"> & {
  prompt: Pick<DesktopStageController["prompt"], "bound">;
};

export function promptConversationDockVisible(stage: ConversationDockStage | null): boolean {
  if (!stage || stage.root?.system || !stage.prompt.bound) return false;
  const sessionId = stage.prompt.bound.sessionId;
  return (
    writableSession(stage.sessions.get(sessionId)) &&
    stage.visiblePanes.some((pane) => {
      const surface = activePaneSurface(pane);
      return surface?.kind === "session" && surface.sessionId === sessionId;
    })
  );
}

export function partitionPromptDelivery(
  specs: readonly PromptChipSpec[],
  folded: readonly string[],
  dockVisible: boolean,
) {
  return {
    row: dockVisible ? specs.filter(({ id }) => id !== "stop" && id !== "clear") : specs,
    overflow: specs.filter(
      ({ id }) =>
        id === "draft" ||
        id === "schedule" ||
        folded.includes(id) ||
        (dockVisible && id === "clear"),
    ),
  };
}

function deliverySpecs(
  props: ToolbarViewProps,
  ready: boolean,
  saveReady: boolean,
  scheduleReady: boolean,
  openMore: () => void,
  moreOpen: boolean,
): PromptChipSpec[] {
  const { session } = props;
  const canSteer = ready && session.stop.busy && props.canCurrentTurn && !!props.onCurrentTurn;
  const compact = session.compact;
  const percent = compact && compactReading(compact);
  const specs: PromptChipSpec[] = [
    ...(session.stop.busy
      ? [
          {
            id: "steer",
            label: "Steer · join the running turn",
            icon: <CallMergeRounded />,
            shortcut: "Mod+Shift+Enter",
            foldRank: 0,
            disabled: !canSteer,
            onClick: () => props.onCurrentTurn?.(),
          },
        ]
      : []),
    {
      id: "draft",
      icon: props.saveIcon ?? <EditNoteOutlined />,
      label: props.saveTitle ?? "Save as Session draft",
      shortcut: DESKTOP_SHORTCUTS.saveDraft,
      foldRank: 5,
      disabled: !saveReady,
      onClick: props.onSaveDraft,
    },
    {
      id: "schedule",
      icon: <Schedule />,
      label: props.scheduleTitle ?? "Schedule send",
      path: "H",
      foldRank: 4,
      disabled: !scheduleReady,
      onClick: props.onSchedule,
    },
    {
      id: "run-next",
      icon: <SkipNextRounded />,
      label: "Run next · queue first",
      path: "J",
      foldRank: 3,
      disabled: !ready || !props.canJumpFront,
      onClick: props.onJumpFront,
    },
    ...(compact
      ? [
          {
            id: "compact",
            label: compact.title,
            shortcut: DESKTOP_SHORTCUTS.compact,
            foldRank: 7,
            icon:
              percent === undefined ? (
                <Compress />
              ) : (
                <Progress variant="ring" value={percent} size={14} />
              ),
            reading: compact.stale ? "—" : percent !== undefined ? `${percent}%` : undefined,
            disabled: compact.running,
            onClick: compact.open,
          },
        ]
      : []),
    ...(session.clear
      ? [
          {
            id: "clear",
            icon: (
              <>
                <CleaningServicesOutlined />
                <CacheImpactMark />
              </>
            ),
            label: "Clear conversation · start with a fresh context",
            shortcut: DESKTOP_SHORTCUTS.clear,
            foldRank: 2,
            onClick: session.clear.open,
          },
        ]
      : []),
    ...(props.onFork
      ? [
          {
            id: "fork",
            icon: <CallSplitOutlined />,
            label: "Fork session",
            path: "TF",
            foldRank: 1,
            onClick: props.onFork,
          },
        ]
      : []),
    {
      id: "overflow",
      active: moreOpen,
      icon: <MoreHoriz />,
      label: "More prompt actions",
      path: "E",
      onClick: openMore,
    },
    {
      id: "stop",
      icon: <Stop />,
      label: "Stop current turn",
      shortcut: DESKTOP_SHORTCUTS.stop,
      tone: session.stop.busy ? "error" : "neutral",
      disabled: !session.stop.busy,
      onClick: session.stop.open,
    },
    {
      id: "send",
      tone: "primary",
      label: props.primaryAction === "save" ? "Save queued changes" : props.sendDescription,
      icon: props.sendIcon ?? <Send />,
      active: props.progress,
      shortcut: "Mod+Enter",
      disabled: !ready,
      onClick: props.onSubmit,
    },
  ];
  return quietDeliveryActions(specs);
}

function ActionMenu({
  anchor,
  close,
  specs,
}: {
  anchor: HTMLElement | null;
  close: () => void;
  specs: readonly PromptChipSpec[];
}) {
  return (
    <Menu
      open={anchor !== null}
      anchorEl={anchor}
      onClose={close}
      slotProps={{ list: { onClickCapture: guardToolbarClick } }}
      anchorOrigin={{ vertical: "top", horizontal: "left" }}
      transformOrigin={{ vertical: "bottom", horizontal: "left" }}
    >
      {specs.map((item) => (
        <MenuItem
          key={item.id}
          disabled={item.disabled}
          onClick={() => {
            // Retire this menu's focus owner before opening another picker.
            flushSync(close);
            item.onClick();
          }}
        >
          <ListItemIcon>{item.icon}</ListItemIcon>
          <ListItemText>{item.label}</ListItemText>
          {promptKey(item) && <Keycap keys={promptKey(item)!} state="inactive" size="xs" />}
        </MenuItem>
      ))}
    </Menu>
  );
}

function FileMenu({
  anchor,
  close,
  reference,
  attach,
}: {
  anchor: HTMLElement | null;
  close: () => void;
  reference: () => void;
  attach: () => void;
}) {
  function choose(action: () => void) {
    if (desktopCompositionActive()) return;
    flushSync(close);
    action();
  }
  return (
    <Menu
      open={anchor !== null}
      anchorEl={anchor}
      onClose={close}
      anchorOrigin={{ vertical: "top", horizontal: "left" }}
      transformOrigin={{ vertical: "bottom", horizontal: "left" }}
      slotProps={{
        list: {
          onClickCapture: guardToolbarClick,
          onKeyDownCapture: (event: React.KeyboardEvent<HTMLElement>) => {
            const key = shortcutKey(event.nativeEvent)?.toLowerCase();
            if (
              event.repeat ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              (key !== "r" && key !== "a")
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            choose(key === "r" ? reference : attach);
          },
        },
      }}
    >
      <MenuItem onClick={() => choose(reference)}>
        <ListItemIcon>
          <AlternateEmail />
        </ListItemIcon>
        <ListItemText>Reference workspace file</ListItemText>
        <Keycap keys="R" />
      </MenuItem>
      <MenuItem onClick={() => choose(attach)}>
        <ListItemIcon>
          <AttachFile />
        </ListItemIcon>
        <ListItemText>Attach / upload local file</ListItemText>
        <Keycap keys="A" />
      </MenuItem>
    </Menu>
  );
}

/** Live production editor toolbar, also rendered directly by browser fixtures. */
export function DesktopComposerToolbarView(props: ToolbarViewProps): React.JSX.Element {
  const { session } = props;
  const workspace = useDesktopWorkspace();
  const dockVisible = promptConversationDockVisible(useOptionalStage());
  const tokens = useUiTokens();
  const sourceMode = useComposerSourceMode();
  const overlayOwnsKeys = useContext(DesktopExclusiveLayerContext) !== null || props.overlayOpen;
  const formatRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [formatAnchor, setFormatAnchor] = useState<HTMLElement | null>(null);
  const [fileAnchor, setFileAnchor] = useState<HTMLElement | null>(null);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [folded, setFolded] = useState<readonly string[]>([]);
  const scoped = !overlayOwnsKeys && workspace.focusedRegion === "prompt.composer";
  const ready = props.sendable && !props.pending;
  const canInsert = props.canInsert;
  const saveReady = (props.canSave ?? props.sendable) && !props.pending;
  const scheduleReady = (props.canSchedule ?? true) && ready;
  const openMore = (): void => {
    moreRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    setMoreAnchor(moreRef.current);
  };
  const openFile = (): void =>
    setFileAnchor(
      toolbarRef.current?.querySelector<HTMLElement>('[data-composer-action="attach"]') ??
        formatRef.current,
    );
  const format = (id: string): void => {
    if (desktopCompositionActive()) return;
    const editor = props.editorRef.current;
    if (editor) COMPOSER_COMMANDS_BY_ID[id]?.run({ editor, attach: props.onAttach });
  };
  const slash = (): void => props.editorRef.current?.insertTrigger("/");
  const reference = (): void => props.editorRef.current?.insertTrigger("@");
  usePromptToolbarCommands({
    ready,
    saveReady,
    scheduleReady,
    canInsert,
    canJumpFront: ready && props.canJumpFront,
    canForce: ready,
    canSteer: Boolean(ready && session.stop.busy && props.canCurrentTurn && props.onCurrentTurn),
    canFork: !!props.onFork,
    submit: props.onSubmit,
    steer: () => props.onCurrentTurn?.(),
    save: props.onSaveDraft,
    schedule: props.onSchedule,
    slash,
    reference,
    file: openFile,
    attach: props.onAttach,
    front: props.onJumpFront,
    delivery: props.onForce,
    fork: () => props.onFork?.(),
    more: openMore,
    formatMenu: () => setFormatAnchor(formatRef.current),
    format,
  });
  const specs = deliverySpecs(
    props,
    ready,
    saveReady,
    scheduleReady,
    openMore,
    moreAnchor !== null,
  );
  const { row, overflow } = partitionPromptDelivery(specs, folded, dockVisible);
  const menu = [
    ...overflow,
    {
      id: "delivery-mode",
      icon: <CallMergeRounded />,
      label: "Choose delivery mode",
      shortcut: "Alt+Enter",
      disabled: !ready,
      onClick: props.onForce,
    },
  ];
  return (
    <KeyScope focused={scoped}>
      <Box
        ref={toolbarRef}
        data-desktop-composer-toolbar
        sx={{
          containerType: "inline-size",
          containerName: "prompt-format",
          borderTop: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.subtle,
          minWidth: 0,
          flexShrink: 0,
          "& [data-composer-action-label]": { display: "none" },
        }}
      >
        <DesktopEditorFormatRow
          kind="session"
          ariaLabel="Prompt editing"
          menuId="desktop-composer-formatting"
          canInsert={canInsert}
          canAttach={canInsert}
          sourceMode={sourceMode}
          scoped={scoped}
          sourceScope={scoped}
          prefixAvailable={scoped}
          overlayOwnsKeys={overlayOwnsKeys}
          moreRef={formatRef}
          moreAnchor={formatAnchor}
          onMoreOpen={setFormatAnchor}
          onMoreClose={() => setFormatAnchor(null)}
          onSlash={slash}
          onReference={reference}
          onAttach={props.onAttach}
          onFormat={format}
          onToggleSourceMode={toggleComposerSourceMode}
        />
        <Box data-composer-delivery onClickCapture={guardToolbarClick}>
          <PromptFoldRow
            specs={row}
            moreRef={moreRef}
            cacheCue={props.cacheCue}
            inScope={scoped}
            stopInScope={!overlayOwnsKeys}
            renderSend={(spec) => (
              <PromptChip
                data-composer-action="send"
                spec={spec}
                ref={props.sendButtonRef}
                inScope={scoped}
                aria-busy={props.pending || undefined}
                aria-haspopup={props.sendLabel === "Deliver…" ? "menu" : undefined}
              />
            )}
            onFolded={(next) =>
              setFolded((prev) => (prev.join("|") === next.join("|") ? prev : next))
            }
          />
        </Box>
        <FileMenu
          anchor={fileAnchor}
          close={() => setFileAnchor(null)}
          reference={reference}
          attach={props.onAttach}
        />
        <ActionMenu anchor={moreAnchor} close={() => setMoreAnchor(null)} specs={menu} />
        {session.dialogs}
      </Box>
    </KeyScope>
  );
}
