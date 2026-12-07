import { ExpandLessOutlined, ExpandMoreOutlined } from "@mui/icons-material";
import { Box } from "@mui/material";
import type React from "react";
import { LoadingMark, MicroBadge } from "../ui";
import { UI_FONT_FAMILY, UI_ICON, UI_RADIUS, uiSize } from "../ui/tokens/designTokens";
import { tokenVar } from "../ui/themes/variables";
import type { SessionChildSummary } from "./SessionListChildRows";

export function DesktopSessionChildFold({
  parentId,
  summary,
  expanded,
  tone,
  label,
  trigger,
}: {
  parentId: string;
  summary: SessionChildSummary;
  expanded: boolean;
  tone: "warning" | "active" | "idle";
  label: string;
  trigger: (event: React.SyntheticEvent) => void;
}) {
  return (
    <Box
      component="span"
      role="button"
      tabIndex={0}
      data-desktop-claims="Enter Space"
      data-session-child-fold={parentId}
      data-session-child-fold-tone={tone}
      aria-expanded={expanded}
      aria-label={`${label} · ${summary.tasks} workers, ${summary.forks} forks${summary.attention ? ` · ${summary.attention} need attention` : ""}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={trigger}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") trigger(event);
      }}
      sx={{
        flex: "1 1 auto",
        display: "flex",
        alignItems: "center",
        minWidth: uiSize(18),
        gap: uiSize(3),
        cursor: "pointer",
        borderRadius: `${UI_RADIUS.tail}px`,
        "& [role='note']": { fontFamily: UI_FONT_FAMILY.mono },
        "&:hover [data-child-fold-chevron]": {
          color: tokenVar("text.primary"),
          bgcolor: tokenVar("element.hover"),
        },
        "&:focus-visible": { outline: `1px solid ${tokenVar("border.focusItem")}` },
      }}
    >
      <Box
        component="span"
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(3),
          minWidth: 0,
          flex: "0 1 auto",
          overflowX: "auto",
          overflowY: "hidden",
          scrollbarWidth: "none",
          "&::-webkit-scrollbar": { display: "none" },
        }}
      >
        {summary.tasks > 0 && (
          <MicroBadge
            id="workers"
            label={`${summary.tasks} linked worker sessions`}
            count={`↳ ${summary.tasks}`}
            tone="info"
            icon={
              summary.active > 0 ? (
                <Box
                  component="span"
                  data-session-child-fold-spinner="true"
                  sx={{ display: "inline-flex" }}
                >
                  <LoadingMark tone="info" size={10} decorative />
                </Box>
              ) : undefined
            }
          />
        )}
        {summary.forks > 0 && (
          <MicroBadge
            id="forks"
            label={`${summary.forks} linked forks`}
            count={`⑂ ${summary.forks}`}
            tone="warning"
          />
        )}
      </Box>
      <Box
        component="span"
        data-child-fold-chevron
        sx={{
          ml: "auto",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: uiSize(18),
          height: uiSize(16),
          flexShrink: 0,
          borderRadius: `${UI_RADIUS.tail}px`,
          color: tokenVar(tone === "warning" ? "status.warning.fg" : "text.muted"),
          "& svg": { fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm },
        }}
      >
        {expanded ? <ExpandLessOutlined /> : <ExpandMoreOutlined />}
      </Box>
    </Box>
  );
}
