import {
  ArrowDownwardOutlined,
  AutoStoriesOutlined,
  CallSplitOutlined,
  CleaningServicesOutlined,
  CloseRounded,
  CodeOutlined,
  ContentCopyOutlined,
  HistoryOutlined,
  OpenInNewOutlined,
  PushPinOutlined,
  ReplyOutlined,
  Stop,
} from "@mui/icons-material";
import { Box, Stack } from "@mui/material";
import { type ComponentProps, useContext, useId, useRef, useState } from "react";
import { DesktopModal, DesktopModalBody } from "../DesktopModal";
import { GitForkIcon } from "../../GitForkIcon";
import { HintTooltip } from "../../HintTooltip";
import { Markdown } from "../../Markdown";
import { DesktopAsleepIndicator } from "../../SessionStatusBarView";
import { Transcript, type TranscriptProps } from "../../Transcript";
import { ExploreTranscript } from "../../explore/ExploreSurface";
import type { TranscriptProjection } from "../../explore/exploreStore";
import { ReaderViewport } from "../../ui/workbench/ReaderViewport";
import {
  ChromeAction,
  isBareEscape,
  KeyClaim,
  KeyLayerGate,
  KeyScope,
  PaneControlDock,
  PaneControlDockDivider,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
} from "../../ui";
import { desktopShortcutCaps } from "../commands/DesktopKeycap";
import { DesktopExclusiveLayerContext } from "../commands/desktopLayerState";
import { isKeyOwnedElsewhere } from "../commands/desktopKeyOwnership";
import { DESKTOP_SHORTCUTS } from "../commands/workspaceShortcuts";
import { guardToolbarClick } from "../prompt/PromptChip";
import type { PaneSlotId } from "../stage/tilingStore";
import {
  MessageJumpPopover,
  MessageJumpTrigger,
  type TranscriptMessage,
} from "./MessageJumpPopover";
import {
  type DockDensity,
  type DockOverflowItem,
  DockOverflowPopover,
  DockOverflowTrigger,
  useDockDensity,
} from "./DockOverflowPopover";
import {
  useDesktopReaderController,
  type ReaderMessageAction,
  type ReaderMessageCursor,
} from "./useDesktopReaderController";

export interface ConversationLifecycle {
  stop: { busy: boolean; open: () => void; inScope?: boolean };
  clear?: { open: () => void; inScope?: boolean };
}

export interface DesktopConversationReaderProps extends TranscriptProps {
  paneId?: PaneSlotId | undefined;
  lifecycle?: ConversationLifecycle | undefined;
  onMessageAction?: (id: string, action: "L" | "o") => void;
  onOpenReply?: (id: string) => void;
  onOpenBranches?: (() => void) | undefined;
}

// A single constant clearance for the floating row, independent of whether
// a message is focused or the reader is following the live edge.
const DOCK_CLEARANCE = uiSize(48);

export function DesktopConversationReader({
  onMessageAction,
  onOpenReply,
  onOpenBranches,
  paneId,
  lifecycle,
  ...props
}: DesktopConversationReaderProps) {
  const reader = useDesktopReaderController(props, onMessageAction, paneId, onOpenReply);
  const layerLive = useContext(DesktopExclusiveLayerContext) === null;
  const ownsEscape = reader.cursor !== null && reader.inScope && layerLive;
  const bottomInset = props.bottomInset
    ? `max(${props.bottomInset}, ${DOCK_CLEARANCE})`
    : DOCK_CLEARANCE;
  const viewportOverlay = (
    <>
      {props.status === "exited" && <DesktopAsleepIndicator />}
      <KeyLayerGate live={layerLive}>
        <FollowBar
          following={reader.following}
          paneId={paneId}
          newCount={reader.newCount}
          inScope={reader.inScope}
          paneFocused={reader.focused}
          cursor={reader.cursor}
          messages={reader.messages}
          onMessageAction={reader.act}
          onClearCursor={reader.clearCursor}
          onJump={reader.jumpToMessage}
          projection={reader.projection}
          onToggleProjection={() =>
            reader.changeProjection(reader.projection === "history" ? "explore" : "history")
          }
          onOpenBranches={onOpenBranches}
          lifecycle={lifecycle}
          onClick={() => reader.navigate(reader.following ? "toggle-following" : "latest")}
        />
      </KeyLayerGate>
    </>
  );
  return (
    <KeyScope focused={reader.inScope}>
      <KeyClaim keys={["Esc"]} active={ownsEscape}>
        <ReaderViewport
          sx={{
            "& > :first-child": {
              p: 0,
              minWidth: 0,
              overflow: "hidden",
              "& > div": { display: "flex", maxWidth: "none", minHeight: 0 },
            },
          }}
        >
          <Box
            ref={reader.root}
            data-desktop-region="conversation.transcript"
            data-desktop-navigation="scroll"
            data-desktop-focus-default
            data-ui-conversation-reader
            data-desktop-claims={ownsEscape ? "Esc" : undefined}
            tabIndex={-1}
            // The workspace hub yields this local Esc claim after handling
            // an armed leader. An open popover/modal owns Esc before the reader.
            onKeyDown={(event) => {
              if (
                !ownsEscape ||
                event.defaultPrevented ||
                !isBareEscape(event.nativeEvent) ||
                isKeyOwnedElsewhere(event.nativeEvent, {
                  owner: reader.root.current,
                  appLevelKey: "Esc",
                })
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              reader.clearCursor();
            }}
            sx={{
              position: "relative",
              display: "flex",
              flex: 1,
              minHeight: 0,
              minWidth: 0,
              fontSize: UI_TYPE.lg,
              lineHeight: 1.6,
              "& [data-message-action-bar]": { display: "none" },
            }}
          >
            <DesktopModal open={reader.reply !== null} onClose={reader.closeReply} title="Message">
              <DesktopModalBody>
                <Markdown text={reader.reply ?? ""} />
              </DesktopModalBody>
            </DesktopModal>
            {reader.projection === "explore" ? (
              <ExploreTranscript
                {...props}
                bottomInset={bottomInset}
                desktop
                viewportOverlay={viewportOverlay}
                desktopMessageJump={reader.messageJump}
              />
            ) : (
              <Transcript
                {...props}
                bottomInset={bottomInset}
                desktopNavigation
                restoreAnchorKey={reader.transitionAnchorKey}
                onAnchorRestored={reader.anchorRestored}
                viewportOverlay={viewportOverlay}
                desktopMessageJump={reader.messageJump}
              />
            )}
          </Box>
        </ReaderViewport>
      </KeyClaim>
    </KeyScope>
  );
}

const CURSOR_ACTIONS = [
  { key: "y", label: "Copy message", icon: <ContentCopyOutlined /> },
  { key: "Y", label: "Copy as Markdown", icon: <CodeOutlined /> },
  { key: "B", label: "Fork from this message", icon: <CallSplitOutlined /> },
  { key: "L", label: "Open message as a reply document", icon: <ReplyOutlined /> },
  { key: "o", label: "Open resource in this message", icon: <OpenInNewOutlined /> },
] as const;

/** A real disabled button keeps both the slot and its inactive keycap.
 * The wrapper makes rich hover hints available even on disabled buttons. */
function DockAction(props: Omit<ComponentProps<typeof ChromeAction>, "text" | "nativeTitle">) {
  const [hintAnchor, setHintAnchor] = useState<HTMLElement | null>(null);
  return (
    <Box
      component="span"
      onPointerEnter={(event) => setHintAnchor(event.currentTarget)}
      onPointerLeave={() => setHintAnchor(null)}
      onFocus={(event) => setHintAnchor(event.currentTarget)}
      onBlur={() => setHintAnchor(null)}
      sx={{ display: "inline-flex" }}
    >
      <ChromeAction {...props} nativeTitle={false} />
      {/* The fixed slots are always mounted, but a tray of eleven closed
          MUI Poppers is unnecessary work on every reader switch. Mount only
          the out-of-flow hint for a hovered/focused slot, on its real anchor. */}
      {hintAnchor && (
        <HintTooltip
          open
          placement="top"
          title={`${props.label} · ${props.shortcut}`}
          disableHoverListener
          disableFocusListener
          disableTouchListener
          disableInteractive
          slotProps={{ popper: { anchorEl: hintAnchor } }}
          onClose={() => setHintAnchor(null)}
        >
          <span aria-hidden style={{ display: "none" }} />
        </HintTooltip>
      )}
    </Box>
  );
}

function MessageFocusActions({
  cursor,
  inScope,
  hideKeycap,
  onMessageAction,
  onClearCursor,
}: {
  cursor: ReaderMessageCursor | null;
  inScope: boolean;
  hideKeycap: boolean;
  onMessageAction: (action: ReaderMessageAction) => void;
  onClearCursor: () => void;
}) {
  return (
    <Stack
      data-reader-cursor-controls=""
      role="group"
      aria-label="Message actions"
      direction="row"
      alignItems="center"
      gap={uiSize(3)}
    >
      {CURSOR_ACTIONS.map(({ key, label, icon }) => (
        <DockAction
          key={key}
          label={label}
          icon={icon}
          shortcut={key}
          hideKeycap={hideKeycap}
          disabled={!cursor?.actions.includes(key)}
          inScope={inScope}
          onClick={() => onMessageAction(key)}
        />
      ))}
      <DockAction
        icon={<CloseRounded />}
        shortcut="Esc"
        label="Dismiss message actions"
        hideKeycap={hideKeycap}
        disabled={!cursor}
        inScope={inScope}
        onClick={onClearCursor}
      />
    </Stack>
  );
}

function LifecycleControls({
  lifecycle,
  inScope,
  hideKeycap,
}: {
  lifecycle?: ConversationLifecycle | undefined;
  inScope: boolean;
  hideKeycap: boolean;
}) {
  return (
    <>
      <Box data-dock-action="stop" sx={{ display: "flex" }} onClickCapture={guardToolbarClick}>
        <DockAction
          icon={<Stop />}
          label="Stop current turn"
          shortcut={desktopShortcutCaps(DESKTOP_SHORTCUTS.stop).join(" ")}
          hideKeycap={hideKeycap}
          scope="global"
          inScope={lifecycle?.stop.inScope ?? inScope}
          tone={lifecycle?.stop.busy ? "danger" : "neutral"}
          disabled={!lifecycle?.stop.busy}
          onClick={() => lifecycle?.stop.open()}
        />
      </Box>
      <Box data-dock-action="clear" sx={{ display: "flex" }} onClickCapture={guardToolbarClick}>
        <DockAction
          icon={<CleaningServicesOutlined />}
          label="Clear conversation · start with a fresh context"
          shortcut={desktopShortcutCaps(DESKTOP_SHORTCUTS.clear).join(" ")}
          hideKeycap={hideKeycap}
          // The chord belongs to both the reader and its bound Prompt.
          scope="global"
          inScope={lifecycle?.clear?.inScope ?? inScope}
          disabled={!lifecycle?.clear}
          onClick={() => lifecycle?.clear?.open()}
        />
      </Box>
    </>
  );
}

function ViewControls({
  projection,
  inScope,
  paneFocused,
  hideKeycap,
  onToggleProjection,
  onOpenBranches,
}: {
  projection: TranscriptProjection;
  inScope: boolean;
  paneFocused: boolean;
  hideKeycap: boolean;
  onToggleProjection: () => void;
  onOpenBranches?: (() => void) | undefined;
}) {
  const history = projection === "history";
  return (
    <>
      <Box data-desktop-conversation-projection={projection} sx={{ display: "flex" }}>
        <DockAction
          label={history ? "Switch to Explore view" : "Switch to History view"}
          icon={history ? <AutoStoriesOutlined /> : <HistoryOutlined />}
          shortcut="V"
          hideKeycap={hideKeycap}
          active={!history}
          inScope={inScope}
          onClick={onToggleProjection}
        />
      </Box>
      <Box data-desktop-branch-switcher="" sx={{ display: "flex" }}>
        <DockAction
          label="Branches & lineage"
          icon={<GitForkIcon />}
          shortcut="␣SB"
          hideKeycap={hideKeycap}
          inScope={paneFocused}
          disabled={!onOpenBranches}
          onClick={() => onOpenBranches?.()}
        />
      </Box>
    </>
  );
}

function FollowControl({
  following,
  newCount,
  paneId,
  inScope,
  hideKeycap,
  onClick,
}: {
  following: boolean;
  newCount: number;
  paneId?: PaneSlotId | undefined;
  inScope: boolean;
  hideKeycap: boolean;
  onClick: () => void;
}) {
  const tokens = useUiTokens();
  const label = following
    ? "Stay here (hold auto-follow)"
    : newCount
      ? `Jump to latest (${newCount} new)`
      : "Jump to latest";
  const showUnread = !following && newCount > 0;
  return (
    <Box
      data-cockpit-follow={paneId}
      data-ui-follow-state={following ? "following" : "held"}
      data-reader-follow-controls=""
      sx={{ display: "flex" }}
    >
      <DockAction
        icon={
          showUnread ? (
            <Box
              component="span"
              sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3) }}
            >
              <ArrowDownwardOutlined />
              <Box
                component="span"
                data-reader-new-count=""
                aria-hidden
                sx={{
                  px: uiSize(4),
                  height: uiSize(14),
                  display: "inline-grid",
                  placeItems: "center",
                  fontSize: UI_TYPE.xs,
                  lineHeight: 1,
                  fontVariantNumeric: "tabular-nums",
                  color: tokens.accent.fg,
                  bgcolor: tokens.accent.softBg,
                  borderRadius: `${UI_RADIUS.inset}px`,
                }}
              >
                {newCount > 99 ? "99+" : newCount}
              </Box>
            </Box>
          ) : following ? (
            <PushPinOutlined />
          ) : (
            <ArrowDownwardOutlined />
          )
        }
        label={label}
        shortcut={following ? "F" : "G"}
        hideKeycap={hideKeycap}
        inScope={inScope}
        active={!following}
        onClick={onClick}
      />
    </Box>
  );
}

function buildDockOverflowItems({
  cursor,
  inScope,
  paneFocused,
  projection,
  onMessageAction,
  onClearCursor,
  onToggleProjection,
  onOpenBranches,
}: {
  cursor: ReaderMessageCursor | null;
  inScope: boolean;
  paneFocused: boolean;
  projection: TranscriptProjection;
  onMessageAction: (action: ReaderMessageAction) => void;
  onClearCursor: () => void;
  onToggleProjection: () => void;
  onOpenBranches?: (() => void) | undefined;
}): DockOverflowItem[] {
  const history = projection === "history";
  return [
    ...CURSOR_ACTIONS.map(({ key, label, icon }) => ({
      id: `msg-${key}`,
      label,
      icon,
      shortcut: key,
      disabled: !cursor?.actions.includes(key),
      inScope,
      section: "message" as const,
      onSelect: () => onMessageAction(key),
    })),
    {
      id: "msg-esc",
      label: "Dismiss message actions",
      icon: <CloseRounded />,
      shortcut: "Esc",
      disabled: !cursor,
      inScope,
      section: "message",
      onSelect: onClearCursor,
    },
    {
      id: "view-projection",
      label: history ? "Switch to Explore view" : "Switch to History view",
      icon: history ? <AutoStoriesOutlined /> : <HistoryOutlined />,
      shortcut: "V",
      active: !history,
      inScope,
      section: "view",
      onSelect: onToggleProjection,
    },
    {
      id: "view-branches",
      label: "Branches & lineage",
      icon: <GitForkIcon />,
      shortcut: "␣SB",
      disabled: !onOpenBranches,
      inScope: paneFocused,
      section: "view",
      onSelect: () => onOpenBranches?.(),
    },
  ];
}

/** All controls live in one row, regardless of cursor or session state. */
export function FollowBar({
  following,
  newCount,
  onClick,
  paneId,
  inScope = true,
  paneFocused = inScope,
  cursor,
  messages,
  onMessageAction,
  onClearCursor,
  onJump,
  projection,
  onToggleProjection,
  onOpenBranches,
  lifecycle,
  densityOverride,
}: {
  following: boolean;
  paneId?: PaneSlotId | undefined;
  newCount: number;
  onClick: () => void;
  inScope?: boolean | undefined;
  paneFocused?: boolean | undefined;
  cursor: ReaderMessageCursor | null;
  messages: readonly TranscriptMessage[];
  onMessageAction: (action: ReaderMessageAction) => void;
  onClearCursor: () => void;
  onJump: (key: string) => void;
  projection: TranscriptProjection;
  onToggleProjection: () => void;
  onOpenBranches?: (() => void) | undefined;
  lifecycle?: ConversationLifecycle | undefined;
  densityOverride?: DockDensity | undefined;
}) {
  const [jumpOpen, setJumpOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const overflowRef = useRef<HTMLButtonElement>(null);
  const jumpId = useId();
  const overflowId = useId();
  const density = useDockDensity(hostRef, densityOverride);
  const hideKeycap = density !== "full";
  const narrow = density === "narrow";
  const dismissJump = (restoreFocus: boolean) => {
    setJumpOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };
  const dismissOverflow = (restoreFocus: boolean) => {
    setOverflowOpen(false);
    if (restoreFocus) overflowRef.current?.focus({ preventScroll: true });
  };
  const overflowItems = narrow
    ? buildDockOverflowItems({
        cursor,
        inScope,
        paneFocused,
        projection,
        onMessageAction,
        onClearCursor,
        onToggleProjection,
        onOpenBranches,
      })
    : [];
  return (
    <PaneControlDock
      hostRef={hostRef}
      density={density}
      overlay={
        jumpOpen ? (
          <MessageJumpPopover
            id={jumpId}
            messages={messages}
            currentKey={cursor?.key}
            triggerRef={triggerRef}
            onDismiss={dismissJump}
            onSelect={(key) => {
              dismissJump(false);
              onJump(key);
            }}
          />
        ) : narrow && overflowOpen ? (
          <DockOverflowPopover
            id={overflowId}
            items={overflowItems}
            triggerRef={overflowRef}
            onDismiss={dismissOverflow}
          />
        ) : null
      }
    >
      <MessageJumpTrigger
        id={jumpId}
        triggerRef={triggerRef}
        open={jumpOpen}
        index={cursor?.index}
        total={messages.length}
        onClick={() => {
          setOverflowOpen(false);
          setJumpOpen((open) => !open);
        }}
      />
      <PaneControlDockDivider />
      {narrow ? (
        <DockOverflowTrigger
          triggerRef={overflowRef}
          open={overflowOpen}
          controlsId={overflowId}
          onClick={() => {
            setJumpOpen(false);
            setOverflowOpen((open) => !open);
          }}
        />
      ) : (
        <>
          <MessageFocusActions
            cursor={cursor}
            inScope={inScope}
            hideKeycap={hideKeycap}
            onMessageAction={onMessageAction}
            onClearCursor={onClearCursor}
          />
          <PaneControlDockDivider />
          <ViewControls
            projection={projection}
            inScope={inScope}
            paneFocused={paneFocused}
            hideKeycap={hideKeycap}
            onToggleProjection={onToggleProjection}
            onOpenBranches={onOpenBranches}
          />
        </>
      )}
      <PaneControlDockDivider />
      <FollowControl
        following={following}
        newCount={newCount}
        paneId={paneId}
        inScope={inScope}
        hideKeycap={hideKeycap}
        onClick={onClick}
      />
      <LifecycleControls lifecycle={lifecycle} inScope={inScope} hideKeycap={hideKeycap} />
    </PaneControlDock>
  );
}
