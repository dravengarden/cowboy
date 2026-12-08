import { ScrollEdges } from "@cowboy/app-shell";
import { Box, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { UI_ICON, UI_RADIUS, UI_TYPE, UI_TYPOGRAPHY_VARIANTS, uiSize } from "../../ui";
import { tokenVar } from "../../ui/themes/variables";
import { CacheImpactMark } from "../../ui/workbench/CacheImpact";
import { desktopItemFocusBoxShadow } from "../DesktopEmbeddedControl";
import { ModalPane, modalPaneActive } from "../modalCockpitViews";
import { useModalCockpit } from "../../ui/workbench/Overlay";
import { RunConfigPaneActiveContext } from "../RunConfigControls";

export type RunConfigPaneId = "agent" | "tools" | "context";

export function RunConfigPaneCaption({ before, after }: { before: string; after: string }) {
  return (
    <Box
      component="span"
      sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3), flexWrap: "wrap" }}
    >
      <span>{before} ·</span>
      <CacheImpactMark />
      <span>{after}</span>
    </Box>
  );
}

export function RunConfigPane({
  pane,
  active,
  title,
  caption,
  footer,
  children,
}: {
  pane: RunConfigPaneId;
  active: boolean;
  title: string;
  caption: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const reading = useModalCockpit();
  const focused = modalPaneActive(reading, pane, active);
  return (
    <ModalPane
      pane={pane}
      label={pane === "agent" ? "Agent" : pane === "tools" ? "Tools" : "Context"}
      fallbackActive={active}
      initial={active}
      order={pane === "agent" ? 0 : pane === "tools" ? 1 : 2}
      entryMode="normal"
      entry={pane === "agent" ? "[data-config-preset][aria-pressed='true']" : undefined}
      data-config-pane={pane}
      data-config-pane-active={focused ? "true" : "false"}
      sx={{
        gridArea: pane,
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        borderRadius: `${UI_RADIUS.panel}px`,
        bgcolor: tokenVar("surface.canvas"),
        outline: "none",
        "& [data-config-row], & [data-settings-row]": {
          mx: uiSize(-4),
          px: uiSize(4),
          py: uiSize(3),
          borderRadius: `${UI_RADIUS.inset}px`,
        },
        "& [data-config-row][data-config-changed]": {
          bgcolor: tokenVar("status.warning.bg"),
        },
        ...(focused
          ? {
              "& [data-config-row]:not(:has([data-config-preset])):focus-within, & [data-settings-row]:focus-within":
                {
                  bgcolor: tokenVar("accent.bg"),
                  boxShadow: desktopItemFocusBoxShadow,
                },
            }
          : {}),
        // The shared modal strip now reports the focused inline picker;
        // do not render a second live footer for the identical bindings.
        "& [data-context-choices] > [data-input-picker-footer]": { display: "none" },
        "& [data-ui-cache-impact] .MuiSvgIcon-root": {
          width: UI_ICON.xs,
          height: UI_ICON.xs,
          fontSize: UI_ICON.xs,
        },
        "&:has([data-context-workbench='split']) > [data-run-config-replace-card]": {
          display: "none",
        },
      }}
    >
      <Box
        data-run-config-pane-header
        sx={{
          display: "flex",
          alignItems: "baseline",
          flexWrap: "wrap",
          gap: uiSize(6),
          flexShrink: 0,
          px: uiSize(12),
          py: uiSize(7),
          borderBottom: `1px solid ${tokenVar("border.subtle")}`,
          minWidth: 0,
        }}
      >
        <Typography
          data-config-pane-title
          sx={{
            ...UI_TYPOGRAPHY_VARIANTS.overline,
            color: tokenVar(focused ? "accent.fg" : "text.secondary"),
            whiteSpace: "nowrap",
          }}
        >
          {title}
        </Typography>
        <Typography sx={{ fontSize: UI_TYPE.xs, color: tokenVar("text.secondary") }}>
          {caption}
        </Typography>
      </Box>
      <Box
        data-run-config-pane-body
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: "auto",
          display: "flex",
          flexDirection: "column",
          gap: uiSize(6),
          px: uiSize(12),
          py: uiSize(8),
          containerType: "inline-size",
          containerName: "run-config-pane",
          "& > *": { flexShrink: 0 },
          "& > [data-run-config-questions]:empty": { display: "none" },
        }}
      >
        <RunConfigPaneActiveContext.Provider
          value={focused && reading?.mode !== "INPUT" && reading?.mode !== "PICKER"}
        >
          {children}
        </RunConfigPaneActiveContext.Provider>
        <ScrollEdges />
      </Box>
      {footer}
    </ModalPane>
  );
}
