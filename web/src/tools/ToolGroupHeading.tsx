import { Box } from "@mui/material";
import { toolIcon } from "./ToolTranscriptContext";
import { toolRowPresentation } from "./rowSummary";
import {
  UI_BORDER,
  UI_FONT_FAMILY,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
} from "../ui/tokens/designTokens";
import { tokenVar } from "../ui/themes/variables";
import type { ToolRunRow } from "../transcript/transcriptToolRun";
import { TRANSCRIPT_FIRST_LINE_GLYPH_SX, TRANSCRIPT_LEADING } from "../transcript/transcriptRowChrome";

const ellipsis = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as const;

export function ToolGroupHeading({
  item,
  groupCount,
  groupOutcome,
  groupTone,
  mobile = false,
}: Pick<ToolRunRow, "item" | "groupCount" | "groupOutcome" | "groupTone"> & {
  mobile?: boolean;
}): React.JSX.Element {
  const { title, iconKind } = toolRowPresentation(item);
  const outcomeColor =
    groupTone === "error" || groupTone === "warning"
      ? tokenVar(`status.${groupTone}.fg`)
      : groupTone === "primary"
        ? "primary.main"
        : "text.secondary";
  return (
    <Box
      data-tool-group-header
      data-tool-group-count={groupCount}
      sx={{
        display: "flex",
        alignItems: "baseline",
        gap: mobile ? TRANSCRIPT_LEADING.gap : uiSize(5),
        minWidth: 0,
        fontFamily: UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.sm,
        whiteSpace: "nowrap",
        ...(mobile
          ? { px: TRANSCRIPT_LEADING.inset, py: uiSize(1) }
          : { maxWidth: "45%", flexShrink: 0, borderInlineEnd: UI_BORDER.subtle, pr: uiSize(6) }),
      }}
    >
      {mobile && (
        <Box
          data-transcript-leading-glyph
          sx={{ ...TRANSCRIPT_FIRST_LINE_GLYPH_SX, color: "primary.main" }}
          aria-hidden
        >
          {toolIcon(iconKind, true)}
        </Box>
      )}
      <Box
        component="span"
        sx={{
          ...ellipsis,
          fontWeight: UI_WEIGHT.medium,
          color: "text.primary",
          flexShrink: 1,
        }}
      >
        {title}
      </Box>
      <Box
        component="span"
        data-tool-group-count-label
        sx={{ flexShrink: 0, fontWeight: UI_WEIGHT.medium, color: "text.primary" }}
      >
        {` ×${groupCount}`}
      </Box>
      <Box component="span" sx={{ ...ellipsis, color: outcomeColor }}>
        · {groupOutcome}
      </Box>
    </Box>
  );
}
