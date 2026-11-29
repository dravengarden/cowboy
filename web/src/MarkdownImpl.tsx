import { desktopSize, glyphSize } from "./surface/desktopSize";
import { ProtectedImage } from "./ProtectedImage";
// Markdown renderer used by message bubbles. GitHub-Flavored Markdown
// (tables, strikethrough, task lists) + syntax-highlighted code fences via
// `react-syntax-highlighter` (Prism Light + per-language async loading).
//
// Mobile-first concerns:
// - Code blocks `overflow-x: auto` so they never stretch the bubble width.
// - Tables sit in an `overflow-x: auto` wrapper for the same reason, except
//   in touch-wrapped documents, which fit them instead (markdownTableFit.ts).
//   Cells wrap at a readable measure, so a prose column neither squeezes its
//   neighbours nor becomes one endless line; only a table wider than the
//   column scrolls.
// - Long URLs `word-break` so they don't push the bubble off-screen.
//
// Heavy stuff (Prism, language defs) is dynamic-imported by RSH on first
// use so the initial page load stays light.

import {
  Component,
  type HTMLAttributes,
  isValidElement,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { alpha, Box, IconButton, Link, Menu, MenuItem, type Theme, useTheme } from "@mui/material";
import { BrokenImageOutlined, Check, ContentCopy } from "@mui/icons-material";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { ProtectedImageLightbox as ImageLightbox } from "./ProtectedImageLightbox";
import { richFence } from "./richFence";
import { copyText } from "./clipboard";
import { headingSlug } from "./mobile/review/reviewLinkTarget";
import { hasNativeExternalOpener, openExternalUrl, safeExternalUrl, shouldRouteExternalClick } from "./openExternal";
import { SurfaceContext } from "./surface/SurfaceProfile";
import { Collapsible } from "./tools/Collapsible";
import { PrismAsyncLight as SyntaxHighlighter } from "react-syntax-highlighter";
import bash from "react-syntax-highlighter/dist/esm/languages/prism/bash";
import json from "react-syntax-highlighter/dist/esm/languages/prism/json";
import {
  oneDark,
  oneLight,
} from "react-syntax-highlighter/dist/esm/styles/prism";
import { normalizeSyntaxLanguage } from "./syntaxLanguages";
import { cachedInlineRenderer } from "./syntaxRenderer";
import {
  chunkCodeForRendering,
  previewCodeForRendering,
  shouldUseLightweightCode,
} from "./codeRendering";
import { SHELL_COMMENT_PATTERN, SHELL_SYNTAX_LANGUAGE } from "./shellLanguage";
import { fencedCodeIsOpen } from "./markdownFence";
import { normalizeMarkdownMath } from "./markdownMath";
import { bindMarkdownTableFit, markdownTableFitSx } from "./markdownTableFit";
import { markdownRemarkPlugins } from "./markdownPlugins";

// Extend Prism's Bash grammar inside the already-lazy Markdown bundle. Tool
// cards only import SHELL_SYNTAX_LANGUAGE, so this semantic enhancement never
// pulls the highlighter into the eager application chunk.
function cowboyShell(prism: Parameters<typeof bash>[0]): void {
  bash(prism);
  json(prism);
  const languages = (prism as {
    languages: Record<string, unknown>;
  }).languages as Record<string, unknown> & {
    extend(language: string, redef: Record<string, unknown>): Record<string, unknown>;
    insertBefore(
      language: string,
      before: string,
      insert: Record<string, unknown>,
    ): Record<string, unknown>;
  };
  languages[SHELL_SYNTAX_LANGUAGE] = languages.extend("bash", {});
  // Prism's stock Bash grammar treats any `#` outside the few string shapes it
  // recognizes as a comment. Shell comments, however, only begin where a new
  // word may start. Keep URI/flake fragments such as `.#packages.x86_64-linux`
  // and `https://host/#fragment` as ordinary arguments while retaining real
  // comments after whitespace or a control operator.
  (languages[SHELL_SYNTAX_LANGUAGE] as Record<string, unknown>).comment = {
    pattern: SHELL_COMMENT_PATTERN,
    lookbehind: true,
    greedy: true,
  };
  languages.insertBefore(SHELL_SYNTAX_LANGUAGE, "string", {
    "shell-path": {
      // Conservative unquoted paths only. Quoted values remain owned by the
      // Bash string grammar, avoiding false path styling in regexes and URLs.
      pattern: /(^|[\s=])(?:~|\.{1,2})?\/(?:[^\s'";&|<>()[\]{}]+\/?)+/gm,
      lookbehind: true,
      alias: "shell-resource-path",
    },
    "quoted-shell-path": {
      // Pure quoted paths are common arguments. Keep the quote characters in
      // Bash's visual language and style only the resource identity inside.
      pattern: /((['"]))(?:~|\.{1,2})?\/(?:\\.|(?!\2)[^\\\r\n])+(?=\2)/gm,
      lookbehind: true,
      greedy: true,
      alias: "shell-resource-path",
    },
    "inline-json": {
      // Keep compact JSON in the Bash line, but tokenize the decoded payload
      // as JSON. Quotes that belong to Bash still remain outside this token;
      // larger structures are promoted to their own JSON frame by the shell
      // AST/complexity pass before Markdown is reached.
      pattern:
        /((['"])\s*)(?:\{(?=(?:\\.|(?!\2)[^\\\r\n])*"(?:\\.|(?!\2)[^\\\r\n])*"\s*:)|\[)(?:\\.|(?!\2)[^\\\r\n])+(?=\2)/gm,
      lookbehind: true,
      greedy: true,
      inside: languages.json as Record<string, unknown>,
      alias: "embedded-json-inline",
    },
    "dsl-sed": {
      pattern:
        /((?:^|[;&|]\s*|\n\s*)(?:sudo\s+)?sed\b(?:\s+(?:-{1,2}[\w-]+(?:=[^\s]+)?))*\s+(["']))(?:\\.|(?!\2)[^\\\r\n])+(?=\2)/gm,
      lookbehind: true,
      greedy: true,
      alias: ["dsl-expression", "dsl-sed-expression"],
    },
    "dsl-regex": {
      pattern:
        /((?:^|[;&|]\s*|\n\s*)(?:sudo\s+)?(?:rg|ripgrep|grep|egrep|pgrep|pkill)\b(?:\s+(?:-{1,2}[\w-]+(?:=[^\s]+)?))*\s+(["']))(?:\\.|(?!\2)[^\\\r\n])+(?=\2)/gm,
      lookbehind: true,
      greedy: true,
      alias: ["dsl-expression", "dsl-regex-expression"],
    },
  });
}

(cowboyShell as typeof cowboyShell & { displayName?: string }).displayName =
  SHELL_SYNTAX_LANGUAGE;
SyntaxHighlighter.registerLanguage(SHELL_SYNTAX_LANGUAGE, cowboyShell);

// Markdown images in document order, so the `img` override can find a clicked
// thumbnail's index and the lightbox can page through the whole message's
// images. Only `![alt](url)` syntax — cowboy doesn't enable raw HTML, so there
// are no `<img>` tags to miss.
const IMAGE_RE = /!\[([^\]]*)\]\(\s*(<[^>]+>|[^()\s]+)\s*(?:"[^"]*")?\)/g;
function parseImages(md: string): { src: string; alt: string }[] {
  const out: { src: string; alt: string }[] = [];
  for (const m of md.matchAll(IMAGE_RE)) {
    const alt = m[1] ?? "";
    // `<url>` angle-bracket form strips the brackets.
    const raw = m[2] ?? "";
    const src = raw.startsWith("<") && raw.endsWith(">") ? raw.slice(1, -1) : raw;
    if (src && !src.startsWith("cowboy-att:")) out.push({ src, alt });
  }
  return out;
}

/** A Markdown image whose address does not load, such as a placeholder
 *  (`<gif link>`) or a path on the agent's machine, keeps its alt text and
 *  address readable instead of the browser's broken-image glyph. */
function UnavailableMarkdownImage({ src: encoded, alt }: { src: string; alt: string }): React.JSX.Element {
  // react-markdown percent-encodes the destination; show what the agent wrote.
  let src = encoded;
  try {
    src = decodeURI(encoded);
  } catch {
    // Keep a malformed escape as written.
  }
  const label = alt.trim() || src.split(/[/?#]/).filter(Boolean).at(-1) || src;
  return (
    <Box
      component="span"
      role="img"
      aria-label={`Image unavailable: ${label}`}
      title={src}
      data-markdown-image-unavailable
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.75,
        maxWidth: "100%",
        my: 0.5,
        px: 1,
        py: 0.5,
        fontSize: "0.85em",
        fontStyle: "normal",
        color: "text.secondary",
        bgcolor: "action.hover",
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        overflowWrap: "anywhere",
        verticalAlign: "middle",
      }}
    >
      <BrokenImageOutlined sx={{ fontSize: "1.2em", flexShrink: 0 }} />
      <span>
        {label}
        {label !== src && (
          <Box component="span" sx={{ opacity: 0.7, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>
            {" · "}
            {src}
          </Box>
        )}
      </span>
    </Box>
  );
}

function MarkdownImage(
  { src, alt, onOpen, onFail }: {
    src: string;
    alt: string;
    onOpen: (src: string) => void;
    onFail: (src: string) => void;
  },
): React.JSX.Element {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) return <UnavailableMarkdownImage src={src} alt={alt} />;
  return (
    <Box
      component={ProtectedImage}
      src={src}
      alt={alt}
      loading="lazy"
      onClick={() => onOpen(src)}
      onError={() => {
        setFailedSrc(src);
        onFail(src);
      }}
      sx={{
        display: "block",
        maxWidth: "100%",
        maxHeight: 200,
        width: "auto",
        my: 0.5,
        borderRadius: 1,
        border: 1,
        borderColor: "divider",
        objectFit: "contain",
        cursor: "zoom-in",
      }}
    />
  );
}

// Keep these renderer component identities stable across streamed Markdown
// updates. Defining them inside MarkdownImpl makes ReactMarkdown receive a new
// component type for every chunk, which unmounts/remounts the horizontal
// scroller and resets its native scrollLeft to zero on iOS.
export function MarkdownTable({ children }: { children?: ReactNode }): React.JSX.Element {
  return (
    <Box
      data-markdown-table-scroll
      sx={{
        overflowX: "auto",
        maxWidth: "100%",
        my: 1,
        WebkitOverflowScrolling: "touch",
        "& table": { borderCollapse: "collapse", width: "max-content" },
      }}
    >
      <table>{children}</table>
    </Box>
  );
}

// Table layout ignores `max-width` on a cell itself, so the readable measure
// lives on an inner block. Short cells keep their natural single-line width
// (the table is `max-content`); a prose cell wraps at the measure. On a phone
// `80vw` wins, so one long cell never needs more than a screen of panning.
const MARKDOWN_TABLE_CELL_MEASURE = "min(36em, 80vw)";

function MarkdownTableHead({ children }: { children?: ReactNode }): React.JSX.Element {
  return (
    <Box
      component="th"
      sx={{
        border: 1,
        borderColor: "divider",
        px: 1,
        py: 0.5,
        textAlign: "left",
        verticalAlign: "top",
      }}
    >
      <Box sx={{ maxWidth: MARKDOWN_TABLE_CELL_MEASURE }}>{children}</Box>
    </Box>
  );
}

function MarkdownTableCell({ children }: { children?: ReactNode }): React.JSX.Element {
  return (
    <Box
      component="td"
      sx={{ border: 1, borderColor: "divider", px: 1, py: 0.5, verticalAlign: "top" }}
    >
      <Box sx={{ maxWidth: MARKDOWN_TABLE_CELL_MEASURE }}>{children}</Box>
    </Box>
  );
}

// A fenced code block + a top-right copy button. The button sits ABSOLUTELY in
// the (non-scrolling) wrapper, so it stays pinned to the visible top-right even
// as the code scrolls sideways. UX for both surfaces: a comfortable 34px hit
// target (desktop clickability), always visible on touch (`hover: none`), faint
// -until-hover on a mouse so it doesn't clutter the code. Tapping copies and
// flips to a success check for ~1.5s.
function CodeBlock({
  code,
  lang,
  codeTheme,
  dark,
  centerCopy,
  touchWrap,
  pending = false,
}: {
  code: string;
  lang: string;
  codeTheme: typeof oneDark;
  dark: boolean;
  centerCopy: boolean;
  touchWrap: boolean;
  /** The fence is still streaming; copying now would capture partial code. */
  pending?: boolean;
}): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const coarse = ((s) => s ? !s.hover || s.input === "touch" : globalThis.matchMedia?.("(hover:none), (pointer:coarse)").matches ?? false)(useContext(SurfaceContext));
  const onCopy = useCallback(() => {
    void copyText(code).then((ok) => {
      if (!ok) return;
      setCopied(true);
      globalThis.setTimeout(() => setCopied(false), 1500);
    });
  }, [code]);
  const diffLanguage = lang.startsWith("diff-")
    ? normalizeSyntaxLanguage(lang.slice("diff-".length))
    : "";
  const syntaxLanguage = diffLanguage || normalizeSyntaxLanguage(lang) || "text";
  // A compact one-line fence should be sized by its text padding, not by the
  // overlaid copy control. Centre the control within that resulting card so
  // the top and bottom whitespace stay visually equal. Multi-line blocks keep
  // the copy control pinned to the top-right where it remains reachable while
  // reading or horizontally scrolling long output.
  const centerCompactCopy = centerCopy || !code.includes("\n");
  const diffLines = diffLanguage ? code.split("\n") : [];
  // Only apply diff row treatment to a real prefixed patch. This also makes a
  // hand-written ```diff-typescript fence degrade safely if it contains plain
  // source rather than the structured diff format Cowboy emits.
  const sourceAwareDiff = Boolean(diffLanguage) &&
    diffLines.some((line) => line.startsWith("+") || line.startsWith("-")) &&
    diffLines.every((line) => line === "" || /^[ +-]/u.test(line));
  // A horizontally panned diff loses both its line prefix and the left edge of
  // every changed row. That is especially easy to trigger while vertically
  // scrolling a sheet on a phone, and leaves the coloured row backgrounds
  // looking detached from their text. Keep ordinary code user-selectable, but
  // make structured diffs wrap by default on touch surfaces: the +/- and full
  // statement remain visible together, while Desktop retains exact-line
  // horizontal scrolling.
  const wrapOnTouch = touchWrap || (sourceAwareDiff && coarse);
  const diffSigns = sourceAwareDiff ? diffLines.map((line) => line[0] ?? " ") : [];
  // A source-aware diff needs two independent layers: Prism should tokenize
  // the underlying file language, while the row keeps its +/- diff meaning.
  // Feeding the prefix into (for example) TypeScript makes the first token on
  // every changed line invalid, so remove it for tokenization and paint it back
  // with a row pseudo-element. Copy still uses the untouched `code` above.
  const highlightedCode = sourceAwareDiff
    ? diffLines.map((line) => line.slice(1)).join("\n")
    : code;
  const lightweight = shouldUseLightweightCode(code);
  const lightweightChunks = lightweight ? chunkCodeForRendering(code) : [];
  const lightweightPreview = lightweight ? previewCodeForRendering(code) : "";
  const lightweightSx = {
    m: 0,
    p: "12px 12px 18px",
    maxWidth: "100%",
    overflowX: wrapOnTouch ? "hidden" : "auto",
    whiteSpace: wrapOnTouch ? "pre-wrap" : "pre",
    overflowWrap: wrapOnTouch ? "anywhere" : "normal",
    wordBreak: wrapOnTouch ? "break-word" : "normal",
    bgcolor: dark ? "#282c34" : "#fafafa",
    color: dark ? "#abb2bf" : "#383a42",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "0.8em",
    lineHeight: 1.5,
    WebkitOverflowScrolling: "touch",
  } as const;
  // Tool details reuses this component while stepping between transcript
  // entries. A native horizontally scrolled <pre> otherwise keeps its old
  // scrollLeft and makes the next file/diff appear clipped from the left.
  // Reset only when the underlying block changes; ordinary reading scrolls are
  // left untouched. A freshly mounted <pre> already starts at 0; writing it
  // anyway forces a layout per code block while a transcript mounts.
  const scrollResetMounted = useRef(false);
  useLayoutEffect(() => {
    if (!scrollResetMounted.current) {
      scrollResetMounted.current = true;
      return;
    }
    const pre = rootRef.current?.querySelector("pre");
    if (pre) pre.scrollLeft = 0;
  }, [highlightedCode, syntaxLanguage, wrapOnTouch]);
  const copyControl = (
    <IconButton
      className="cowboy-copy-btn"
      onClick={onCopy}
      disabled={pending && !copied}
      aria-label={copied ? "Copied" : pending ? "Copy available when output finishes" : "Copy code"}
      size="small"
      sx={{
        position: lightweight ? "static" : "absolute",
        top: centerCompactCopy ? "50%" : 6,
        right: 6,
        transform: !lightweight && centerCompactCopy ? "translateY(-50%)" : "none",
        height: desktopSize(32),
        minWidth: desktopSize(32),
        // Explicit width to OVERRIDE the global MuiIconButton `width: 44` —
        // without it the button is locked at 44px and the morphed "Copied" label
        // overflows / gets clipped at the code block's right edge. Resting: a
        // 32px square; copied: `auto` so it grows to fit "✓ Copied".
        width: copied ? "auto" : desktopSize(32),
        // Resting: a compact translucent square (opt out of the global 44px icon
        // button). On success it MORPHS into a labelled green pill — an
        // icon-only swap is too easy to miss; "Copied" is unmistakable. The
        // padding/gap animate the morph; right-anchored so it grows leftward
        // over the code for the ~1.5s it's shown, never shifting layout.
        px: copied ? 0.9 : 0,
        gap: copied ? 0.5 : 0,
        borderRadius: 1.5,
        fontSize: "0.72rem",
        fontWeight: 600,
        lineHeight: 1,
        whiteSpace: "nowrap",
        "& .MuiSvgIcon-root": { fontSize: "1rem" },
        color: copied
          ? "success.main"
          : dark
            ? "rgba(255,255,255,0.82)"
            : "rgba(0,0,0,0.55)",
        bgcolor: copied
          ? dark
            ? "rgba(63,185,80,0.18)"
            : "rgba(46,160,67,0.12)"
          : dark
            ? "rgba(40,44,52,0.7)"
            : "rgba(255,255,255,0.82)",
        // Do not give every code block its own backdrop-filter layer. Long
        // generated answers can contain hundreds of copy controls; WebKit
        // otherwise re-samples every off-screen blur while the transcript
        // scrolls. The existing opaque tint keeps the same readable affordance.
        border: 1,
        borderColor: copied ? "success.main" : "divider",
        // Mouse: faint until the block is hovered (the wrapper's &:hover rule
        // raises it). Touch (no hover): clearly visible. Copied: full opacity.
        opacity: copied ? 1 : 0.5,
        "@media (hover: none), (pointer: coarse)": {
          opacity: copied ? 1 : 0.9,
          ...(lightweight && { height: 44, minWidth: 44, width: copied ? "auto" : 44 }),
        },
        transition:
          "opacity .15s, background-color .18s, color .18s, border-color .18s, padding .18s, gap .18s",
        ...(!copied && {
          "&:hover": {
            bgcolor: dark ? "rgba(40,44,52,0.95)" : "rgba(255,255,255,0.98)",
          },
        }),
        // Streaming: a muted, inert control in the same place, so the button
        // does not appear to jump in when the fence closes.
        "&.Mui-disabled": {
          opacity: 0.3,
          color: dark ? "rgba(255,255,255,0.82)" : "rgba(0,0,0,0.55)",
        },
      }}
    >
      {copied ? <Check sx={{ fontSize: glyphSize(16) }} /> : <ContentCopy sx={{ fontSize: glyphSize(15) }} />}
      {copied && <Box component="span">Copied</Box>}
    </IconButton>
  );
  return (
    <Box
      ref={rootRef}
      data-code-lines={code.includes("\n") ? "multiple" : "single"}
      sx={{
        my: 1,
        maxWidth: "100%",
        position: "relative",
        // Mouse: reveal the button on block hover (keeps the code clean).
        "&:hover .cowboy-copy-btn:not(.Mui-disabled)": { opacity: 1 },
        // `wrapLongLines={false}` keeps lines intact; the pre scrolls sideways
        // (touch momentum) instead of overflowing the bubble.
        "& pre": {
          borderRadius: 1,
          fontSize: "0.8em",
          overflowX: "auto",
          maxWidth: "100%",
          WebkitOverflowScrolling: "touch",
        },
        "& code > [data-diff-sign]::before": {
          content: "attr(data-diff-sign)",
          display: "inline-block",
          width: "1ch",
          color: "currentColor",
          fontWeight: 700,
        },
        ...(wrapOnTouch && {
          "@media (hover: none), (pointer: coarse)": {
            "& pre, & code": {
              whiteSpace: "pre-wrap !important",
              overflowWrap: "anywhere",
              wordBreak: "break-word",
              overflowX: "hidden !important",
            },
          },
        }),
        ...(syntaxLanguage === "cowboy-shell" && {
          "& .token.dsl-expression": {
            display: "inline",
            boxDecorationBreak: "clone",
            WebkitBoxDecorationBreak: "clone",
            fontWeight: 540,
          },
          "& .token.dsl-regex-expression": {
            boxShadow: dark
              ? "inset 0 -1px rgba(111, 181, 255, 0.52)"
              : "inset 0 -1px rgba(9, 105, 218, 0.38)",
          },
          "& .token.dsl-sed-expression": {
            boxShadow: dark
              ? "inset 0 -1px rgba(225, 183, 96, 0.5)"
              : "inset 0 -1px rgba(154, 103, 0, 0.38)",
          },
          "& .token.shell-origin": {
            display: "inline-block",
            color: dark ? "#8fb8d8" : "#356b91",
            backgroundColor: dark ? "rgba(90, 146, 184, 0.14)" : "rgba(53, 107, 145, 0.09)",
            border: "1px solid",
            borderColor: dark ? "rgba(143, 184, 216, 0.24)" : "rgba(53, 107, 145, 0.18)",
            borderRadius: "0.34em",
            paddingInline: "0.32em",
            fontSize: "0.86em",
            fontWeight: 650,
            letterSpacing: "0.01em",
          },
          "& .token.shell-resource-path": {
            color: dark ? "#a7c8c2" : "#376f69",
            textDecoration: "underline dotted",
            textDecorationColor: dark ? "rgba(167, 200, 194, 0.32)" : "rgba(55, 111, 105, 0.25)",
            textUnderlineOffset: "0.16em",
          },
          "& .token.embedded-json-inline": {
            // A subtle edge marks the language boundary without turning a
            // short argument into a pill or stealing space from the command.
            boxShadow: dark
              ? "inset 2px 0 rgba(194, 137, 245, 0.45)"
              : "inset 2px 0 rgba(130, 80, 185, 0.32)",
            paddingInlineStart: "0.28em",
          },
        }),
      }}
    >
      {lightweight
        ? (
          <Collapsible
            maxHeight={280}
            forceOverflow
            toolbar={copyControl}
            collapsedChildren={
              <Box component="pre" data-code-renderer="lightweight-preview" sx={lightweightSx}>
                {lightweightPreview}
              </Box>
            }
          >
          <Box
            component="pre"
            data-code-renderer="lightweight"
            sx={lightweightSx}
          >
            {lightweightChunks.map((chunk, index) => (
              <Box
                component="span"
                key={index}
                sx={{
                  display: "block",
                  // The browser lays out only chunks near the sheet viewport.
                  // The intrinsic height keeps the parent fold measurable while
                  // thousands of off-screen lines remain out of the render path.
                  contentVisibility: "auto",
                  containIntrinsicSize: "auto 1920px",
                }}
              >
                {chunk}
              </Box>
            ))}
          </Box>
          </Collapsible>
        )
        : (
          <SyntaxHighlighter
            language={syntaxLanguage}
            style={codeTheme}
            // The library renderer recomputes the theme's selector list for
            // every token; this one caches each class list's style.
            renderer={cachedInlineRenderer}
            // overflowX on the inline customStyle (highest specificity) so it wins
            // over the prism theme's own pre style — the long-line scroll must not
            // depend on the emotion class losing/winning the cascade.
            customStyle={{
              margin: 0,
              padding: "12px 12px 18px",
              overflowX: wrapOnTouch ? "hidden" : "auto",
              maxWidth: "100%",
            }}
            wrapLongLines={wrapOnTouch}
            wrapLines={sourceAwareDiff}
            // RSH only supplies an actual row index to `lineProps` when line
            // numbers are enabled. Keep that indexing contract, but hide the
            // number gutter: the diff prefix itself is the useful marker here.
            showLineNumbers={sourceAwareDiff}
            lineNumberStyle={sourceAwareDiff ? { display: "none" } : undefined}
            lineProps={sourceAwareDiff
              ? (lineNumber: number): HTMLAttributes<HTMLElement> & { "data-diff-sign": string } => {
                const sign = diffSigns[lineNumber - 1] ?? " ";
                return {
                  "data-diff-sign": sign,
                  style: {
                    display: "block",
                    marginInline: -12,
                    paddingInline: 12,
                    background: sign === "+"
                      ? dark ? "rgba(46, 160, 67, 0.15)" : "rgba(46, 160, 67, 0.09)"
                      : sign === "-"
                      ? dark ? "rgba(248, 81, 73, 0.15)" : "rgba(248, 81, 73, 0.09)"
                      : "transparent",
                  },
                };
              }
              : undefined}
            PreTag="pre"
          >
            {highlightedCode}
          </SyntaxHighlighter>
        )}
      {!lightweight && copyControl}
    </Box>
  );
}

class MarkdownCodeBoundary extends Component<
  { children: ReactNode; code: string; dark: boolean },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: Error): void {
    console.warn("Markdown code highlighting fell back to source", error);
  }

  // Retry highlighting when the code changes instead of keying the boundary by
  // its content: a content key remounted the block (and its copy button) on
  // every streamed chunk, so the button flickered and a click never landed.
  override componentDidUpdate(previous: Readonly<{ code: string }>): void {
    if (this.state.failed && previous.code !== this.props.code) this.setState({ failed: false });
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <Box
        component="pre"
        data-markdown-code-fallback
        sx={{
          m: 0,
          p: "12px 12px 18px",
          maxWidth: "100%",
          overflowX: "auto",
          bgcolor: this.props.dark ? "#282c34" : "#fafafa",
          color: this.props.dark ? "#abb2bf" : "#383a42",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: "0.8em",
          lineHeight: 1.5,
          WebkitOverflowScrolling: "touch",
        }}
      >
        {this.props.code}
      </Box>
    );
  }
}

// Build a heading component renderer at a given em size + line-height. Kept at
// module scope so the `components` map below stays declarative; `mt`/`mb` are
// uniform so consecutive headings/paragraphs keep an even rhythm.
function headingText(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) return children.map(headingText).join("");
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return headingText(children.props.children);
  }
  return "";
}

function makeHeading(
  _fontSize: string,
  _lineHeight: number,
  Tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6",
): (props: { children?: ReactNode }) => React.JSX.Element {
  return function Heading({ children }): React.JSX.Element {
    const slug = headingSlug(headingText(children));
    return <Tag {...(slug === "" ? {} : { id: slug })}>{children}</Tag>;
  };
}

const MARKDOWN_HEADINGS = {
  h1: makeHeading("1.35em", 1.3, "h1"),
  h2: makeHeading("1.2em", 1.3, "h2"),
  h3: makeHeading("1.08em", 1.35, "h3"),
  h4: makeHeading("1em", 1.4, "h4"),
  h5: makeHeading("0.92em", 1.4, "h5"),
  h6: makeHeading("0.85em", 1.4, "h6"),
} as const;
const MarkdownP = ({ children }: { children?: ReactNode }): React.JSX.Element => <div data-md-p="true">{children}</div>;
const MarkdownUl = ({ children }: { children?: ReactNode }): React.JSX.Element => <ul data-md-list="true">{children}</ul>;
const MarkdownOl = ({ children }: { children?: ReactNode }): React.JSX.Element => <ol data-md-list="true">{children}</ol>;
const MarkdownBlockquote = ({ children }: { children?: ReactNode }): React.JSX.Element => <blockquote data-md-quote="true">{children}</blockquote>;

const MARKDOWN_BASE_SX = {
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

const MARKDOWN_SURFACE_SX = (theme: Theme) => {
  const dark = theme.palette.mode === "dark";
  const accent = theme.palette.primary.main;
  const accentSoft = dark ? theme.palette.primary.light : theme.palette.primary.dark;
  return {
    ...MARKDOWN_BASE_SX,
    "& ul[data-md-list='true'] > li::marker": {
      color: alpha(accent, dark ? 0.72 : 0.65),
    },
    "& [data-md-inline-code='true']": {
      ...MARKDOWN_BASE_SX["& [data-md-inline-code='true']"],
      bgcolor: dark
        ? `color-mix(in srgb, ${accent} 13%, rgba(255, 255, 255, 0.04))`
        : alpha(accent, 0.07),
      border: `1px solid ${alpha(dark ? theme.palette.primary.light : accent, dark ? 0.16 : 0.14)}`,
      color: `color-mix(in srgb, ${theme.palette.text.primary} ${dark ? 82 : 76}%, ${accentSoft})`,
    },
  };
};

const MARKDOWN_INVERT_SX = {
  ...MARKDOWN_BASE_SX,
  "& [data-md-inline-code='true']": {
    ...MARKDOWN_BASE_SX["& [data-md-inline-code='true']"],
    bgcolor: "rgba(255, 255, 255, 0.18)",
    border: "1px solid rgba(255, 255, 255, 0.22)",
  },
  "& [data-md-quote='true']": { ...MARKDOWN_BASE_SX["& [data-md-quote='true']"], borderColor: "rgba(255,255,255,0.4)", color: "rgba(255,255,255,0.85)" },
} as const;

/// Render markdown text. Memoized on `text` so streamed updates don't
/// re-parse from scratch on every chunk (React reconciliation already helps,
/// but the markdown AST is the expensive bit).
///
/// Default export so `React.lazy(() => import('./MarkdownImpl'))` works.
/// Don't import this directly — go through `./Markdown` which provides a
/// Suspense fallback so the heavy syntax-highlighter chunk loads on demand.
const MarkdownImpl = memo(function MarkdownImpl({
  text,
  invert = false,
  centerCopy = false,
  touchWrap = false,
  streaming = false,
  frontmatter = false,
  onLinkClick,
}: {
  /** Raw markdown source. */
  text: string;
  /** The text is still being produced; its unclosed code fence is not final. */
  streaming?: boolean;
  /** When true, render on a primary-colored bubble (the user's own
   *  messages). Switches code-block theme to light-on-dark inverse. */
  invert?: boolean;
  centerCopy?: boolean;
  touchWrap?: boolean;
  /** Parse leading YAML front matter (Markdown files only). Chat prose keeps
   *  it off: a reply shaped `---\n\ntext\n\n---` would otherwise vanish. */
  frontmatter?: boolean;
  /** Claim a link before it is opened as a web address. Return true when the
   *  host navigated instead; the anchor's default and the external opener are
   *  both suppressed. Omit for ordinary prose (the transcript). */
  onLinkClick?: (href: string, event: React.MouseEvent) => boolean;
}): React.JSX.Element {
  const theme = useTheme();
  const dark = theme.palette.mode === "dark" || invert;
  const codeTheme = dark ? oneDark : oneLight;
  const renderedText = useMemo(() => normalizeMarkdownMath(text), [text]);
  const surface = useContext(SurfaceContext);
  const coarse = surface
    ? surface.kind !== "desktop"
    : typeof globalThis.matchMedia === "function" &&
      globalThis.matchMedia("(hover:none), (pointer:coarse)").matches;
  const fitTables = touchWrap && coarse;
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!fitTables || !root) return undefined;
    return bindMarkdownTableFit(root);
  }, [fitTables, renderedText]);

  // Images render as capped thumbnails in the bubble; tapping opens the shared
  // fullscreen lightbox. Gallery = this message's images (per-message scope), so
  // swipe/←→ pages within the one message.
  // An image that fails to load leaves the gallery, so paging never lands on
  // a broken frame.
  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(() => new Set());
  const galleryImages = useMemo(
    () => parseImages(text).filter((image) => !failedImages.has(image.src)),
    [text, failedImages],
  );
  const [lbIndex, setLbIndex] = useState<number | null>(null);
  // Renderer components are element types. A fresh function per render makes
  // ReactMarkdown remount every paragraph, heading, and link, which detaches
  // the node an in-flight touch started on. Read per-render inputs through
  // refs so a host re-render never changes those identities.
  const galleryImagesRef = useRef(galleryImages);
  galleryImagesRef.current = galleryImages;
  const openImage = useCallback((url: string): void => {
    const i = galleryImagesRef.current.findIndex((g) => g.src === url);
    setLbIndex(i >= 0 ? i : 0);
  }, []);
  const markImageFailed = useCallback((url: string): void => {
    setFailedImages((previous) => previous.has(url) ? previous : new Set(previous).add(url));
  }, []);
  const onLinkClickRef = useRef(onLinkClick);
  onLinkClickRef.current = onLinkClick;
  const nativeLinkMenu = useContext(SurfaceContext)?.kind === "desktop" && hasNativeExternalOpener();
  const [linkMenu, setLinkMenu] = useState<{ url: string; top: number; left: number } | null>(null);
  const renderedTextRef = useRef(renderedText);
  renderedTextRef.current = renderedText;
  const streamingRef = useRef(streaming);
  streamingRef.current = streaming;

  const components = useMemo((): Components => ({
    img({ src, alt }) {
      const url = typeof src === "string" ? src : "";
      // Composer placement tokens are not HTTP resources. Rendering them as
      // `<img src="cowboy-att:…">` is the blank rounded box in a user bubble.
      if (!url || url.startsWith("cowboy-att:")) return null;
      return (
        <MarkdownImage
          src={url}
          alt={alt ?? ""}
          onOpen={openImage}
          onFail={markImageFailed}
        />
      );
    },
    // Inline `code` uses a subtle tint; fenced blocks get Prism. A fence with
    // NO language tag carries no `language-*` class, so the className test alone
    // misclassified it as inline — it then rendered as a tinted span inside
    // ReactMarkdown's default `<pre>` (no overflow handling → clipped by the
    // transcript's `overflow-x: hidden`). Treat any multi-line content as a
    // block too, so an un-tagged fence still gets the scrollable highlighter.
    code({ className, children, node, ...rest }) {
      const text = String(children).replace(/\n$/, "");
      const inline = !className?.startsWith("language-") && !text.includes("\n");
      if (inline) {
        return <code data-md-inline-code="true" {...rest}>{children}</code>;
      }
      const lang = className?.replace("language-", "") ?? "";
      // A fence still being streamed is not final, so it cannot be copied yet.
      const start = node?.position?.start.offset;
      const end = node?.position?.end.offset;
      const pending = streamingRef.current && start !== undefined && end !== undefined &&
        fencedCodeIsOpen(renderedTextRef.current.slice(start, end));
      const block = (
        <MarkdownCodeBoundary code={text} dark={dark}>
          <CodeBlock
            code={text}
            lang={lang}
            codeTheme={codeTheme}
            dark={dark}
            centerCopy={centerCopy}
            touchWrap={touchWrap}
            pending={pending}
          />
        </MarkdownCodeBoundary>
      );
      // A rich fence (diagram, widget) owns the block for its whole life, so the
      // streamed source, the drawing and a failed render replace one another.
      return richFence(lang, text, pending, block);
    },
    // ReactMarkdown wraps a fenced block in `<pre><code>`. The `code` override
    // above already renders its own scrollable container (the highlighter's
    // pre), so collapse the outer default `<pre>` to a passthrough — otherwise
    // it's a second, un-styled pre that expands to the code's width and gets
    // clipped by the transcript's `overflow-x: hidden` instead of scrolling.
    pre({ children }) {
      return <>{children}</>;
    },
    a({ children, href }) {
      return (
        <Link
          href={href ?? "#"}
          target="_blank"
          rel="noopener noreferrer"
          onContextMenu={(event): void => {
            const url = href ? safeExternalUrl(href) : null;
            if (!nativeLinkMenu || !url) return;
            event.preventDefault();
            event.stopPropagation();
            setLinkMenu({ url, top: event.clientY, left: event.clientX });
          }}
          onClick={(event): void => {
            // A host may CLAIM a link before it is treated as a web address:
            // inside the code reviewer a relative href is another file in the
            // workspace, not a page on this origin. Claiming is the host's call
            // because only it knows which document this markdown came from.
            if (href && onLinkClickRef.current?.(href, event) === true) {
              event.preventDefault();
              return;
            }
            // Browser/PWA navigation remains a real anchor. WKWebView cannot
            // reliably create a `_blank` window, so native shells alone route
            // the same user gesture through Tauri's operating-system opener.
            if (!href || !shouldRouteExternalClick(event)) return;
            event.preventDefault();
            openExternalUrl(href);
          }}
          // On an inverted (user) bubble the text is white on the primary fill, so
          // the default theme link colour is near-invisible — a link (e.g. a bare
          // `git@github.com` that remark-gfm auto-linked) then reads as "lost". Make
          // links inherit the bubble's text colour there; the underline still marks
          // them as links.
          sx={invert
            ? { color: "inherit", textDecorationColor: "inherit" }
            : undefined}
        >
          {children}
        </Link>
      );
    },
    // Stable component references are required here. See MarkdownTable above:
    // replacing these functions while a response streams resets iOS horizontal
    // scroll even when the already-rendered table itself did not change.
    table: MarkdownTable,
    th: MarkdownTableHead,
    td: MarkdownTableCell,
    ...MARKDOWN_HEADINGS,
    p: MarkdownP,
    ul: MarkdownUl,
    ol: MarkdownOl,
    blockquote: MarkdownBlockquote,
  }), [centerCopy, codeTheme, dark, invert, touchWrap, nativeLinkMenu]);

  return (
    <>
      <Box
        ref={rootRef}
        sx={fitTables
          ? (t) => ({ ...(fitTables && markdownTableFitSx), ...(invert ? MARKDOWN_INVERT_SX : MARKDOWN_SURFACE_SX(t)) })
          : (invert ? MARKDOWN_INVERT_SX : MARKDOWN_SURFACE_SX)}
      >
        <ReactMarkdown
          remarkPlugins={markdownRemarkPlugins(frontmatter)}
          rehypePlugins={[rehypeKatex]}
          components={components}
        >
          {renderedText}
        </ReactMarkdown>
      </Box>
      {linkMenu !== null && (
        <Menu
          open
          onClose={() => setLinkMenu(null)}
          anchorReference="anchorPosition"
          anchorPosition={{ top: linkMenu.top, left: linkMenu.left }}
        >
          <MenuItem onClick={() => {
            openExternalUrl(linkMenu.url);
            setLinkMenu(null);
          }}>Open in browser</MenuItem>
          <MenuItem onClick={() => {
            void copyText(linkMenu.url);
            setLinkMenu(null);
          }}>Copy link</MenuItem>
        </Menu>
      )}
      {lbIndex !== null && (
        <ImageLightbox
          images={galleryImages}
          index={lbIndex}
          onIndex={setLbIndex}
          onClose={() => setLbIndex(null)}
          plate={false}
        />
      )}
    </>
  );
});

export default MarkdownImpl;
