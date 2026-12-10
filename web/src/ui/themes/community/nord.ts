import type { ThemeDefinition } from "../types";

/**
 * Nord (MIT) — Polar Night, Snow Storm, Frost and Aurora, as mapped by the
 * official `nordtheme/visual-studio-code` port and the Nord syntax guide:
 *
 * - canvas = nord0 (editor), panel = nord1, elevated = nord2; text = nord4;
 *   textMuted = the port's brightened comment colour (nord3 lifted).
 * - accent = frost nord8; info/success/warning/error = nord9 / nord14 /
 *   nord13 / nord11.
 * - syntax per the guide: nord9 keywords, operators, tags and separators;
 *   nord14 strings; nord15 numbers; nord8 functions; nord7 types and
 *   attributes; nord13 regex and escapes; nord4 variables.
 * - ansi = the official terminal ports (nord1 black, nord3 bright black,
 *   nord7 bright cyan, nord6 bright white).
 */
export const NORD_DARK: ThemeDefinition = {
  id: "nord-dark",
  name: "Nord",
  family: "Nord",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: {
    name: "Nord",
    url: "https://github.com/nordtheme/visual-studio-code",
    license: "MIT",
  },
  palette: {
    canvas: "#2e3440",
    panel: "#3b4252",
    elevated: "#434c5e",
    text: "#d8dee9",
    // adjusted from #616e88 for 3:1 on canvas and panel
    textMuted: "#808ea9",
    border: "#d8dee9",
    accent: "#88c0d0",
    info: "#81a1c1",
    success: "#a3be8c",
    warning: "#ebcb8b",
    // adjusted from #bf616a for 3:1 on panel
    error: "#d17179",
    thought: "#81a3ad", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #616e88 for 3:1 on canvas
      comment: "#707e98",
      keyword: "#81a1c1",
      string: "#a3be8c",
      number: "#b48ead",
      constant: "#81a1c1",
      function: "#88c0d0",
      type: "#8fbcbb",
      variable: "#d8dee9",
      property: "#d8dee9",
      operator: "#81a1c1",
      punctuation: "#81a1c1",
      tag: "#81a1c1",
      attribute: "#8fbcbb",
      regexp: "#ebcb8b",
      escape: "#ebcb8b",
      heading: "#88c0d0",
      emphasis: "#d8dee9",
      link: "#88c0d0",
      invalid: "#bf616a",
    },
    ansi: {
      black: "#3b4252",
      red: "#bf616a",
      green: "#a3be8c",
      yellow: "#ebcb8b",
      blue: "#81a1c1",
      magenta: "#b48ead",
      cyan: "#88c0d0",
      white: "#e5e9f0",
      brightBlack: "#4c566a",
      brightRed: "#bf616a",
      brightGreen: "#a3be8c",
      brightYellow: "#ebcb8b",
      brightBlue: "#81a1c1",
      brightMagenta: "#b48ead",
      brightCyan: "#8fbcbb",
      brightWhite: "#eceff4",
    },
  },
  overrides: {
    "surface.scrim": "rgba(12, 22, 38, 0.72)",
    // Upstream selection is nord2 / current line nord1.
    "selection.bg": "#434c5e",
  },
};
