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
import { TOOL_GROUP_RAIL_SX, TRANSCRIPT_FIRST_LINE_GLYPH_SX, TRANSCRIPT_GLYPH_ICON_SX, TRANSCRIPT_LEADING } from "../transcript/transcriptRowChrome";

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
  if (mobile) return <MobileToolGroupHeading title={title} iconKind={iconKind} groupCount={groupCount}
    groupOutcome={groupOutcome} outcomeColor={outcomeColor} />;
  return (
    <Box
      data-tool-group-header
      data-tool-group-count={groupCount}
      sx={{
        display: "flex",
        alignItems: "baseline",
        gap: uiSize(5),
        minWidth: 0,
        fontFamily: UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.sm,
        whiteSpace: "nowrap",
        maxWidth: "45%", flexShrink: 0, borderInlineEnd: UI_BORDER.subtle, pr: uiSize(6),
      }}
    >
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

// Mobile: a quiet caption above the group's touch rows, not a competing row.
// The glyph starts the rail that threads each child's status dot. Every row
// already shows its own status, so a clean "all ok" is omitted; counts of
// failed, interrupted or running children and evidenced time remain.
function MobileToolGroupHeading({
  title,
  iconKind,
  groupCount,
  groupOutcome,
  outcomeColor,
}: {
  title: string;
  iconKind: ReturnType<typeof toolRowPresentation>["iconKind"];
  groupCount: number | undefined;
  groupOutcome: string | undefined;
  outcomeColor: string;
}): React.JSX.Element {
  const outcome = (groupOutcome ?? "").replace(/^all ok(?: · )?/, "");
  const dot = (
    <Box component="span" aria-hidden sx={{ color: "text.disabled", flexShrink: 0 }}>
      ·
    </Box>
  );
  return (
    <Box
      data-tool-group-header
      data-tool-group-count={groupCount}
      sx={{
        position: "relative",
        overflow: "hidden",
        display: "flex",
        alignItems: "baseline",
        gap: uiSize(3),
        minWidth: 0,
        px: TRANSCRIPT_LEADING.inset,
        pt: uiSize(4),
        pb: uiSize(1),
        fontFamily: UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.xs,
        lineHeight: 1.4,
        color: "text.secondary",
        whiteSpace: "nowrap",
      }}
    >
      <Box
        data-transcript-leading-glyph
        sx={{
          ...TRANSCRIPT_FIRST_LINE_GLYPH_SX,
          position: "relative",
          mr: `calc(${TRANSCRIPT_LEADING.gap} - ${uiSize(3)})`,
          color: "text.secondary",
          // Quieter than a row's kind glyph; the column and rail stay aligned.
          "& > .MuiSvgIcon-root": { ...TRANSCRIPT_GLYPH_ICON_SX, transform: "scale(0.85)" },
          "&::after": { ...TOOL_GROUP_RAIL_SX, top: `calc(100% + ${uiSize(1.5)})`, bottom: "-100vh" },
        }}
        aria-hidden
      >
        {toolIcon(iconKind, true)}
      </Box>
      <Box component="span" sx={{ ...ellipsis, fontWeight: UI_WEIGHT.medium, color: "text.primary", flexShrink: 1 }}>
        {title}
      </Box>
      {dot}
      <Box component="span" data-tool-group-count-label sx={{ flexShrink: 0 }}>
        {`${groupCount} calls`}
      </Box>
      {outcome && (
        <>
          {dot}
          <Box component="span" sx={{ ...ellipsis, color: outcomeColor }}>
            {outcome}
          </Box>
        </>
      )}
    </Box>
  );
}
