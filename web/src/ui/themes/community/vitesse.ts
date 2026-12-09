import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Vitesse (MIT) — antfu's `vscode-theme-vitesse`, Dark and Light.
 * Translucent foregrounds are composited over the editor background
 * (`#dbd7caee` over `#121212` = `#cecabe`):
 *
 * - canvas = `editor.background`; Vitesse uses one surface everywhere, so
 *   panel and elevated take its `editor.lineHighlightBackground` /
 *   `list.activeSelectionBackground` step.
 * - text = `editor.foreground`; textMuted = `descriptionForeground`;
 *   accent = `button.background` / `textLink.foreground` (the primary
 *   green); info/success/warning/error = `editorInfo` / git added /
 *   `editorWarning` / `editorError`.
 * - syntax = the theme's tokenColors (operator = keyword.operator,
 *   punctuation = delimiter, attribute = entity.other.attribute-name,
 *   escape = regexp escape, heading = markup.heading, link =
 *   string.other.link, invalid = invalid.*).
 * - ansi = `terminal.ansi*`.
 */
const SOURCE: ThemeSource = {
  name: "Vitesse",
  url: "https://github.com/antfu/vscode-theme-vitesse",
  license: "MIT",
};

export const VITESSE_DARK: ThemeDefinition = {
  id: "vitesse-dark",
  name: "Vitesse Dark",
  family: "Vitesse",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#121212",
    panel: "#181818",
    elevated: "#181818",
    text: "#cecabe",
    textMuted: "#858480",
    border: "#dbd7ca",
    accent: "#4d9375",
    info: "#6394bf",
    success: "#4d9375",
    warning: "#d4976c",
    error: "#cb7676",
    thought: "#4c7663", // muted accent-family reasoning hue
    syntax: {
      comment: "#687668",
      keyword: "#4d9375",
      string: "#c98a7d",
      number: "#4c9a91",
      constant: "#c99076",
      function: "#80a665",
      type: "#5da994",
      variable: "#bd976a",
      property: "#b8a965",
      operator: "#cb7676",
      punctuation: "#666666",
      tag: "#4d9375",
      attribute: "#bd976a",
      regexp: "#c4704f",
      escape: "#e6cc77",
      heading: "#4d9375",
      emphasis: "#cecabe",
      link: "#c98a7d",
      invalid: "#fdaeb7",
    },
    ansi: {
      black: "#393a34",
      red: "#cb7676",
      green: "#4d9375",
      yellow: "#e6cc77",
      blue: "#6394bf",
      magenta: "#d9739f",
      cyan: "#5eaab5",
      white: "#dbd7ca",
      brightBlack: "#777777",
      brightRed: "#cb7676",
      brightGreen: "#4d9375",
      brightYellow: "#e6cc77",
      brightBlue: "#6394bf",
      brightMagenta: "#d9739f",
      brightCyan: "#5eaab5",
      brightWhite: "#ffffff",
    },
  },
  overrides: {
    "surface.scrim": "rgba(8, 15, 23, 0.72)",
  },
};

export const VITESSE_LIGHT: ThemeDefinition = {
  id: "vitesse-light",
  name: "Vitesse Light",
  family: "Vitesse",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#ffffff",
    panel: "#f7f7f7",
    elevated: "#f7f7f7",
    text: "#393a34",
    // adjusted from #8f908c for 3:1 on panel
    textMuted: "#8e8f8b",
    border: "#393a34",
    accent: "#1c6b48",
    info: "#296aa3",
    success: "#1e754f",
    warning: "#a65e2b",
    error: "#ab5959",
    thought: "#27523c", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #a0ada0 for 3:1 on canvas
      comment: "#8b978b",
      keyword: "#1e754f",
      string: "#b56959",
      number: "#2f798a",
      constant: "#a65e2b",
      function: "#59873a",
      type: "#2e8f82",
      variable: "#b07d48",
      property: "#998418",
      operator: "#ab5959",
      // adjusted from #999999 for 3:1 on canvas
      punctuation: "#949494",
      tag: "#1e754f",
      attribute: "#b07d48",
      regexp: "#ab5e3f",
      // adjusted from #bda437 for 3:1 on canvas
      escape: "#ac9320",
      heading: "#1c6b48",
      emphasis: "#393a34",
      link: "#b56959",
      invalid: "#b31d28",
    },
    ansi: {
      black: "#121212",
      red: "#ab5959",
      green: "#1e754f",
      yellow: "#bda437",
      blue: "#296aa3",
      magenta: "#a13865",
      cyan: "#2993a3",
      white: "#dbd7ca",
      brightBlack: "#aaaaaa",
      brightRed: "#ab5959",
      brightGreen: "#1e754f",
      brightYellow: "#bda437",
      brightBlue: "#296aa3",
      brightMagenta: "#a13865",
      brightCyan: "#2993a3",
      brightWhite: "#dddddd",
    },
  },
  overrides: {
    "surface.scrim": "rgba(194, 219, 242, 0.60)",
  },
};
