import {
  ArrowDownward,
  AutoStoriesOutlined,
  CallSplitOutlined,
  CodeOutlined,
  ContentCopyOutlined,
  HistoryOutlined,
  OpenInNewOutlined,
  PauseOutlined,
  ReplyOutlined,
  VerticalAlignBottomRounded,
} from "@mui/icons-material";
import { Box, Stack, ToggleButton, ToggleButtonGroup } from "@mui/material";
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
  ChromeAction,
  KeyScope,
  Keycap,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
} from "../../ui";
import type { PaneSlotId } from "../stage/tilingStore";
import { useDesktopReaderController, type ReaderMessageAction } from "./useDesktopReaderController";

export interface DesktopConversationReaderProps extends TranscriptProps {
  paneId?: PaneSlotId | undefined;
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

// Keep the last message and Explore's page controls clear of the floating
// pill. This scroll clearance never changes with follow or cursor state.
const FOLLOW_CLEARANCE = uiSize(44);

export function DesktopConversationReader({
  onMessageAction,
  onOpenReply,
  paneId,
  ...props
}: DesktopConversationReaderProps) {
  const reader = useDesktopReaderController(props, onMessageAction, paneId, onOpenReply);
  const bottomInset = props.bottomInset
    ? `max(${props.bottomInset}, ${FOLLOW_CLEARANCE})`
    : FOLLOW_CLEARANCE;
  return (
    <KeyScope focused={reader.inScope}>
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
          tabIndex={-1}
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
          <FollowBar
            following={reader.following}
            paneId={paneId}
            newCount={reader.newCount}
            inScope={reader.inScope}
            cursor={reader.cursor}
            onMessageAction={reader.act}
            onClick={() => reader.navigate(reader.following ? "toggle-following" : "latest")}
          />
        </Box>
      </ReaderViewport>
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

/** One floating control surface, not a second row below the transcript.
 * Cursor verbs replace the follow controls without resizing the viewport. */
export function FollowBar({
  following,
  newCount,
  onClick,
  paneId,
  inScope = true,
  cursor = null,
  onMessageAction,
}: {
  following: boolean;
  paneId?: PaneSlotId | undefined;
  newCount: number;
  onClick: () => void;
  inScope?: boolean;
  cursor?: { index: number; total: number } | null;
  onMessageAction?: ((action: ReaderMessageAction) => void) | undefined;
}) {
  const tokens = useUiTokens();
  return (
    <Stack
      data-cockpit-follow={paneId}
      data-ui-follow-state={following ? "following" : "paused"}
      direction="row"
      alignItems="center"
      gap={uiSize(4)}
      sx={{
        position: "absolute",
        bottom: uiSize(10),
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 4,
        maxWidth: `calc(100% - ${uiSize(16)})`,
        px: uiSize(4),
        py: uiSize(2),
        fontFamily: UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.sm,
        color: tokens.text.secondary,
        whiteSpace: "nowrap",
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.panel}px`,
        boxShadow: tokens.shadow.control,
        boxSizing: "border-box",
        overflowX: "auto",
        overflowY: "hidden",
        scrollbarWidth: "none",
        // Pointer/Tab focus on a follow action is not a message cursor.
        // Keep the pressed/focused control in place until focus leaves it,
        // even if entering the reader has just resolved a viewport message.
        "&:has([data-reader-follow-controls]:focus-within) [data-reader-cursor-controls]": {
          display: "none",
        },
      }}
    >
      {/* The registered Toggle Following command can also run from the
          palette while the cursor bar is visible. Keep its existing target
          mounted (without a hit target or keycap) rather than route F to a
          cursor verb. */}
      <Stack
        data-reader-follow-controls
        direction="row"
        alignItems="center"
        gap={uiSize(6)}
        sx={{
          display: cursor ? "none" : "flex",
          "&:focus-within": { display: "flex" },
          flexShrink: 0,
          pl: uiSize(6),
        }}
      >
        <Stack direction="row" alignItems="center" gap={uiSize(4)} role="status">
          {following ? (
            <VerticalAlignBottomRounded sx={{ fontSize: UI_ICON.sm }} />
          ) : (
            <PauseOutlined sx={{ fontSize: UI_ICON.sm }} />
          )}
          {following ? "Following" : newCount > 0 ? `Paused · ${newCount} new` : "Paused"}
        </Stack>
        <ChromeAction
          icon={following ? <PauseOutlined /> : <ArrowDownward />}
          label={following ? "Pause following" : "Jump to latest output"}
          text={following ? "Pause" : "Latest"}
          shortcut={following ? "F" : "G"}
          inScope={inScope}
          active={!following}
          onClick={onClick}
        />
      </Stack>
      {cursor && (
        <Stack
          data-reader-cursor-controls
          direction="row"
          alignItems="center"
          gap={uiSize(4)}
          sx={{ flexShrink: 0 }}
        >
          <Box component="span" role="status" sx={{ px: uiSize(6), flexShrink: 0 }}>
            Message {cursor.index} / {cursor.total}
          </Box>
          {CURSOR_ACTIONS.map(({ key, label, icon }) => (
            <ChromeAction
              key={key}
              label={label}
              icon={icon}
              shortcut={key}
              inScope={inScope}
              onClick={() => onMessageAction?.(key)}
            />
          ))}
        </Stack>
      )}
    </Stack>
  );
}
