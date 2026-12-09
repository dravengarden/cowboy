import {
  composite,
  contrastRatio,
  deltaE,
  ensureContrast,
  ensureContrastOn,
  formatColor,
  mixOklch,
  oklchToSrgb,
  parseColor,
  srgbToOklch,
  withAlpha,
} from "./color";
import {
  ANSI_KEYS,
  DIFF_KEYS,
  STATUS_KEYS,
  SYNTAX_KEYS,
  TOKEN_KEYS,
  type FlatTokens,
  type ResolvedTheme,
  type ThemeDefinition,
  type ThemeTokens,
  type TokenKey,
} from "./types";

export {
  TOKEN_KEYS,
  type FlatTokens,
  type ResolvedTheme,
  type ThemeTokens,
  type TokenKey,
} from "./types";

const WHITE = "#ffffff";
const BLACK = "#000000";

function onSurface(fg: string, bg: string): string {
  return formatColor(composite(parseColor(fg), parseColor(bg)));
}

function bestText(fill: string, canvas: string): string {
  const better = contrastRatio(canvas, fill) >= contrastRatio(WHITE, fill) ? canvas : WHITE;
  // Some dark community canvases are lighter than black. Prefer the defined
  // canvas/white choice; use black only when neither satisfies the matrix.
  return contrastRatio(better, fill) >= 4.5 ||
    contrastRatio(BLACK, fill) <= contrastRatio(better, fill)
    ? better
    : BLACK;
}

function surfaceSubtle(def: ThemeDefinition): string {
  const base = srgbToOklch(parseColor(def.palette.canvas));
  const panel = srgbToOklch(parseColor(def.palette.panel));
  const diff = panel.l - base.l;
  const direction = Math.sign(diff) || (def.appearance === "dark" ? 1 : -1);
  return formatColor(oklchToSrgb({ ...base, l: base.l + direction * 0.025 }));
}

function chrome(
  def: ThemeDefinition,
): Omit<
  ThemeTokens,
  | "status"
  | "thought"
  | "diff"
  | "editor"
  | "syntax"
  | "terminal"
  | "scrollbar"
  | "chart"
  | "keycap"
  | "shadow"
> {
  const p = def.palette;
  const dark = def.appearance === "dark";
  const subtle = def.overrides?.["surface.subtle"] ?? surfaceSubtle(def);
  // Text holds the §4 matrix on every surface it can sit on. A palette that
  // already passes (Draven Garden) is unchanged; a community palette moves in
  // OKLCH lightness only, as little as needed, so its hue survives.
  const surfaces = [p.canvas, subtle, p.panel, p.elevated];
  const text = ensureContrastOn(p.text, surfaces, 7);
  const textSecondary = ensureContrastOn(mixOklch(text, p.canvas, 0.22), surfaces, 4.5);
  const textMuted = ensureContrastOn(p.textMuted, surfaces, 3);
  const tint = (opacity: number) => withAlpha(text, opacity);
  const accent = (opacity: number) => withAlpha(p.accent, opacity);
  // True native theme accent with guaranteed >= 3:1 edge contrast on canvas and panel:
  // zero canvas-grey dilution and zero artificial chroma shift.
  const focusEdge = ensureContrastOn(p.accent, [p.canvas, p.panel], 3);
  const focusItemEdge = focusEdge;
  // Accent text sits on canvas, subtle, panels and on its own tint (selected
  // rows, active chips and keycaps), so it is measured on all four surfaces
  // and their composited tints (D-04).
  const accentBg = accent(dark ? 0.15 : 0.09);
  const accentFg = ensureContrastOn(
    p.accent,
    [
      p.canvas,
      subtle,
      p.panel,
      p.elevated,
      onSurface(accentBg, p.canvas),
      onSurface(accentBg, subtle),
      onSurface(accentBg, p.panel),
      onSurface(accentBg, p.elevated),
    ],
    4.5,
  );
  const onSolid = bestText(p.accent, p.canvas);
  const strongAccent = mixOklch(p.accent, onSolid === WHITE ? BLACK : WHITE, 0.1);
  const selection = accent(dark ? 0.32 : 0.18);
  return {
    surface: {
      canvas: p.canvas,
      subtle,
      panel: p.panel,
      elevated: p.elevated,
      inset: dark ? p.canvas : p.panel,
      scrim: withAlpha(p.canvas, dark ? 0.66 : 0.36),
    },
    element: {
      hover: tint(dark ? 0.055 : 0.04),
      active: tint(dark ? 0.075 : 0.06),
      selected: accent(dark ? 0.16 : 0.1),
      selectedHover: accent(dark ? 0.2 : 0.14),
      disabled: tint(0.04),
    },
    border: {
      subtle: withAlpha(p.border, dark ? 0.075 : 0.085),
      default: withAlpha(p.border, 0.12),
      strong: withAlpha(p.border, dark ? 0.15 : 0.16),
      specular: withAlpha(dark ? WHITE : p.panel, dark ? 0.06 : 0.85),
      focus: focusEdge,
      focusItem: focusItemEdge,
    },
    text: {
      primary: text,
      secondary: textSecondary,
      muted: textMuted,
      disabled: withAlpha(textMuted, 0.6),
      placeholder: textMuted,
      inverse: bestText(text, p.canvas),
      link: accentFg,
      linkHover: ensureContrastOn(strongAccent, [p.panel, p.elevated], 4.5),
    },
    accent: {
      solid: p.accent,
      solidHover: strongAccent,
      onSolid,
      fg: accentFg,
      bg: accentBg,
      border: accent(dark ? 0.36 : 0.28),
      focusFill: accent(dark ? 0.065 : 0.04),
      // Calm native-accent optical glow for the 3-tier focus hierarchy.
      focusHalo: withAlpha(focusEdge, dark ? 0.24 : 0.16),
    },
    focus: { ring: ensureContrastOn(p.accent, [p.canvas, p.panel], 3) },
    selection: {
      bg: selection,
      fg: ensureContrastOn(
        text,
        [onSurface(selection, p.canvas), onSurface(selection, p.panel)],
        4.5,
      ),
    },
    highlight: {
      match: withAlpha(p.warning, dark ? 0.26 : 0.22),
      matchActive: withAlpha(p.warning, dark ? 0.5 : 0.38),
      mention: accent(dark ? 0.26 : 0.18),
    },
  };
}

/** Full-shape adverse-state surfaces: keep the native semantic hue, but
 * separate the tint from the panel in both lightness and chroma. Unlike
 * translucent chip washes these are calibrated, opaque surfaces. */
function adverseStatusBg(def: ThemeDefinition, key: "error" | "warning"): string {
  const panel = srgbToOklch(parseColor(def.palette.panel));
  const seed = srgbToOklch(parseColor(def.palette[key]));
  const error = srgbToOklch(parseColor(def.palette.error));
  // Retain each palette's red and amber lineage, separating native orange
  // warnings from red where their seed hues are unusually close.
  const h = key === "warning" ? Math.max(seed.h, error.h + 32) : seed.h;
  return formatColor(
    oklchToSrgb({
      ...seed,
      h,
      l: panel.l + (def.appearance === "dark" ? 0.06 : -0.065),
      c: Math.max(0.055, seed.c * 0.38),
    }),
  );
}

function statusTokens(def: ThemeDefinition, ui: ReturnType<typeof chrome>): ThemeTokens["status"] {
  const p = def.palette;
  const dark = def.appearance === "dark";
  return Object.fromEntries(
    STATUS_KEYS.map((key) => {
      const solid = key === "neutral" ? p.textMuted : p[key];
      const adverse = key === "error" || key === "warning";
      const bg = adverse ? adverseStatusBg(def, key) : withAlpha(solid, dark ? 0.15 : 0.09);
      const surfaces = [p.panel, p.elevated, onSurface(bg, p.panel), onSurface(bg, p.elevated)];
      if (adverse) surfaces.push(onSurface(ui.element.hover, bg), onSurface(ui.accent.focusFill, bg));
      return [
        key,
        {
          fg: ensureContrastOn(solid, surfaces, 4.5),
          bg,
          border: adverse ? ensureContrastOn(solid, surfaces, 3) : withAlpha(solid, dark ? 0.36 : 0.28),
          solid,
          onSolid: bestText(solid, p.canvas),
        },
      ];
    }),
  ) as ThemeTokens["status"];
}

/** Reasoning surfaces (ThoughtCard wash, bottom-edge sweep, bulb, streaming
 * text shimmer) follow the theme's own `thought` hue, never `status.info`. */
function thoughtTokens(def: ThemeDefinition, ui: ReturnType<typeof chrome>): ThemeTokens["thought"] {
  const p = def.palette;
  const dark = def.appearance === "dark";
  const solid = p.thought;
  const bg = withAlpha(solid, dark ? 0.15 : 0.12);
  // Interpolating in OKLCH from a near-neutral panel keeps the panel's
  // incidental hue (often slate-blue) even at low chroma. Anchor the opaque
  // card washes to the reasoning hue, stepping L from the panel instead.
  const seed = srgbToOklch(parseColor(solid));
  const panel = srgbToOklch(parseColor(p.panel));
  const wash = (step: number, chroma: number) =>
    formatColor(
      oklchToSrgb({
        ...seed,
        l: panel.l + (dark ? step : -step),
        c: Math.max(0.015, Math.min(0.045, seed.c * chroma)),
      }),
    );
  const streamingBg = wash(0.055, 0.4);
  const settledBg = wash(0.032, 0.26);
  const surfaces = [
    p.panel,
    p.elevated,
    onSurface(bg, p.panel),
    onSurface(bg, p.elevated),
    streamingBg,
    settledBg,
    onSurface(bg, streamingBg),
    onSurface(bg, settledBg),
  ];
  const fg = ensureContrastOn(solid, surfaces, 4.5);
  const text = ensureContrastOn(ui.text.secondary, surfaces, 4.5);
  // The shimmer crest is a luminous step of the same hue (OKLCH lightness
  // only): lifted on dark themes, deepened on light ones, still legible.
  const base = srgbToOklch(parseColor(fg));
  const shimmer = ensureContrastOn(
    formatColor(
      oklchToSrgb({
        ...base,
        l: dark ? Math.min(base.l + 0.08, 0.94) : Math.max(base.l - 0.07, 0.2),
      }),
    ),
    surfaces,
    4.5,
  );
  return { solid, fg, text, bg, streamingBg, settledBg, border: withAlpha(solid, dark ? 0.36 : 0.28), shimmer };
}

function diffTokens(def: ThemeDefinition): ThemeTokens["diff"] {
  const p = def.palette;
  const dark = def.appearance === "dark";
  return Object.fromEntries(
    DIFF_KEYS.map((key) => {
      const gutter = key === "added" ? p.success : key === "removed" ? p.error : p.info;
      const bg = withAlpha(gutter, dark ? 0.12 : 0.09);
      return [
        key,
        {
          bg,
          fg: ensureContrastOn(p.text, [onSurface(bg, p.canvas), onSurface(bg, p.panel)], 4.5),
          gutter,
          word: withAlpha(gutter, dark ? 0.26 : 0.2),
        },
      ];
    }),
  ) as ThemeTokens["diff"];
}

function codeTokens(
  def: ThemeDefinition,
  ui: ReturnType<typeof chrome>,
): Pick<ThemeTokens, "editor" | "syntax" | "terminal"> {
  const p = def.palette;
  const dark = def.appearance === "dark";
  const editor = {
    background: p.canvas,
    gutter: ui.surface.subtle,
    lineNumber: p.textMuted,
    lineNumberActive: ui.text.primary,
    lineHighlight: ui.element.hover,
    selection: ui.selection.bg,
    selectionInactive: ui.element.selected,
    cursor: ui.accent.fg,
    indentGuide: ui.border.default,
    whitespace: ui.border.strong,
    findMatch: ui.highlight.match,
    findMatchActive: ui.highlight.matchActive,
    bracketMatch: ui.accent.border,
  };
  const syntax = Object.fromEntries(
    SYNTAX_KEYS.map((key) => [
      key,
      ensureContrast(
        p.syntax[key],
        editor.background,
        key === "comment" || key === "punctuation" ? 3 : 4.5,
      ),
    ]),
  ) as ThemeTokens["syntax"];
  const ansi = Object.fromEntries(
    ANSI_KEYS.map((key) => [
      key,
      exemptAnsi(key, dark) ? p.ansi[key] : ensureContrast(p.ansi[key], p.canvas, 3),
    ]),
  ) as ThemeTokens["terminal"]["ansi"];
  return {
    editor,
    syntax,
    terminal: {
      background: p.canvas,
      foreground: p.text,
      cursor: ui.accent.fg,
      selection: ui.selection.bg,
      ansi,
    },
  };
}

function exemptAnsi(key: (typeof ANSI_KEYS)[number], dark: boolean): boolean {
  return dark ? key === "black" || key === "brightBlack" : key === "white" || key === "brightWhite";
}

function chartTokens(def: ThemeDefinition, ui: ReturnType<typeof chrome>): ThemeTokens["chart"] {
  const p = def.palette;
  const seeds = [
    p.accent,
    p.info,
    p.success,
    p.warning,
    p.error,
    p.syntax.type,
    p.syntax.string,
    p.syntax.constant,
  ];
  const series: string[] = [];
  for (const seed of seeds) {
    const color = srgbToOklch(parseColor(seed));
    let candidate = seed;
    // Try a deterministic set of hue steps only for near duplicates. Retain
    // the palette's original ordering and exact colours when distinct.
    for (let step = 0; step < 24; step++) {
      candidate = ensureContrast(candidate, p.panel, 3);
      if (series.every((previous) => deltaE(candidate, previous) >= 0.055)) break;
      candidate = formatColor(
        oklchToSrgb({
          ...color,
          c: Math.max(color.c, 0.08),
          h: (color.h + (step + 1) * 137.508) % 360,
          l: step < 12 ? color.l : color.l * 0.8 + 0.1,
        }),
      );
    }
    series.push(candidate);
  }
  return {
    series1: series[0]!,
    series2: series[1]!,
    series3: series[2]!,
    series4: series[3]!,
    series5: series[4]!,
    series6: series[5]!,
    series7: series[6]!,
    series8: series[7]!,
    grid: ui.border.subtle,
    axis: ui.text.muted,
  };
}

function physicalTokens(
  def: ThemeDefinition,
  ui: ReturnType<typeof chrome>,
): Pick<ThemeTokens, "keycap" | "scrollbar" | "shadow"> {
  const p = def.palette;
  const dark = def.appearance === "dark";
  const shadowInk = dark ? BLACK : p.text;
  const shadow = (geometry: string, opacity: number, rim: number) =>
    `${dark ? `inset 0 1px 0 ${withAlpha(WHITE, rim)}, ` : ""}${geometry} ${withAlpha(shadowInk, opacity)}`;
  return {
    keycap: {
      bg: p.panel,
      border: ui.border.default,
      fg: ui.text.secondary,
      activeBg: ui.accent.bg,
      activeBorder: ui.accent.border,
      activeFg: ui.accent.fg,
    },
    scrollbar: {
      thumb: withAlpha(p.text, dark ? 0.17 : 0.18),
      thumbHover: withAlpha(p.text, dark ? 0.32 : 0.34),
      track: "transparent",
    },
    shadow: {
      control: shadow("0 1px 2px", dark ? 0.32 : 0.06, 0.06),
      panel: shadow(dark ? "0 8px 24px" : "0 6px 20px", dark ? 0.38 : 0.08, 0.06),
      overlay: shadow(dark ? "0 20px 56px" : "0 16px 44px", dark ? 0.56 : 0.14, 0.07),
    },
  };
}

function lookup(tree: object, key: TokenKey): string {
  let node: unknown = tree;
  for (const part of key.split(".")) node = (node as Record<string, unknown>)[part];
  if (typeof node !== "string" || node.length === 0) throw new Error(`Missing theme token ${key}`);
  return node;
}

/** Both the nested and flat views come from the same values, including
 * overrides. Consumers cannot accidentally bypass a theme's override. */
export function nestedTokens(values: FlatTokens): ThemeTokens {
  const tree: Record<string, unknown> = {};
  for (const key of TOKEN_KEYS) {
    const path = key.split(".");
    let node = tree;
    for (const part of path.slice(0, -1)) {
      node[part] ??= {};
      node = node[part] as Record<string, unknown>;
    }
    node[path.at(-1)!] = values[key];
  }
  return tree as ThemeTokens;
}

/** Deterministic palette derivation (docs/design/color-system.md §3). */
export function resolveTheme(def: ThemeDefinition): ResolvedTheme {
  const ui = chrome(def);
  const derived: ThemeTokens = {
    ...ui,
    status: statusTokens(def, ui),
    thought: thoughtTokens(def, ui),
    diff: diffTokens(def),
    ...codeTokens(def, ui),
    chart: chartTokens(def, ui),
    ...physicalTokens(def, ui),
  };
  const tokens = Object.fromEntries(
    TOKEN_KEYS.map((key) => [key, def.overrides?.[key] ?? lookup(derived, key)]),
  ) as Record<TokenKey, string>;
  return { id: def.id, appearance: def.appearance, tokens, nested: nestedTokens(tokens) };
}

export interface Violation {
  fg: TokenKey;
  bg: TokenKey;
  /** For translucent fills, which surface is behind the fill. */
  surface?: TokenKey;
  ratio: number;
  min: number;
}

/** The measured §4 matrix. In particular, translucent fills must be
 * composited before measuring — their uncomposited RGB isn't a background. */
export function checkContrast(theme: ResolvedTheme): Violation[] {
  const t = theme.tokens;
  const violations: Violation[] = [];
  const check = (fg: TokenKey, bg: TokenKey, min: number, surface?: TokenKey) => {
    const background = surface ? onSurface(t[bg], t[surface]) : t[bg];
    const ratio = contrastRatio(t[fg], background);
    if (ratio < min) violations.push({ fg, bg, ...(surface ? { surface } : {}), ratio, min });
  };
  for (const surface of ["canvas", "subtle", "panel", "elevated", "inset"] as const) {
    check("text.primary", `surface.${surface}`, 7);
    check("text.secondary", `surface.${surface}`, 4.5);
    check("text.muted", `surface.${surface}`, 3);
  }
  for (const surface of ["surface.canvas", "surface.subtle", "surface.panel", "surface.elevated"] as const) {
    check("accent.fg", surface, 4.5);
    check("accent.fg", "accent.bg", 4.5, surface);
    check("keycap.activeFg", "keycap.activeBg", 4.5, surface);
    check("text.link", surface, 4.5);
  }
  for (const surface of ["surface.panel", "surface.elevated"] as const) {
    for (const status of STATUS_KEYS) {
      check(`status.${status}.fg`, surface, 4.5);
      check(`status.${status}.fg`, `status.${status}.bg`, 4.5, surface);
    }
  }
  for (const surface of ["surface.panel", "surface.elevated", "thought.streamingBg", "thought.settledBg"] as const) {
    for (const fg of ["thought.fg", "thought.shimmer", "thought.text"] as const) {
      check(fg, surface, 4.5);
      check(fg, "thought.bg", 4.5, surface);
    }
  }
  check("accent.onSolid", "accent.solid", 4.5);
  for (const status of STATUS_KEYS)
    check(`status.${status}.onSolid`, `status.${status}.solid`, 4.5);
  for (const surface of ["surface.canvas", "surface.panel"] as const) {
    check("focus.ring", surface, 3);
    check("border.focus", surface, 3);
    check("selection.fg", "selection.bg", 4.5, surface);
    for (const diff of DIFF_KEYS) check(`diff.${diff}.fg`, `diff.${diff}.bg`, 4.5, surface);
  }
  for (const key of SYNTAX_KEYS)
    check(
      `syntax.${key}`,
      "editor.background",
      key === "comment" || key === "punctuation" ? 3 : 4.5,
    );
  for (const key of ANSI_KEYS) {
    if (!exemptAnsi(key, theme.appearance === "dark"))
      check(`terminal.ansi.${key}`, "terminal.background", 3);
  }
  return violations;
}
