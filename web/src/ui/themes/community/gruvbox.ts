import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Gruvbox (MIT/X11) — morhetz's original `gruvbox.vim`, medium contrast:
 *
 * - canvas = bg0, panel = bg1, elevated = bg2 (dark) / bg0_h (light);
 *   text = fg1; textMuted = gray (dark) / fg4 (light).
 * - accent = aqua; info/success/warning/error = blue / green / yellow / red
 *   (the bright set on dark, the faded set on light).
 * - syntax per the vim groups: Comment gray, Keyword/Statement red, String
 *   green, Number/Constant purple, Function green, Type yellow, Identifier
 *   blue (properties), Operator and Delimiter Normal (fg), htmlTagName and
 *   htmlArg aqua, Special orange (regex, escapes), markdownH1 green,
 *   Underlined blue.
 * - ansi = upstream terminal palette (neutral normals, bright/faded brights).
 */
const SOURCE: ThemeSource = {
  name: "gruvbox",
  url: "https://github.com/morhetz/gruvbox",
  license: "MIT",
};

export const GRUVBOX_DARK: ThemeDefinition = {
  id: "gruvbox-dark",
  name: "Gruvbox Dark",
  family: "Gruvbox",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#282828",
    panel: "#3c3836",
    elevated: "#504945",
    text: "#ebdbb2",
    textMuted: "#928374",
    border: "#ebdbb2",
    accent: "#8ec07c",
    info: "#83a598",
    success: "#b8bb26",
    warning: "#fabd2f",
    error: "#fb4934",
    thought: "#82a277", // muted accent-family reasoning hue
    syntax: {
      comment: "#928374",
      keyword: "#fb4934",
      string: "#b8bb26",
      number: "#d3869b",
      constant: "#d3869b",
      function: "#b8bb26",
      type: "#fabd2f",
      variable: "#ebdbb2",
      property: "#83a598",
      operator: "#ebdbb2",
      punctuation: "#ebdbb2",
      tag: "#8ec07c",
      attribute: "#8ec07c",
      regexp: "#fe8019",
      escape: "#fe8019",
      heading: "#b8bb26",
      emphasis: "#ebdbb2",
      link: "#83a598",
      invalid: "#fb4934",
    },
    ansi: {
      black: "#282828",
      red: "#cc241d",
      green: "#98971a",
      yellow: "#d79921",
      blue: "#458588",
      magenta: "#b16286",
      cyan: "#689d6a",
      white: "#a89984",
      brightBlack: "#928374",
      brightRed: "#fb4934",
      brightGreen: "#b8bb26",
      brightYellow: "#fabd2f",
      brightBlue: "#83a598",
      brightMagenta: "#d3869b",
      brightCyan: "#8ec07c",
      brightWhite: "#ebdbb2",
    },
  },
  overrides: {
    "surface.scrim": "rgba(20, 17, 14, 0.72)",
    // Upstream fg2 for secondary text.
    "text.secondary": "#d5c4a1",
  },
};

export const GRUVBOX_LIGHT: ThemeDefinition = {
  id: "gruvbox-light",
  name: "Gruvbox Light",
  family: "Gruvbox",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#fbf1c7",
    panel: "#ebdbb2",
    elevated: "#f9f5d7",
    text: "#3c3836",
    textMuted: "#7c6f64",
    border: "#3c3836",
    accent: "#427b58",
    info: "#076678",
    success: "#79740e",
    // adjusted from #b57614 for 3:1 on panel
    warning: "#ad6f02",
    error: "#9d0006",
    thought: "#40624c", // muted accent-family reasoning hue
    syntax: {
      comment: "#928374",
      keyword: "#9d0006",
      string: "#79740e",
      number: "#8f3f71",
      constant: "#8f3f71",
      function: "#79740e",
      type: "#b57614",
      variable: "#3c3836",
      property: "#076678",
      operator: "#3c3836",
      punctuation: "#3c3836",
      tag: "#427b58",
      attribute: "#427b58",
      regexp: "#af3a03",
      escape: "#af3a03",
      heading: "#79740e",
      emphasis: "#3c3836",
      link: "#076678",
      invalid: "#9d0006",
    },
    ansi: {
      black: "#fbf1c7",
      red: "#cc241d",
      green: "#98971a",
      yellow: "#d79921",
      blue: "#458588",
      magenta: "#b16286",
      cyan: "#689d6a",
      white: "#7c6f64",
      brightBlack: "#928374",
      brightRed: "#9d0006",
      brightGreen: "#79740e",
      brightYellow: "#b57614",
      brightBlue: "#076678",
      brightMagenta: "#8f3f71",
      brightCyan: "#427b58",
      brightWhite: "#3c3836",
    },
  },
  overrides: {
    "surface.scrim": "rgba(203, 221, 238, 0.60)",
    // Upstream fg2 for secondary text.
    "text.secondary": "#504945",
  },
};
