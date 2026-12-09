import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Ayu (MIT) — Dark, Mirage and Light from the official VS Code port
 * (`ayu-theme/vscode-ayu`). Ayu paints text with translucent foregrounds;
 * those are composited over the editor background (`#fcf8ecbd` over
 * `#10141c` = `#bfbdb6`, which is ayu's canonical opaque fg):
 *
 * - canvas = `editor.background`, panel = `sideBar.background` /
 *   `panel.background`, elevated = `editorWidget.background`.
 * - text = `editor.foreground`; textMuted = `descriptionForeground`;
 *   accent = `focusBorder` (ayu's signature orange); info/success/warning/
 *   error = `markup.changed` / `markup.inserted` / `editorWarning` /
 *   `editorError`.
 * - syntax = the theme's tokenColors (keyword = storage/keyword, number =
 *   constant.numeric, type = entity.name, property = variable.member,
 *   punctuation = separators, heading = markup.heading, emphasis =
 *   markup.italic, link = markup.underline.link).
 * - ansi = `terminal.ansi*`.
 */
const SOURCE: ThemeSource = {
  name: "Ayu",
  url: "https://github.com/ayu-theme/vscode-ayu",
  license: "MIT",
};

export const AYU_DARK: ThemeDefinition = {
  id: "ayu-dark",
  name: "Ayu Dark",
  family: "Ayu",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#10141c",
    panel: "#0d1017",
    elevated: "#141821",
    text: "#bfbdb6",
    textMuted: "#5c657b",
    border: "#bfbdb6",
    accent: "#e6b450",
    info: "#73b8ff",
    success: "#70bf56",
    warning: "#e6b450",
    error: "#d95757",
    thought: "#be9f65", // muted accent-family reasoning hue
    syntax: {
      comment: "#5a6673",
      keyword: "#ff8f40",
      string: "#aad94c",
      number: "#d2a6ff",
      constant: "#d2a6ff",
      function: "#ffb454",
      type: "#59c2ff",
      variable: "#bfbdb6",
      property: "#f07178",
      operator: "#f29668",
      punctuation: "#8a8a88",
      tag: "#39bae6",
      attribute: "#ffb454",
      regexp: "#95e6cb",
      escape: "#95e6cb",
      heading: "#aad94c",
      emphasis: "#f07178",
      link: "#39bae6",
      invalid: "#d95757",
    },
    ansi: {
      black: "#1b1f29",
      red: "#f06b73",
      green: "#70bf56",
      yellow: "#fdb04c",
      blue: "#4fbfff",
      magenta: "#d0a1ff",
      cyan: "#93e2c8",
      white: "#c7c7c7",
      brightBlack: "#686868",
      brightRed: "#f07178",
      brightGreen: "#aad94c",
      brightYellow: "#ffb454",
      brightBlue: "#59c2ff",
      brightMagenta: "#d2a6ff",
      brightCyan: "#95e6cb",
      brightWhite: "#ffffff",
    },
  },
  overrides: {
    "surface.scrim": "rgba(6, 11, 21, 0.72)",
    // Upstream `editor.lineHighlightBackground`.
    "editor.lineHighlight": "#161a24",
  },
};

export const AYU_MIRAGE: ThemeDefinition = {
  id: "ayu-mirage",
  name: "Ayu Mirage",
  family: "Ayu",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#242936",
    panel: "#1f2430",
    elevated: "#282e3b",
    text: "#cccac2",
    textMuted: "#737d8f",
    border: "#cccac2",
    accent: "#ffcc66",
    info: "#80bfff",
    success: "#87d96c",
    warning: "#ffcc66",
    error: "#ff6666",
    thought: "#d6b67a", // muted accent-family reasoning hue
    syntax: {
      comment: "#6e7c8f",
      keyword: "#ffa659",
      string: "#d5ff80",
      number: "#dfbfff",
      constant: "#dfbfff",
      function: "#ffcd66",
      type: "#73d0ff",
      variable: "#cccac2",
      property: "#f28779",
      operator: "#f29e74",
      punctuation: "#999998",
      tag: "#5ccfe6",
      attribute: "#ffcd66",
      regexp: "#95e6cb",
      escape: "#95e6cb",
      heading: "#d5ff80",
      emphasis: "#f28779",
      link: "#5ccfe6",
      invalid: "#ff6666",
    },
    ansi: {
      black: "#171b24",
      red: "#f28273",
      green: "#87d96c",
      yellow: "#fcca60",
      blue: "#6acdff",
      magenta: "#ddbbff",
      cyan: "#93e2c8",
      white: "#c7c7c7",
      brightBlack: "#686868",
      brightRed: "#f28779",
      brightGreen: "#d5ff80",
      brightYellow: "#ffcd66",
      brightBlue: "#73d0ff",
      brightMagenta: "#dfbfff",
      brightCyan: "#95e6cb",
      brightWhite: "#ffffff",
    },
  },
  overrides: {
    "surface.scrim": "rgba(13, 20, 34, 0.70)",
    // Upstream `editor.lineHighlightBackground`.
    "editor.lineHighlight": "#1a1f29",
  },
};

export const AYU_LIGHT: ThemeDefinition = {
  id: "ayu-light",
  name: "Ayu Light",
  family: "Ayu",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#fcfcfc",
    panel: "#f8f9fa",
    elevated: "#fafafa",
    text: "#5c6166",
    textMuted: "#8490a0",
    border: "#5c6166",
    // adjusted from #f29718 for 3:1 on panel
    accent: "#cd7d02",
    info: "#478acc",
    // adjusted from #6cbf43 for 3:1 on panel
    success: "#50a21f",
    // adjusted from #f29718 for 3:1 on panel
    warning: "#cd7d02",
    error: "#e65050",
    thought: "#a3713b", // muted accent-family reasoning hue
    syntax: {
      // adjusted from #adaeb1 for 3:1 on canvas
      comment: "#919295",
      // adjusted from #fa8532 for 3:1 on canvas
      keyword: "#e57214",
      // adjusted from #86b300 for 3:1 on canvas
      string: "#779f0b",
      number: "#a37acc",
      constant: "#a37acc",
      // adjusted from #eba400 for 3:1 on canvas
      function: "#c28708",
      // adjusted from #22a4e6 for 3:1 on canvas
      type: "#0d9bdd",
      variable: "#5c6166",
      // adjusted from #f07171 for 3:1 on canvas
      property: "#e86a6b",
      // adjusted from #f2a191 for 3:1 on canvas
      operator: "#cb7e6f",
      punctuation: "#8c9093",
      // adjusted from #55b4d4 for 3:1 on canvas
      tag: "#3c9dbd",
      // adjusted from #eba400 for 3:1 on canvas
      attribute: "#c28708",
      // adjusted from #4cbf99 for 3:1 on canvas
      regexp: "#2aa480",
      // adjusted from #4cbf99 for 3:1 on canvas
      escape: "#2aa480",
      // adjusted from #86b300 for 3:1 on canvas
      heading: "#779f0b",
      // adjusted from #f07171 for 3:1 on canvas
      emphasis: "#e86a6b",
      // adjusted from #55b4d4 for 3:1 on canvas
      link: "#3c9dbd",
      invalid: "#e65050",
    },
    ansi: {
      black: "#000000",
      red: "#f06b6c",
      green: "#6cbf43",
      yellow: "#e7a100",
      blue: "#21a1e2",
      magenta: "#a176cb",
      cyan: "#4abc96",
      white: "#c7c7c7",
      brightBlack: "#686868",
      brightRed: "#f07171",
      brightGreen: "#86b300",
      brightYellow: "#eba400",
      brightBlue: "#22a4e6",
      brightMagenta: "#a37acc",
      brightCyan: "#4cbf99",
      brightWhite: "#d1d1d1",
    },
  },
  overrides: {
    "surface.scrim": "rgba(199, 222, 245, 0.58)",
  },
};
