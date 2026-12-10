import { type CSSProperties, Fragment, memo } from "react";
import { CSS_TOKENS as colors } from "../ui/themes/variables";
import { UI_FONT_FAMILY, UI_WEIGHT } from "../ui/tokens/designTokens";
import { getCachedShellPreview, type ShellPreviewTokenKind } from "./shellPreview";

// Static token references keep the cached, synchronous renderer cheap.
const TOKEN_STYLES: Readonly<Record<ShellPreviewTokenKind, CSSProperties>> = Object.freeze({
  command: { color: colors.syntax.function, fontWeight: UI_WEIGHT.strong },
  keyword: { color: colors.syntax.keyword, fontWeight: UI_WEIGHT.medium },
  path: { color: colors.syntax.link },
  string: { color: colors.syntax.string },
  flag: { color: colors.syntax.attribute },
  variable: { color: colors.syntax.variable },
  operator: { color: colors.syntax.operator, fontWeight: UI_WEIGHT.strong },
  comment: { color: colors.syntax.comment, fontStyle: "italic" },
  heredoc: { color: colors.syntax.punctuation },
  newline: { color: colors.editor.whitespace },
  plain: {},
});

const CONTAINER_STYLE_CACHE = new Map<string, CSSProperties>();

function containerStyleFor(
  maxLines: number,
  fontSize: string | undefined,
  lineHeight: number,
): CSSProperties {
  const key = `${maxLines}:${fontSize ?? ""}:${lineHeight}`;
  let cached = CONTAINER_STYLE_CACHE.get(key);
  if (!cached) {
    cached = Object.freeze({
      display: "-webkit-box",
      WebkitBoxOrient: "vertical",
      WebkitLineClamp: maxLines,
      overflow: "hidden",
      fontFamily: UI_FONT_FAMILY.mono,
      fontSize: fontSize ?? "inherit",
      lineHeight,
      overflowWrap: "anywhere",
      wordBreak: "normal",
    });
    CONTAINER_STYLE_CACHE.set(key, cached);
  }
  return cached;
}

/** Split a path or regex alternation after `/` or `|` with `<wbr />` so long
 *  paths and search patterns wrap at clean boundaries without injecting
 *  zero-width characters into textContent/copy. */
export function renderBreakablePath(text: string): React.ReactNode {
  if (!text.includes("/") && !text.includes("|")) return text;
  const parts = text.split(/(?<=[/|])(?=[^/|\s])/u);
  if (parts.length <= 1) return text;
  return parts.map((part, index) => (
    <Fragment key={index}>
      {part}
      {index < parts.length - 1 ? <wbr /> : null}
    </Fragment>
  ));
}

export interface ShellCommandPreviewProps {
  command: string;
  maxLines: number;
  fontSize?: string;
  lineHeight?: number;
}

/** Compact, syntax-highlighted raw command preview for collapsed tool rows
 *  and history items. Renders synchronously with zero layout shift. */
export const ShellCommandPreview = memo(function ShellCommandPreview({
  command,
  maxLines,
  fontSize,
  lineHeight = 1.43,
}: ShellCommandPreviewProps): React.JSX.Element {
  const palette = TOKEN_STYLES;
  const preview = getCachedShellPreview(command);

  return (
    <div
      data-shell-preview="true"
      data-shell-preview-lines={String(maxLines)}
      style={containerStyleFor(maxLines, fontSize, lineHeight)}
    >
      {preview.tokens.map((token, index) => {
        if (token.kind === "plain") {
          return <Fragment key={index}>{token.text}</Fragment>;
        }
        if (token.kind === "newline") {
          return (
            <span key={index} data-shell-token="newline" style={palette.newline}>
              {"\u00a0↵ "}
            </span>
          );
        }
        const content =
          token.kind === "path" || token.kind === "command"
            ? renderBreakablePath(token.text)
            : token.text;
        return (
          <span key={index} data-shell-token={token.kind} style={palette[token.kind]}>
            {content}
          </span>
        );
      })}
      {preview.truncated ? (
        <span data-shell-token="newline" style={palette.newline}>
          …
        </span>
      ) : null}
    </div>
  );
});
