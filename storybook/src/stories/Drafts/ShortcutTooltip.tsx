import React from "react";
import { Box, Tooltip, type TooltipProps } from "@mui/material";
import { Keycap, Text, UI_RADIUS, useUiTokens, uiSize } from "@cowboy/web/ui";

export interface ShortcutTooltipProps {
  label: string;
  shortcut?: string | undefined;
  detail?: string | undefined;
  placement?: TooltipProps["placement"] | undefined;
  children: React.ReactElement;
}

/**
 * Crisp Curlseal-styled hover tooltip showing action label, optional exact
 * keyboard shortcut keycap, and optional secondary detail line.
 */
export function ShortcutTooltip({
  label,
  shortcut,
  detail,
  placement = "top",
  children,
}: ShortcutTooltipProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <Tooltip
      placement={placement}
      enterDelay={180}
      leaveDelay={40}
      disableHoverListener={false}
      disableTouchListener
      arrow={false}
      title={
        <Box sx={{ display: "flex", flexDirection: "column", gap: "2px", maxWidth: uiSize(240) }}>
          <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(7) }}>
            <Text role="caption" weight={600} sx={{ color: tokens.text.primary, lineHeight: 1.25 }}>
              {label}
            </Text>
            {shortcut ? <Keycap keys={shortcut} size="xs" state="available" /> : null}
          </Box>
          {detail ? (
            <Text role="micro" tone="muted" sx={{ lineHeight: 1.3 }}>
              {detail}
            </Text>
          ) : null}
        </Box>
      }
      slotProps={{
        tooltip: {
          sx: {
            bgcolor: tokens.surface.elevated,
            color: tokens.text.primary,
            border: `1px solid ${tokens.border.strong}`,
            borderRadius: `${String(UI_RADIUS.control)}px`,
            boxShadow: tokens.shadow.overlay,
            px: uiSize(8),
            py: uiSize(5),
            backdropFilter: "blur(12px)",
          },
        },
      }}
    >
      {children}
    </Tooltip>
  );
}
