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

const thoughtDotWave = keyframes`
  0%, 76%, 100% { background-color: var(--thought-dot-idle); }
  32%           { background-color: var(--thought-dot-peak); }
`;

// Calm cerulean-sky blue for thought surfaces so reasoning stays visually
// distinct from neutral completed tool cards and plain assistant prose.
const THOUGHT_BLUE = "#3b82f6";
// Single-curve transition with identical 2-layer shadow parity across states
// so iOS WebKit interpolates streaming -> settled smoothly with zero flash.
const THOUGHT_SURFACE_TRANSITION =
  "background-color 320ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 320ms cubic-bezier(0.22, 1, 0.36, 1)";

/** Borderless sky-blue glass surface for transcript thought rows.
 *  - While streaming: frosted luminous blue surface, seamless top aurora
 *    light-thread (`::before`), and full-card silk specular sweep (`::after`).
 *  - When settled: retains a calm airy blue tint so reasoning stays visually
 *    distinct from neutral completed tools and final assistant prose. */
export function thoughtCardSurfaceSx(streaming: boolean, theme: Theme): Record<string, unknown> {
  const fill = theme.palette.background.paper;
  const dark = theme.palette.mode === "dark";

  const activeBg = `color-mix(in srgb, ${fill} ${dark ? 84 : 88.5}%, ${THOUGHT_BLUE})`;
  const activeShadow = dark
    ? "0 2px 14px rgba(59, 130, 246, 0.28), inset 0 1px 0 rgba(147, 197, 253, 0.14)"
    : "0 2px 14px rgba(59, 130, 246, 0.16), 0 1px 3px rgba(59, 130, 246, 0.09)";

  const settledBg = `color-mix(in srgb, ${fill} ${dark ? 91 : 94.5}%, ${THOUGHT_BLUE})`;
  const settledShadow = dark
    ? `0 1px 3px ${alpha(theme.palette.common.black, 0.28)}, inset 0 1px 0 rgba(147, 197, 253, 0.08)`
    : "0 2px 6px rgba(59, 130, 246, 0.055), 0 1px 2px rgba(15, 23, 42, 0.04)";

  const baseMotion = {
    transition: THOUGHT_SURFACE_TRANSITION,
    "@media (prefers-reduced-motion: reduce)": { transition: "none" },
  };

  if (streaming) {
    // Both ribbons live strictly inside 34%..66% / 40%..60% of a 340%-wide
    // background layer (viewport window = 29.4%), ensuring zero loop jump.
    const topThread = dark
      ? "linear-gradient(90deg, transparent 34%, rgba(56, 189, 248, 0.42) 42%, rgba(96, 165, 250, 0.96) 50%, rgba(129, 140, 248, 0.88) 58%, transparent 66%)"
      : "linear-gradient(90deg, transparent 34%, rgba(56, 189, 248, 0.36) 42%, rgba(59, 130, 246, 0.9) 50%, rgba(99, 102, 241, 0.84) 58%, transparent 66%)";
    const sheen = dark
      ? "linear-gradient(104deg, transparent 40%, rgba(96, 165, 250, 0.11) 45%, rgba(219, 234, 254, 0.18) 50%, rgba(96, 165, 250, 0.11) 55%, transparent 60%)"
      : "linear-gradient(104deg, transparent 40%, rgba(191, 219, 254, 0.28) 45%, rgba(255, 255, 255, 0.72) 50%, rgba(191, 219, 254, 0.28) 55%, transparent 60%)";
    return {
      ...baseMotion,
      bgcolor: activeBg,
      boxShadow: activeShadow,
      "&::before": {
        content: '""',
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        height: "2px",
        zIndex: 2,
        pointerEvents: "none",
        backgroundImage: topThread,
        backgroundRepeat: "no-repeat",
        backgroundSize: "340% 100%",
        animation: `${thoughtSweep} 2.1s linear infinite`,
        animationPlayState: "inherit",
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
          backgroundImage: `linear-gradient(90deg, transparent 0%, ${alpha(THOUGHT_BLUE, dark ? 0.55 : 0.45)} 50%, transparent 100%)`,
          backgroundSize: "100% 100%",
        },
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
    backgroundImage: dark
      ? "linear-gradient(125deg, rgba(96, 165, 250, 0.08) 0%, rgba(59, 130, 246, 0.024) 60%, transparent 100%)"
      : "linear-gradient(125deg, rgba(59, 130, 246, 0.055) 0%, rgba(96, 165, 250, 0.018) 58%, transparent 100%)",
    boxShadow: settledShadow,
  };
}

/** Paint-only staggered loading dot for an actively streaming thought card. */
export function thoughtLoadingDotSx(index: number, theme: Theme): Record<string, unknown> {
  const dark = theme.palette.mode === "dark";
  const idle = dark ? "rgba(147, 197, 253, 0.28)" : "rgba(59, 130, 246, 0.24)";
  const peak = dark ? "rgba(147, 197, 253, 0.96)" : "rgba(37, 99, 235, 0.92)";
  return {
    width: 4,
    height: 4,
    borderRadius: "50%",
    bgcolor: idle,
    "--thought-dot-idle": idle,
    "--thought-dot-peak": peak,
    animation: `${thoughtDotWave} 1.35s ease-in-out ${index * 180}ms infinite`,
    animationPlayState: "inherit",
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      bgcolor: peak,
    },
  };
}
