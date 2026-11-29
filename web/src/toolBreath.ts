import { keyframes } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";

// A tool card breathes while its call is in flight. Every animation here MUST
// stay off the compositor: iOS WebKit gives an element with a running opacity,
// transform or filter animation its own layer, and inside the column-reverse
// Transcript scroller that layer can be stranded when rows below change height.
// `background-color`, `background-position`, and `box-shadow` repaint in the
// ordinary flow, so they cannot strand. Never animate opacity, transform or
// filter here.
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

// Smooth single-curve surface transition. Every status shares identical 2-layer
// box-shadow structure (2 drop shadows in light, 1 drop + 1 inset in dark) and
// avoids unregistered `color-mix()` CSS vars inside keyframes so iOS WebKit
// interpolates running -> settled without discrete flashes or double-paints.
const SURFACE_TRANSITION =
  "background-color 320ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 320ms cubic-bezier(0.22, 1, 0.36, 1)";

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
 *  Running and completed tool-kind icons stay in the theme primary accent;
 *  failed/interrupted carry error/warning accents and pending stays neutral. */
export function toolCardIconColor(status: string, theme: Theme): string {
  const dark = theme.palette.mode === "dark";
  if (status === "in_progress" || status === "completed") return theme.palette.primary.main;
  if (status === "failed") return theme.palette.error.main;
  if (status === "interrupted" || status === "cancelled") return theme.palette.warning.main;
  return alpha(theme.palette.text.secondary, dark ? 0.58 : 0.56);
}

function cardShadow(
  dark: boolean,
  primaryShadow: string,
  secondaryLightShadow: string,
  insetDarkHighlight: string,
): string {
  return dark
    ? `${primaryShadow}, inset 0 1px 0 ${insetDarkHighlight}`
    : `${primaryShadow}, ${secondaryLightShadow}`;
}

/** Borderless tonal surface and smooth running sheen for collapsed tool cards.
 *  Completed cards remain clean neutral paper (no green fill) so a tool-heavy
 *  transcript stays airy, while the unified trailing status slot carries
 *  loading / done / error / warning glyphs without horizontal shift. */
export function toolCardStatusSx(status: string, theme: Theme): Record<string, unknown> {
  const fill = theme.palette.background.paper;
  const dark = theme.palette.mode === "dark";
  const accent = theme.palette.primary.main;
  const neutralShadow = cardShadow(
    dark,
    dark ? `0 1px 3px ${alpha(theme.palette.common.black, 0.28)}` : "0 2px 7px rgba(15, 23, 42, 0.032)",
    "0 1px 2px rgba(15, 23, 42, 0.045)",
    "rgba(255, 255, 255, 0.055)",
  );
  const baseMotion = {
    animation: "none",
    transition: SURFACE_TRANSITION,
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      transition: "none",
    },
  };

  if (status === "in_progress") {
    const accentLight = theme.palette.primary.light;
    const runningSurface = `color-mix(in srgb, ${fill} ${dark ? 86 : 88}%, ${accent})`;
    const runningShadow = cardShadow(
      dark,
      `0 2px 12px ${alpha(accent, dark ? 0.26 : 0.16)}`,
      `0 1px 3px ${alpha(accent, 0.1)}`,
      "rgba(255, 255, 255, 0.08)",
    );
    const sheen = dark
      ? `linear-gradient(104deg, transparent 40%, ${alpha(accentLight, 0.09)} 45%, rgba(255, 255, 255, 0.14) 50%, ${alpha(accentLight, 0.09)} 55%, transparent 60%)`
      : "linear-gradient(104deg, transparent 40%, rgba(255, 255, 255, 0.22) 45%, rgba(255, 255, 255, 0.62) 50%, rgba(255, 255, 255, 0.22) 55%, transparent 60%)";
    return {
      ...baseMotion,
      bgcolor: runningSurface,
      boxShadow: runningShadow,
      "@media (prefers-reduced-motion: reduce)": {
        animation: "none",
        transition: "none",
        bgcolor: runningSurface,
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
      ...baseMotion,
      bgcolor: `color-mix(in srgb, ${fill} ${dark ? 88 : 94.5}%, ${tone})`,
      backgroundImage: `linear-gradient(135deg, ${alpha(tone, dark ? 0.12 : 0.065)} 0%, transparent 74%)`,
      boxShadow: cardShadow(
        dark,
        dark ? `0 1px 3px ${alpha(theme.palette.common.black, 0.28)}` : `0 1px 4px ${alpha(tone, 0.14)}`,
        "0 1px 2px rgba(15, 23, 42, 0.04)",
        "rgba(255, 255, 255, 0.055)",
      ),
    };
  }

  if (status === "interrupted" || status === "cancelled") {
    const tone = theme.palette.warning.main;
    return {
      ...baseMotion,
      bgcolor: `color-mix(in srgb, ${fill} ${dark ? 89 : 94.5}%, ${tone})`,
      backgroundImage: `linear-gradient(135deg, ${alpha(tone, dark ? 0.12 : 0.07)} 0%, transparent 74%)`,
      boxShadow: cardShadow(
        dark,
        dark ? `0 1px 3px ${alpha(theme.palette.common.black, 0.28)}` : `0 1px 4px ${alpha(tone, 0.14)}`,
        "0 1px 2px rgba(15, 23, 42, 0.04)",
        "rgba(255, 255, 255, 0.055)",
      ),
    };
  }

  if (status === "completed") {
    return {
      ...baseMotion,
      bgcolor: fill,
      backgroundImage: "none",
      boxShadow: neutralShadow,
    };
  }

  // Pending / unknown: quiet theme-tinted surface with no competing breath
  // animation so pending -> in_progress transitions cleanly without stutter.
  const base = `color-mix(in srgb, ${fill} ${dark ? 93 : 95}%, ${accent})`;
  return {
    ...baseMotion,
    bgcolor: base,
    boxShadow: neutralShadow,
  };
}
