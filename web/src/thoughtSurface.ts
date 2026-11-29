import { alpha, type Theme } from "@mui/material/styles";
import type { ProviderUiManifest, UiNode } from "@cowboy/provider-ui";

// Every animation on a transcript thought card MUST stay off the compositor:
// iOS WebKit and macOS WebKit promote opacity/transform/filter/mask-image
// animations into compositor layers that can strand or leak inside the
// column-reverse Transcript scroller. Gliding a periodic 200%-wide optical
// refraction wave via `background-position` on a uniform `1px` border stays
// strictly paint-only, immune to wide aspect-ratio distortion, and razor-sharp
// on Retina WebKit.

/** Declared once in MuiCssBaseline so mounting another active ThoughtCard
 *  never re-injects duplicate keyframe rules (which can reset running
 *  animations in WebKit/Blink). */
export const thoughtLensGlobals = {
  "@keyframes cowboy-lens-rim": {
    from: { backgroundPosition: "0 0, 0% 0" },
    to: { backgroundPosition: "0 0, -200% 0" },
  },
  "@keyframes cowboy-lens-aura": {
    from: { backgroundPosition: "0% 0" },
    to: { backgroundPosition: "-200% 0" },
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

// Single-curve transition across identical 1px border geometry so streaming ->
// settled glides smoothly with 0px layout shift and zero WebKit flash.
const THOUGHT_SURFACE_TRANSITION =
  "border-color 320ms cubic-bezier(0.22, 1, 0.36, 1), background-color 320ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 320ms cubic-bezier(0.22, 1, 0.36, 1)";

/** Whole-card optical sapphire lens surface for transcript thought rows.
 *  - Always uses a clean integer `1px` border on all four sides (never stacked
 *    with a top `inset 0 1px 0` shadow) so top/bottom/left/right stay visually
 *    identical on Retina iOS/iPadOS WebKit with 0px layout shift.
 *  - While streaming: a uniform, symmetric blue-to-ice optical refraction wave
 *    glides smoothly along the 1px rim at constant linear speed regardless of
 *    card width (mobile or wide iPad/desktop), coupled with a gentle curved
 *    interior lens caustic on `levitate` thoughts.
 *  - When settled: uses a native crisp `1px solid` sapphire border and calm
 *    deep-sapphire (dark) or airy sky-crystal (light) fill. */
export function thoughtCardSurfaceSx(
  streaming: boolean,
  theme: Theme,
  levitate = false,
): Record<string, unknown> {
  const fill = theme.palette.background.paper;
  const canvas = theme.palette.background.default;
  const dark = theme.palette.mode === "dark";

  if (streaming) {
    // Dark mode mixes deep sapphire from obsidian `canvas` so the card stays in
    // the same velvety luminance band as neighboring tool cards.
    const lensTop = dark
      ? `color-mix(in srgb, ${canvas} 83%, #3b72f6)`
      : `color-mix(in srgb, ${fill} 93.5%, #3186ff)`;
    const lensBottom = dark
      ? `color-mix(in srgb, ${canvas} 88%, #2c5be0)`
      : `color-mix(in srgb, ${fill} 90%, #3186ff)`;
    const bodyFill = `linear-gradient(180deg, ${lensTop} 0%, ${lensBottom} 100%)`;

    // Periodic 200%-wide optical refraction wave: clean blue base rim around
    // the entire perimeter with one smooth, symmetric luminous refraction crest
    // gliding evenly left-to-right at constant speed on every aspect ratio.
    const rimWave = levitate
      ? dark
        ? "linear-gradient(90deg, rgba(66, 130, 255, 0.30) 0%, rgba(66, 130, 255, 0.30) 26%, rgba(96, 165, 250, 0.78) 42%, rgba(219, 238, 255, 0.96) 50%, rgba(96, 165, 250, 0.78) 58%, rgba(66, 130, 255, 0.30) 74%, rgba(66, 130, 255, 0.30) 100%)"
        : "linear-gradient(90deg, rgba(49, 134, 255, 0.24) 0%, rgba(49, 134, 255, 0.24) 26%, rgba(49, 134, 255, 0.68) 42%, rgba(191, 226, 255, 0.98) 50%, rgba(49, 134, 255, 0.68) 58%, rgba(49, 134, 255, 0.24) 74%, rgba(49, 134, 255, 0.24) 100%)"
      : dark
        ? "linear-gradient(90deg, rgba(66, 130, 255, 0.26) 0%, rgba(66, 130, 255, 0.26) 28%, rgba(96, 165, 250, 0.66) 44%, rgba(191, 226, 255, 0.88) 50%, rgba(96, 165, 250, 0.66) 56%, rgba(66, 130, 255, 0.26) 72%, rgba(66, 130, 255, 0.26) 100%)"
        : "linear-gradient(90deg, rgba(49, 134, 255, 0.20) 0%, rgba(49, 134, 255, 0.20) 28%, rgba(49, 134, 255, 0.58) 44%, rgba(186, 226, 255, 0.92) 50%, rgba(49, 134, 255, 0.58) 56%, rgba(49, 134, 255, 0.20) 72%, rgba(49, 134, 255, 0.20) 100%)";

    const activeShadow = levitate
      ? dark
        ? "0 6px 20px -6px rgba(59, 130, 246, 0.32)"
        : "0 6px 18px -6px rgba(49, 134, 255, 0.20), 0 1px 3px rgba(49, 134, 255, 0.08)"
      : dark
        ? "0 4px 16px -6px rgba(59, 130, 246, 0.24)"
        : "0 4px 14px -6px rgba(49, 134, 255, 0.14), 0 1px 2px rgba(49, 134, 255, 0.06)";

    // Synchronized curved interior refraction halo travelling in lockstep with
    // the rim wave (`2.6s` period, 200% seamless repeat).
    const innerCurvedHalo = dark
      ? "radial-gradient(ellipse 22% 140% at 50% 0%, rgba(125, 190, 255, 0.12) 0%, rgba(59, 130, 246, 0.04) 55%, transparent 100%)"
      : "radial-gradient(ellipse 22% 140% at 50% 0%, rgba(255, 255, 255, 0.65) 0%, rgba(147, 197, 253, 0.16) 55%, transparent 100%)";

    const duration = levitate ? "2.6s" : "3.0s";

    return {
      border: "1px solid transparent",
      bgcolor: "transparent",
      backgroundOrigin: "padding-box, border-box",
      backgroundClip: "padding-box, border-box",
      backgroundImage: `${bodyFill}, ${rimWave}`,
      backgroundSize: "100% 100%, 200% 100%",
      backgroundRepeat: "no-repeat, repeat-x",
      boxShadow: activeShadow,
      transition: THOUGHT_SURFACE_TRANSITION,
      animation: `cowboy-lens-rim ${duration} linear infinite`,
      animationPlayState: "inherit",
      "@media (prefers-reduced-motion: reduce)": {
        animation: "none",
        transition: "none",
      },
      ...(levitate && {
        "&::after": {
          content: '""',
          position: "absolute",
          inset: 0,
          zIndex: 0,
          borderRadius: "inherit",
          pointerEvents: "none",
          backgroundImage: innerCurvedHalo,
          backgroundRepeat: "repeat-x",
          backgroundSize: "200% 100%",
          animation: `cowboy-lens-aura ${duration} linear infinite`,
          animationPlayState: "inherit",
          "@media (prefers-reduced-motion: reduce)": {
            animation: "none",
            backgroundImage: "none",
          },
        },
      }),
    };
  }

  const settledTop = dark
    ? `color-mix(in srgb, ${canvas} 86%, #3b72f6)`
    : `color-mix(in srgb, ${fill} 95%, #3186ff)`;
  const settledBottom = dark
    ? `color-mix(in srgb, ${canvas} 90%, #2d5be0)`
    : `color-mix(in srgb, ${fill} 92.5%, #3186ff)`;
  const settledBorder = dark
    ? "1px solid rgba(74, 134, 255, 0.28)"
    : "1px solid rgba(49, 134, 255, 0.22)";
  const settledShadow = dark
    ? `0 2px 6px ${alpha(theme.palette.common.black, 0.28)}`
    : "0 1px 3px rgba(49, 134, 255, 0.06)";

  return {
    border: settledBorder,
    bgcolor: settledBottom,
    backgroundImage: `linear-gradient(180deg, ${settledTop} 0%, ${settledBottom} 100%)`,
    boxShadow: settledShadow,
    transition: THOUGHT_SURFACE_TRANSITION,
    "@media (prefers-reduced-motion: reduce)": {
      transition: "none",
    },
  };
}
