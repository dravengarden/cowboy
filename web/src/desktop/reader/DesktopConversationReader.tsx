import { AnchorOutlined, ArrowDownward, PushPinOutlined } from "@mui/icons-material";
import { Box, Stack } from "@mui/material";
import { DesktopModal, DesktopModalBody } from "../DesktopModal";
import { Markdown } from "../../Markdown";
import { Transcript, type TranscriptProps } from "../../Transcript";
import { ExploreTranscript } from "../../explore/ExploreSurface";
import { DesktopProjectionToggle } from "../../explore/ProjectionToggle";
import { DesktopBranchSwitcherTrigger } from "../../LineageBranchSwitcher";
import { ReaderViewport } from "../../ui/workbench/ReaderViewport";
import { UI_FONT_FAMILY, UI_TYPE, uiSize } from "../../ui/tokens/designTokens";
import { ChromeAction, Action, KeyScope, Keycap } from "../../ui";
import type { PaneSlotId } from "../stage/tilingStore";
import { useDesktopReaderController, type ReaderMessageAction } from "./useDesktopReaderController";

export interface DesktopConversationReaderProps extends TranscriptProps {
  paneId?: PaneSlotId | undefined;
  onMessageAction?: (id: string, action: "L" | "o") => void;
  onOpenReply?: (id: string) => void;
}

export function DesktopConversationReader({
  onMessageAction,
  onOpenReply,
  paneId,
  ...props
}: DesktopConversationReaderProps) {
  const reader = useDesktopReaderController(props, onMessageAction, paneId, onOpenReply);
  const inScope = reader.inScope;
  return (
    <KeyScope focused={inScope}>
      <ReaderViewport
        sx={{
          "& > :nth-child(3)": {
            p: 0,
            minWidth: 0,
            overflow: "hidden",
            "& > div": { display: "flex", maxWidth: "none", minHeight: 0 },
          },
        }}
        header={
          <Stack
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            sx={{ fontFamily: UI_FONT_FAMILY.ui }}
          >
            <DesktopProjectionToggle
              projection={reader.projection}
              onChange={reader.changeProjection}
              shortcutActive={inScope}
            />
            {reader.showLineage && <DesktopBranchSwitcherTrigger sessionId={props.sessionId} />}
          </Stack>
        }
        footer={
          <Stack
            sx={{
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.md,
              borderTop: "1px solid",
              borderColor: "divider",
              bgcolor: "background.paper",
            }}
          >
            {reader.cursor && (
              <Stack
                direction="row"
                alignItems="center"
                justifyContent="center"
                gap={0.5}
                sx={{ px: uiSize(8), flexWrap: "wrap" }}
              >
                <Box sx={{ mr: "auto" }}>
                  Message {reader.cursor.index} / {reader.cursor.total}
                </Box>
                {(
                  [
                    ["y", "Copy"],
                    ["Y", "Markdown"],
                    ["B", "Fork"],
                    ["L", "Reply"],
                    ["o", "Open"],
                  ] as const
                ).map(([key, label]) => (
                  <Action
                    key={key}
                    variant="ghost"
                    onClick={() => reader.act(key as ReaderMessageAction)}
                  >
                    {label} <Keycap keys={key} />
                  </Action>
                ))}
              </Stack>
            )}
            <FollowBar
              following={reader.following}
              paneId={paneId}
              newCount={reader.newCount}
              onClick={() => reader.navigate(reader.following ? "toggle-following" : "latest")}
            />
          </Stack>
        }
      >
        <Box
          ref={reader.root}
          data-desktop-region="conversation.transcript"
          data-desktop-navigation="scroll"
          data-desktop-focus-default
          data-ui-conversation-reader
          tabIndex={-1}
          sx={{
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
            <ExploreTranscript {...props} desktop />
          ) : (
            <Transcript
              {...props}
              desktopNavigation
              restoreAnchorKey={reader.transitionAnchorKey}
              onAnchorRestored={reader.anchorRestored}
            />
          )}
        </Box>
      </ReaderViewport>
    </KeyScope>
  );
}

export function FollowBar({
  following,
  newCount,
  onClick,
  paneId,
}: {
  following: boolean;
  paneId?: PaneSlotId | undefined;
  newCount: number;
  onClick: () => void;
}) {
  return (
    <Stack
      data-cockpit-follow={paneId}
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      sx={{ px: uiSize(10), py: uiSize(3), color: "text.secondary" }}
    >
      <Stack direction="row" alignItems="center" gap={0.5}>
        {following ? <AnchorOutlined fontSize="small" /> : <PushPinOutlined fontSize="small" />}
        {following ? "Following" : `Held · ${newCount} new`}
      </Stack>
      <ChromeAction
        icon={following ? <PushPinOutlined /> : <ArrowDownward />}
        label={following ? "Stay here" : "Latest"}
        shortcut={following ? "F" : "G"}
        onClick={onClick}
      />
    </Stack>
  );
}
