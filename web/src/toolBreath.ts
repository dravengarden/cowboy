import { keyframes } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";

// A tool card breathes while its call is in flight. Every animation here MUST
// stay off the compositor: iOS WebKit gives an element with a running opacity,
// transform or filter animation its own layer, and inside the column-reverse
// Transcript scroller that layer can be stranded when rows below change height.
// `background-color` and `background-position` repaint in the ordinary flow,
// so they cannot strand. Never animate opacity, transform or filter here.
const breath = keyframes`
  0%, 100% { background-color: var(--tool-fill); }
  50%      { background-color: var(--tool-fill-dim); }
`;

// Seamless left-to-right liquid sheen across a 260%-wide background layer:
// at 100% the highlight sits off the left edge; at 0% it exits off the right.
const sweep = keyframes`
  0%   { background-position: 100% 0; }
  100% { background-position: 0% 0; }
`;

/** The card's fill, plus its breathing while `running`. */
export function toolBreathSx(running: boolean, theme: Theme) {
  const fill = theme.palette.background.paper;
  const dark = theme.palette.mode === "dark";
  const accentMix = `color-mix(in srgb, ${fill} ${dark ? 80 : 88}%, ${theme.palette.primary.main})`;
  return {
    bgcolor: fill,
    ...(running && {
      "--tool-fill": fill,
      "--tool-fill-dim": accentMix,
      animation: `${breath} 1.6s ease-in-out infinite`,
      "@media (prefers-reduced-motion: reduce)": {
        animation: "none",
        bgcolor: accentMix,
      },
    }),
  };
}

/** Semantic leading-icon color for a collapsed tool card. */
export function toolCardIconColor(status: string, theme: Theme): string {
  const dark = theme.palette.mode === "dark";
  if (status === "in_progress") return theme.palette.primary.main;
  if (status === "completed") return alpha(theme.palette.success.main, dark ? 0.86 : 0.78);
  if (status === "failed") return theme.palette.error.main;
  if (status === "interrupted" || status === "cancelled") return theme.palette.warning.main;
  return theme.palette.text.secondary;
}

/** Tonal background surface, matching hairline, and full-card live sheen so
 *  collapsed tool rows express status natively through their background
 *  without a clipped left bar or width-hungry status pills. */
export function toolCardStatusSx(status: string, theme: Theme): Record<string, unknown> {
  const fill = theme.palette.background.paper;
  const dark = theme.palette.mode === "dark";
  const elevation = `0 1px 3px ${alpha(theme.palette.common.black, dark ? 0.16 : 0.06)}`;

  if (status === "in_progress") {
    const accent = theme.palette.primary.main;
    const base = `color-mix(in srgb, ${fill} ${dark ? 91 : 92}%, ${accent})`;
    const peak = `color-mix(in srgb, ${fill} 83%, ${accent})`;
    return {
      bgcolor: base,
      "--tool-fill": base,
      "--tool-fill-dim": peak,
      boxShadow: `inset 0 0 0 1px ${alpha(accent, dark ? 0.38 : 0.28)}, 0 1px 4px ${alpha(accent, dark ? 0.2 : 0.11)}`,
      "&::after": {
        content: '""',
        position: "absolute",
        inset: 0,
        zIndex: 0,
        borderRadius: "inherit",
        pointerEvents: "none",
        backgroundImage: `linear-gradient(105deg, transparent 26%, ${alpha(accent, dark ? 0.12 : 0.08)} 40%, ${alpha(accent, dark ? 0.22 : 0.16)} 50%, ${alpha(accent, dark ? 0.12 : 0.08)} 60%, transparent 74%)`,
        backgroundSize: "260% 100%",
        animation: `${sweep} 1.65s ease-in-out infinite`,
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
          backgroundImage: "none",
        },
      },
    };
  }

  if (status === "failed") {
    const tone = theme.palette.error.main;
    return {
      bgcolor: `color-mix(in srgb, ${fill} ${dark ? 86 : 92}%, ${tone})`,
      boxShadow: `inset 0 0 0 1px ${alpha(tone, dark ? 0.36 : 0.26)}, ${elevation}`,
    };
  }

  if (status === "interrupted" || status === "cancelled") {
    const tone = theme.palette.warning.main;
    return {
      bgcolor: `color-mix(in srgb, ${fill} ${dark ? 88 : 92}%, ${tone})`,
      boxShadow: `inset 0 0 0 1px ${alpha(tone, dark ? 0.34 : 0.26)}, ${elevation}`,
    };
  }

  if (status === "completed") {
    const tone = theme.palette.success.main;
    return {
      bgcolor: `color-mix(in srgb, ${fill} ${dark ? 92.5 : 95}%, ${tone})`,
      boxShadow: `inset 0 0 0 1px ${alpha(tone, dark ? 0.22 : 0.15)}, ${elevation}`,
    };
  }

  // Pending / unknown: quiet cool surface tint without the active sheen sweep.
  const waiting = theme.palette.primary.main;
  const base = `color-mix(in srgb, ${fill} ${dark ? 95 : 96.5}%, ${waiting})`;
  const peak = `color-mix(in srgb, ${fill} ${dark ? 89 : 92}%, ${waiting})`;
  return {
    bgcolor: base,
    "--tool-fill": base,
    "--tool-fill-dim": peak,
    boxShadow: `inset 0 0 0 1px ${alpha(waiting, dark ? 0.2 : 0.14)}, ${elevation}`,
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      bgcolor: peak,
    },
  };
}
