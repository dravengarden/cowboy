import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Catppuccin (MIT) — Mocha, Macchiato and Latte, from the official palette
 * and style guide (`catppuccin/catppuccin`, `docs/style-guide.md`):
 *
 * - canvas = Base (editor), panel = Mantle (side panels), elevated =
 *   Surface 0 (menus, popups); text = Text; textMuted = Subtext 0.
 * - accent = Mauve (the family's signature accent); info/success/warning/
 *   error = Blue / Green / Yellow / Red.
 * - syntax per the style guide: keywords Mauve, strings Green, escapes and
 *   regex Pink, comments and braces Overlay 2, constants and numbers Peach,
 *   operators Sky, functions Blue, types Yellow, properties and tags Blue,
 *   attributes Yellow, links Blue, headings Red.
 * - ansi = the official terminal ports (Surface 1/2 for black, Subtext 1/0
 *   for white in dark flavours; Subtext 1/0 and Surface 2/1 in Latte).
 */
const SOURCE: ThemeSource = {
  name: "Catppuccin",
  url: "https://github.com/catppuccin/catppuccin",
  license: "MIT",
};

export const CATPPUCCIN_MOCHA: ThemeDefinition = {
  id: "catppuccin-mocha",
  name: "Catppuccin Mocha",
  family: "Catppuccin",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#1e1e2e",
    panel: "#181825",
    elevated: "#313244",
    text: "#cdd6f4",
    textMuted: "#a6adc8",
    border: "#cdd6f4",
    accent: "#cba6f7",
    info: "#89b4fa",
    success: "#a6e3a1",
    warning: "#f9e2af",
    error: "#f38ba8",
    thought: "#ab95c8", // muted accent-family reasoning hue
    syntax: {
      comment: "#9399b2",
      keyword: "#cba6f7",
      string: "#a6e3a1",
      number: "#fab387",
      constant: "#fab387",
      function: "#89b4fa",
      type: "#f9e2af",
      variable: "#cdd6f4",
      property: "#89b4fa",
      operator: "#89dceb",
      punctuation: "#9399b2",
      tag: "#89b4fa",
      attribute: "#f9e2af",
      regexp: "#f5c2e7",
      escape: "#f5c2e7",
      heading: "#f38ba8",
      emphasis: "#eba0ac",
      link: "#89b4fa",
      invalid: "#f38ba8",
    },
    ansi: {
      black: "#45475a",
      red: "#f38ba8",
      green: "#a6e3a1",
      yellow: "#f9e2af",
      blue: "#89b4fa",
      magenta: "#f5c2e7",
      cyan: "#94e2d5",
      white: "#bac2de",
      brightBlack: "#585b70",
      brightRed: "#f38ba8",
      brightGreen: "#a6e3a1",
      brightYellow: "#f9e2af",
      brightBlue: "#89b4fa",
      brightMagenta: "#f5c2e7",
      brightCyan: "#94e2d5",
      brightWhite: "#a6adc8",
    },
  },
  overrides: {
    "surface.scrim": "rgba(12, 12, 28, 0.72)",
    // Upstream uses Subtext 1 for secondary text.
    "text.secondary": "#bac2de",
  },
};

export const CATPPUCCIN_MACCHIATO: ThemeDefinition = {
  id: "catppuccin-macchiato",
  name: "Catppuccin Macchiato",
  family: "Catppuccin",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#24273a",
    panel: "#1e2030",
    elevated: "#363a4f",
    text: "#cad3f5",
    textMuted: "#a5adcb",
    border: "#cad3f5",
    accent: "#c6a0f6",
    info: "#8aadf4",
    success: "#a6da95",
    warning: "#eed49f",
    error: "#ed8796",
    thought: "#a78fc6", // muted accent-family reasoning hue
    syntax: {
      comment: "#939ab7",
      keyword: "#c6a0f6",
      string: "#a6da95",
      number: "#f5a97f",
      constant: "#f5a97f",
      function: "#8aadf4",
      type: "#eed49f",
      variable: "#cad3f5",
      property: "#8aadf4",
      operator: "#91d7e3",
      punctuation: "#939ab7",
      tag: "#8aadf4",
      attribute: "#eed49f",
      regexp: "#f5bde6",
      escape: "#f5bde6",
      heading: "#ed8796",
      emphasis: "#ee99a0",
      link: "#8aadf4",
      invalid: "#ed8796",
    },
    ansi: {
      black: "#494d64",
      red: "#ed8796",
      green: "#a6da95",
      yellow: "#eed49f",
      blue: "#8aadf4",
      magenta: "#f5bde6",
      cyan: "#8bd5ca",
      white: "#b8c0e0",
      brightBlack: "#5b6078",
      brightRed: "#ed8796",
      brightGreen: "#a6da95",
      brightYellow: "#eed49f",
      brightBlue: "#8aadf4",
      brightMagenta: "#f5bde6",
      brightCyan: "#8bd5ca",
      brightWhite: "#a5adcb",
    },
  },
  overrides: {
    "surface.scrim": "rgba(12, 16, 34, 0.70)",
    // Upstream uses Subtext 1 for secondary text.
    "text.secondary": "#b8c0e0",
  },
};

export const CATPPUCCIN_LATTE: ThemeDefinition = {
  id: "catppuccin-latte",
  name: "Catppuccin Latte",
  family: "Catppuccin",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#eff1f5",
    panel: "#e6e9ef",
    elevated: "#ccd0da",
    text: "#4c4f69",
    textMuted: "#6c6f85",
    border: "#4c4f69",
    accent: "#8839ef",
    info: "#1e66f5",
    // adjusted from #40a02b for 3:1 on panel
    success: "#389821",
    // adjusted from #df8e1d for 3:1 on panel
    warning: "#bc7509",
    error: "#d20f39",
    thought: "#6b43ae", // muted accent-family reasoning hue
    syntax: {
      comment: "#7c7f93",
      keyword: "#8839ef",
      // adjusted from #40a02b for 3:1 on canvas
      string: "#3e9e29",
      // adjusted from #fe640b for 3:1 on canvas
      number: "#ed5c08",
      // adjusted from #fe640b for 3:1 on canvas
      constant: "#ed5c08",
      function: "#1e66f5",
      // adjusted from #df8e1d for 3:1 on canvas
      type: "#c27b18",
      variable: "#4c4f69",
      property: "#1e66f5",
      // adjusted from #04a5e5 for 3:1 on canvas
      operator: "#1294cd",
      punctuation: "#7c7f93",
      tag: "#1e66f5",
      // adjusted from #df8e1d for 3:1 on canvas
      attribute: "#c27b18",
      // adjusted from #ea76cb for 3:1 on canvas
      regexp: "#d361b5",
      // adjusted from #ea76cb for 3:1 on canvas
      escape: "#d361b5",
      heading: "#d20f39",
      emphasis: "#e64553",
      link: "#1e66f5",
      invalid: "#d20f39",
    },
    ansi: {
      black: "#5c5f77",
      red: "#d20f39",
      green: "#40a02b",
      yellow: "#df8e1d",
      blue: "#1e66f5",
      magenta: "#ea76cb",
      cyan: "#179299",
      white: "#acb0be",
      brightBlack: "#6c6f85",
      brightRed: "#d20f39",
      brightGreen: "#40a02b",
      brightYellow: "#df8e1d",
      brightBlue: "#1e66f5",
      brightMagenta: "#ea76cb",
      brightCyan: "#179299",
      brightWhite: "#bcc0cc",
    },
  },
  // Upstream secondary text fails 4.5:1 on panels; the engine derives it
  // (OKLCH lightness only) instead of an override.
  overrides: {
    "surface.scrim": "rgba(193, 207, 242, 0.62)",
  },
};
