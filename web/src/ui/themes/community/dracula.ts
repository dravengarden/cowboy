import type { ThemeDefinition, ThemeSource } from "../types";

/**
 * Dracula (MIT) — the classic dark palette and its official light
 * counterpart Alucard, from the Dracula spec (draculatheme.com/spec) and
 * `dracula/visual-studio-code`:
 *
 * - canvas = Background, panel = BG Dark (side bar) / BG Lighter (Alucard),
 *   elevated = BG Light (dropdowns) / Background (Alucard); textMuted =
 *   Comment.
 * - accent = Purple; info/success/warning/error = Cyan / Green / Yellow /
 *   Red.
 * - syntax per the spec: keywords, operators, tags and escapes Pink;
 *   strings Yellow; numbers and constants Purple; functions and attributes
 *   Green; types and links Cyan; regex Red; headings Purple; emphasis
 *   Yellow.
 * - ansi = the spec's ANSI tables.
 */
const SOURCE: ThemeSource = {
  name: "Dracula",
  url: "https://github.com/dracula/visual-studio-code",
  license: "MIT",
};

export const DRACULA_DARK: ThemeDefinition = {
  id: "dracula-dark",
  name: "Dracula",
  family: "Dracula",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#282a36",
    panel: "#21222c",
    elevated: "#343746",
    text: "#f8f8f2",
    textMuted: "#6272a4",
    border: "#f8f8f2",
    accent: "#bd93f9",
    info: "#8be9fd",
    success: "#50fa7b",
    warning: "#f1fa8c",
    error: "#ff5555",
    thought: "#9e84c4", // muted accent-family reasoning hue
    syntax: {
      comment: "#6272a4",
      keyword: "#ff79c6",
      string: "#f1fa8c",
      number: "#bd93f9",
      constant: "#bd93f9",
      function: "#50fa7b",
      type: "#8be9fd",
      variable: "#f8f8f2",
      property: "#f8f8f2",
      operator: "#ff79c6",
      punctuation: "#f8f8f2",
      tag: "#ff79c6",
      attribute: "#50fa7b",
      regexp: "#ff5555",
      escape: "#ff79c6",
      heading: "#bd93f9",
      emphasis: "#f1fa8c",
      link: "#8be9fd",
      invalid: "#ff5555",
    },
    ansi: {
      black: "#21222c",
      red: "#ff5555",
      green: "#50fa7b",
      yellow: "#f1fa8c",
      blue: "#bd93f9",
      magenta: "#ff79c6",
      cyan: "#8be9fd",
      white: "#f8f8f2",
      brightBlack: "#6272a4",
      brightRed: "#ff6e6e",
      brightGreen: "#69ff94",
      brightYellow: "#ffffa5",
      brightBlue: "#d6acff",
      brightMagenta: "#ff92df",
      brightCyan: "#a4ffff",
      brightWhite: "#ffffff",
    },
  },
  overrides: {
    "surface.scrim": "rgba(13, 12, 27, 0.72)",
    // Upstream Current Line / Selection.
    "selection.bg": "#44475a",
  },
};

export const DRACULA_ALUCARD: ThemeDefinition = {
  id: "dracula-alucard",
  name: "Alucard",
  family: "Dracula",
  appearance: "light",
  backdropBlur: "blur(4px)",
  source: SOURCE,
  palette: {
    canvas: "#fffbeb",
    panel: "#ece9df",
    elevated: "#fffbeb",
    text: "#1f1f1f",
    textMuted: "#6c664b",
    border: "#1f1f1f",
    accent: "#644ac9",
    info: "#036a96",
    success: "#14710a",
    warning: "#846e15",
    error: "#cb3a2a",
    thought: "#504491", // muted accent-family reasoning hue
    syntax: {
      comment: "#6c664b",
      keyword: "#a3144d",
      string: "#846e15",
      number: "#644ac9",
      constant: "#644ac9",
      function: "#14710a",
      type: "#036a96",
      variable: "#1f1f1f",
      property: "#1f1f1f",
      operator: "#a3144d",
      punctuation: "#1f1f1f",
      tag: "#a3144d",
      attribute: "#14710a",
      regexp: "#cb3a2a",
      escape: "#a3144d",
      heading: "#644ac9",
      emphasis: "#846e15",
      link: "#036a96",
      invalid: "#cb3a2a",
    },
    ansi: {
      black: "#fffbeb",
      red: "#cb3a2a",
      green: "#14710a",
      yellow: "#846e15",
      blue: "#644ac9",
      magenta: "#a3144d",
      cyan: "#036a96",
      white: "#1f1f1f",
      brightBlack: "#6c664b",
      brightRed: "#d74c3d",
      brightGreen: "#198d0c",
      brightYellow: "#9e841a",
      brightBlue: "#7862d0",
      brightMagenta: "#bf185a",
      brightCyan: "#047fb4",
      brightWhite: "#2c2b31",
    },
  },
  overrides: {
    "surface.scrim": "rgba(204, 218, 242, 0.62)",
    // Upstream Selection.
    "selection.bg": "#cfcfde",
  },
};
