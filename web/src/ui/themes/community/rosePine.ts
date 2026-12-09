import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Rosé Pine (MIT) — Main, Moon and Dawn, from the official palette as
 * shipped in `rose-pine/neovim` (`palette.lua`), with its highlight groups:
 *
 * - canvas = base, panel = surface, elevated = overlay; text = text;
 *   textMuted = subtle (upstream comments and delimiters).
 * - accent = iris; info/success/warning/error = foam / pine / gold / love.
 * - syntax: comments, operators and delimiters subtle; keywords pine;
 *   strings, numbers and constants gold; functions rose; types, properties,
 *   tags and headings foam; attributes, regex and links iris; escapes pine.
 * - ansi = upstream terminal colours (overlay black, subtle bright black,
 *   rose for cyan; brights repeat the base hues).
 */
const SOURCE: ThemeSource = {
  name: "Rosé Pine",
  url: "https://github.com/rose-pine/neovim",
  license: "MIT",
};

export const ROSE_PINE_MAIN: ThemeDefinition = {
  id: "rose-pine-main",
  name: "Rosé Pine",
  family: "Rosé Pine",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#191724",
    panel: "#1f1d2e",
    elevated: "#26233a",
    text: "#e0def4",
    textMuted: "#908caa",
    border: "#e0def4",
    accent: "#c4a7e7",
    info: "#9ccfd8",
    success: "#31748f",
    warning: "#f6c177",
    error: "#eb6f92",
    thought: "#a694bc", // muted accent-family reasoning hue
    syntax: {
      comment: "#908caa",
      keyword: "#31748f",
      string: "#f6c177",
      number: "#f6c177",
      constant: "#f6c177",
      function: "#ebbcba",
      type: "#9ccfd8",
      variable: "#e0def4",
      property: "#9ccfd8",
      operator: "#908caa",
      punctuation: "#908caa",
      tag: "#9ccfd8",
      attribute: "#c4a7e7",
      regexp: "#c4a7e7",
      escape: "#31748f",
      heading: "#9ccfd8",
      emphasis: "#e0def4",
      link: "#c4a7e7",
      invalid: "#eb6f92",
    },
    ansi: {
      black: "#26233a",
      red: "#eb6f92",
      green: "#31748f",
      yellow: "#f6c177",
      blue: "#9ccfd8",
      magenta: "#c4a7e7",
      cyan: "#ebbcba",
      white: "#e0def4",
      brightBlack: "#908caa",
      brightRed: "#eb6f92",
      brightGreen: "#31748f",
      brightYellow: "#f6c177",
      brightBlue: "#9ccfd8",
      brightMagenta: "#c4a7e7",
      brightCyan: "#ebbcba",
      brightWhite: "#e0def4",
    },
  },
  overrides: {
    "surface.scrim": "rgba(11, 9, 24, 0.72)",
    // Upstream visual selection is highlight med.
    "selection.bg": "#403d52",
  },
};

export const ROSE_PINE_MOON: ThemeDefinition = {
  id: "rose-pine-moon",
  name: "Rosé Pine Moon",
  family: "Rosé Pine",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#232136",
    panel: "#2a273f",
    elevated: "#393552",
    text: "#e0def4",
    textMuted: "#908caa",
    border: "#e0def4",
    accent: "#c4a7e7",
    info: "#9ccfd8",
    success: "#3e8fb0",
    warning: "#f6c177",
    error: "#eb6f92",
    thought: "#a694bc", // muted accent-family reasoning hue
    syntax: {
      comment: "#908caa",
      keyword: "#3e8fb0",
      string: "#f6c177",
      number: "#f6c177",
      constant: "#f6c177",
      function: "#ea9a97",
      type: "#9ccfd8",
      variable: "#e0def4",
      property: "#9ccfd8",
      operator: "#908caa",
      punctuation: "#908caa",
      tag: "#9ccfd8",
      attribute: "#c4a7e7",
      regexp: "#c4a7e7",
      escape: "#3e8fb0",
      heading: "#9ccfd8",
      emphasis: "#e0def4",
      link: "#c4a7e7",
      invalid: "#eb6f92",
    },
    ansi: {
      black: "#393552",
      red: "#eb6f92",
      green: "#3e8fb0",
      yellow: "#f6c177",
      blue: "#9ccfd8",
      magenta: "#c4a7e7",
      cyan: "#ea9a97",
      white: "#e0def4",
      brightBlack: "#908caa",
      brightRed: "#eb6f92",
      brightGreen: "#3e8fb0",
      brightYellow: "#f6c177",
      brightBlue: "#9ccfd8",
      brightMagenta: "#c4a7e7",
      brightCyan: "#ea9a97",
      brightWhite: "#e0def4",
    },
  },
  overrides: {
    "surface.scrim": "rgba(16, 13, 30, 0.72)",
    // Upstream visual selection is highlight med.
    "selection.bg": "#44415a",
  },
};

export const ROSE_PINE_DAWN: ThemeDefinition = {
  id: "rose-pine-dawn",
  name: "Rosé Pine Dawn",
  family: "Rosé Pine",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#faf4ed",
    panel: "#fffaf3",
    elevated: "#f2e9e1",
    text: "#464261",
    textMuted: "#797593",
    border: "#464261",
    accent: "#907aa9",
    info: "#56949f",
    success: "#286983",
    // adjusted from #ea9d34 for 3:1 on panel
    warning: "#c98217",
    error: "#b4637a",
    thought: "#776a87", // muted accent-family reasoning hue
    syntax: {
      comment: "#797593",
      keyword: "#286983",
      // adjusted from #ea9d34 for 3:1 on canvas
      string: "#c57e0e",
      // adjusted from #ea9d34 for 3:1 on canvas
      number: "#c57e0e",
      // adjusted from #ea9d34 for 3:1 on canvas
      constant: "#c57e0e",
      // adjusted from #d7827e for 3:1 on canvas
      function: "#ca7673",
      type: "#56949f",
      variable: "#464261",
      property: "#56949f",
      operator: "#797593",
      punctuation: "#797593",
      tag: "#56949f",
      attribute: "#907aa9",
      regexp: "#907aa9",
      escape: "#286983",
      heading: "#56949f",
      emphasis: "#464261",
      link: "#907aa9",
      invalid: "#b4637a",
    },
    ansi: {
      black: "#f2e9e1",
      red: "#b4637a",
      green: "#286983",
      yellow: "#ea9d34",
      blue: "#56949f",
      magenta: "#907aa9",
      cyan: "#d7827e",
      white: "#464261",
      brightBlack: "#797593",
      brightRed: "#b4637a",
      brightGreen: "#286983",
      brightYellow: "#ea9d34",
      brightBlue: "#56949f",
      brightMagenta: "#907aa9",
      brightCyan: "#d7827e",
      brightWhite: "#464261",
    },
  },
  overrides: {
    "surface.scrim": "rgba(207, 214, 239, 0.62)",
    // Upstream visual selection is highlight med.
    "selection.bg": "#dfdad9",
  },
};
