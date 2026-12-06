import { AnchorOutlined, ArrowDownward, PushPinOutlined } from "@mui/icons-material";
import { Box, Button, Stack } from "@mui/material";
import { DesktopModal, DesktopModalBody } from "../DesktopModal";
import { Markdown } from "../../Markdown";
import { Transcript, type TranscriptProps } from "../../Transcript";
import { ExploreTranscript } from "../../explore/ExploreSurface";
import { DesktopProjectionToggle } from "../../explore/ProjectionToggle";
import { DesktopBranchSwitcherTrigger } from "../../LineageBranchSwitcher";
import { ReaderViewport } from "../../ui/workbench/ReaderViewport";
import { UI_FONT_FAMILY, UI_TYPE, uiSize } from "../../ui/tokens/designTokens";
import { useDesktopReaderController, type ReaderMessageAction } from "./useDesktopReaderController";

export interface DesktopConversationReaderProps extends TranscriptProps {
  onMessageAction?: (id: string, action: "L" | "o") => void;
}

export function DesktopConversationReader({
  onMessageAction,
  ...props
}: DesktopConversationReaderProps) {
  const reader = useDesktopReaderController(props, onMessageAction);
  return (
    <ReaderViewport
      sx={{
        "& > :nth-child(3)": {
          p: 0,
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
            shortcutActive
          />
          <DesktopBranchSwitcherTrigger sessionId={props.sessionId} />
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
                <Button
                  key={key}
                  size="small"
                  onClick={() => reader.act(key as ReaderMessageAction)}
                >
                  {label} {key}
                </Button>
              ))}
            </Stack>
          )}
          <FollowBar
            following={reader.following}
            newCount={reader.newCount}
            onClick={() => reader.navigate(reader.following ? "toggle-following" : "latest")}
          />
        </Stack>
      }
    >
      <Box
        ref={reader.root}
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
          <Transcript {...props} desktopNavigation />
        )}
      </Box>
    </ReaderViewport>
  );
}

export function FollowBar({
  following,
  newCount,
  onClick,
}: {
  following: boolean;
  newCount: number;
  onClick: () => void;
}) {
  return (
    <Stack
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      sx={{ px: uiSize(10), py: uiSize(3), color: "text.secondary" }}
    >
      <Stack direction="row" alignItems="center" gap={0.5}>
        {following ? <AnchorOutlined fontSize="small" /> : <PushPinOutlined fontSize="small" />}
        {following ? "Following" : `Held · ${newCount} new`}
      </Stack>
      <Button
        size="small"
        startIcon={following ? <PushPinOutlined /> : <ArrowDownward />}
        onClick={onClick}
      >
        {following ? "Stay here F" : "Latest G"}
      </Button>
    </Stack>
  );
}
