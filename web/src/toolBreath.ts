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

// Seamless left-to-right specular sheen across a 340%-wide background layer:
// with the ribbon strictly inside 40%..60%, the visible 29.4% viewport window
// sees only transparent flanks at both 0% (70.6%..100%) and 100% (0%..29.4%),
// guaranteeing a zero-jump loop with a calm rest between waves.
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

/** Semantic leading-icon color for a collapsed tool card.
 *  Completed and pending icons stay quietly neutral so the soft background tint
 *  carries the status without turning every file/folder glyph bright green. */
export function toolCardIconColor(status: string, theme: Theme): string {
  const dark = theme.palette.mode === "dark";
  if (status === "in_progress") return theme.palette.primary.main;
  if (status === "failed") return theme.palette.error.main;
  if (status === "interrupted" || status === "cancelled") return theme.palette.warning.main;
  return alpha(theme.palette.text.secondary, dark ? 0.58 : 0.56);
}

/** Borderless tonal glass background and full-surface luminous sheen so
 *  collapsed tool rows stay airy and unmistakable without colored borders,
 *  side bars, or width-hungry status pills. */
export function toolCardStatusSx(status: string, theme: Theme): Record<string, unknown> {
  const fill = theme.palette.background.paper;
  const dark = theme.palette.mode === "dark";
  const elevation = dark
    ? `0 1px 3px ${alpha(theme.palette.common.black, 0.28)}, inset 0 1px 0 rgba(255, 255, 255, 0.055)`
    : "0 1px 2px rgba(15, 23, 42, 0.045), 0 2px 7px rgba(15, 23, 42, 0.03)";

  if (status === "in_progress") {
    const accent = theme.palette.primary.main;
    const accentLight = theme.palette.primary.light;
    // Steady frosted base + single constant-velocity specular wave (no
    // competing background-color breath fighting the sweep on iOS WebKit).
    const surface = `color-mix(in srgb, ${fill} 86%, ${accent})`;
    const sheen = dark
      ? `linear-gradient(104deg, transparent 40%, ${alpha(accentLight, 0.09)} 45%, rgba(255, 255, 255, 0.14) 50%, ${alpha(accentLight, 0.09)} 55%, transparent 60%)`
      : "linear-gradient(104deg, transparent 40%, rgba(255, 255, 255, 0.22) 45%, rgba(255, 255, 255, 0.62) 50%, rgba(255, 255, 255, 0.22) 55%, transparent 60%)";
    return {
      bgcolor: surface,
      animation: "none",
      boxShadow: dark
        ? `0 2px 12px ${alpha(accent, 0.26)}, inset 0 1px 0 rgba(255, 255, 255, 0.08)`
        : `0 2px 12px ${alpha(accent, 0.16)}, 0 1px 3px ${alpha(accent, 0.1)}`,
      "@media (prefers-reduced-motion: reduce)": {
        animation: "none",
        bgcolor: surface,
      },
      "&::after": {
        content: '""',
        position: "absolute",
        inset: 0,
        zIndex: 0,
        borderRadius: "inherit",
        pointerEvents: "none",
        backgroundImage: sheen,
        backgroundRepeat: "no-repeat",
        backgroundSize: "340% 100%",
        animation: `${sweep} 2.6s linear infinite`,
        animationPlayState: "inherit",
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
      bgcolor: `color-mix(in srgb, ${fill} ${dark ? 88 : 94.5}%, ${tone})`,
      backgroundImage: `linear-gradient(135deg, ${alpha(tone, dark ? 0.14 : 0.085)} 0%, transparent 74%)`,
      boxShadow: dark
        ? elevation
        : `0 1px 4px ${alpha(tone, 0.14)}, 0 1px 2px rgba(15, 23, 42, 0.04)`,
    };
  }

  if (status === "interrupted" || status === "cancelled") {
    const tone = theme.palette.warning.main;
    return {
      bgcolor: `color-mix(in srgb, ${fill} ${dark ? 89 : 94.5}%, ${tone})`,
      backgroundImage: `linear-gradient(135deg, ${alpha(tone, dark ? 0.14 : 0.09)} 0%, transparent 74%)`,
      boxShadow: dark
        ? elevation
        : `0 1px 4px ${alpha(tone, 0.14)}, 0 1px 2px rgba(15, 23, 42, 0.04)`,
    };
  }

  if (status === "completed") {
    const tone = theme.palette.success.main;
    return {
      bgcolor: fill,
      backgroundImage: `linear-gradient(135deg, ${alpha(tone, dark ? 0.12 : 0.07)} 0%, ${alpha(tone, dark ? 0.04 : 0.024)} 48%, transparent 100%)`,
      boxShadow: elevation,
    };
  }

  // Pending / unknown: quiet cool surface tint without the active sheen sweep.
  const waiting = theme.palette.primary.main;
  const base = `color-mix(in srgb, ${fill} ${dark ? 95 : 96.5}%, ${waiting})`;
  const peak = `color-mix(in srgb, ${fill} ${dark ? 90 : 92.5}%, ${waiting})`;
  return {
    bgcolor: base,
    "--tool-fill": base,
    "--tool-fill-dim": peak,
    boxShadow: elevation,
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      bgcolor: peak,
    },
  };
}
