import { cssTint, shadeVar } from "./ui/themes/variables";
import { type Theme } from "@mui/material/styles";
import type { ProviderUiManifest, UiNode } from "@cowboy/provider-ui";
import { DESKTOP_INSET_RADIUS } from "./desktop/DesktopEmbeddedControl";

// Every animation on a transcript thought card MUST stay off the compositor:
// iOS WebKit and macOS WebKit promote opacity/transform/filter/mask-image
// animations into compositor layers that can strand or leak inside the
// column-reverse Transcript scroller. Sweeping `background-position` on `::after`
// mirrors `toolCardStatusSx` and repaints strictly in ordinary flow.

/** Declared once in MuiCssBaseline so mounting another active ThoughtCard
 *  or status strip never re-injects duplicate keyframe rules (which can reset
 *  running animations in WebKit/Blink). */
export const thoughtLensGlobals = {
  "@keyframes cowboy-thought-sweep": {
    "0%": { backgroundPosition: "100% 100%" },
    "100%": { backgroundPosition: "0% 100%" },
  },
} as const;

/** Paint-only bottom-edge luminous loading sweep for borderless transcript
 *  cards. Renders only the traveling 2px bottom light hairline plus a soft
 *  upward radial halo along `bottom: 0` (where newest transcript output grows),
 *  leaving the rest of the card edge completely borderless and transparent. */
export function bottomEdgeLoadingSx(
  accent: string,
  accentLight: string,
  dark: boolean,
  options?: { height?: number; onSolidAccent?: boolean },
): Record<string, unknown> {
  const height = options?.height ?? 16;
  const onSolid = options?.onSolidAccent ?? false;
  const beam = onSolid
    ? "linear-gradient(90deg, transparent 35%, color-mix(in oklch, var(--cb-accent-onSolid) 24%, transparent) 41%, color-mix(in oklch, var(--cb-accent-onSolid) 82%, transparent) 46.5%, color-mix(in oklch, var(--cb-accent-onSolid) 98%, transparent) 50%, color-mix(in oklch, var(--cb-accent-onSolid) 82%, transparent) 53.5%, color-mix(in oklch, var(--cb-accent-onSolid) 24%, transparent) 59%, transparent 65%)"
    : dark
    ? `linear-gradient(90deg, transparent 35%, ${cssTint(accent, 0.30)} 41%, ${cssTint(accentLight, 0.90)} 46.5%, var(--cb-border-specular) 50%, ${cssTint(accentLight, 0.90)} 53.5%, ${cssTint(accent, 0.30)} 59%, transparent 65%)`
    : `linear-gradient(90deg, transparent 35%, ${cssTint(accent, 0.22)} 41%, ${cssTint(accent, 0.74)} 46.5%, ${cssTint(accent, 0.98)} 50%, ${cssTint(accent, 0.74)} 53.5%, ${cssTint(accent, 0.22)} 59%, transparent 65%)`;
  const bloom = onSolid
    ? "radial-gradient(ellipse 14% 92% at 50% 100%, color-mix(in oklch, var(--cb-accent-onSolid) 26%, transparent) 0%, color-mix(in oklch, var(--cb-accent-onSolid) 8%, transparent) 48%, transparent 100%)"
    : dark
    ? `radial-gradient(ellipse 14% 92% at 50% 100%, ${cssTint(accentLight, 0.30)} 0%, ${cssTint(accent, 0.12)} 48%, transparent 100%)`
    : `radial-gradient(ellipse 14% 92% at 50% 100%, ${cssTint(accent, 0.20)} 0%, ${cssTint(accent, 0.07)} 48%, transparent 100%)`;

  return {
    content: '""',
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height,
    zIndex: 0,
    pointerEvents: "none",
    backgroundImage: `${beam}, ${bloom}`,
    backgroundRepeat: "no-repeat, no-repeat",
    backgroundSize: "340% 2px, 340% 100%",
    animation: "cowboy-thought-sweep 2.4s linear infinite",
    animationPlayState: "inherit",
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      backgroundImage: "none",
    },
  };
}

/** Borderless glass-paper surface for CompactingWidget on both Desktop and
 *  Mobile, pairing the unified bottom-edge luminous sweep with zero border. */
export function compactingCardSurfaceSx(
  active: boolean,
  accent: string,
  theme: Theme,
  desktop: boolean,
): Record<string, unknown> {
  const dark = theme.palette.mode === "dark";
  const fill = "var(--cb-surface-panel)";
  return {
    position: "relative",
    overflow: "hidden",
    alignSelf: "flex-start",
    my: desktop ? 0.25 : 0.5,
    px: 1.25,
    py: desktop ? 0.5 : 0.625,
    borderRadius: desktop ? `${DESKTOP_INSET_RADIUS}px` : "12px",
    border: "none",
    bgcolor: active ? `color-mix(in oklch, ${fill} ${dark ? 87 : 90}%, ${accent})` : fill,
    boxShadow: active
      ? dark
        ? `0 2px 10px ${cssTint(accent, 0.22)}, inset 0 1px 0 var(--cb-border-specular)`
        : `0 2px 8px ${cssTint(accent, 0.12)}, 0 1px 2px color-mix(in oklch, var(--cb-text-primary) 4%, transparent)`
      : dark
      ? `0 1px 3px ${cssTint(shadeVar(theme.palette.mode), 0.28)}, inset 0 1px 0 var(--cb-border-specular)`
      : "0 2px 7px color-mix(in oklch, var(--cb-text-primary) 3.2%, transparent), 0 1px 2px color-mix(in oklch, var(--cb-text-primary) 4.5%, transparent)",
    transition: THOUGHT_SURFACE_TRANSITION,
    ...(active && {
      "&::after": bottomEdgeLoadingSx(accent, theme.palette.primary.light, dark, { height: 10 }),
    }),
  };
}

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
const THOUGHT_TONE = "var(--cb-status-info-solid)";
const THOUGHT_TONE_STRONG = "var(--cb-status-info-fg)";

// Single-curve transition with identical 2-layer shadow parity across states
// so streaming -> settled glides smoothly with 0px layout shift and zero flash.
const THOUGHT_SURFACE_TRANSITION =
  "background-color 320ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 320ms cubic-bezier(0.22, 1, 0.36, 1)";

/** Borderless sky-blue tonal surface for transcript thought rows:
 *  - While streaming: slightly brighter cerulean tint, soft luminous blue glow,
 *    and a paint-only bottom-edge luminous light sweep (`::after`) along the
 *    bottom growth edge with no visible static border.
 *  - When settled: retains the calm, borderless sky-blue tint (`91%` dark /
 *    `94.5%` light) with subtle elevation shadow matching completed cards. */
export function thoughtCardSurfaceSx(
  streaming: boolean,
  theme: Theme,
  _levitate = false,
): Record<string, unknown> {
  const fill = "var(--cb-surface-panel)";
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
    const runningSurface = `color-mix(in oklch, ${fill} ${dark ? 86 : 88}%, ${THOUGHT_TONE})`;
    const runningShadow = dark
      ? "0 2px 12px color-mix(in oklch, var(--cb-status-info-solid) 24%, transparent), inset 0 1px 0 color-mix(in oklch, var(--cb-status-info-fg) 10%, transparent)"
      : "0 2px 10px color-mix(in oklch, var(--cb-status-info-solid) 14%, transparent), 0 1px 3px color-mix(in oklch, var(--cb-status-info-solid) 8%, transparent)";

    return {
      ...baseMotion,
      bgcolor: runningSurface,
      boxShadow: runningShadow,
      "&::after": bottomEdgeLoadingSx(THOUGHT_TONE, THOUGHT_TONE_STRONG, dark),
    };
  }

  const settledBg = `color-mix(in oklch, ${fill} ${dark ? 91 : 94.5}%, ${THOUGHT_TONE})`;
  const settledShadow = dark
    ? `0 1px 3px ${cssTint(shadeVar(theme.palette.mode), 0.28)}, inset 0 1px 0 color-mix(in oklch, var(--cb-status-info-fg) 8%, transparent)`
    : "0 2px 6px color-mix(in oklch, var(--cb-status-info-solid) 5.5%, transparent), 0 1px 2px color-mix(in oklch, var(--cb-text-primary) 4%, transparent)";

  return {
    ...baseMotion,
    bgcolor: settledBg,
    boxShadow: settledShadow,
  };
}
