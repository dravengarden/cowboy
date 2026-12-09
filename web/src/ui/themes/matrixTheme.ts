import type { ThemeDefinition } from "./types";

/**
 * Matrix — Matrix's default theme, built for all-day reading, coding, and
 * review comfort without harsh neon glare:
 *
 * - Dark pairs deep matte obsidian-pine surfaces (#0d1110 canvas, #121816
 *   subtle, #171e1c panel, #1f2825 elevated — echoing the N1 console chassis)
 *   with soft mist-ivory prose (#e2ebe6) and a poised phosphor-jade accent
 *   (#3ecf97) instead of blinding #000/#00ff00 terminal green.
 * - Light uses warm eucalyptus-porcelain paper (#f3f6f4 canvas, #e8eeea
 *   subtle, #fcfdfc panel, #ffffff elevated) with deep pine-charcoal ink
 *   (#17221e) and deep botanical jade (#06704d) holding >= 4.5:1 across
 *   every surface and composited accent tint.
 * - Syntax and ANSI sets balance unmistakable Matrix emerald-and-cyan voice
 *   with warm CRT amber, lichen gold, and soft coral so code diffs and logs
 *   stay effortless to scan over long sessions.
 */
export const MATRIX_DARK: ThemeDefinition = {
  id: "matrix-dark",
  name: "Matrix Dark",
  family: "Matrix",
  appearance: "dark",
  backdropBlur: "blur(4px)",
  palette: {
    canvas: "#0d1110",
    panel: "#171e1c",
    elevated: "#1f2825",
    text: "#e2ebe6",
    textMuted: "#7a8f86",
    border: "#e6f4ee",
    accent: "#3ecf97",
    info: "#5eb5e8",
    success: "#42d492",
    warning: "#e8b861",
    error: "#ef7b7b",
    syntax: {
      comment: "#6c8279",
      keyword: "#4fd49e",
      string: "#9cd9a8",
      number: "#e8b86d",
      constant: "#e89886",
      function: "#78c5e7",
      type: "#d9cc82",
      variable: "#e2ebe6",
      property: "#c4d9cf",
      operator: "#9cb5aa",
      punctuation: "#859e93",
      tag: "#4fd49e",
      attribute: "#e8b86d",
      regexp: "#cfa0e8",
      escape: "#d9cc82",
      heading: "#5ce0aa",
      emphasis: "#e2ebe6",
      link: "#6cc8e8",
      invalid: "#ef7b7b",
    },
    ansi: {
      black: "#171e1c",
      red: "#ef7b7b",
      green: "#42d492",
      yellow: "#e8b861",
      blue: "#5eb5e8",
      magenta: "#c699e6",
      cyan: "#52d1c8",
      white: "#cddad4",
      brightBlack: "#495852",
      brightRed: "#f7a5a5",
      brightGreen: "#73e5b3",
      brightYellow: "#f3cf87",
      brightBlue: "#8ecdf2",
      brightMagenta: "#dcbeee",
      brightCyan: "#82e3dc",
      brightWhite: "#eef5f1",
    },
  },
  overrides: {
    "surface.scrim": "rgba(7, 11, 10, 0.72)",
    "text.secondary": "#a8bbb3",
    "surface.subtle": "#121816",
  },
};

export const MATRIX_LIGHT: ThemeDefinition = {
  id: "matrix-light",
  name: "Matrix Light",
  family: "Matrix",
  appearance: "light",
  backdropBlur: "blur(4px)",
  palette: {
    canvas: "#f3f6f4",
    panel: "#fcfdfc",
    elevated: "#ffffff",
    text: "#17221e",
    textMuted: "#5e7069",
    border: "#10201a",
    accent: "#06704d",
    info: "#1c639c",
    success: "#12784e",
    warning: "#995708",
    error: "#c22f37",
    syntax: {
      comment: "#61736c",
      keyword: "#0c7753",
      string: "#267144",
      number: "#9d5312",
      constant: "#ae2f30",
      function: "#1b5f96",
      type: "#7c5f08",
      variable: "#17221e",
      property: "#2e413a",
      operator: "#475952",
      punctuation: "#5e7069",
      tag: "#0c7753",
      attribute: "#9d5312",
      regexp: "#8c3a76",
      escape: "#7c5f08",
      heading: "#0c7753",
      emphasis: "#17221e",
      link: "#1b5f96",
      invalid: "#c22f37",
    },
    ansi: {
      black: "#17221e",
      red: "#be2c33",
      green: "#12784e",
      yellow: "#8f5507",
      blue: "#1c639c",
      magenta: "#7f3e8c",
      cyan: "#0e6f7a",
      white: "#cdd9d3",
      brightBlack: "#5e7069",
      brightRed: "#d63b42",
      brightGreen: "#168d5c",
      brightYellow: "#a6620a",
      brightBlue: "#2675b5",
      brightMagenta: "#9650a5",
      brightCyan: "#128593",
      brightWhite: "#ffffff",
    },
  },
  overrides: {
    "surface.scrim": "rgba(196, 214, 206, 0.62)",
    "text.secondary": "#465851",
    "surface.subtle": "#e8eeea",
  },
};
