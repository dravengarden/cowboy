import type { Theme } from "@mui/material";
import { CSS_TOKENS as colors, cssTint } from "../ui/themes/variables";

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
    fontSize: "0.85em",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    wordBreak: "break-word",
  },
  "& [data-md-quote='true']": {
    m: 0, borderLeft: 3, borderColor: "primary.light", pl: 1.5, my: 1, color: "text.secondary", fontStyle: "italic",
  },
  "& h1, & h2, & h3, & h4, & h5, & h6": { fontWeight: 600, mt: 1.2, mb: 0.5, scrollMarginTop: "3rem" },
  "& h1": { fontSize: "1.35em", lineHeight: 1.3 },
  "& h2": { fontSize: "1.2em", lineHeight: 1.3 },
  "& h3": { fontSize: "1.08em", lineHeight: 1.35 },
  "& h4": { fontSize: "1em", lineHeight: 1.4 },
  "& h5": { fontSize: "0.92em", lineHeight: 1.4 },
  "& h6": { fontSize: "0.85em", lineHeight: 1.4 },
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
