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
  /** Reasoning/thought hue: within the accent hue family, distinguished by
   * reduced chroma/lightness and from neutral prose (docs/design/color-system.md §2). */
  readonly thought: string;
  readonly syntax: Readonly<Record<SyntaxKey, string>>;
  readonly ansi: Readonly<Record<AnsiKey, string>>;
}

export interface ThemeSource {
  readonly name: string;
  readonly url: string;
  readonly license: string;
}

export interface ThemeDefinition {
  /** Stable id, `family-variant` (`matrix-dark`). */
  readonly id: string;
  /** Display name (`Matrix Dark`). */
  readonly name: string;
  readonly family: string;
  readonly appearance: ThemeAppearance;
  /** Physical filter behind Desktop modal scrims (never behind popups). */
  readonly backdropBlur: string;
  /** Community lineage; absent for Matrix's own themes. */
  readonly source?: ThemeSource | undefined;
  readonly palette: ThemePalette;
  /** Replace any derived token by its dotted key (`surface.subtle`). */
  readonly overrides?: Readonly<Partial<Record<TokenKey, string>>> | undefined;
}

/** Single source of truth for the strict semantic vocabulary (§2). */
export const STATUS_KEYS = ["neutral", "info", "success", "warning", "error"] as const;
export const DIFF_KEYS = ["added", "removed", "modified"] as const;
export type StatusKey = (typeof STATUS_KEYS)[number];
export type DiffKey = (typeof DIFF_KEYS)[number];

export const TOKEN_KEYS = [
  "surface.canvas",
  "surface.subtle",
  "surface.panel",
  "surface.elevated",
  "surface.inset",
  "surface.scrim",
  "element.hover",
  "element.active",
  "element.selected",
  "element.selectedHover",
  "element.disabled",
  "border.subtle",
  "border.default",
  "border.strong",
  "border.specular",
  "border.focus",
  "border.focusItem",
  "text.primary",
  "text.secondary",
  "text.muted",
  "text.disabled",
  "text.placeholder",
  "text.inverse",
  "text.link",
  "text.linkHover",
  "accent.solid",
  "accent.solidHover",
  "accent.onSolid",
  "accent.fg",
  "accent.bg",
  "accent.border",
  "accent.focusFill",
  "accent.focusHalo",
  "focus.ring",
  "selection.bg",
  "selection.fg",
  "highlight.match",
  "highlight.matchActive",
  "highlight.mention",
  "editor.background",
  "editor.gutter",
  "editor.lineNumber",
  "editor.lineNumberActive",
  "editor.lineHighlight",
  "editor.selection",
  "editor.selectionInactive",
  "editor.cursor",
  "editor.indentGuide",
  "editor.whitespace",
  "editor.findMatch",
  "editor.findMatchActive",
  "editor.bracketMatch",
  "terminal.background",
  "terminal.foreground",
  "terminal.cursor",
  "terminal.selection",
  "scrollbar.thumb",
  "scrollbar.thumbHover",
  "scrollbar.track",
  "chart.series1",
  "chart.series2",
  "chart.series3",
  "chart.series4",
  "chart.series5",
  "chart.series6",
  "chart.series7",
  "chart.series8",
  "chart.grid",
  "chart.axis",
  "keycap.bg",
  "keycap.border",
  "keycap.fg",
  "keycap.activeBg",
  "keycap.activeBorder",
  "keycap.activeFg",
  "shadow.control",
  "shadow.panel",
  "shadow.overlay",
  "thought.solid",
  "thought.fg",
  "thought.text",
  "thought.bg",
  "thought.streamingBg",
  "thought.settledBg",
  "thought.border",
  "thought.shimmer",
  "status.neutral.fg",
  "status.neutral.bg",
  "status.neutral.border",
  "status.neutral.solid",
  "status.neutral.onSolid",
  "status.info.fg",
  "status.info.bg",
  "status.info.border",
  "status.info.solid",
  "status.info.onSolid",
  "status.success.fg",
  "status.success.bg",
  "status.success.border",
  "status.success.solid",
  "status.success.onSolid",
  "status.warning.fg",
  "status.warning.bg",
  "status.warning.border",
  "status.warning.solid",
  "status.warning.onSolid",
  "status.error.fg",
  "status.error.bg",
  "status.error.border",
  "status.error.solid",
  "status.error.onSolid",
  "diff.added.bg",
  "diff.added.fg",
  "diff.added.gutter",
  "diff.added.word",
  "diff.removed.bg",
  "diff.removed.fg",
  "diff.removed.gutter",
  "diff.removed.word",
  "diff.modified.bg",
  "diff.modified.fg",
  "diff.modified.gutter",
  "diff.modified.word",
  ...SYNTAX_KEYS.map((key) => `syntax.${key}` as const),
  ...ANSI_KEYS.map((key) => `terminal.ansi.${key}` as const),
] as const;
export type TokenKey = (typeof TOKEN_KEYS)[number];
/** Non-colour CSS effects are separate from the resolver's colour/shadow
 * vocabulary and contrast matrix. */
export type SurfaceEffectKey = "surface.backdropBlur";
export type FlatTokens = Readonly<Record<TokenKey, string>>;

/** A typed nested view derived from the same dotted-key vocabulary. */
type Head<K extends string> = K extends `${infer First}.${string}` ? First : K;
type Tail<K extends string, P extends string> = K extends `${P}.${infer Rest}` ? Rest : never;
type Nested<K extends string> = {
  readonly [P in Head<K>]: P extends K ? string : Nested<Tail<K, P>>;
};
export type ThemeTokens = Nested<TokenKey>;

export interface ResolvedTheme {
  readonly id: string;
  readonly appearance: ThemeAppearance;
  readonly tokens: FlatTokens;
  readonly nested: ThemeTokens;
}
