import { Box, type SxProps, type Theme } from "@mui/material";
import { HintTooltip } from "../../HintTooltip";
import { PaneSplitter } from "../../ui";
import { DESKTOP_SHORTCUTS } from "../commands/workspaceShortcuts";
import { useDesktopStage } from "./stageContext";
import type { StageSplit } from "./stageGeometry";
import { useStageSplitter } from "./useStageSplitter";

export function DesktopStageSplitter({ id, sx }: { id: StageSplit; sx?: SxProps<Theme> }) {
  const stage = useDesktopStage();
  const ctrl = useStageSplitter(id);
  const ratio = id === "columns" ? stage.state.columnRatio : stage.state.rowRatio;
  const width = id === "sidebar" ? stage.geometry.sidebarW : stage.geometry.promptW;
  const valueLabel =
    id === "columns" || id === "rows"
      ? `${Math.round(ratio * 100)}%`
      : `${Math.round(width / stage.geometry.scale)} px`;
  return (
    <HintTooltip
      title={`Resize ${id}`}
      shortcut={DESKTOP_SHORTCUTS.resize}
      detail={`Drag or double-click to reset · ⌥⇧${ctrl.vertical ? "H/L" : "J/K"}`}
      tooltipGroup="toolbar"
      placement={ctrl.vertical ? "right" : "bottom"}
      suppressed={ctrl.active}
    >
      <Box
        data-cockpit-splitter={id}
        data-desktop-keys="own"
        tabIndex={0}
        aria-label={`Resize ${id}`}
        onFocus={() => ctrl.setActive(true)}
        onBlur={() => ctrl.setActive(false)}
        onKeyDown={ctrl.keydown}
        sx={[
          {
            position: "relative",
            minWidth: 0,
            minHeight: 0,
            flexShrink: 0,
            width: ctrl.vertical ? "1px" : "100%",
            height: ctrl.vertical ? "100%" : "1px",
            outline: "none",
            zIndex: ctrl.active ? 24 : 8,
          },
          ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
        ]}
      >
        <PaneSplitter
          id={id}
          orientation={ctrl.vertical ? "vertical" : "horizontal"}
          label={`Resize ${id}`}
          active={ctrl.active}
          valueLabel={valueLabel}
          onDelta={ctrl.delta}
          onReset={() => stage.resetSplit(id)}
        />
      </Box>
    </HintTooltip>
  );
}
