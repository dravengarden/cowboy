import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Solarized (MIT) — Ethan Schoonover's sixteen colours, dark and light:
 *
 * - canvas = base03 / base3 (background), panel and elevated = base02 /
 *   base2 (background highlights).
 * - text = base1 / base01, the palette's "emphasized content" tones:
 *   body-tone base0 / base00 measures under 4.5:1 on the highlight
 *   surfaces, so the emphasized tone carries primary text.
 * - textMuted = base01 / base1 (comments); accent and info = blue;
 *   success/warning/error = green / yellow / red.
 * - syntax per the original vim groups: Comment base01/base1, Statement
 *   green, Constant/String cyan, Identifier/Function blue, Type yellow,
 *   Special red (regex, escapes), Title orange, Underlined violet; numbers
 *   magenta and plain punctuation in body tone as in the VS Code port.
 * - ansi = the canonical Solarized terminal mapping (shared by both).
 */
const SOURCE: ThemeSource = {
  name: "Solarized",
  url: "https://github.com/altercation/solarized",
  license: "MIT",
};

const ANSI = {
  black: "#073642",
  red: "#dc322f",
  green: "#859900",
  yellow: "#b58900",
  blue: "#268bd2",
  magenta: "#d33682",
  cyan: "#2aa198",
  white: "#eee8d5",
  brightBlack: "#002b36",
  brightRed: "#cb4b16",
  brightGreen: "#586e75",
  brightYellow: "#657b83",
  brightBlue: "#839496",
  brightMagenta: "#6c71c4",
  brightCyan: "#93a1a1",
  brightWhite: "#fdf6e3",
} as const;

export const SOLARIZED_DARK: ThemeDefinition = {
  id: "solarized-dark",
  name: "Solarized Dark",
  family: "Solarized",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#002b36",
    panel: "#073642",
    elevated: "#073642",
    text: "#93a1a1",
    // adjusted from #586e75 for 3:1 on canvas and panel
    textMuted: "#677e85",
    border: "#93a1a1",
    accent: "#268bd2",
    info: "#268bd2",
    success: "#859900",
    warning: "#b58900",
    // adjusted from #dc322f for 3:1 on panel
    error: "#e33935",
    thought: "#3e75a1", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #586e75 for 3:1 on canvas
      comment: "#5e747b",
      keyword: "#859900",
      string: "#2aa198",
      number: "#d33682",
      constant: "#2aa198",
      function: "#268bd2",
      type: "#b58900",
      variable: "#268bd2",
      property: "#839496",
      operator: "#859900",
      punctuation: "#839496",
      tag: "#268bd2",
      attribute: "#b58900",
      regexp: "#dc322f",
      escape: "#dc322f",
      heading: "#cb4b16",
      emphasis: "#93a1a1",
      link: "#6c71c4",
      invalid: "#dc322f",
    },
    ansi: ANSI,
  },
  // Upstream secondary text fails 4.5:1 on panels; the engine derives it
  // (OKLCH lightness only) instead of an override.
  overrides: {
    "surface.scrim": "rgba(0, 18, 25, 0.72)",
  },
};

export const SOLARIZED_LIGHT: ThemeDefinition = {
  id: "solarized-light",
  name: "Solarized Light",
  family: "Solarized",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#fdf6e3",
    panel: "#eee8d5",
    elevated: "#eee8d5",
    // adjusted from #586e75 for 4.5:1 on panel and elevated
    text: "#566c73",
    // adjusted from #93a1a1 for 3:1 on canvas and panel
    textMuted: "#7a8787",
    border: "#586e75",
    accent: "#268bd2",
    info: "#268bd2",
    // adjusted from #859900 for 3:1 on panel
    success: "#7b8d15",
    // adjusted from #b58900 for 3:1 on panel
    warning: "#a67f15",
    error: "#dc322f",
    thought: "#3e75a1", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #93a1a1 for 3:1 on canvas
      comment: "#839191",
      // adjusted from #859900 for 3:1 on canvas
      keyword: "#849717",
      // adjusted from #2aa198 for 3:1 on canvas
      string: "#259e95",
      number: "#d33682",
      // adjusted from #2aa198 for 3:1 on canvas
      constant: "#259e95",
      function: "#268bd2",
      // adjusted from #b58900 for 3:1 on canvas
      type: "#b28817",
      variable: "#268bd2",
      property: "#657b83",
      // adjusted from #859900 for 3:1 on canvas
      operator: "#849717",
      punctuation: "#657b83",
      tag: "#268bd2",
      // adjusted from #b58900 for 3:1 on canvas
      attribute: "#b28817",
      regexp: "#dc322f",
      escape: "#dc322f",
      heading: "#cb4b16",
      emphasis: "#586e75",
      link: "#6c71c4",
      invalid: "#dc322f",
    },
    ansi: ANSI,
  },
  // Upstream secondary text fails 4.5:1 on panels; the engine derives it
  // (OKLCH lightness only) instead of an override.
  overrides: {
    "surface.scrim": "rgba(198, 225, 236, 0.60)",
  },
};
