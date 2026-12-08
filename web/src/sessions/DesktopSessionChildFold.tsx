import { ExpandLessOutlined, ExpandMoreOutlined } from "@mui/icons-material";
import { Box } from "@mui/material";
import type React from "react";
import { shortcutKey } from "../desktop/commands/imeShortcut";
import { HintTooltip } from "../HintTooltip";
import { Keycap, LoadingMark, MicroBadge } from "../ui";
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
    <HintTooltip title="Toggle sub-sessions" shortcut="Z" detail={label} describeChild>
      <Box
        component="span"
        role="button"
        tabIndex={0}
        data-desktop-claims="Enter Space"
        data-session-child-fold={parentId}
        data-session-child-fold-tone={tone}
        aria-expanded={expanded}
        aria-keyshortcuts="Z"
        aria-label={`${label} · ${summary.tasks} workers, ${summary.forks} forks${summary.attention ? ` · ${summary.attention} need attention` : ""}`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={trigger}
        onKeyDown={(event) => {
          const key = shortcutKey(event.nativeEvent);
          if (key === null) {
            event.stopPropagation();
            return;
          }
          if (
            !event.repeat &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            (key === "Enter" || key === " ")
          )
            trigger(event);
        }}
        sx={{
          flex: "0 1 auto",
          display: "inline-flex",
          alignItems: "center",
          minWidth: uiSize(18),
          gap: uiSize(2),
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
                    <LoadingMark tone="accent" size={10.5} decorative />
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
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: uiSize(16),
            height: uiSize(16),
            flexShrink: 0,
            borderRadius: `${UI_RADIUS.tail}px`,
            color: tokenVar(tone === "warning" ? "status.warning.fg" : "text.muted"),
            "& svg": { fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm },
          }}
        >
          {expanded ? <ExpandLessOutlined /> : <ExpandMoreOutlined />}
        </Box>
        {tone === "idle" && (
          <Keycap keys="Z" size="xs" sx={{ minWidth: uiSize(12), px: uiSize(2) }} />
        )}
      </Box>
    </HintTooltip>
  );
}
