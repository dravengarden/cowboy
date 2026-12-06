import type { ThemeDefinition } from "./types";

/**
 * Draven Garden — Cowboy's default theme (requirements L59). Distilled from
 * the Lilac Flow / Curlseal palette the owner signed off on:
 *
 * - Dark keeps every surface (#101014 canvas, #1c1c20 panel, #252529
 *   elevated) and the lilac accent; primary text is softened from #f5f5f8 to
 *   #ededf2 to cut glare on long reads.
 * - Light moves the canvas off its cyan cast (#f7fdff → #f6f8fc) so it sits
 *   with the violet accent, and lifts the accent from a dusty #7c67a3 to
 *   #7660ad (still > 5:1 on white).
 * - Status hues stay the Tailwind-derived set already in use; syntax and
 *   ANSI sets are new and drawn from the same garden hues (lilac keywords,
 *   mint strings, peach numbers, sky functions, gold types).
 */
export const DRAVEN_GARDEN_DARK: ThemeDefinition = {
  id: "draven-garden-dark",
  name: "Draven Garden Dark",
  family: "Draven Garden",
  appearance: "dark",
  palette: {
    canvas: "#101014",
    panel: "#1c1c20",
    elevated: "#252529",
    text: "#ededf2",
    textMuted: "#868698",
    border: "#ffffff",
    accent: "#b99af3",
    info: "#60a5fa",
    success: "#34d399",
    warning: "#fbbf24",
    error: "#f87171",
    syntax: {
      comment: "#767688",
      keyword: "#c4a7f7",
      string: "#8fd6b0",
      number: "#f5b38a",
      constant: "#f39a8f",
      function: "#8cb8f5",
      type: "#e8c77a",
      variable: "#ededf2",
      property: "#d4d4df",
      operator: "#b9b9c6",
      punctuation: "#9e9eb0",
      tag: "#c4a7f7",
      attribute: "#f5b38a",
      regexp: "#ea8db6",
      escape: "#e8c77a",
      heading: "#c4a7f7",
      emphasis: "#ededf2",
      link: "#8cb8f5",
      invalid: "#f87171",
    },
    ansi: {
      black: "#1c1c20",
      red: "#f87171",
      green: "#34d399",
      yellow: "#fbbf24",
      blue: "#60a5fa",
      magenta: "#b99af3",
      cyan: "#5ed4e0",
      white: "#d4d4df",
      brightBlack: "#4a4a55",
      brightRed: "#fca5a5",
      brightGreen: "#6ee7b7",
      brightYellow: "#fcd34d",
      brightBlue: "#93c5fd",
      brightMagenta: "#d4c2f8",
      brightCyan: "#8ce6ef",
      brightWhite: "#f5f5f8",
    },
  },
  overrides: {
    "text.secondary": "#bdbdc9",
    "surface.subtle": "#17171b",
  },
};

export const DRAVEN_GARDEN_LIGHT: ThemeDefinition = {
  id: "draven-garden-light",
  name: "Draven Garden Light",
  family: "Draven Garden",
  appearance: "light",
  palette: {
    canvas: "#f6f8fc",
    panel: "#ffffff",
    elevated: "#ffffff",
    text: "#202027",
    textMuted: "#6f707e",
    border: "#101018",
    accent: "#7660ad",
    info: "#2563eb",
    success: "#15803d",
    warning: "#b45309",
    error: "#dc2626",
    syntax: {
      comment: "#7a7a8a",
      keyword: "#7048c0",
      string: "#1f7a4d",
      number: "#b5541c",
      constant: "#b3261e",
      function: "#2458b3",
      type: "#8a6400",
      variable: "#202027",
      property: "#3a3a44",
      operator: "#565660",
      punctuation: "#6f707e",
      tag: "#7048c0",
      attribute: "#b5541c",
      regexp: "#b0306a",
      escape: "#8a6400",
      heading: "#7048c0",
      emphasis: "#202027",
      link: "#2458b3",
      invalid: "#dc2626",
    },
    ansi: {
      black: "#202027",
      red: "#c42727",
      green: "#15803d",
      yellow: "#a15c07",
      blue: "#2563eb",
      magenta: "#7660ad",
      cyan: "#0e7490",
      white: "#d4d4df",
      brightBlack: "#6f707e",
      brightRed: "#dc2626",
      brightGreen: "#16a34a",
      brightYellow: "#b45309",
      brightBlue: "#3b82f6",
      brightMagenta: "#8b74c4",
      brightCyan: "#0891b2",
      brightWhite: "#ffffff",
    },
  },
  overrides: {
    "text.secondary": "#565660",
    "surface.subtle": "#eff2f7",
  },
};
