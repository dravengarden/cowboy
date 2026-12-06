import type { Theme } from "@mui/material";
import { CSS_TOKENS as colors, cssTint, tokenVar } from "../ui/themes/variables";
import { UI_FONT_FAMILY, UI_TYPE_STEPS, UI_WEIGHT, uiTypeEm } from "../ui/tokens/designTokens";

// Markdown sizes are relative to the prose they sit in, so Mobile keeps its
// proportions. Desktop transcript prose is `UI_TYPE.lg` (13.5), where these land
// exactly on type-scale steps: h1 2xl, h2/h3 xl, h4-h6 lg, code md.
const [, , MD_STEP, , LG_STEP, XL_STEP, XXL_STEP] = UI_TYPE_STEPS;
/** Inline and fenced code: one step `md` inside `lg` prose. */
export const MARKDOWN_CODE_FONT_SIZE = uiTypeEm(MD_STEP, LG_STEP);

export const MARKDOWN_BASE_SX = {
  wordBreak: "break-word",
  "& :first-child": { mt: 0 },
  "& :last-child": { mb: 0 },
  "& [data-md-p='true']": { my: 0.5, lineHeight: "inherit" },
  "& [data-md-list='true']": { pl: 3, my: 0.5 },
  "& [data-md-inline-code='true']": {
    px: "0.4em",
    py: "0.06em",
    borderRadius: "5px",
    fontSize: MARKDOWN_CODE_FONT_SIZE,
    fontFamily: UI_FONT_FAMILY.mono,
    wordBreak: "break-word",
  },
  // Code inside a heading keeps the heading's step rather than shrinking off-scale.
  "& :is(h1, h2, h3, h4, h5, h6) [data-md-inline-code='true']": { fontSize: "inherit" },
  // No edge stripes (v4 Q3/L9): a quote is a quiet inset fill.
  "& [data-md-quote='true']": {
    m: 0, my: 1, px: 1.25, py: 0.75, borderRadius: 1, bgcolor: tokenVar("surface.subtle"),
    color: "text.secondary", fontStyle: "italic",
  },
  "& h1, & h2, & h3, & h4, & h5, & h6": {
    fontFamily: UI_FONT_FAMILY.ui, fontWeight: UI_WEIGHT.heading, mt: 1.2, mb: 0.5, scrollMarginTop: "3rem",
  },
  "& h1": { fontSize: uiTypeEm(XXL_STEP, LG_STEP), lineHeight: 1.3 },
  "& h2, & h3": { fontSize: uiTypeEm(XL_STEP, LG_STEP), lineHeight: 1.35 },
  "& h4, & h5, & h6": { fontSize: "1em", lineHeight: 1.4 },
  "& .katex": { maxWidth: "100%" },
  "& .katex-display": { maxWidth: "100%", overflowX: "auto", overflowY: "hidden", py: 0.25, my: 1, WebkitOverflowScrolling: "touch" },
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

export const MARKDOWN_INVERT_SX = {
  ...MARKDOWN_BASE_SX,
  "& [data-md-inline-code='true']": {
    ...MARKDOWN_BASE_SX["& [data-md-inline-code='true']"],
    bgcolor: cssTint(colors.accent.onSolid, 0.18),
    border: `1px solid ${cssTint(colors.accent.onSolid, 0.22)}`,
  },
  "& [data-md-quote='true']": {
    ...MARKDOWN_BASE_SX["& [data-md-quote='true']"],
    borderColor: cssTint(colors.accent.onSolid, 0.4),
    color: cssTint(colors.accent.onSolid, 0.85),
  },
} as const;

/// Render markdown text. Memoized on `text` so streamed updates don't
/// re-parse from scratch on every chunk (React reconciliation already helps,
/// but the markdown AST is the expensive bit).
///
/// Default export so `React.lazy(() => import('./MarkdownImpl'))` works.
/// Don't import this directly — go through `./Markdown` which provides a
/// Suspense fallback so the heavy syntax-highlighter chunk loads on demand.
