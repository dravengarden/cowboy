import type { Theme } from "@mui/material";
import { glyphSize } from "../surface/desktopSize";
import { CSS_TOKENS as colors, cssTint, tokenVar } from "../ui/themes/variables";
import {
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE_STEPS,
  UI_WEIGHT,
  uiSize,
  uiTypeEm,
} from "../ui/tokens/designTokens";

// Markdown sizes are relative to the prose they sit in, so Mobile keeps its
// proportions. Desktop transcript prose is `UI_TYPE.lg` (13.5), where these land
// exactly on type-scale steps: h1 2xl, h2/h3 xl, h4-h6 lg, code md.
const [, , MD_STEP, , LG_STEP, XL_STEP, XXL_STEP] = UI_TYPE_STEPS;
/** Inline and fenced code: one step `md` inside `lg` prose. */
export const MARKDOWN_CODE_FONT_SIZE = uiTypeEm(MD_STEP, LG_STEP);

/**
 * Inline code for markdown set in a context other than `lg` prose (a review
 * pane's `reading` body at `xl`, a `caption` note at `md`): the same
 * code-to-prose proportion, snapped to the nearest type step so it never
 * lands off-scale (S-06: `0.8519em` gives 12.78px in `reading`, 9.80px in
 * `caption`). Pass the context's type step in design px (`UI_TYPE_STEPS`).
 */
export function markdownCodeFontSize(contextStep: number): string {
  const target = (contextStep * MD_STEP) / LG_STEP;
  let best: number = UI_TYPE_STEPS[0];
  for (const step of UI_TYPE_STEPS) {
    if (Math.abs(step - target) < Math.abs(best - target)) best = step;
  }
  return uiSize(best);
}

export const MARKDOWN_BASE_SX = {
  wordBreak: "break-word",
  "& [data-md-p='true']": { my: 0.5, lineHeight: "inherit" },
  "& [data-md-list='true']": { pl: "2em", my: 0.5 },
  "& [data-md-inline-code='true']": {
    px: "0.4em",
    py: "0.06em",
    borderRadius: `${UI_RADIUS.inset}px`,
    fontSize: MARKDOWN_CODE_FONT_SIZE,
    fontFamily: UI_FONT_FAMILY.mono,
    wordBreak: "break-word",
    WebkitBoxDecorationBreak: "clone",
    boxDecorationBreak: "clone",
  },
  // Code inside a heading keeps the heading's step rather than shrinking off-scale.
  "& :is(h1, h2, h3, h4, h5, h6) [data-md-inline-code='true']": { fontSize: "inherit" },
  // No edge stripes (v4 Q3/L9): a quote is a quiet inset fill.
  "& [data-md-quote='true']": {
    m: 0, my: 1, px: 1.25, py: 0.75, borderRadius: 1, bgcolor: tokenVar("surface.subtle"),
    color: "text.secondary", fontStyle: "italic",
  },
  "& h1, & h2, & h3, & h4, & h5, & h6": {
    fontFamily: UI_FONT_FAMILY.ui, fontWeight: UI_WEIGHT.heading, mt: 1.2, mb: 0.5, scrollMarginTop: glyphSize(48),
  },
  "& h1": { fontSize: uiTypeEm(XXL_STEP, LG_STEP), lineHeight: 1.3 },
  "& h2, & h3": { fontSize: uiTypeEm(XL_STEP, LG_STEP), lineHeight: 1.35 },
  "& h4, & h5, & h6": { fontSize: "1em", lineHeight: 1.4 },
  "& .katex": { maxWidth: "100%" },
  "& .katex-display": { maxWidth: "100%", overflowX: "auto", overflowY: "hidden", py: 0.25, my: 1, WebkitOverflowScrolling: "touch" },
  "& :first-child": { mt: 0 },
  "& :last-child": { mb: 0 },
  "& .katex-error": { color: "inherit !important", overflowWrap: "anywhere", whiteSpace: "normal" },
} as const;

export const MARKDOWN_SURFACE_SX = (_theme: Theme) => ({
  ...MARKDOWN_BASE_SX,
  "& ul[data-md-list='true'] > li::marker": { color: colors.accent.fg },
  "& [data-md-inline-code='true']": {
    ...MARKDOWN_BASE_SX["& [data-md-inline-code='true']"],
    bgcolor: colors.accent.bg,
    border: `1px solid ${colors.accent.border}`,
    color: colors.syntax.variable,
  },
});

/**
 * Markdown inside the sent user bubble. The bubble is already a tinted
 * card, so nested code and quotes must not draw a second bordered accent
 * box inside it: inline code is a borderless neutral ink wash in full
 * primary ink, and a quote is a quieter wash of the same ink (never a side
 * stripe, L9). Both are translucent `text.primary`, so they read the same
 * on every theme's bubble tint, Dark or Light.
 */
export const USER_BUBBLE_MARKDOWN_SX = {
  "& [data-md-inline-code='true']": {
    bgcolor: `color-mix(in oklch, ${tokenVar("text.primary")} 8%, transparent)`,
    border: "none",
    color: tokenVar("text.primary"),
  },
  "& [data-md-quote='true']": {
    bgcolor: `color-mix(in oklch, ${tokenVar("text.primary")} 5%, transparent)`,
    border: "none",
    color: tokenVar("text.secondary"),
  },
} as const;

export const MARKDOWN_INVERT_SX = {
  ...MARKDOWN_BASE_SX,
  "& [data-md-inline-code='true']": {
    ...MARKDOWN_BASE_SX["& [data-md-inline-code='true']"],
    bgcolor: cssTint(colors.accent.onSolid, 0.18),
    border: `1px solid ${cssTint(colors.accent.onSolid, 0.22)}`,
  },
  "& [data-md-quote='true']": {
    ...MARKDOWN_BASE_SX["& [data-md-quote='true']"],
    // The base quote fill is a page surface: on the accent bubble it put
    // on-solid ink on a page-coloured box (1.05–1.10:1, R3-18). Any on-solid
    // tint fill also costs contrast (the worst theme's on-solid/solid pair is
    // only 4.71:1), so an inverted quote is an unfilled hairline box with
    // full on-solid ink — never a side stripe (L9).
    bgcolor: "transparent",
    border: `1px solid ${cssTint(colors.accent.onSolid, 0.4)}`,
    color: colors.accent.onSolid,
  },
} as const;

/// Render markdown text. Memoized on `text` so streamed updates don't
/// re-parse from scratch on every chunk (React reconciliation already helps,
/// but the markdown AST is the expensive bit).
///
/// Default export so `React.lazy(() => import('./MarkdownImpl'))` works.
/// Don't import this directly — go through `./Markdown` which provides a
/// Suspense fallback so the heavy syntax-highlighter chunk loads on demand.

/** The copy control is a sibling of the scroller, never inside its viewport. */
export const CODE_TRAILING_SLOT_SX = {
  display: "flex",
  alignItems: "center",
  minWidth: 0,
  gap: 0.5,
  pr: 0.75,
  bgcolor: colors.editor.background,
  borderRadius: `${UI_RADIUS.control}px`,
  "& pre": { flex: "1 1 auto", minWidth: 0 },
} as const;

export const CODE_COPY_SURFACE_SX = {
  borderRadius: `${UI_RADIUS.inset}px`,
  bgcolor: colors.surface.elevated,
  flexShrink: 0,
} as const;
