import { type CSSProperties, Fragment, memo } from "react";
import { useTheme } from "@mui/material";
import { getCachedShellPreview, type ShellPreviewTokenKind } from "./shellPreview";

// Restrained semantic palette tuned for Cowboy's light (#ffffff) and dark
// (#1d1d21) tool cards, maintaining >=4.5:1 contrast even across the card's
// subtle status-tinted background washes while staying quiet in dense lists.
const LIGHT_TOKEN_STYLES: Readonly<Record<ShellPreviewTokenKind, CSSProperties>> = Object.freeze({
  command: { color: "#1b5299", fontWeight: 600 },
  keyword: { color: "#7a3b96", fontWeight: 550 },
  path: { color: "#28645e" },
  string: { color: "#2f6f3c" },
  flag: { color: "#8a5318" },
  variable: { color: "#9e4430" },
  operator: { color: "#5e5e6a", fontWeight: 600 },
  comment: { color: "#5e5e6a", fontStyle: "italic" },
  heredoc: { color: "#494954" },
  newline: { color: "rgba(32, 32, 39, 0.42)", fontSize: "0.86em" },
  plain: {},
});

const DARK_TOKEN_STYLES: Readonly<Record<ShellPreviewTokenKind, CSSProperties>> = Object.freeze({
  command: { color: "#7ab8f5", fontWeight: 600 },
  keyword: { color: "#c792ea", fontWeight: 550 },
  path: { color: "#89c9be" },
  string: { color: "#8cc98f" },
  flag: { color: "#dfb078" },
  variable: { color: "#e4917e" },
  operator: { color: "#a6a6b4", fontWeight: 600 },
  comment: { color: "#a4a4b2", fontStyle: "italic" },
  heredoc: { color: "#c4c4d0" },
  newline: { color: "rgba(245, 245, 248, 0.40)", fontSize: "0.86em" },
  plain: {},
});

const CONTAINER_STYLE_CACHE = new Map<string, CSSProperties>();

function containerStyleFor(maxLines: number, fontSize?: string): CSSProperties {
  const key = `${maxLines}:${fontSize ?? ""}`;
  let cached = CONTAINER_STYLE_CACHE.get(key);
  if (!cached) {
    cached = Object.freeze({
      display: "-webkit-box",
      WebkitBoxOrient: "vertical",
      WebkitLineClamp: maxLines,
      overflow: "hidden",
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: fontSize ?? "inherit",
      lineHeight: 1.43,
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
}

/** Compact, syntax-highlighted raw command preview for collapsed tool rows
 *  and history items. Renders synchronously with zero layout shift. */
export const ShellCommandPreview = memo(function ShellCommandPreview({
  command,
  maxLines,
  fontSize,
}: ShellCommandPreviewProps): React.JSX.Element {
  const dark = useTheme().palette.mode === "dark";
  const palette = dark ? DARK_TOKEN_STYLES : LIGHT_TOKEN_STYLES;
  const preview = getCachedShellPreview(command);

  return (
    <div
      data-shell-preview="true"
      data-shell-preview-lines={String(maxLines)}
      style={containerStyleFor(maxLines, fontSize)}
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
