import { alpha, type Theme } from "@mui/material/styles";
import type { ProviderUiManifest, UiNode } from "@cowboy/provider-ui";

// Every animation on a transcript thought card MUST stay off the compositor:
// iOS WebKit and macOS WebKit promote opacity/transform/filter/mask-image
// animations into compositor layers that can strand or leak inside the
// column-reverse Transcript scroller. Sweeping `background-position` on `::after`
// mirrors `toolCardStatusSx` and repaints strictly in ordinary flow.

/** Declared once in MuiCssBaseline so mounting another active ThoughtCard
 *  never re-injects duplicate keyframe rules (which can reset running
 *  animations in WebKit/Blink). */
export const thoughtLensGlobals = {
  "@keyframes cowboy-thought-sweep": {
    "0%": { backgroundPosition: "100% 0" },
    "100%": { backgroundPosition: "0% 0" },
  },
} as const;

function nodeUsesLevitation(node: UiNode | undefined): boolean {
  if (!node) return false;
  if (node.component === "activity") {
    return node.indicator.kind === "asset_levitate";
  }
  if (node.component === "stack") {
    return node.children.some(nodeUsesLevitation);
  }
  return false;
}

/** True when a Provider's declared loading surface uses the levitation motion
 *  strategy — derived purely from manifest capability, never provider id. */
export function manifestUsesLevitation(manifest?: ProviderUiManifest): boolean {
  return nodeUsesLevitation(manifest?.ui.surfaces.loading);
}

// Calm cerulean-sky blue for thought surfaces so reasoning stays visually
// distinct from neutral completed tool cards and plain assistant prose.
const THOUGHT_BLUE = "#3b82f6";

// Single-curve transition with identical 2-layer shadow parity across states
// so streaming -> settled glides smoothly with 0px layout shift and zero flash.
const THOUGHT_SURFACE_TRANSITION =
  "background-color 320ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 320ms cubic-bezier(0.22, 1, 0.36, 1)";

/** Borderless sky-blue tonal surface for transcript thought rows, mirroring
 *  `toolCardStatusSx` (`toolBreath.ts`) so active reasoning and active tools
 *  share one cohesive borderless luminous material language:
 *  - While streaming: slightly brighter cerulean tint, soft luminous blue glow,
 *    and a seamless 340%-wide diagonal silk sheen (`::after`) identical in feel
 *    to a running ToolCard.
 *  - When settled: retains the calm, borderless sky-blue tint (`91%` dark /
 *    `94.5%` light) with subtle elevation shadow matching completed cards. */
export function thoughtCardSurfaceSx(
  streaming: boolean,
  theme: Theme,
  _levitate = false,
): Record<string, unknown> {
  const fill = theme.palette.background.paper;
  const dark = theme.palette.mode === "dark";

  const baseMotion = {
    border: "none",
    transition: THOUGHT_SURFACE_TRANSITION,
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      transition: "none",
    },
  };

  if (streaming) {
    const runningSurface = `color-mix(in srgb, ${fill} ${dark ? 86 : 88}%, ${THOUGHT_BLUE})`;
    const runningShadow = dark
      ? "0 2px 12px rgba(59, 130, 246, 0.28), inset 0 1px 0 rgba(147, 197, 253, 0.14)"
      : "0 2px 12px rgba(59, 130, 246, 0.16), 0 1px 3px rgba(59, 130, 246, 0.10)";
    const sheen = dark
      ? "linear-gradient(104deg, transparent 40%, rgba(96, 165, 250, 0.12) 45%, rgba(219, 234, 254, 0.20) 50%, rgba(96, 165, 250, 0.12) 55%, transparent 60%)"
      : "linear-gradient(104deg, transparent 40%, rgba(191, 219, 254, 0.24) 45%, rgba(255, 255, 255, 0.66) 50%, rgba(191, 219, 254, 0.24) 55%, transparent 60%)";

    return {
      ...baseMotion,
      bgcolor: runningSurface,
      boxShadow: runningShadow,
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
        animation: "cowboy-thought-sweep 2.6s linear infinite",
        animationPlayState: "inherit",
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
          backgroundImage: "none",
        },
      },
    };
  }

  const settledBg = `color-mix(in srgb, ${fill} ${dark ? 91 : 94.5}%, ${THOUGHT_BLUE})`;
  const settledShadow = dark
    ? `0 1px 3px ${alpha(theme.palette.common.black, 0.28)}, inset 0 1px 0 rgba(147, 197, 253, 0.08)`
    : "0 2px 6px rgba(59, 130, 246, 0.055), 0 1px 2px rgba(15, 23, 42, 0.04)";

  return {
    ...baseMotion,
    bgcolor: settledBg,
    boxShadow: settledShadow,
  };
}
