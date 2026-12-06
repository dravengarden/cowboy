/**
 * Theme definitions (docs/design/color-system.md §3). Pure data types: a
 * theme declares a small palette; `resolveTheme` derives every semantic
 * token from it, and `overrides` may replace any derived token by key.
 */

export type ThemeAppearance = "dark" | "light";

export const SYNTAX_KEYS = [
  "comment",
  "keyword",
  "string",
  "number",
  "constant",
  "function",
  "type",
  "variable",
  "property",
  "operator",
  "punctuation",
  "tag",
  "attribute",
  "regexp",
  "escape",
  "heading",
  "emphasis",
  "link",
  "invalid",
] as const;
export type SyntaxKey = (typeof SYNTAX_KEYS)[number];

export const ANSI_KEYS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;
export type AnsiKey = (typeof ANSI_KEYS)[number];

export interface ThemePalette {
  /** App background. */
  readonly canvas: string;
  /** Cards and work panes. */
  readonly panel: string;
  /** Menus, modals, docks. */
  readonly elevated: string;
  /** Primary text. */
  readonly text: string;
  /** Meta text (3:1 minimum, never body copy). */
  readonly textMuted: string;
  /** Base hairline colour before alpha derivation (usually the text colour). */
  readonly border: string;
  readonly accent: string;
  readonly info: string;
  readonly success: string;
  readonly warning: string;
  readonly error: string;
  readonly syntax: Readonly<Record<SyntaxKey, string>>;
  readonly ansi: Readonly<Record<AnsiKey, string>>;
}

export interface ThemeSource {
  readonly name: string;
  readonly url: string;
  readonly license: string;
}

export interface ThemeDefinition {
  /** Stable id, `family-variant` (`draven-garden-dark`). */
  readonly id: string;
  /** Display name (`Draven Garden Dark`). */
  readonly name: string;
  readonly family: string;
  readonly appearance: ThemeAppearance;
  /** Community lineage; absent for Cowboy's own themes. */
  readonly source?: ThemeSource | undefined;
  readonly palette: ThemePalette;
  /** Replace any derived token by its dotted key (`surface.subtle`). */
  readonly overrides?: Readonly<Record<string, string>> | undefined;
}
