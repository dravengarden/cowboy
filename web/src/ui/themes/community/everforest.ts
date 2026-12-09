import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Everforest (MIT) — sainnhe's palette at medium background contrast
 * (`autoload/everforest.vim`), with its highlight groups
 * (`colors/everforest.vim`):
 *
 * - canvas = bg0, panel = bg1, elevated = bg2; text = fg; textMuted = grey1
 *   (comments).
 * - accent = green (statusline1); info/success/warning/error = blue /
 *   green / yellow / red.
 * - syntax: TSKeyword red, TSString aqua, Number purple, Constant aqua,
 *   Function green, Type yellow, TSProperty blue, Operator orange,
 *   TSPunctDelimiter grey1, TSTag orange, TSTagAttribute / regex / escapes
 *   green, Title orange, TSURI blue.
 * - ansi = upstream terminal colours: black bg3 / fg, white fg / bg3, and
 *   the brights repeat the normals.
 */
const SOURCE: ThemeSource = {
  name: "Everforest",
  url: "https://github.com/sainnhe/everforest",
  license: "MIT",
};

export const EVERFOREST_DARK: ThemeDefinition = {
  id: "everforest-dark",
  name: "Everforest Dark",
  family: "Everforest",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#2d353b",
    panel: "#343f44",
    elevated: "#3d484d",
    text: "#d3c6aa",
    textMuted: "#859289",
    border: "#d3c6aa",
    accent: "#a7c080",
    info: "#7fbbb3",
    success: "#a7c080",
    warning: "#dbbc7f",
    error: "#e67e80",
    thought: "#93a37c", // muted accent-family reasoning hue
    syntax: {
      comment: "#859289",
      keyword: "#e67e80",
      string: "#83c092",
      number: "#d699b6",
      constant: "#83c092",
      function: "#a7c080",
      type: "#dbbc7f",
      variable: "#d3c6aa",
      property: "#7fbbb3",
      operator: "#e69875",
      punctuation: "#859289",
      tag: "#e69875",
      attribute: "#a7c080",
      regexp: "#a7c080",
      escape: "#a7c080",
      heading: "#e69875",
      emphasis: "#d3c6aa",
      link: "#7fbbb3",
      invalid: "#e67e80",
    },
    ansi: {
      black: "#475258",
      red: "#e67e80",
      green: "#a7c080",
      yellow: "#dbbc7f",
      blue: "#7fbbb3",
      magenta: "#d699b6",
      cyan: "#83c092",
      white: "#d3c6aa",
      brightBlack: "#475258",
      brightRed: "#e67e80",
      brightGreen: "#a7c080",
      brightYellow: "#dbbc7f",
      brightBlue: "#7fbbb3",
      brightMagenta: "#d699b6",
      brightCyan: "#83c092",
      brightWhite: "#d3c6aa",
    },
  },
  overrides: {
    "surface.scrim": "rgba(15, 26, 27, 0.70)",
    // Upstream bg_dim backs the side panels.
    "surface.subtle": "#232a2e",
  },
};

export const EVERFOREST_LIGHT: ThemeDefinition = {
  id: "everforest-light",
  name: "Everforest Light",
  family: "Everforest",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#fdf6e3",
    panel: "#f4f0d9",
    elevated: "#efebd4",
    text: "#5c6a72",
    // adjusted from #939f91 for 3:1 on canvas and panel
    textMuted: "#818d7f",
    border: "#5c6a72",
    // adjusted from #8da101 for 3:1 on panel
    accent: "#819213",
    // adjusted from #3a94c5 for 3:1 on panel
    info: "#3792c2",
    // adjusted from #8da101 for 3:1 on panel
    success: "#819213",
    // adjusted from #dfa000 for 3:1 on panel
    warning: "#b28116",
    // adjusted from #f85552 for 3:1 on panel
    error: "#f24f4d",
    thought: "#6e7a38", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #939f91 for 3:1 on canvas
      comment: "#859183",
      keyword: "#f85552",
      // adjusted from #35a77c for 3:1 on canvas
      string: "#2ca076",
      // adjusted from #df69ba for 3:1 on canvas
      number: "#d964b5",
      // adjusted from #35a77c for 3:1 on canvas
      constant: "#2ca076",
      // adjusted from #8da101 for 3:1 on canvas
      function: "#849704",
      // adjusted from #dfa000 for 3:1 on canvas
      type: "#b9850a",
      variable: "#5c6a72",
      property: "#3a94c5",
      // adjusted from #f57d26 for 3:1 on canvas
      operator: "#e36c02",
      // adjusted from #939f91 for 3:1 on canvas
      punctuation: "#859183",
      // adjusted from #f57d26 for 3:1 on canvas
      tag: "#e36c02",
      // adjusted from #8da101 for 3:1 on canvas
      attribute: "#849704",
      // adjusted from #8da101 for 3:1 on canvas
      regexp: "#849704",
      // adjusted from #8da101 for 3:1 on canvas
      escape: "#849704",
      // adjusted from #f57d26 for 3:1 on canvas
      heading: "#e36c02",
      emphasis: "#5c6a72",
      link: "#3a94c5",
      invalid: "#f85552",
    },
    ansi: {
      black: "#5c6a72",
      red: "#f85552",
      green: "#8da101",
      yellow: "#dfa000",
      blue: "#3a94c5",
      magenta: "#df69ba",
      cyan: "#35a77c",
      white: "#e6e2cc",
      brightBlack: "#5c6a72",
      brightRed: "#f85552",
      brightGreen: "#8da101",
      brightYellow: "#dfa000",
      brightBlue: "#3a94c5",
      brightMagenta: "#df69ba",
      brightCyan: "#35a77c",
      brightWhite: "#e6e2cc",
    },
  },
  overrides: {
    "surface.scrim": "rgba(197, 219, 227, 0.58)",
    // Upstream bg_dim backs the side panels.
    "surface.subtle": "#efebd4",
  },
};
