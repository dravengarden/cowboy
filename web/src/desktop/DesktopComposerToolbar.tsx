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
import type { Status } from "../protocol";
import { COMPOSER_COMMANDS_BY_ID } from "../composerCommands";
import { toggleComposerSourceMode, useComposerSourceMode } from "../composerSourceMode";
import { DesktopCacheGlanceButton } from "../SessionCacheGlanceCue";
import { CacheImpactMark, KeyScope, Keycap, Progress, uiSize } from "../ui";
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

export function DesktopComposerToolbar(props: DesktopComposerToolbarProps): React.JSX.Element {
  const { actions, confirmation } = usePromptSessionActions(props.sessionId, props.status);
  return (
    <DesktopComposerToolbarView
      {...props}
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
  return [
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
      dropdown: moreOpen ? "open" : true,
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
      icon: <Send />,
      active: props.progress,
      shortcut: "Mod+Enter",
      disabled: !ready,
      onClick: props.onSubmit,
    },
  ];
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
            close();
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
  const openMore = (): void => setMoreAnchor(moreRef.current);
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
    canForce: ready && props.canForce,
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
  const specs = deliverySpecs(props, ready, saveReady, scheduleReady, openMore, moreAnchor !== null);
  const menu = [
    ...specs.filter((spec) => folded.includes(spec.id)),
    {
      id: "delivery",
      icon: <CallMergeRounded />,
      label: "Choose delivery mode",
      shortcut: "Alt+Enter",
      disabled: !ready || !props.canForce,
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
          borderTop: 1,
          borderColor: "divider",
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
          onAttach={props.onAttach}
          filePicker={openFile}
          onFormat={format}
          onToggleSourceMode={toggleComposerSourceMode}
        />
        <Box data-composer-delivery onClickCapture={guardToolbarClick}>
          <PromptFoldRow
            specs={specs}
            moreRef={moreRef}
            inScope={scoped}
            stopInScope={!overlayOwnsKeys}
            renderSend={(spec) => (
              <PromptChip
                data-composer-action="send"
                spec={spec}
                ref={props.sendButtonRef}
                inScope={scoped}
                aria-busy={props.pending || undefined}
              />
            )}
            onFolded={(next) =>
              setFolded((prev) => (prev.join("|") === next.join("|") ? prev : next))
            }
          />
        </Box>
        {props.cacheCue && (
          <Box
            sx={{
              display: "flex",
              justifyContent: "flex-end",
              px: uiSize(8),
              "&:empty": { display: "none" },
            }}
          >
            {props.cacheCue}
          </Box>
        )}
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
