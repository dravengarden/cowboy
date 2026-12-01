// Host context and host style variables of an HTML widget (docs/widget-html.md
// §6): the MCP Apps variable vocabulary computed from the live Cowboy theme
// for one scheme, plus the meta-ux-design and `--cowboy-*` extensions. Values
// are plain colours, lengths and font lists (never `light-dark()`), validated
// before they reach the guest, and none may contain `url(`.

import { alpha, type Theme } from "@mui/material/styles";
import { colorContrast } from "../../appearanceThemes";

export type HtmlScheme = "light" | "dark";
export type HtmlDisplayMode = "inline" | "fullscreen";

export type HtmlHostContext = {
  theme: HtmlScheme;
  displayMode: HtmlDisplayMode;
  availableDisplayModes: HtmlDisplayMode[];
  /** The preset viewport, CSS px; `scale` is how far the stage shrinks it. */
  containerDimensions: { width: number; height: number; scale: number };
  locale: string;
  timeZone: string;
  platform: "desktop" | "mobile";
  deviceCapabilities: { touch: boolean; hover: boolean };
  safeAreaInsets: { top: number; right: number; bottom: number; left: number };
  styles: { variables: Record<string, string> };
  cowboy: { widget: string; version: number; viewport: string };
};

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

type Kind = "color" | "length" | "font" | "shadow" | "number" | "scheme";

const PATTERNS: Record<Kind, RegExp> = {
  color: /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.%\s,]+\)|transparent)$/i,
  length: /^\d+(\.\d+)?(px|rem|em)?$/,
  font: /^[\w\s,"'-]+$/,
  shadow: /^(none|[\d\s.,pxrgba()#-]+)$/i,
  number: /^\d+(\.\d+)?$/,
  scheme: /^(light|dark)$/,
};

/** Whether `value` is a safe `kind` value for the guest's `:root`. */
export function validHostValue(kind: Kind, value: string): boolean {
  return value.length <= 400 && !/url\(|[;{}<>\\\n\r]/i.test(value) && PATTERNS[kind].test(value);
}

/** A readable tone on the background: the tone itself when it contrasts. */
function readableTone(tone: string, background: string, fallback: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(tone) || !/^#[0-9a-f]{6}$/i.test(background)) return tone;
  return colorContrast(tone, background) >= 3 ? tone : fallback;
}

/**
 * The host style variables for `theme`'s own scheme (§6 table). Pure: the
 * same theme gives the same variables.
 */
export function hostStyleVariables(theme: Theme): Record<string, string> {
  const p = theme.palette;
  const t = theme.typography;
  const radius = Number(theme.shape.borderRadius);
  const tones = {
    info: p.info.main,
    danger: p.error.main,
    success: p.success.main,
    warning: p.warning.main,
  };
  const vars: Array<[string, Kind, string]> = [
    ["--color-background-primary", "color", p.background.default],
    ["--color-background-secondary", "color", p.background.paper],
    ["--color-background-tertiary", "color", alpha(p.text.primary, 0.04)],
    ["--color-background-inverse", "color", p.text.primary],
    ["--color-background-ghost", "color", "transparent"],
    ["--color-background-disabled", "color", p.action.disabledBackground],
    ["--color-text-primary", "color", p.text.primary],
    ["--color-text-secondary", "color", p.text.secondary],
    ["--color-text-tertiary", "color", alpha(p.text.secondary, 0.72)],
    ["--color-text-disabled", "color", p.text.disabled],
    ["--color-text-inverse", "color", p.background.default],
    ["--color-text-ghost", "color", alpha(p.text.secondary, 0.5)],
    ["--color-border-primary", "color", p.divider],
    ["--color-border-secondary", "color", alpha(p.text.primary, 0.08)],
    ["--color-border-tertiary", "color", alpha(p.text.primary, 0.04)],
    ["--color-border-inverse", "color", alpha(p.background.default, 0.24)],
    ["--color-border-ghost", "color", "transparent"],
    ["--color-border-disabled", "color", p.action.disabledBackground],
    ["--color-ring-primary", "color", p.primary.main],
    ["--color-ring-secondary", "color", p.secondary.main],
    ["--color-ring-inverse", "color", p.background.default],
    ["--font-sans", "font", String(t.fontFamily)],
    ["--font-mono", "font", MONO],
    ["--font-weight-normal", "number", "400"],
    ["--font-weight-medium", "number", "500"],
    ["--font-weight-semibold", "number", "600"],
    ["--font-weight-bold", "number", "700"],
    ["--font-text-xs-size", "length", t.pxToRem(Math.round(t.fontSize * 0.75))],
    ["--font-text-sm-size", "length", t.pxToRem(Math.round(t.fontSize * 0.875))],
    ["--font-text-md-size", "length", t.pxToRem(t.fontSize)],
    ["--font-text-lg-size", "length", t.pxToRem(Math.round(t.fontSize * 1.125))],
    ["--font-text-md-line-height", "number", "1.5"],
    ["--font-heading-sm-size", "length", t.pxToRem(Math.round(t.fontSize * 1.125))],
    ["--font-heading-md-size", "length", t.pxToRem(Math.round(t.fontSize * 1.25))],
    ["--font-heading-lg-size", "length", t.pxToRem(Math.round(t.fontSize * 1.5))],
    ["--font-heading-md-line-height", "number", "1.3"],
    ["--border-radius-xs", "length", "4px"],
    ["--border-radius-sm", "length", "6px"],
    ["--border-radius-md", "length", `${radius}px`],
    ["--border-radius-lg", "length", "14px"],
    ["--border-radius-xl", "length", "20px"],
    ["--border-radius-full", "length", "9999px"],
    ["--border-width-regular", "length", "1px"],
    ["--shadow-hairline", "shadow", theme.shadows[1]],
    ["--shadow-sm", "shadow", theme.shadows[2]],
    ["--shadow-md", "shadow", theme.shadows[4]],
    ["--shadow-lg", "shadow", theme.shadows[8]],
    // meta-ux-design consumer extensions and their earlier Cowboy names.
    ["--ux-color-accent", "color", p.primary.main],
    ["--ux-color-on-accent", "color", p.primary.contrastText],
    ["--cowboy-accent", "color", p.primary.main],
    ["--cowboy-accent-contrast", "color", p.primary.contrastText],
    ["--cowboy-scheme", "scheme", p.mode],
  ];
  for (const [name, main] of Object.entries(tones)) {
    vars.push([`--color-background-${name}`, "color", alpha(main, 0.12)]);
    vars.push([
      `--color-text-${name}`,
      "color",
      readableTone(main, p.background.default, p.text.primary),
    ]);
    vars.push([`--color-border-${name}`, "color", alpha(main, 0.5)]);
    vars.push([`--color-ring-${name}`, "color", main]);
  }
  const out: Record<string, string> = {};
  for (const [name, kind, value] of vars) {
    if (validHostValue(kind, value)) out[name] = value;
  }
  return out;
}

/** Layout extensions: the safe area and the viewport width (§6). */
export function layoutVariables(
  context: Pick<HtmlHostContext, "safeAreaInsets" | "containerDimensions">,
): Record<string, string> {
  const s = context.safeAreaInsets;
  const px = (n: number): string => `${Math.max(0, Math.round(n))}px`;
  return {
    "--cowboy-safe-area-top": px(s.top),
    "--cowboy-safe-area-right": px(s.right),
    "--cowboy-safe-area-bottom": px(s.bottom),
    "--cowboy-safe-area-left": px(s.left),
    "--cowboy-viewport-width": px(context.containerDimensions.width),
  };
}

/** The `<style data-cowboy="host">` text: `color-scheme` and every variable
 *  on `:root`. Throws on a value that fails validation (never reached for
 *  values from `hostStyleVariables`). */
export function hostCss(scheme: HtmlScheme, variables: Record<string, string>): string {
  const body = Object.entries(variables).map(([name, value]) => {
    if (!/^--[a-z0-9-]+$/.test(name) || /url\(|[;{}<>\\\n\r]/i.test(value)) {
      throw new Error(`invalid host variable ${name}`);
    }
    return `${name}:${value}`;
  });
  return `:root{color-scheme:${scheme};${body.join(";")}}`;
}
