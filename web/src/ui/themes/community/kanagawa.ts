import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Kanagawa (MIT) — rebelot's `kanagawa.nvim`, Wave / Dragon / Lotus. Values
 * are the named palette colours (`colors.lua`) as each theme assigns them
 * (`themes.lua`):
 *
 * - canvas = `ui.bg`, panel = `ui.bg_p1`, elevated = `ui.bg_p2` (Wave,
 *   Dragon) / `ui.float.bg` (Lotus); text = `ui.fg`; textMuted =
 *   `syn.comment`.
 * - accent = `syn.fun` (the blue that leads the palette); info/success/
 *   warning/error = `diag.info` / `diag.ok` (`vcs.added` in Lotus) /
 *   `diag.warning` / `diag.error`.
 * - syntax = the theme's `syn` table: identifier for properties and
 *   attributes, special1 for tags and links, regex for escapes, fun for
 *   headings (Title).
 * - ansi = the theme's `term` table.
 */
const SOURCE: ThemeSource = {
  name: "kanagawa.nvim",
  url: "https://github.com/rebelot/kanagawa.nvim",
  license: "MIT",
};

export const KANAGAWA_WAVE: ThemeDefinition = {
  id: "kanagawa-wave",
  name: "Kanagawa Wave",
  family: "Kanagawa",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#1f1f28",
    panel: "#2a2a37",
    elevated: "#363646",
    text: "#dcd7ba",
    // adjusted from #727169 for 3:1 on panel
    textMuted: "#76756d",
    border: "#dcd7ba",
    accent: "#7e9cd8",
    info: "#658594",
    success: "#98bb6c",
    warning: "#ff9e3b",
    error: "#e82424",
    thought: "#7184aa", // muted accent-family reasoning hue
    syntax: {
      comment: "#727169",
      keyword: "#957fb8",
      string: "#98bb6c",
      number: "#d27e99",
      constant: "#ffa066",
      function: "#7e9cd8",
      type: "#7aa89f",
      variable: "#dcd7ba",
      property: "#e6c384",
      operator: "#c0a36e",
      punctuation: "#9cabca",
      tag: "#7fb4ca",
      attribute: "#e6c384",
      regexp: "#c0a36e",
      escape: "#c0a36e",
      heading: "#7e9cd8",
      emphasis: "#dcd7ba",
      link: "#7fb4ca",
      invalid: "#e82424",
    },
    ansi: {
      black: "#16161d",
      red: "#c34043",
      green: "#76946a",
      yellow: "#c0a36e",
      blue: "#7e9cd8",
      magenta: "#957fb8",
      cyan: "#6a9589",
      white: "#c8c093",
      brightBlack: "#727169",
      brightRed: "#e82424",
      brightGreen: "#98bb6c",
      brightYellow: "#e6c384",
      brightBlue: "#7fb4ca",
      brightMagenta: "#938aa9",
      brightCyan: "#7aa89f",
      brightWhite: "#dcd7ba",
    },
  },
  overrides: {
    "surface.scrim": "rgba(11, 12, 26, 0.73)",
    // Upstream `ui.bg_visual` (waveBlue1).
    "selection.bg": "#223249",
  },
};

export const KANAGAWA_DRAGON: ThemeDefinition = {
  id: "kanagawa-dragon",
  name: "Kanagawa Dragon",
  family: "Kanagawa",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#181616",
    panel: "#282727",
    elevated: "#393836",
    text: "#c5c9c5",
    textMuted: "#737c73",
    border: "#c5c9c5",
    accent: "#8ba4b0",
    info: "#658594",
    success: "#98bb6c",
    warning: "#ff9e3b",
    error: "#e82424",
    thought: "#748b96", // muted accent-family reasoning hue
    syntax: {
      comment: "#737c73",
      keyword: "#8992a7",
      string: "#8a9a7b",
      number: "#a292a3",
      constant: "#b6927b",
      function: "#8ba4b0",
      type: "#8ea4a2",
      variable: "#c5c9c5",
      property: "#c4b28a",
      operator: "#c4746e",
      punctuation: "#9e9b93",
      tag: "#949fb5",
      attribute: "#c4b28a",
      regexp: "#c4746e",
      escape: "#c4746e",
      heading: "#8ba4b0",
      emphasis: "#c5c9c5",
      link: "#949fb5",
      invalid: "#e82424",
    },
    ansi: {
      black: "#0d0c0c",
      red: "#c4746e",
      green: "#8a9a7b",
      yellow: "#c4b28a",
      blue: "#8ba4b0",
      magenta: "#a292a3",
      cyan: "#8ea4a2",
      white: "#c8c093",
      brightBlack: "#a6a69c",
      brightRed: "#e46876",
      brightGreen: "#87a987",
      brightYellow: "#e6c384",
      brightBlue: "#7fb4ca",
      brightMagenta: "#938aa9",
      brightCyan: "#7aa89f",
      brightWhite: "#c5c9c5",
    },
  },
  overrides: {
    "surface.scrim": "rgba(12, 14, 22, 0.72)",
    // Upstream `ui.bg_visual` (waveBlue1).
    "selection.bg": "#223249",
  },
};

export const KANAGAWA_LOTUS: ThemeDefinition = {
  id: "kanagawa-lotus",
  name: "Kanagawa Lotus",
  family: "Kanagawa",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#f2ecbc",
    panel: "#e7dba0",
    elevated: "#d5cea3",
    text: "#545464",
    // adjusted from #8a8980 for 3:1 on canvas and panel
    textMuted: "#7c7b73",
    border: "#545464",
    accent: "#4d699b",
    info: "#5a7785",
    // adjusted from #6f894e for 3:1 on panel
    success: "#698348",
    // adjusted from #e98a00 for 3:1 on panel
    warning: "#b36904",
    error: "#e82424",
    thought: "#445675", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #8a8980 for 3:1 on canvas
      comment: "#87867d",
      keyword: "#624c83",
      string: "#6f894e",
      number: "#b35b79",
      constant: "#cc6d00",
      function: "#4d699b",
      type: "#597b75",
      variable: "#545464",
      property: "#77713f",
      operator: "#836f4a",
      punctuation: "#4e8ca2",
      // adjusted from #6693bf for 3:1 on canvas
      tag: "#5e8ab6",
      attribute: "#77713f",
      regexp: "#836f4a",
      escape: "#836f4a",
      heading: "#4d699b",
      emphasis: "#545464",
      // adjusted from #6693bf for 3:1 on canvas
      link: "#5e8ab6",
      invalid: "#e82424",
    },
    ansi: {
      black: "#1f1f28",
      red: "#c84053",
      green: "#6f894e",
      yellow: "#77713f",
      blue: "#4d699b",
      magenta: "#b35b79",
      cyan: "#597b75",
      white: "#545464",
      brightBlack: "#8a8980",
      brightRed: "#d7474b",
      brightGreen: "#6e915f",
      brightYellow: "#836f4a",
      brightBlue: "#6693bf",
      brightMagenta: "#624c83",
      brightCyan: "#5e857a",
      brightWhite: "#43436c",
    },
  },
  overrides: {
    "surface.scrim": "rgba(198, 214, 238, 0.62)",
    // Upstream `ui.bg_visual` (lotusViolet3).
    "selection.bg": "#c9cbd1",
  },
};
