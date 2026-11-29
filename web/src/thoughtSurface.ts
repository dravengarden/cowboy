import { keyframes } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";
import type { ProviderUiManifest, UiNode } from "@cowboy/provider-ui";

// Every animation on a transcript thought card MUST stay off the compositor:
// iOS WebKit and macOS WebKit promote opacity/transform/filter/mask-image
// animations into compositor layers that can strand or leak inside the
// column-reverse Transcript scroller. Animating a registered `<angle>` CSS
// custom property on a `border-box` conic-gradient and `background-position`
// on `::after` stays strictly paint-only in ordinary flow.
const lensAuraSweep = keyframes`
  0%   { background-position: 100% 0; }
  100% { background-position: 0% 0; }
`;

/** Declared once in MuiCssBaseline so mounting another active ThoughtCard
 *  never re-injects duplicate CSS property or keyframe rules (which can
 *  reset running animations in WebKit/Blink). */
export const thoughtLensGlobals = {
  "@property --cowboy-lens-angle": {
    syntax: '"<angle>"',
    initialValue: "0deg",
    inherits: "false",
  },
  "@keyframes cowboy-lens-orbit": {
    from: { "--cowboy-lens-angle": "0deg" },
    to: { "--cowboy-lens-angle": "360deg" },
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

// Single-curve transition across identical border-box and shadow parity so
// streaming (active refractive lens) -> settled (calm frosted lens) glides
// smoothly with 0px layout shift and zero WebKit flash.
const THOUGHT_SURFACE_TRANSITION =
  "background-color 360ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 360ms cubic-bezier(0.22, 1, 0.36, 1)";

const LENS_BORDER = "1.5px solid transparent";

/** Whole-card optical convex lens surface for transcript thought rows.
 *  Uses `border: 1.5px solid transparent` + `background-origin: border-box` +
 *  `background-clip: padding-box, ..., border-box` (no `mask-image`, no
 *  `transform`, no `opacity`) so the beveled lens rim refracts cleanly on both
 *  iOS and macOS WebKit without compositor stranding or layout shift:
 *  - While streaming (`levitate` / standard): a luminous caustic arc + 180°
 *    counter-reflection orbits smoothly around the glass bevel while a convex
 *    dome specular and soft inner halo give the entire card solid optical
 *    lens depth.
 *  - When settled: keeps the exact 1.5px border-box geometry with a quiet
 *    sunlit frosted-glass bevel and serene sky-blue crystal interior. */
export function thoughtCardSurfaceSx(
  streaming: boolean,
  theme: Theme,
  levitate = false,
): Record<string, unknown> {
  const fill = theme.palette.background.paper;
  const canvas = theme.palette.background.default;
  const dark = theme.palette.mode === "dark";

  const baseMotion = {
    border: LENS_BORDER,
    backgroundOrigin: "border-box",
    transition: THOUGHT_SURFACE_TRANSITION,
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      transition: "none",
    },
  };

  if (streaming) {
    // Dark mode mixes deep sapphire from obsidian `canvas` (instead of bright
    // azure into lighter `paper`) so the card stays velvety midnight-sapphire
    // in the same luminance band as tool cards, never chalky slate-blue.
    const lensTop = dark
      ? `color-mix(in srgb, ${canvas} 81%, #4271f7)`
      : `color-mix(in srgb, ${fill} 92.5%, #3186ff)`;
    const lensBottom = dark
      ? `color-mix(in srgb, ${canvas} 87%, #3059dc)`
      : `color-mix(in srgb, ${fill} 88%, #3186ff)`;
    const domeSpecular = dark
      ? "radial-gradient(ellipse 92% 58% at 50% -18%, rgba(176, 204, 255, 0.11) 0%, transparent 72%)"
      : "radial-gradient(ellipse 92% 58% at 50% -18%, rgba(255, 255, 255, 0.90) 0%, transparent 72%)";
    const bodyFill = `linear-gradient(180deg, ${lensTop} 0%, ${lensBottom} 100%)`;

    // Dual-caustic optical bevel: razor-bright moonlit focal peak flanked by
    // sapphire/periwinkle and whisper-indigo chromatic dispersion, plus a soft
    // 180-degree opposite internal reflection like a physical convex lens.
    const rimConic = levitate
      ? dark
        ? "conic-gradient(from var(--cowboy-lens-angle) at 50% 50%, rgba(74, 118, 245, 0.18) 0deg, rgba(114, 152, 255, 0.68) 34deg, rgba(235, 243, 255, 0.98) 52deg, rgba(96, 165, 250, 0.88) 66deg, rgba(139, 130, 246, 0.54) 84deg, rgba(74, 118, 245, 0.16) 114deg, rgba(74, 118, 245, 0.14) 194deg, rgba(168, 198, 255, 0.46) 230deg, rgba(74, 118, 245, 0.16) 268deg, rgba(74, 118, 245, 0.18) 360deg)"
        : "conic-gradient(from var(--cowboy-lens-angle) at 50% 50%, rgba(49, 134, 255, 0.16) 0deg, rgba(49, 134, 255, 0.58) 34deg, rgba(255, 255, 255, 1) 52deg, rgba(37, 99, 235, 0.88) 66deg, rgba(99, 102, 241, 0.44) 84deg, rgba(49, 134, 255, 0.14) 114deg, rgba(49, 134, 255, 0.12) 194deg, rgba(59, 130, 246, 0.52) 230deg, rgba(49, 134, 255, 0.14) 268deg, rgba(49, 134, 255, 0.16) 360deg)"
      : dark
        ? "conic-gradient(from var(--cowboy-lens-angle) at 50% 50%, rgba(74, 118, 245, 0.16) 0deg, rgba(114, 152, 255, 0.58) 38deg, rgba(226, 238, 255, 0.94) 54deg, rgba(96, 165, 250, 0.78) 68deg, rgba(74, 118, 245, 0.16) 102deg, rgba(74, 118, 245, 0.13) 200deg, rgba(154, 186, 255, 0.38) 234deg, rgba(74, 118, 245, 0.16) 270deg, rgba(74, 118, 245, 0.16) 360deg)"
        : "conic-gradient(from var(--cowboy-lens-angle) at 50% 50%, rgba(49, 134, 255, 0.14) 0deg, rgba(49, 134, 255, 0.50) 38deg, rgba(255, 255, 255, 0.98) 54deg, rgba(37, 99, 235, 0.74) 68deg, rgba(49, 134, 255, 0.14) 102deg, rgba(49, 134, 255, 0.11) 200deg, rgba(96, 165, 250, 0.42) 234deg, rgba(49, 134, 255, 0.14) 270deg, rgba(49, 134, 255, 0.14) 360deg)";

    const activeShadow = levitate
      ? dark
        ? "0 10px 26px -6px rgba(56, 102, 245, 0.34), inset 0 1.5px 1px rgba(214, 230, 255, 0.22), inset 0 -2px 6px rgba(45, 82, 210, 0.22)"
        : "0 10px 26px -7px rgba(49, 134, 255, 0.24), 0 2px 6px rgba(49, 134, 255, 0.10), inset 0 1.5px 1px rgba(255, 255, 255, 0.96), inset 0 -2px 5px rgba(49, 134, 255, 0.10)"
      : dark
        ? "0 6px 20px -5px rgba(56, 102, 245, 0.26), inset 0 1px 0 rgba(204, 224, 255, 0.18), inset 0 -1px 2px rgba(45, 82, 210, 0.16)"
        : "0 6px 20px -6px rgba(49, 134, 255, 0.18), 0 2px 5px rgba(49, 134, 255, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.92), inset 0 -1px 2px rgba(49, 134, 255, 0.08)";

    // Subtle curved inner refraction halo that glides smoothly along the glass
    // interior strictly inside 40%..60% of a 340%-wide layer (zero-jump loop).
    const innerCurvedHalo = dark
      ? "radial-gradient(ellipse 14% 130% at 50% 0%, rgba(148, 186, 255, 0.14) 0%, rgba(74, 118, 245, 0.06) 48%, transparent 100%)"
      : "radial-gradient(ellipse 14% 130% at 50% 0%, rgba(255, 255, 255, 0.72) 0%, rgba(147, 197, 253, 0.20) 48%, transparent 100%)";

    return {
      ...baseMotion,
      bgcolor: "transparent",
      backgroundClip: "padding-box, padding-box, border-box",
      backgroundImage: `${domeSpecular}, ${bodyFill}, ${rimConic}`,
      boxShadow: activeShadow,
      animation: `cowboy-lens-orbit ${levitate ? "3.2s" : "3.6s"} linear infinite`,
      animationPlayState: "inherit",
      ...(levitate && {
        "&::after": {
          content: '""',
          position: "absolute",
          inset: 0,
          zIndex: 0,
          borderRadius: "inherit",
          pointerEvents: "none",
          backgroundImage: innerCurvedHalo,
          backgroundRepeat: "no-repeat",
          backgroundSize: "340% 100%",
          animation: `${lensAuraSweep} 3.2s linear infinite`,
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
    ? `color-mix(in srgb, ${canvas} 86%, #3d6bf2)`
    : `color-mix(in srgb, ${fill} 95%, #3186ff)`;
  const settledBottom = dark
    ? `color-mix(in srgb, ${canvas} 90%, #2f58d9)`
    : `color-mix(in srgb, ${fill} 92.5%, #3186ff)`;
  const settledBody = `linear-gradient(180deg, ${settledTop} 0%, ${settledBottom} 100%)`;
  const settledRim = dark
    ? "linear-gradient(155deg, rgba(162, 188, 255, 0.16) 0%, rgba(79, 121, 245, 0.11) 52%, rgba(56, 86, 196, 0.05) 100%)"
    : "linear-gradient(155deg, rgba(255, 255, 255, 0.92) 0%, rgba(49, 134, 255, 0.16) 52%, rgba(49, 134, 255, 0.08) 100%)";
  const settledShadow = dark
    ? `0 2px 6px ${alpha(theme.palette.common.black, 0.34)}, inset 0 1px 0 rgba(176, 200, 255, 0.08), inset 0 -1px 2px rgba(45, 82, 210, 0.08)`
    : "0 2px 6px rgba(49, 134, 255, 0.055), 0 1px 2px rgba(15, 23, 42, 0.035), inset 0 1px 0 rgba(255, 255, 255, 0.85), inset 0 -1px 2px rgba(49, 134, 255, 0.04)";

  return {
    ...baseMotion,
    bgcolor: "transparent",
    backgroundClip: "padding-box, border-box",
    backgroundImage: `${settledBody}, ${settledRim}`,
    boxShadow: settledShadow,
  };
}
