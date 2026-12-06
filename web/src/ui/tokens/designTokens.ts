/**
 * L0 Design Tokens for Cowboy's unified UI system (`web/src/ui/tokens/`).
 *
 * Pure TypeScript only — zero React, zero MUI, zero DOM/storage side effects.
 * All 50 Curlseal colorways modulate only `accent` and `accentSecondary`;
 * neutral tonal surfaces and semantic status colors stay invariant in both
 * light and dark modes (`docs/design-primitives.md`, `ux-design/PRINCIPLES.md`).
 */

export type UiMode = "dark" | "light";

export type UiTone = "neutral" | "accent" | "info" | "success" | "warning" | "error";

export type UiDensity = "compact" | "comfortable" | "touch";

export interface UiRadiusTokens {
  /** Flush list/tree rows and edge-to-edge splits. */
  readonly flush: 0;
  /** Bubble tail and micro-indicator tags. */
  readonly tail: 3;
  /** Machined keycaps, inset tabs, compact badges, list rows, capsules. */
  readonly inset: 4;
  /** Standard buttons, fields, cards, workbench tiles, floating chips. */
  readonly control: 6;
  /** Raised panels, Decision bars, popovers, desktop modals. */
  readonly panel: 8;
  /** Transcript message bubbles and compact mobile composer card. */
  readonly bubble: 10;
  /** Named Mobile floating context island / top floating chip. */
  readonly island: 10;
  /** Raised Mobile detent sheets (restrained, never overly bubbly). */
  readonly sheet: 12;
  /** Named Mobile inset confirmation card. */
  readonly actionSheet: 12;
  /** Strictly reserved for tiny circular status dots and 4px progress tracks. */
  readonly pill: 999;
}

export const UI_RADIUS: UiRadiusTokens = {
  flush: 0,
  tail: 3,
  inset: 4,
  control: 6,
  panel: 8,
  bubble: 10,
  island: 10,
  sheet: 12,
  actionSheet: 12,
  pill: 999,
};

export const UI_SPACE = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const UI_TOUCH_TARGET = {
  /** Minimum physical target for frequent coarse-pointer actions (CSS px). */
  frequent: 44,
  /** Primary Mobile bottom navigation & Review workbench controls (CSS px). */
  primary: 48,
} as const;

/**
 * Gap between a modal and the window edge, in CSS px. A viewport-level
 * limit (requirements L50): it does not follow the font scale, so a
 * workspace modal keeps the same breathing room at 50% and 100%.
 */
export const UI_VIEWPORT_MARGIN_PX = 24;

export const UI_MOTION = {
  instant: "90ms cubic-bezier(0.2, 0, 0, 1)",
  fast: "140ms cubic-bezier(0.2, 0, 0, 1)",
  sheet: "240ms cubic-bezier(0.32, 0.72, 0, 1)",
  armingMs: 400,
  asyncPressMinMs: 90,
  asyncSpinnerDelayMs: 180,
  asyncSpinnerMinMs: 280,
} as const;

/**
 * Desktop root font size at the default font scale (16px × 0.65). Chrome is
 * authored in pixels *at this default*; `uiSize` turns them into root-relative
 * lengths so every height, gap, icon, keycap and glyph scales with the user's
 * global font size together — text can never outgrow its control, nor float in
 * an oversized one (FOCUS.md "One sizing unit").
 */
export const UI_DEFAULT_ROOT_PX = 10.4;

/** A chrome length: `px` at the default font scale, root-relative everywhere. */
export function uiSize(px: number): string {
  return `${String(Number((px / UI_DEFAULT_ROOT_PX).toFixed(4)))}rem`;
}

/**
 * The type scale, in px at the default font scale. Every Desktop chrome text and
 * keycap uses one of these steps; nothing smaller than `xs`.
 */
export const UI_TYPE_STEPS = [9.5, 10.5, 11.5, 12.5, 13.5, 15, 18, 22, 28] as const;

export const UI_TYPE = {
  /** Keycaps, counts inside chips. */
  xs: uiSize(9.5),
  /** Meta, micro labels, chip labels. */
  sm: uiSize(10.5),
  /** Captions, secondary UI text. */
  md: uiSize(11.5),
  /** Body UI text, controls. */
  base: uiSize(12.5),
  /** Row titles, emphasised controls, transcript body. */
  lg: uiSize(13.5),
  /** Pane / document sub-titles. */
  xl: uiSize(15),
  /** Document titles. */
  "2xl": uiSize(18),
  "3xl": uiSize(22),
  display: uiSize(28),
} as const;

export const UI_FONT_FAMILY = {
  ui: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif',
  reading: 'var(--cowboy-reading-font, "Source Serif 4", "Noto Serif SC", Georgia, serif)',
  mono: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace',
} as const;

export interface UiTonePalette {
  readonly fg: string;
  readonly bg: string;
  readonly border: string;
  readonly solid: string;
  readonly solidText: string;
}

export interface CowboyUiTokens {
  readonly mode: UiMode;
  readonly surface: {
    /** Base application canvas (dark #0e0e13, light #f6f8fa). */
    readonly canvas: string;
    /** Quiet secondary surface (sidebar, chrome strips, recessed rails). */
    readonly subtle: string;
    /** Primary content panel (cards, work panes, inputs). */
    readonly panel: string;
    /** Raised popovers, menus, modals, and floating docks. */
    readonly elevated: string;
    /** Hover fill for neutral interactive rows/controls. */
    readonly hover: string;
    /** Active / selected row fill (highlighted, never dimmed). */
    readonly selected: string;
    /** Translucent modal scrim. */
    readonly scrim: string;
  };
  readonly border: {
    /** 1px surgical hairline separating panes and rows. */
    readonly subtle: string;
    /** Crisp control/card edge. */
    readonly strong: string;
    /** Top specular rim highlight on raised dark controls. */
    readonly specular: string;
    /** Opaque primary-mixed perimeter focus border (zero layout shift). */
    readonly focus: string;
    /** Crisper item/row focus border inside a focused region. */
    readonly focusItem: string;
  };
  readonly text: {
    readonly primary: string;
    readonly secondary: string;
    readonly muted: string;
  };
  readonly accent: {
    readonly main: string;
    readonly secondary: string;
    readonly softBg: string;
    readonly softBorder: string;
    readonly focusFill: string;
    readonly focusHalo: string;
    readonly contrastText: string;
  };
  readonly tones: Record<UiTone, UiTonePalette>;
  readonly shadow: {
    readonly control: string;
    readonly panel: string;
    readonly overlay: string;
  };
  readonly radius: UiRadiusTokens;
}

export interface TokenSeed {
  readonly mode: UiMode;
  readonly canvas: string;
  readonly paper: string;
  readonly primary: string;
  readonly secondary: string;
  readonly primaryContrastText: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
}

function parseHexRgb(hex: string): readonly [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length !== 6) return null;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
  return [r, g, b];
}

function rgbaHex(hex: string, alphaValue: number, fallback: string): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  return `rgba(${String(rgb[0])}, ${String(rgb[1])}, ${String(rgb[2])}, ${String(alphaValue)})`;
}

function mixHex(a: string, b: string, weight: number): string {
  const rgbA = parseHexRgb(a);
  const rgbB = parseHexRgb(b);
  if (!rgbA || !rgbB) return a;
  const parts = rgbA.map((val, idx) => {
    const other = rgbB[idx] ?? val;
    return Math.round(val * (1 - weight) + other * weight)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${parts.join("")}`;
}

/**
 * Pure deterministic L0 token resolver from any Curlseal appearance seed.
 * Produces tonal surfaces with deliberate luminance steps, surgical hairlines,
 * invariant semantic status palettes, and zero-shift focus boundaries.
 */
export function resolveCowboyUiTokens(seed: TokenSeed): CowboyUiTokens {
  const dark = seed.mode === "dark";
  const canvas = seed.canvas;
  const subtle = dark ? mixHex(canvas, "#ffffff", 0.028) : mixHex(canvas, "#000000", 0.024);
  const panel = dark ? mixHex(canvas, "#ffffff", 0.052) : seed.paper;
  const elevated = dark ? mixHex(canvas, "#ffffff", 0.088) : "#ffffff";

  const focusWeight = dark ? 48 : 42;
  const focusItemWeight = dark ? 62 : 54;
  const focus = `color-mix(in srgb, ${seed.primary} ${String(focusWeight)}%, ${canvas})`;
  const focusItem = `color-mix(in srgb, ${seed.primary} ${String(focusItemWeight)}%, ${canvas})`;

  const neutralFg = dark ? "#d4d4df" : "#3a3a44";
  const infoSolid = dark ? "#60a5fa" : "#2563eb";
  const successSolid = dark ? "#34d399" : "#15803d";
  const warningSolid = dark ? "#fbbf24" : "#b45309";
  const errorSolid = dark ? "#f87171" : "#dc2626";

  const makeTone = (solid: string, fgDark: string, fgLight: string): UiTonePalette => ({
    fg: dark ? fgDark : fgLight,
    bg: rgbaHex(solid, dark ? 0.14 : 0.1, "transparent"),
    border: rgbaHex(solid, dark ? 0.3 : 0.28, solid),
    solid,
    solidText: dark ? "#0e0e13" : "#ffffff",
  });

  return {
    mode: seed.mode,
    surface: {
      canvas,
      subtle,
      panel,
      elevated,
      hover: dark ? "rgba(255, 255, 255, 0.055)" : "rgba(16, 16, 24, 0.04)",
      selected: rgbaHex(seed.primary, dark ? 0.16 : 0.1, "rgba(128,128,128,0.12)"),
      scrim: dark ? "rgba(6, 6, 10, 0.66)" : "rgba(15, 18, 28, 0.36)",
    },
    border: {
      subtle: dark ? "rgba(255, 255, 255, 0.075)" : "rgba(16, 16, 24, 0.085)",
      strong: dark ? "rgba(255, 255, 255, 0.145)" : "rgba(16, 16, 24, 0.16)",
      specular: dark ? "rgba(255, 255, 255, 0.06)" : "rgba(255, 255, 255, 0.85)",
      focus,
      focusItem,
    },
    text: {
      primary: seed.textPrimary,
      secondary: seed.textSecondary,
      muted: dark ? "#868698" : "#6f707e",
    },
    accent: {
      main: seed.primary,
      secondary: seed.secondary,
      softBg: rgbaHex(seed.primary, dark ? 0.15 : 0.09, "transparent"),
      softBorder: rgbaHex(seed.primary, dark ? 0.36 : 0.28, seed.primary),
      focusFill: rgbaHex(seed.primary, dark ? 0.065 : 0.04, "transparent"),
      focusHalo: rgbaHex(seed.primary, dark ? 0.12 : 0.07, "transparent"),
      contrastText: seed.primaryContrastText,
    },
    tones: {
      neutral: {
        fg: neutralFg,
        bg: dark ? "rgba(255, 255, 255, 0.065)" : "rgba(16, 16, 24, 0.055)",
        border: dark ? "rgba(255, 255, 255, 0.11)" : "rgba(16, 16, 24, 0.11)",
        solid: dark ? "#9e9eb0" : "#525260",
        solidText: dark ? "#0e0e13" : "#ffffff",
      },
      accent: {
        fg: seed.primary,
        bg: rgbaHex(seed.primary, dark ? 0.15 : 0.095, "transparent"),
        border: rgbaHex(seed.primary, dark ? 0.34 : 0.28, seed.primary),
        solid: seed.primary,
        solidText: seed.primaryContrastText,
      },
      info: makeTone(infoSolid, "#93c5fd", "#1d4ed8"),
      success: makeTone(successSolid, "#6ee7b7", "#15803d"),
      warning: makeTone(warningSolid, "#fcd34d", "#b45309"),
      error: makeTone(errorSolid, "#fca5a5", "#b91c1c"),
    },
    shadow: {
      control: dark
        ? "inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 1px 2px rgba(0, 0, 0, 0.32)"
        : "0 1px 2px rgba(16, 18, 28, 0.06)",
      panel: dark
        ? "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 8px 24px rgba(0, 0, 0, 0.38)"
        : "0 6px 20px rgba(16, 18, 28, 0.08)",
      overlay: dark
        ? "inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 20px 56px rgba(0, 0, 0, 0.56)"
        : "0 16px 44px rgba(16, 18, 28, 0.14)",
    },
    radius: UI_RADIUS,
  };
}

/**
 * Allowlisted, plain-JSON theme subset safe to pass across a sandboxed
 * Widget / DOM App / MCP App bridge without exposing MUI or React internals.
 */
export interface SerializableGuestTheme {
  readonly mode: UiMode;
  readonly canvas: string;
  readonly panel: string;
  readonly border: string;
  readonly text: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly success: string;
  readonly warning: string;
  readonly error: string;
  readonly info: string;
}

export function serializeGuestTheme(tokens: CowboyUiTokens): SerializableGuestTheme {
  return {
    mode: tokens.mode,
    canvas: tokens.surface.canvas,
    panel: tokens.surface.panel,
    border: tokens.border.subtle,
    text: tokens.text.primary,
    textMuted: tokens.text.secondary,
    accent: tokens.accent.main,
    success: tokens.tones.success.fg,
    warning: tokens.tones.warning.fg,
    error: tokens.tones.error.fg,
    info: tokens.tones.info.fg,
  };
}

/**
 * Single canonical thin scrollbar stylesheet applied across all Cowboy panes,
 * code blocks, transcripts, sidebars, and modals (dark/light aware).
 */
export function buildUnifiedScrollbarStyles(
  tokens: CowboyUiTokens,
): Record<string, Record<string, string | number>> {
  const dark = tokens.mode === "dark";
  const thumb = dark ? "rgba(255, 255, 255, 0.17)" : "rgba(18, 20, 28, 0.18)";
  const thumbHover = dark ? "rgba(255, 255, 255, 0.32)" : "rgba(18, 20, 28, 0.34)";
  const thumbActive = dark ? "rgba(255, 255, 255, 0.46)" : "rgba(18, 20, 28, 0.48)";
  return {
    "*": {
      scrollbarWidth: "thin",
      scrollbarColor: `${thumb} transparent`,
    },
    "*::-webkit-scrollbar": {
      width: "7px",
      height: "7px",
    },
    "*::-webkit-scrollbar-track": {
      background: "transparent",
    },
    "*::-webkit-scrollbar-corner": {
      background: "transparent",
    },
    "*::-webkit-scrollbar-thumb": {
      backgroundColor: thumb,
      borderRadius: "999px",
      border: "2px solid transparent",
      backgroundClip: "content-box",
      minHeight: "28px",
      minWidth: "28px",
    },
    "*::-webkit-scrollbar-thumb:hover": {
      backgroundColor: thumbHover,
    },
    "*::-webkit-scrollbar-thumb:active": {
      backgroundColor: thumbActive,
    },
    "[data-ui-tab-track]": {
      scrollbarWidth: "none",
    },
    "[data-ui-tab-track]::-webkit-scrollbar": {
      display: "none",
    },
  };
}
