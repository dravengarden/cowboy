import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import {
  UI_FONT_FAMILY,
  UI_ICON,
  UI_MOTION,
  UI_RADIUS,
  type UiTone,
  uiSize,
  UI_TYPE, UI_WEIGHT } from "../tokens/designTokens";
import { Keycap } from "../primitives/Keycap";
import { OpensChevron } from "../primitives/OpensChevron";
import { StatusDot } from "../primitives/StatusBadge";
import { useUiTokens } from "../primitives/useUiTokens";

export interface RunConfigSummaryItem {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly tone?: UiTone | undefined;
}

export interface RunConfigStripProps {
  /** Ordered compact config values (e.g. Full access · 6.2 Sol · Max · Default · Fast off · Suggestions on). */
  items: readonly RunConfigSummaryItem[];
  /**
   * - `bar`: Full Desktop summary strip anchored to the active Prompt workbench.
   * - `compact`: Short StatusLine fallback when Prompt is hidden or zoomed out.
   * - `pill`: Lightweight Mobile floating top-left chip.
   */
  density?: "bar" | "compact" | "pill" | undefined;
  /** Optional leading icon (e.g. sliders/tune glyph). */
  icon?: ReactNode | undefined;
  /** Explicit Desktop shortcut keycap (default `␣TR`). */
  shortcut?: string | undefined;
  /** Highlights the strip when unapplied edits are staged. */
  dirty?: boolean | undefined;
  onOpen: () => void;
  sx?: SxProps<Theme> | undefined;
}

function RunConfigPill({
  items,
  dirty,
  onOpen,
  sx,
}: {
  items: readonly RunConfigSummaryItem[];
  dirty: boolean;
  onOpen: () => void;
  sx?: SxProps<Theme> | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const brief = items.slice(0, 3);
  const hasHighPriv = items.some((i) => i.tone === "warning" || i.tone === "error");
  return (
    <ButtonBase
      data-ui-run-config-strip="pill"
      aria-label="Open session run configuration"
      onClick={onOpen}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(6),
          height: uiSize(34),
          px: uiSize(10),
          maxWidth: "60%",
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: tokens.surface.panel,
          border: `1px solid ${dirty ? tokens.accent.softBorder : tokens.border.strong}`,
          boxShadow: tokens.shadow.control,
          color: tokens.text.primary,
          minWidth: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <StatusDot tone={dirty ? "accent" : hasHighPriv ? "warning" : "success"} size={6} />
      <Box
        component="span"
        sx={{
          fontSize: UI_TYPE.sm,
          fontWeight: UI_WEIGHT.strong,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          minWidth: 0,
        }}
      >
        {brief.map((i) => i.value).join(" · ")}
      </Box>
      <OpensChevron />
    </ButtonBase>
  );
}

function RunConfigCompact({
  items,
  icon,
  shortcut,
  dirty,
  onOpen,
  sx,
}: {
  items: readonly RunConfigSummaryItem[];
  icon?: ReactNode | undefined;
  shortcut?: string | undefined;
  dirty: boolean;
  onOpen: () => void;
  sx?: SxProps<Theme> | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const brief = items.slice(0, 3);
  return (
    <ButtonBase
      data-ui-run-config-strip="compact"
      aria-label="Open session run configuration"
      onClick={onOpen}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(6),
          height: uiSize(22),
          px: uiSize(7),
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          bgcolor: tokens.surface.panel,
          border: `1px solid ${dirty ? tokens.accent.softBorder : tokens.border.subtle}`,
          color: tokens.text.secondary,
          fontSize: UI_TYPE.xs,
          fontWeight: UI_WEIGHT.strong,
          whiteSpace: "nowrap",
          "&:hover": { borderColor: tokens.border.strong, color: tokens.text.primary },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {icon ? (
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            fontSize: UI_ICON.sm,
            color: tokens.accent.fg,
            flexShrink: 0,
            "& .MuiSvgIcon-root": { fontSize: "inherit" },
          }}
        >
          {icon}
        </Box>
      ) : null}
      <span>{brief.map((i) => i.value).join(" · ")}</span>
      {shortcut ? <Keycap keys={shortcut} size="xs" /> : null}
      {/* L68: it opens the Run Config modal, like the bar form. */}
      <OpensChevron />
    </ButtonBase>
  );
}

/**
 * Session-scoped Run Configuration summary strip & trigger for the Global
 * Run Configuration Modal (`␣TR`).
 */
export function RunConfigStrip({
  items,
  density = "bar",
  icon,
  shortcut = "␣TR",
  dirty = false,
  onOpen,
  sx,
}: RunConfigStripProps): React.JSX.Element {
  const tokens = useUiTokens();

  if (density === "pill") {
    return <RunConfigPill items={items} dirty={dirty} onOpen={onOpen} sx={sx} />;
  }
  if (density === "compact") {
    return (
      <RunConfigCompact
        items={items}
        icon={icon}
        shortcut={shortcut}
        dirty={dirty}
        onOpen={onOpen}
        sx={sx}
      />
    );
  }

  return (
    <ButtonBase
      data-ui-run-config-strip="bar"
      aria-label="Open session run configuration"
      onClick={onOpen}
      sx={[
        {
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(8),
          minHeight: uiSize(30),
          px: uiSize(10),
          py: uiSize(4),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: dirty ? tokens.accent.focusFill : tokens.surface.panel,
          border: `1px solid ${dirty ? tokens.accent.softBorder : tokens.border.subtle}`,
          color: tokens.text.primary,
          textAlign: "left",
          transition: `border-color ${UI_MOTION.instant}, background-color ${UI_MOTION.instant}`,
          "@media (hover: hover)": {
            "&:hover": {
              borderColor: tokens.border.strong,
              bgcolor: tokens.surface.elevated,
            },
          },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(6),
          minWidth: 0,
          flex: 1,
          overflow: "hidden",
        }}
      >
        {icon ? (
          <Box
            component="span"
            sx={{
              display: "inline-flex",
              color: tokens.accent.fg,
              flexShrink: 0,
              fontSize: UI_ICON.md,
              "& .MuiSvgIcon-root": { fontSize: "inherit" },
            }}
          >
            {icon}
          </Box>
        ) : null}
        <Box
          component="span"
          sx={{
            display: "block",
            minWidth: 0,
            flex: 1,
            overflow: "hidden",
            whiteSpace: "nowrap",
            textOverflow: "ellipsis",
            fontSize: UI_TYPE.sm,
            lineHeight: 1.35,
          }}
        >
          {items.map((item, idx) => (
            <Box key={item.id} component="span">
              {idx > 0 ? (
                <Box
                  component="span"
                  sx={{ color: tokens.text.muted, opacity: 0.55, mx: uiSize(4) }}
                >
                  ·
                </Box>
              ) : null}
              <Box
                component="span"
                title={`${item.label}: ${item.value}`}
                sx={{
                  fontWeight: idx < 3 ? UI_WEIGHT.strong : UI_WEIGHT.medium,
                  fontFamily: idx === 1 ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
                  color:
                    item.tone && item.tone !== "neutral"
                      ? tokens.tones[item.tone].fg
                      : idx < 3
                        ? tokens.text.primary
                        : tokens.text.secondary,
                }}
              >
                {item.value}
              </Box>
            </Box>
          ))}
        </Box>
      </Box>

      <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(5), flexShrink: 0 }}>
        {shortcut ? (
          <Keycap keys={shortcut} size="xs" state={dirty ? "active" : "available"} />
        ) : null}
        <OpensChevron />
      </Box>
    </ButtonBase>
  );
}
