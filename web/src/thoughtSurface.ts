import { keyframes } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";

// Every animation on a transcript thought card MUST stay off the compositor:
// iOS WebKit promotes opacity/transform/filter animations into separate layers
// that can strand inside the column-reverse Transcript scroller when rows
// below resize. `background-color`, `background-position`, and `box-shadow`
// repaint in ordinary flow and never strand.
const thoughtSweep = keyframes`
  0%   { background-position: 100% 0; }
  100% { background-position: 0% 0; }
`;

// Anti-gravity upward luminous drift across a 340%-tall background layer:
// with the highlight ribbon strictly inside 40%..60%, the visible 29.4% height
// window sees only transparent flanks at both 0% (0%..29.4%) and 100%
// (70.6%..100%), gliding smoothly upward against gravity with zero loop jump.
const thoughtAscend = keyframes`
  0%   { background-position: 0 0%; }
  100% { background-position: 0 100%; }
`;

// Calm cerulean-sky blue for thought surfaces so reasoning stays visually
// distinct from neutral completed tool cards and plain assistant prose.
const THOUGHT_BLUE = "#3b82f6";
const ZERO_G_AZURE = "#3186ff";
const ZERO_G_MINT = "#34a853";

// Single-curve transition with identical 2-layer shadow parity across states
// so iOS WebKit interpolates streaming (levitating) -> settled (landed)
// smoothly with zero flash.
const THOUGHT_SURFACE_TRANSITION =
  "background-color 360ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 360ms cubic-bezier(0.22, 1, 0.36, 1)";

/** Borderless sky-blue glass surface for transcript thought rows.
 *  - Standard thoughts: calm blue frosted glass with horizontal specular sheen
 *    while streaming.
 *  - Levitating thoughts (`levitate = true`, derived from Provider manifest):
 *    "Levitating Glass + Zero-G Horizon" — deeper cool-blue floating ambient
 *    shadow, sunlit prismatic mist weighted from the base upward, and a gentle
 *    upward-drifting anti-gravity luminous veil while thinking, softly landing
 *    back onto the canvas when settled without changing layout geometry. */
export function thoughtCardSurfaceSx(
  streaming: boolean,
  theme: Theme,
  levitate = false,
): Record<string, unknown> {
  const fill = theme.palette.background.paper;
  const dark = theme.palette.mode === "dark";
  const baseBlue = levitate ? ZERO_G_AZURE : THOUGHT_BLUE;

  const activeBg = `color-mix(in srgb, ${fill} ${dark ? 84 : 88.5}%, ${baseBlue})`;
  const activeShadow = levitate
    ? dark
      ? "0 8px 22px -4px rgba(49, 134, 255, 0.34), inset 0 1px 0 rgba(190, 226, 255, 0.24)"
      : "0 7px 20px -5px rgba(49, 134, 255, 0.22), 0 2px 6px rgba(49, 134, 255, 0.11)"
    : dark
      ? "0 2px 14px rgba(59, 130, 246, 0.28), inset 0 1px 0 rgba(147, 197, 253, 0.14)"
      : "0 2px 14px rgba(59, 130, 246, 0.16), 0 1px 3px rgba(59, 130, 246, 0.09)";

  const settledBg = `color-mix(in srgb, ${fill} ${dark ? 91 : 94.5}%, ${baseBlue})`;
  const settledShadow = dark
    ? `0 1px 3px ${alpha(theme.palette.common.black, 0.28)}, inset 0 1px 0 rgba(147, 197, 253, 0.09)`
    : "0 2px 6px rgba(49, 134, 255, 0.055), 0 1px 2px rgba(15, 23, 42, 0.04)";

  const baseMotion = {
    transition: THOUGHT_SURFACE_TRANSITION,
    "@media (prefers-reduced-motion: reduce)": { transition: "none" },
  };

  if (streaming && levitate) {
    const upwardAtmosphere = dark
      ? `linear-gradient(0deg, ${alpha(ZERO_G_AZURE, 0.14)} 0%, ${alpha(ZERO_G_MINT, 0.055)} 48%, rgba(190, 226, 255, 0.04) 100%)`
      : `linear-gradient(0deg, ${alpha(ZERO_G_AZURE, 0.09)} 0%, ${alpha(ZERO_G_MINT, 0.035)} 46%, rgba(255, 255, 255, 0.42) 100%)`;
    const ascendingVeil = dark
      ? "linear-gradient(172deg, transparent 40%, rgba(49, 134, 255, 0.14) 45%, rgba(219, 238, 255, 0.22) 50%, rgba(52, 168, 83, 0.11) 55%, transparent 60%)"
      : "linear-gradient(172deg, transparent 40%, rgba(186, 220, 255, 0.34) 45%, rgba(255, 255, 255, 0.82) 50%, rgba(186, 236, 214, 0.24) 55%, transparent 60%)";
    return {
      ...baseMotion,
      bgcolor: activeBg,
      backgroundImage: upwardAtmosphere,
      boxShadow: activeShadow,
      "&::after": {
        content: '""',
        position: "absolute",
        inset: 0,
        zIndex: 0,
        borderRadius: "inherit",
        pointerEvents: "none",
        backgroundImage: ascendingVeil,
        backgroundRepeat: "no-repeat",
        backgroundSize: "100% 340%",
        animation: `${thoughtAscend} 3s linear infinite`,
        animationPlayState: "inherit",
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
          backgroundImage: "none",
        },
      },
    };
  }

  if (streaming) {
    // Ribbon lives strictly inside 40%..60% of a 340%-wide background layer
    // (viewport window = 29.4%), guaranteeing a zero-jump linear sweep.
    const sheen = dark
      ? "linear-gradient(104deg, transparent 40%, rgba(96, 165, 250, 0.12) 45%, rgba(219, 234, 254, 0.2) 50%, rgba(96, 165, 250, 0.12) 55%, transparent 60%)"
      : "linear-gradient(104deg, transparent 40%, rgba(191, 219, 254, 0.3) 45%, rgba(255, 255, 255, 0.76) 50%, rgba(191, 219, 254, 0.3) 55%, transparent 60%)";
    return {
      ...baseMotion,
      bgcolor: activeBg,
      boxShadow: activeShadow,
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
        animation: `${thoughtSweep} 2.6s linear infinite`,
        animationPlayState: "inherit",
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
          backgroundImage: "none",
        },
      },
    };
  }

  return {
    ...baseMotion,
    bgcolor: settledBg,
    backgroundImage: levitate
      ? dark
        ? `linear-gradient(0deg, ${alpha(ZERO_G_AZURE, 0.085)} 0%, ${alpha(ZERO_G_AZURE, 0.025)} 56%, transparent 100%)`
        : `linear-gradient(0deg, ${alpha(ZERO_G_AZURE, 0.055)} 0%, ${alpha(ZERO_G_AZURE, 0.018)} 56%, rgba(255, 255, 255, 0.25) 100%)`
      : dark
        ? "linear-gradient(125deg, rgba(96, 165, 250, 0.08) 0%, rgba(59, 130, 246, 0.024) 60%, transparent 100%)"
        : "linear-gradient(125deg, rgba(59, 130, 246, 0.055) 0%, rgba(96, 165, 250, 0.018) 58%, transparent 100%)",
    boxShadow: settledShadow,
  };
}
