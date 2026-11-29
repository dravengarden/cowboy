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

// Seamless left-to-right scanning sheen across a 300%-wide gradient strip:
// at 100% the peak sits just off the left edge; at 0% it exits off the right.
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
  if (status === "completed") return alpha(theme.palette.success.main, dark ? 0.88 : 0.8);
  if (status === "failed") return theme.palette.error.main;
  if (status === "interrupted" || status === "cancelled") return theme.palette.warning.main;
  return theme.palette.text.secondary;
}

/** Status-driven left rail, surface wash, subtle border and live scan strip
 *  so collapsed tool bars stay scannable without spending row width on pills. */
export function toolCardStatusSx(status: string, theme: Theme): Record<string, unknown> {
  const dark = theme.palette.mode === "dark";
  const elevation = `0 1px 3px ${alpha(theme.palette.common.black, dark ? 0.16 : 0.06)}`;

  if (status === "in_progress") {
    const accent = theme.palette.primary.main;
    return {
      backgroundImage: `linear-gradient(105deg, ${alpha(accent, dark ? 0.15 : 0.075)}, transparent 52%)`,
      boxShadow: `inset 3px 0 0 ${accent}, inset 0 0 0 1px ${alpha(accent, dark ? 0.28 : 0.18)}, ${elevation}`,
      "&::after": {
        content: '""',
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 2,
        pointerEvents: "none",
        backgroundImage: `linear-gradient(90deg, transparent 0%, transparent 34%, ${alpha(accent, 0.32)} 43%, ${accent} 50%, ${alpha(accent, 0.32)} 57%, transparent 66%, transparent 100%)`,
        backgroundSize: "300% 100%",
        animation: `${sweep} 1.45s ease-in-out infinite`,
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
          backgroundImage: "none",
          bgcolor: alpha(accent, 0.55),
        },
      },
    };
  }

  if (status === "failed") {
    const tone = theme.palette.error.main;
    return {
      backgroundImage: `linear-gradient(105deg, ${alpha(tone, dark ? 0.17 : 0.085)}, ${alpha(tone, dark ? 0.05 : 0.025)} 65%, transparent)`,
      boxShadow: `inset 3px 0 0 ${tone}, inset 0 0 0 1px ${alpha(tone, dark ? 0.34 : 0.24)}, ${elevation}`,
    };
  }

  if (status === "interrupted" || status === "cancelled") {
    const tone = theme.palette.warning.main;
    return {
      backgroundImage: `linear-gradient(105deg, ${alpha(tone, dark ? 0.15 : 0.08)}, ${alpha(tone, dark ? 0.04 : 0.02)} 65%, transparent)`,
      boxShadow: `inset 3px 0 0 ${tone}, inset 0 0 0 1px ${alpha(tone, dark ? 0.32 : 0.24)}, ${elevation}`,
    };
  }

  if (status === "completed") {
    const tone = theme.palette.success.main;
    return {
      backgroundImage: `linear-gradient(105deg, ${alpha(tone, dark ? 0.065 : 0.032)}, transparent 42%)`,
      boxShadow: `inset 3px 0 0 ${alpha(tone, dark ? 0.48 : 0.4)}, ${elevation}`,
    };
  }

  // Pending / unknown: quiet waiting cue without the active scan bar.
  const waiting = theme.palette.primary.main;
  return {
    backgroundImage: `linear-gradient(105deg, ${alpha(waiting, dark ? 0.06 : 0.03)}, transparent 40%)`,
    boxShadow: `inset 3px 0 0 ${alpha(waiting, dark ? 0.4 : 0.3)}, ${elevation}`,
  };
}
