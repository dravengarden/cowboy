import React from "react";
import { Box, Chip, Paper, Stack, Typography, useTheme } from "@mui/material";
import preview from "../../../.storybook/preview";
import { appearancePalette } from "@cowboy/web/appearanceThemes";
import { desktopFocusBoundary, desktopFocusFill } from "@cowboy/web/theme";
import { getFontPreset } from "@cowboy/web/fonts";
import { useReadingSettings } from "@cowboy/web/readingSettings";

const CURATED_CURLSEAL_IDS = [
  { id: "curlseal-026", label: "26 · Lilac Flow (Default)" },
  { id: "curlseal-001", label: "01 · Cobalt Flat" },
  { id: "curlseal-008", label: "08 · Forest Flat" },
  { id: "curlseal-016", label: "16 · Amber Flat" },
  { id: "curlseal-033", label: "33 · Tide Flow" },
  { id: "curlseal-042", label: "42 · Ember Flow" },
] as const;

function DesignTokensBoard() {
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const reading = useReadingSettings();
  const activeFont = getFontPreset(reading.fontVariant);

  return (
    <Box
      sx={{
        p: { xs: 2, md: 3 },
        pt: "calc(var(--apple-safe-area-top, 0px) + 16px)",
        pb: "calc(var(--apple-safe-area-bottom, 0px) + 24px)",
        maxWidth: 980,
        mx: "auto",
        display: "grid",
        gap: 2.5,
      }}
    >
      <Box>
        <Typography variant="h6" fontWeight={700}>
          Cowboy Design Tokens &amp; Curlseal Colorways
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Accent-only brand variation (50 Curlseal palettes) over neutral chrome and invariant
          semantic status tokens. Active mode: <strong>{theme.palette.mode}</strong> · root font{" "}
          <strong>{theme.typography.htmlFontSize}px</strong>.
        </Typography>
      </Box>

      {/* Live Cowboy Reading Settings */}
      <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
        <Typography variant="overline" color="text.secondary">
          Live Cowboy Reading Settings (Toolbar Controls · Product Defaults: 65% · Source Serif 4 · 8px · LH 1.6)
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
          <Chip size="small" color="primary" label={`Font Scale: ${Math.round(reading.fontScale * 100)}%`} />
          <Chip size="small" variant="outlined" label={`Reading Font: ${activeFont.label}`} />
          <Chip size="small" variant="outlined" label={`Side Padding: ${reading.padding}px`} />
          <Chip size="small" variant="outlined" label={`Line Height: ${reading.lineHeight}`} />
        </Stack>
        <Box
          sx={{
            mt: 1.5,
            py: 1.25,
            px: `${reading.padding}px`,
            borderRadius: 1.5,
            border: "1px dashed",
            borderColor: "divider",
            fontFamily: "var(--cowboy-reading-font, inherit)",
            lineHeight: "var(--cowboy-reading-line-height, 1.6)",
            fontSize: "1rem",
          }}
        >
          Cowboy uses <strong>{activeFont.label}</strong> at{" "}
          <strong>{Math.round(reading.fontScale * 100)}%</strong> root scale with{" "}
          <strong>{reading.padding}px</strong> transcript side gutter and{" "}
          <strong>{reading.lineHeight}</strong> line height — 中英文混排阅读体验与生产环境完全一致。
        </Box>
      </Paper>

      {/* Active Theme Surfaces */}
      <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
        <Typography variant="overline" color="text.secondary">
          Active Surfaces &amp; Desktop Focus Frame
        </Typography>
        <Box
          sx={{
            mt: 1.25,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
            gap: 1.25,
          }}
        >
          {[
            { name: "background.default", value: theme.palette.background.default },
            { name: "background.paper", value: theme.palette.background.paper },
            { name: "primary.main", value: theme.palette.primary.main },
            { name: "secondary.main", value: theme.palette.secondary.main },
            { name: "divider", value: theme.palette.divider },
          ].map((swatch) => (
            <Box
              key={swatch.name}
              sx={{
                p: 1.25,
                borderRadius: 1.5,
                border: 1,
                borderColor: "divider",
                display: "flex",
                alignItems: "center",
                gap: 1.25,
              }}
            >
              <Box
                sx={{
                  width: 28,
                  height: 28,
                  borderRadius: 1,
                  bgcolor: swatch.value,
                  border: 1,
                  borderColor: "divider",
                  flexShrink: 0,
                }}
              />
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="caption" fontWeight={600} display="block" noWrap>
                  {swatch.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "monospace" }}>
                  {swatch.value}
                </Typography>
              </Box>
            </Box>
          ))}
        </Box>

        <Box
          sx={{
            mt: 1.75,
            p: 1.5,
            borderRadius: 1.5,
            border: "1px solid",
            borderColor: desktopFocusBoundary(theme),
            bgcolor: desktopFocusFill(theme),
          }}
        >
          <Typography variant="caption" fontWeight={600} display="block">
            Desktop Focused Pane Preview (`desktopFocusBoundary` + `desktopFocusFill`)
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Opaque color-mix perimeter frame with zero layout shift and subtle primary fill tint.
          </Typography>
        </Box>
      </Paper>

      {/* Invariant Semantic Status Tokens */}
      <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
        <Typography variant="overline" color="text.secondary">
          Invariant Semantic Statuses (Never Brand Accent)
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
          <Chip color="error" size="small" label="error — Broken / action needed" />
          <Chip color="warning" size="small" label="warning — Irreversible caution" />
          <Chip color="success" size="small" label="success — Healthy / confirmed" />
          <Chip color="info" size="small" label="info — Calm optional notice" />
        </Stack>
      </Paper>

      {/* Curated Curlseal Colorways */}
      <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
        <Typography variant="overline" color="text.secondary">
          Curlseal Colorways ({isDark ? "Dark" : "Light"} Accent Adaptation)
        </Typography>
        <Box
          sx={{
            mt: 1.25,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 1.25,
          }}
        >
          {CURATED_CURLSEAL_IDS.map((item) => {
            const pal = appearancePalette(item.id, isDark);
            return (
              <Box
                key={item.id}
                sx={{
                  p: 1.25,
                  borderRadius: 1.5,
                  border: 1,
                  borderColor: "divider",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 1,
                }}
              >
                <Typography variant="caption" fontWeight={600}>
                  {item.label}
                </Typography>
                <Stack direction="row" spacing={0.75}>
                  <Box
                    title={`primary: ${pal.primary.main}`}
                    sx={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      bgcolor: pal.primary.main,
                      border: 1,
                      borderColor: "divider",
                    }}
                  />
                  <Box
                    title={`secondary: ${pal.secondary.main}`}
                    sx={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      bgcolor: pal.secondary.main,
                      border: 1,
                      borderColor: "divider",
                    }}
                  />
                </Stack>
              </Box>
            );
          })}
        </Box>
      </Paper>
    </Box>
  );
}

const meta = preview.meta({
  title: "Foundations/Design Tokens",
  component: DesignTokensBoard,
  tags: ["autodocs"],
});

export default meta;

export const DesktopDark = meta.story({
  name: "Desktop (Dark)",
  parameters: {
    appleDevice: {
      defaults: {
        device: "reset",
        appearance: "dark",
      },
    },
  },
});

export const DesktopLight = meta.story({
  name: "Desktop (Light)",
  parameters: {
    appleDevice: {
      defaults: {
        device: "reset",
        appearance: "light",
      },
    },
  },
});

export const IPhone18Pro = meta.story({
  name: "iPhone 18 Pro (Dark)",
  parameters: {
    appleDevice: {
      defaults: {
        device: "iphone18Pro",
        chrome: true,
        appearance: "dark",
      },
    },
  },
});
