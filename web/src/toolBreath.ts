import { useLayoutEffect, useRef, useState } from "react";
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

// One-shot paint-only settle bloom when a live tool call transitions from
// in_progress/pending to completed, failed, or interrupted: starts from the
// exact running surface, blooms briefly in the outcome hue, and exhales into
// the calm resting surface.
const settle = keyframes`
  0%   { background-color: var(--tool-settle-from); box-shadow: var(--tool-shadow-from); }
  36%  { background-color: var(--tool-settle-mid);  box-shadow: var(--tool-shadow-mid); }
  100% { background-color: var(--tool-settle-to);   box-shadow: var(--tool-shadow-to); }
`;

// Crisp cool emerald (replaces MUI's darker yellow-olive #2e7d32 so subtle
// completed cards read as airy mint porcelain against Cowboy's cool canvas).
const COMPLETED_EMERALD = "#10b981";
const SURFACE_TRANSITION =
  "background-color 420ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 420ms cubic-bezier(0.22, 1, 0.36, 1)";
const SETTLE_HOLD_MS = 740;

/** True for one animation window when a tool card transitions live from
 *  in_progress/pending into a settled state. Historical cards never animate. */
export function useToolSettled(status: string): boolean {
  const prevRef = useRef(status);
  const [settling, setSettling] = useState(false);
  useLayoutEffect(() => {
    const prev = prevRef.current;
    prevRef.current = status;
    const wasRunning = prev === "in_progress" || prev === "pending";
    const nowSettled = status !== "in_progress" && status !== "pending";
    if (!wasRunning || !nowSettled) {
      if (!nowSettled) setSettling(false);
      return undefined;
    }
    setSettling(true);
    const timer = globalThis.setTimeout(() => setSettling(false), SETTLE_HOLD_MS);
    return () => globalThis.clearTimeout(timer);
  }, [status]);
  return settling;
}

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

function runningBoxShadow(accent: string, dark: boolean): string {
  return dark
    ? `0 2px 12px ${alpha(accent, 0.26)}, inset 0 1px 0 rgba(255, 255, 255, 0.08)`
    : `0 2px 12px ${alpha(accent, 0.16)}, 0 1px 3px ${alpha(accent, 0.1)}`;
}

function settleTransitionSx(
  fromBg: string,
  fromShadow: string,
  midBg: string,
  midShadow: string,
  toBg: string,
  toShadow: string,
): Record<string, unknown> {
  return {
    "--tool-settle-from": fromBg,
    "--tool-settle-mid": midBg,
    "--tool-settle-to": toBg,
    "--tool-shadow-from": fromShadow,
    "--tool-shadow-mid": midShadow,
    "--tool-shadow-to": toShadow,
    animation: `${settle} 680ms cubic-bezier(0.22, 1, 0.36, 1) both`,
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      transition: "none",
    },
  };
}

/** Borderless tonal glass background, full-surface luminous sheen, and smooth
 *  live settle bloom so collapsed tool rows stay airy and unmistakable without
 *  colored borders, side bars, or width-hungry status pills. */
export function toolCardStatusSx(
  status: string,
  theme: Theme,
  settling = false,
): Record<string, unknown> {
  const fill = theme.palette.background.paper;
  const dark = theme.palette.mode === "dark";
  const accent = theme.palette.primary.main;
  const runningSurface = `color-mix(in srgb, ${fill} 86%, ${accent})`;
  const runningShadow = runningBoxShadow(accent, dark);
  const elevation = dark
    ? `0 1px 3px ${alpha(theme.palette.common.black, 0.28)}, inset 0 1px 0 rgba(255, 255, 255, 0.055)`
    : "0 1px 2px rgba(15, 23, 42, 0.045), 0 2px 7px rgba(15, 23, 42, 0.03)";
  const baseMotion = {
    transition: SURFACE_TRANSITION,
    "@media (prefers-reduced-motion: reduce)": { transition: "none" },
  };

  if (status === "in_progress") {
    const accentLight = theme.palette.primary.light;
    // Steady frosted base + single constant-velocity specular wave (no
    // competing background-color breath fighting the sweep on iOS WebKit).
    const sheen = dark
      ? `linear-gradient(104deg, transparent 40%, ${alpha(accentLight, 0.09)} 45%, rgba(255, 255, 255, 0.14) 50%, ${alpha(accentLight, 0.09)} 55%, transparent 60%)`
      : "linear-gradient(104deg, transparent 40%, rgba(255, 255, 255, 0.22) 45%, rgba(255, 255, 255, 0.62) 50%, rgba(255, 255, 255, 0.22) 55%, transparent 60%)";
    return {
      ...baseMotion,
      bgcolor: runningSurface,
      animation: "none",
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
    const bg = `color-mix(in srgb, ${fill} ${dark ? 88 : 94.5}%, ${tone})`;
    const shadow = dark
      ? elevation
      : `0 1px 4px ${alpha(tone, 0.14)}, 0 1px 2px rgba(15, 23, 42, 0.04)`;
    const midBg = `color-mix(in srgb, ${fill} ${dark ? 78 : 85}%, ${tone})`;
    const midShadow = dark
      ? `0 2px 12px ${alpha(tone, 0.28)}, inset 0 1px 0 rgba(255, 255, 255, 0.08)`
      : `0 2px 12px ${alpha(tone, 0.2)}, 0 1px 3px ${alpha(tone, 0.12)}`;
    return {
      ...baseMotion,
      bgcolor: bg,
      backgroundImage: `linear-gradient(135deg, ${alpha(tone, dark ? 0.12 : 0.065)} 0%, transparent 74%)`,
      boxShadow: shadow,
      ...(settling ? settleTransitionSx(runningSurface, runningShadow, midBg, midShadow, bg, shadow) : {}),
    };
  }

  if (status === "interrupted" || status === "cancelled") {
    const tone = theme.palette.warning.main;
    const bg = `color-mix(in srgb, ${fill} ${dark ? 89 : 94.5}%, ${tone})`;
    const shadow = dark
      ? elevation
      : `0 1px 4px ${alpha(tone, 0.14)}, 0 1px 2px rgba(15, 23, 42, 0.04)`;
    const midBg = `color-mix(in srgb, ${fill} ${dark ? 80 : 86}%, ${tone})`;
    const midShadow = dark
      ? `0 2px 12px ${alpha(tone, 0.26)}, inset 0 1px 0 rgba(255, 255, 255, 0.08)`
      : `0 2px 12px ${alpha(tone, 0.19)}, 0 1px 3px ${alpha(tone, 0.11)}`;
    return {
      ...baseMotion,
      bgcolor: bg,
      backgroundImage: `linear-gradient(135deg, ${alpha(tone, dark ? 0.12 : 0.07)} 0%, transparent 74%)`,
      boxShadow: shadow,
      ...(settling ? settleTransitionSx(runningSurface, runningShadow, midBg, midShadow, bg, shadow) : {}),
    };
  }

  if (status === "completed") {
    const bg = `color-mix(in srgb, ${fill} ${dark ? 92 : 95.5}%, ${COMPLETED_EMERALD})`;
    const shadow = dark
      ? elevation
      : "0 1px 2px rgba(15, 23, 42, 0.04), 0 2px 6px rgba(16, 185, 129, 0.045)";
    const midBg = `color-mix(in srgb, ${fill} ${dark ? 80 : 87}%, ${COMPLETED_EMERALD})`;
    const midShadow = dark
      ? "0 2px 12px rgba(16, 185, 129, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.08)"
      : "0 2px 12px rgba(16, 185, 129, 0.16), 0 1px 3px rgba(16, 185, 129, 0.09)";
    return {
      ...baseMotion,
      bgcolor: bg,
      backgroundImage: dark
        ? "linear-gradient(125deg, rgba(52, 211, 153, 0.05) 0%, rgba(16, 185, 129, 0.015) 60%, transparent 100%)"
        : "linear-gradient(125deg, rgba(16, 185, 129, 0.028) 0%, rgba(52, 211, 153, 0.008) 60%, transparent 100%)",
      boxShadow: shadow,
      ...(settling ? settleTransitionSx(runningSurface, runningShadow, midBg, midShadow, bg, shadow) : {}),
    };
  }

  // Pending / unknown: quiet cool surface tint without the active sheen sweep.
  const base = `color-mix(in srgb, ${fill} ${dark ? 95 : 96.5}%, ${accent})`;
  const peak = `color-mix(in srgb, ${fill} ${dark ? 90 : 92.5}%, ${accent})`;
  return {
    ...baseMotion,
    bgcolor: base,
    "--tool-fill": base,
    "--tool-fill-dim": peak,
    boxShadow: elevation,
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      transition: "none",
      bgcolor: peak,
    },
  };
}
