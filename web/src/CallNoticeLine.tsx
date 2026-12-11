import { Box, ButtonBase, Typography } from "@mui/material";
import {
  Block,
  CallSplitOutlined,
  CheckCircleOutline,
  ChevronRight,
  ErrorOutline,
} from "@mui/icons-material";
import { glyphSize } from "./surface/desktopSize";
import { openBackgroundTask } from "./backgroundTaskInspectorState";
import {
  type CallNotice,
  callNoticeStateLabel,
  callNoticeTone,
} from "./callNotice";
import { toolCardIconColor, toolCardStatusSx } from "./toolBreath";
import { TOOL_STATUS_ICON_SX, TOOL_STATUS_SLOT_SX, TOOL_TRAILING_SX } from "./ToolStatusSlot";
import { TRANSCRIPT_FIRST_LINE_GLYPH_SX, TRANSCRIPT_LEADING } from "./transcript/transcriptRowChrome";

export { pendingCallNotice } from "./callNotice";

const STATUS_ICONS = {
  success: CheckCircleOutline,
  error: ErrorOutline,
  warning: Block,
} as const;

function noticeCardStatus(tone: "success" | "error" | "warning"): string {
  if (tone === "error") return "failed";
  if (tone === "warning") return "interrupted";
  return "completed";
}

/** Compact system activity with a title and secondary status line.
 *  Standalone transcript rows share ToolCard's borderless tonal surface,
 *  primary leading kind icon, and trailing status icon + chevron.
 *  Embedded queue rows borrow the panel surface instead of nesting a card.
 *  A tap opens that call in the background-task inspector of `sessionId`,
 *  or of the enclosing transcript (`data-transcript-session`). */
export function CallNoticeLine({
  notice,
  sessionId,
  embedded = false,
}: {
  notice: CallNotice;
  sessionId?: string | undefined;
  embedded?: boolean;
}): React.JSX.Element {
  const tone = callNoticeTone(notice);
  const StatusIcon = STATUS_ICONS[tone];
  const cardStatus = noticeCardStatus(tone);
  const title = notice.title ?? notice.callId;
  const state = callNoticeStateLabel(notice);
  return (
    <ButtonBase
      data-call-notice={notice.callId}
      data-call-notice-tone={tone}
      aria-haspopup="dialog"
      aria-label={`Call ${title}: ${state}. Open details`}
      onClick={(event): void => {
        const owner = sessionId ??
          event.currentTarget.closest("[data-transcript-session]")
            ?.getAttribute("data-transcript-session");
        if (owner) {
          openBackgroundTask(
            owner,
            `call:${notice.callId}`,
            "row",
            event.currentTarget,
          );
        }
      }}
      sx={(theme) => ({
        ...(embedded
          ? { border: 0, bgcolor: "transparent", borderRadius: "6px" }
          : {
            position: "relative",
            overflow: "hidden",
            ...toolCardStatusSx(cardStatus, theme),
            borderRadius: 1,
          }),
        width: "100%",
        minWidth: 0,
        ...(embedded
          ? { display: "flex", alignItems: "center", justifyContent: "flex-start", gap: 0.875, px: 1.25 }
          : {
              display: "grid",
              gridTemplateColumns: `${TRANSCRIPT_LEADING.size} minmax(0, 1fr) auto`,
              alignItems: "start",
              alignContent: "center",
              gap: TRANSCRIPT_LEADING.gap,
              px: TRANSCRIPT_LEADING.cardInset,
            }),
        minHeight: 48,
        py: 0.75,
        textAlign: "left",
        "&:hover, &:focus-visible": { bgcolor: "action.hover" },
      })}
    >
      {embedded ? (
        <CallSplitOutlined aria-hidden sx={(theme) => ({
          fontSize: glyphSize(17), color: toolCardIconColor(cardStatus, theme), flexShrink: 0,
        })} />
      ) : (
        <Box component="span" data-transcript-leading-glyph sx={(theme) => ({
          ...TRANSCRIPT_FIRST_LINE_GLYPH_SX, typography: "body2", fontSize: "0.875rem",
          color: toolCardIconColor(cardStatus, theme),
        })}>
          <CallSplitOutlined aria-hidden />
        </Box>
      )}
      <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
        <Typography
          component="span"
          variant="body2"
          noWrap
          title={title}
          sx={{
            display: "block",
            fontSize: "0.875rem",
            fontWeight: 600,
            color: "text.primary",
          }}
        >
          {title}
        </Typography>
        <Typography
          component="span"
          variant="caption"
          noWrap
          sx={{
            display: "block",
            color: "text.secondary",
            fontWeight: 400,
            mt: 0.25,
          }}
        >
          Call · {state}
        </Typography>
      </Box>
      <Box
        component="span"
        sx={TOOL_TRAILING_SX}
      >
        <Box component="span" sx={TOOL_STATUS_SLOT_SX}>
          <StatusIcon
            aria-hidden
            sx={{ ...TOOL_STATUS_ICON_SX, color: `${tone}.main` }}
          />
        </Box>
        <ChevronRight
          aria-hidden
          sx={{ fontSize: "1.1em", color: "text.disabled", opacity: 0.65, flexShrink: 0 }}
        />
      </Box>
    </ButtonBase>
  );
}
