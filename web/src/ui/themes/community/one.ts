import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * One — Atom's One Dark / One Light as shipped in Zed (`assets/themes/one`,
 * MIT, inherited from Atom). Surfaces, UI text, status hues, syntax and
 * terminal colours are Zed's `one.json` values (alpha suffixes dropped):
 *
 * - canvas = `editor.background`, panel = `panel.background`, elevated =
 *   `elevated_surface.background` (Zed uses one colour for both).
 * - accent = `text.accent` / player 0 (the blue cursor + selection hue).
 */
const SOURCE: ThemeSource = {
  name: "Zed One (Atom One)",
  url: "https://github.com/zed-industries/zed/tree/main/assets/themes/one",
  license: "MIT",
};

export const ONE_DARK: ThemeDefinition = {
  id: "one-dark",
  name: "One Dark",
  family: "One",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#282c33",
    panel: "#2f343e",
    elevated: "#2f343e",
    text: "#dce0e5",
    textMuted: "#a9afbc",
    border: "#dce0e5",
    accent: "#74ade8",
    info: "#74ade8",
    success: "#a1c181",
    warning: "#dec184",
    error: "#d07277",
    thought: "#7093b8", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #5d636f for 3:1 on canvas
      comment: "#6f7581",
      keyword: "#b477cf",
      string: "#a1c181",
      number: "#bf956a",
      constant: "#dfc184",
      function: "#73ade9",
      type: "#6eb4bf",
      variable: "#acb2be",
      property: "#d07277",
      operator: "#6eb4bf",
      punctuation: "#acb2be",
      tag: "#74ade8",
      attribute: "#74ade8",
      regexp: "#bf956a",
      escape: "#878e98",
      heading: "#d07277",
      emphasis: "#74ade8",
      link: "#6eb4bf",
      invalid: "#d07277",
    },
    ansi: {
      black: "#282c34",
      red: "#e06c75",
      green: "#98c379",
      yellow: "#e5c07b",
      blue: "#61afef",
      magenta: "#c678dd",
      cyan: "#56b6c2",
      white: "#abb2bf",
      brightBlack: "#636d83",
      brightRed: "#ea858b",
      brightGreen: "#aad581",
      brightYellow: "#ffd885",
      brightBlue: "#85c1ff",
      brightMagenta: "#d398eb",
      brightCyan: "#6ed5de",
      brightWhite: "#fafafa",
    },
  },
  overrides: {
    "surface.scrim": "rgba(10, 18, 32, 0.72)",
    // Zed's title/status bar colour frames the app chrome.
    "surface.subtle": "#3b414d",
  },
};

export const ONE_LIGHT: ThemeDefinition = {
  id: "one-light",
  name: "One Light",
  family: "One",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#fafafa",
    panel: "#ebebec",
    elevated: "#ebebec",
    text: "#242529",
    textMuted: "#58585a",
    border: "#242529",
    accent: "#5c78e2",
    info: "#5c78e2",
    // adjusted from #669f59 for 3:1 on panel
    success: "#5c944f",
    // adjusted from #a48819 for 3:1 on panel
    warning: "#a08412",
    error: "#d36151",
    thought: "#5569aa", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #a2a3a7 for 3:1 on canvas
      comment: "#8f9094",
      keyword: "#a449ab",
      string: "#649f57",
      number: "#ad6e25",
      constant: "#c18401",
      function: "#5b79e3",
      type: "#3882b7",
      variable: "#242529",
      property: "#d3604f",
      operator: "#3882b7",
      punctuation: "#4d4f52",
      tag: "#5c78e2",
      attribute: "#5c78e2",
      regexp: "#ad6e26",
      escape: "#7c7e86",
      heading: "#d3604f",
      emphasis: "#5c78e2",
      link: "#3882b7",
      invalid: "#d36151",
    },
    ansi: {
      black: "#000000",
      red: "#de3e35",
      green: "#3f953a",
      yellow: "#d2b67c",
      blue: "#2f5af3",
      magenta: "#950095",
      cyan: "#0997b3",
      white: "#bbbbbb",
      brightBlack: "#000000",
      brightRed: "#de3e35",
      brightGreen: "#3f953a",
      brightYellow: "#d2b67c",
      brightBlue: "#2f5af3",
      brightMagenta: "#a00095",
      brightCyan: "#0bbcd6",
      brightWhite: "#ffffff",
    },
  },
  overrides: {
    "surface.scrim": "rgba(191, 212, 244, 0.62)",
    // Zed's title/status bar colour frames the app chrome.
    "surface.subtle": "#dcdcdd",
  },
};
