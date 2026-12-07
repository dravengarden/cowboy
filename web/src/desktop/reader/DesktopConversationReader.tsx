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
  VerticalAlignBottomRounded,
} from "@mui/icons-material";
import { Box, Stack, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { useContext, useEffect, useState } from "react";
import { DesktopModal, DesktopModalBody } from "../DesktopModal";
import { Markdown } from "../../Markdown";
import { Transcript, type TranscriptProps } from "../../Transcript";
import { ExploreTranscript } from "../../explore/ExploreSurface";
import {
  captureTranscriptViewportAnchor,
  setTranscriptProjection,
  useExploreSessionState,
  type TranscriptProjection,
} from "../../explore/exploreStore";
import { ReaderViewport } from "../../ui/workbench/ReaderViewport";
import {
  Action,
  CacheImpactMark,
  ChromeAction,
  ChromeGroup,
  isBareEscape,
  KeyClaim,
  KeyLayerGate,
  KeyScope,
  Keycap,
  PaneControlDock,
  PaneControlDockDivider,
  UI_ICON,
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
import { useDesktopReaderController, type ReaderMessageAction } from "./useDesktopReaderController";

export interface ConversationLifecycle {
  stop: { busy: boolean; open: () => void; inScope?: boolean };
  clear?: { open: () => void; inScope?: boolean };
}

export interface DesktopConversationReaderProps extends TranscriptProps {
  paneId?: PaneSlotId | undefined;
  lifecycle?: ConversationLifecycle | undefined;
  onMessageAction?: (id: string, action: "L" | "o") => void;
  onOpenReply?: (id: string) => void;
}

/** The work strip and the reader observe the same per-session projection.
 * Switching views captures the viewport anchor, just as the reader does,
 * without mounting another reader or its timeline subscriptions. */
export function DesktopReaderProjectionToggle({
  sessionId,
  inScope,
  compact,
}: {
  sessionId: string;
  inScope: boolean;
  compact: boolean;
}) {
  const { projection } = useExploreSessionState(sessionId);
  const tokens = useUiTokens();
  return (
    <Stack
      data-desktop-conversation-projection
      data-desktop-shortcut-owner
      direction="row"
      alignItems="center"
      gap={uiSize(compact ? 2 : 3)}
      sx={{
        height: uiSize(26),
        px: uiSize(compact ? 2 : 3),
        flexShrink: 0,
        bgcolor: tokens.surface.panel,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.control}px`,
        boxSizing: "border-box",
      }}
    >
      <ToggleButtonGroup
        exclusive
        size="small"
        value={projection}
        aria-label="Transcript view"
        onChange={(_event, value: TranscriptProjection | null) => {
          if (value)
            setTranscriptProjection(sessionId, value, captureTranscriptViewportAnchor(sessionId));
        }}
        sx={{
          height: uiSize(22),
          "& .MuiToggleButtonGroup-grouped": {
            px: compact ? uiSize(3) : uiSize(7),
            py: 0,
            border: 0,
            borderRadius: `${UI_RADIUS.inset}px !important`,
            fontSize: UI_TYPE.sm,
            textTransform: "none",
            color: tokens.text.secondary,
            "&.Mui-selected, &.Mui-selected:hover": {
              color: tokens.text.primary,
              bgcolor: tokens.surface.elevated,
              boxShadow: tokens.shadow.control,
            },
          },
        }}
      >
        <ToggleButton value="history" aria-label="History" title="History">
          {compact ? <HistoryOutlined sx={{ fontSize: UI_ICON.sm }} /> : "History"}
        </ToggleButton>
        <ToggleButton value="explore" aria-label="Explore" title="Explore">
          {compact ? <AutoStoriesOutlined sx={{ fontSize: UI_ICON.sm }} /> : "Explore"}
        </ToggleButton>
      </ToggleButtonGroup>
      <Keycap keys="V" size="xs" state={inScope ? "available" : "inactive"} />
    </Stack>
  );
}

// Keep the last message and Explore's page controls clear of both dock
// layers. Reserve the same clearance with or without a message cursor.
const DOCK_CLEARANCE = uiSize(80);

/** The reader resolves a copy target from the viewport even without an
 * explicitly focused message. Dismiss its contextual chrome until that
 * target changes, without changing the scroll position or the copy target. */
function useMessageDockCursor(reader: ReturnType<typeof useDesktopReaderController>) {
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const id = reader.cursor?.id ?? null;
  useEffect(() => {
    if (dismissedId !== id) setDismissedId(null);
  }, [dismissedId, id]);
  return {
    cursor: dismissedId === id ? null : reader.cursor,
    clearCursor: () => {
      setDismissedId(id);
      // The contextual button is about to unmount. Keep keyboard focus in
      // the reader instead of letting it fall back to the document body.
      if (document.activeElement?.closest("[data-ui-pane-control-dock-contextual]"))
        reader.root.current?.focus({ preventScroll: true });
    },
  };
}

export function DesktopConversationReader({
  onMessageAction,
  onOpenReply,
  paneId,
  lifecycle,
  ...props
}: DesktopConversationReaderProps) {
  const reader = useDesktopReaderController(props, onMessageAction, paneId, onOpenReply);
  const { cursor, clearCursor } = useMessageDockCursor(reader);
  const layerLive = useContext(DesktopExclusiveLayerContext) === null;
  const ownsEscape = cursor !== null && reader.inScope && layerLive;
  const bottomInset = props.bottomInset
    ? `max(${props.bottomInset}, ${DOCK_CLEARANCE})`
    : DOCK_CLEARANCE;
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
            // Esc dismisses this local surface, not a second global command.
            // The workspace hub yields the region's explicit claim after
            // handling an armed leader; inner controls and modals still win.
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
              clearCursor();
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
              <ExploreTranscript {...props} bottomInset={bottomInset} desktop />
            ) : (
              <Transcript
                {...props}
                bottomInset={bottomInset}
                desktopNavigation
                restoreAnchorKey={reader.transitionAnchorKey}
                onAnchorRestored={reader.anchorRestored}
              />
            )}
            <KeyLayerGate live={layerLive}>
              <FollowBar
                following={reader.following}
                paneId={paneId}
                newCount={reader.newCount}
                inScope={reader.inScope}
                cursor={cursor}
                onMessageAction={reader.act}
                onClearCursor={clearCursor}
                lifecycle={lifecycle}
                onClick={() => reader.navigate(reader.following ? "toggle-following" : "latest")}
              />
            </KeyLayerGate>
          </Box>
        </ReaderViewport>
      </KeyClaim>
    </KeyScope>
  );
}

const CURSOR_ACTIONS = [
  { key: "y", label: "Copy", icon: <ContentCopyOutlined /> },
  { key: "Y", label: "Markdown", icon: <CodeOutlined /> },
  { key: "B", label: "Fork", icon: <CallSplitOutlined /> },
  { key: "L", label: "Reply", icon: <ReplyOutlined /> },
  { key: "o", label: "Open", icon: <OpenInNewOutlined /> },
] as const;

interface MessageFocusProps {
  cursor: { index: number; total: number };
  inScope: boolean;
  onMessageAction?: ((action: ReaderMessageAction) => void) | undefined;
  onClearCursor?: (() => void) | undefined;
}

function MessageFocusBar({ cursor, inScope, onMessageAction, onClearCursor }: MessageFocusProps) {
  return (
    <Stack data-reader-cursor-controls direction="row" alignItems="center" gap={uiSize(4)}>
      <Box component="span" role="status" sx={{ px: uiSize(6), flexShrink: 0 }}>
        Message {cursor.index} / {cursor.total}
      </Box>
      <ChromeGroup label="Message actions">
        {CURSOR_ACTIONS.map(({ key, label, icon }) => (
          <ChromeAction
            key={key}
            label={label}
            icon={icon}
            text={label}
            shortcut={key}
            inScope={inScope}
            onClick={() => onMessageAction?.(key)}
          />
        ))}
      </ChromeGroup>
      {onClearCursor && (
        <Action
          variant="ghost"
          icon={<CloseRounded />}
          shortcut="Esc"
          ariaLabel="Dismiss message actions"
          onClick={onClearCursor}
        />
      )}
    </Stack>
  );
}

function LifecycleControls({
  lifecycle,
  inScope,
}: {
  lifecycle: ConversationLifecycle;
  inScope: boolean;
}) {
  return (
    <>
      <PaneControlDockDivider />
      <Box data-dock-action="stop" sx={{ display: "flex" }} onClickCapture={guardToolbarClick}>
        <ChromeAction
          icon={<Stop />}
          text="Stop"
          label="Stop current turn"
          shortcut={desktopShortcutCaps(DESKTOP_SHORTCUTS.stop).join(" ")}
          scope="global"
          inScope={lifecycle.stop.inScope ?? inScope}
          tone={lifecycle.stop.busy ? "danger" : "neutral"}
          disabled={!lifecycle.stop.busy}
          onClick={lifecycle.stop.open}
        />
      </Box>
      {lifecycle.clear && (
        <Box data-dock-action="clear" sx={{ display: "flex" }} onClickCapture={guardToolbarClick}>
          <ChromeAction
            icon={
              <>
                <CleaningServicesOutlined />
                <CacheImpactMark />
              </>
            }
            text="Clear"
            label="Clear conversation · start with a fresh context"
            shortcut={desktopShortcutCaps(DESKTOP_SHORTCUTS.clear).join(" ")}
            // The chord belongs to both the reader and its bound Prompt.
            scope="global"
            inScope={lifecycle.clear.inScope ?? inScope}
            onClick={lifecycle.clear.open}
          />
        </Box>
      )}
    </>
  );
}

/** Keep the scroll and lifecycle controls in the persistent layer; cursor
 * verbs are a separate floating layer which can only grow upward. */
export function FollowBar({
  following,
  newCount,
  onClick,
  paneId,
  inScope = true,
  cursor = null,
  onMessageAction,
  onClearCursor,
  lifecycle,
}: {
  following: boolean;
  paneId?: PaneSlotId | undefined;
  newCount: number;
  onClick: () => void;
  inScope?: boolean;
  cursor?: { index: number; total: number } | null;
  onMessageAction?: ((action: ReaderMessageAction) => void) | undefined;
  onClearCursor?: (() => void) | undefined;
  lifecycle?: ConversationLifecycle | undefined;
}) {
  return (
    <PaneControlDock
      contextual={
        cursor && (
          <MessageFocusBar
            cursor={cursor}
            inScope={inScope}
            onMessageAction={onMessageAction}
            onClearCursor={onClearCursor}
          />
        )
      }
    >
      {/* The registered Toggle Following command clicks the button in this
          group, never a message verb or lifecycle control. */}
      <Stack
        data-cockpit-follow={paneId}
        data-ui-follow-state={following ? "following" : "held"}
        data-reader-follow-controls
        direction="row"
        alignItems="center"
        gap={uiSize(6)}
        sx={{
          flexShrink: 0,
          pl: uiSize(6),
        }}
      >
        <Stack direction="row" alignItems="center" gap={uiSize(4)} role="status">
          {following ? (
            <VerticalAlignBottomRounded sx={{ fontSize: UI_ICON.sm }} />
          ) : (
            <PushPinOutlined sx={{ fontSize: UI_ICON.sm }} />
          )}
          {following ? "Following" : newCount ? `Held · ${newCount} new` : "Held"}
        </Stack>
        <ChromeAction
          icon={following ? <PushPinOutlined /> : <ArrowDownwardOutlined />}
          label={following ? "Hold scroll position" : "Jump to the latest output and follow"}
          text={following ? "Stay" : "Latest"}
          shortcut={following ? "F" : "G"}
          inScope={inScope}
          active={!following}
          onClick={onClick}
        />
      </Stack>
      {lifecycle && <LifecycleControls lifecycle={lifecycle} inScope={inScope} />}
    </PaneControlDock>
  );
}
