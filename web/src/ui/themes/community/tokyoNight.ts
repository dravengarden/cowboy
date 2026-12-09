import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Tokyo Night — folke's `tokyonight.nvim` (Apache-2.0), the maintained home
 * of the Night / Storm / Day styles. Values come from its palette files
 * (`colors/{night,storm}.lua`, generated `extras/lua/tokyonight_day.lua`)
 * and the kitty extras for the terminal:
 *
 * - canvas = `bg`, panel = `bg_dark` (side bar), elevated = `bg_float`.
 * - textMuted = `dark5`; accent = `blue`; info/success/warning/error =
 *   `info` (`blue2`) / `green` / `warning` (`yellow`) / `error` (`red1`).
 * - syntax follows the treesitter groups: `@keyword` purple, `@string`
 *   green, `@number`/`Constant` orange, `@function` blue, `@type` blue1,
 *   `@property` green1, `@operator`/`@punctuation.delimiter` blue5,
 *   `@string.regexp` blue6, `@string.escape` magenta, `Title` blue.
 */
const SOURCE: ThemeSource = {
  name: "tokyonight.nvim",
  url: "https://github.com/folke/tokyonight.nvim",
  license: "Apache-2.0",
};

/** Shared by Night and Storm; `comment` differs (adjusted per canvas). */
const DARK_SYNTAX = {
  keyword: "#9d7cd8",
  string: "#9ece6a",
  number: "#ff9e64",
  constant: "#ff9e64",
  function: "#7aa2f7",
  type: "#2ac3de",
  variable: "#c0caf5",
  property: "#73daca",
  operator: "#89ddff",
  punctuation: "#89ddff",
  tag: "#7aa2f7",
  attribute: "#73daca",
  regexp: "#b4f9f8",
  escape: "#bb9af7",
  heading: "#7aa2f7",
  emphasis: "#c0caf5",
  link: "#73daca",
  invalid: "#db4b4b",
} as const;

const DARK_ANSI_COLOURS = {
  red: "#f7768e",
  green: "#9ece6a",
  yellow: "#e0af68",
  blue: "#7aa2f7",
  magenta: "#bb9af7",
  cyan: "#7dcfff",
  white: "#a9b1d6",
  brightBlack: "#414868",
  brightRed: "#ff899d",
  brightGreen: "#9fe044",
  brightYellow: "#faba4a",
  brightBlue: "#8db0ff",
  brightMagenta: "#c7a9ff",
  brightCyan: "#a4daff",
  brightWhite: "#c0caf5",
} as const;

export const TOKYO_NIGHT_NIGHT: ThemeDefinition = {
  id: "tokyo-night-night",
  name: "Tokyo Night",
  family: "Tokyo Night",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#1a1b26",
    panel: "#16161e",
    elevated: "#16161e",
    text: "#c0caf5",
    textMuted: "#737aa2",
    border: "#c0caf5",
    accent: "#7aa2f7",
    info: "#0db9d7",
    success: "#9ece6a",
    warning: "#e0af68",
    error: "#db4b4b",
    thought: "#718bc1", // muted accent-family reasoning hue
    syntax: {
      ...DARK_SYNTAX,
      // adjusted from #565f89 for 3:1 on canvas
      comment: "#5c658f",
    },
    ansi: { black: "#15161e", ...DARK_ANSI_COLOURS },
  },
  overrides: {
    "surface.scrim": "rgba(11, 12, 30, 0.72)",
    // Upstream visual selection.
    "selection.bg": "#283457",
  },
};

export const TOKYO_NIGHT_STORM: ThemeDefinition = {
  id: "tokyo-night-storm",
  name: "Tokyo Night Storm",
  family: "Tokyo Night",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#24283b",
    panel: "#1f2335",
    elevated: "#1f2335",
    text: "#c0caf5",
    textMuted: "#737aa2",
    border: "#c0caf5",
    accent: "#7aa2f7",
    info: "#0db9d7",
    success: "#9ece6a",
    warning: "#e0af68",
    error: "#db4b4b",
    thought: "#718bc1", // muted accent-family reasoning hue
    syntax: {
      ...DARK_SYNTAX,
      // adjusted from #565f89 for 3:1 on canvas
      comment: "#66709b",
    },
    ansi: { black: "#1d202f", ...DARK_ANSI_COLOURS },
  },
  overrides: {
    "surface.scrim": "rgba(11, 15, 32, 0.72)",
    // Upstream visual selection.
    "selection.bg": "#2e3c64",
  },
};

export const TOKYO_NIGHT_DAY: ThemeDefinition = {
  id: "tokyo-night-day",
  name: "Tokyo Night Day",
  family: "Tokyo Night",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#e1e2e7",
    panel: "#d0d5e3",
    elevated: "#d0d5e3",
    // adjusted from #3760bf for 4.5:1 on panel and elevated
    text: "#2f57b6",
    textMuted: "#68709a",
    border: "#3760bf",
    // adjusted from #2e7de9 for 3:1 on panel
    accent: "#2675e1",
    // adjusted from #07879d for 3:1 on panel
    info: "#158398",
    success: "#587539",
    warning: "#8c6c3e",
    error: "#c64343",
    thought: "#3664a7", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #848cb5 for 3:1 on canvas
      comment: "#767ea6",
      keyword: "#7847bd",
      string: "#587539",
      number: "#b15c00",
      constant: "#b15c00",
      function: "#2e7de9",
      type: "#188092",
      variable: "#3760bf",
      property: "#387068",
      operator: "#006a83",
      punctuation: "#006a83",
      tag: "#2e7de9",
      attribute: "#387068",
      regexp: "#2e5857",
      escape: "#9854f1",
      heading: "#2e7de9",
      emphasis: "#3760bf",
      link: "#387068",
      invalid: "#c64343",
    },
    ansi: {
      black: "#b4b5b9",
      red: "#f52a65",
      green: "#587539",
      yellow: "#8c6c3e",
      blue: "#2e7de9",
      magenta: "#9854f1",
      cyan: "#007197",
      white: "#6172b0",
      brightBlack: "#a1a6c5",
      brightRed: "#ff4774",
      brightGreen: "#5c8524",
      brightYellow: "#a27629",
      brightBlue: "#358aff",
      brightMagenta: "#a463ff",
      brightCyan: "#007ea8",
      brightWhite: "#3760bf",
    },
  },
  overrides: {
    "surface.scrim": "rgba(190, 209, 245, 0.64)",
    // Upstream visual selection.
    "selection.bg": "#b7c1e3",
  },
};
