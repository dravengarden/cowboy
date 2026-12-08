import { Box, InputBase } from "@mui/material";
import SearchOutlined from "@mui/icons-material/SearchOutlined";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { UI_ICON, UI_RADIUS, UI_TYPE, uiSize, useUiTokens } from "../../ui";
import { cssTint } from "../../ui/themes/variables";
import { shortcutKey } from "../commands/imeShortcut";
import type { TranscriptVimOverlaySource } from "./transcriptVimSelectStore";

function FindInMessage({
  initial,
  source,
}: {
  initial: string;
  source: TranscriptVimOverlaySource;
}) {
  const [query, setQuery] = useState(initial);
  const [missing, setMissing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const tokens = useUiTokens();
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);
  return (
    <Box
      data-transcript-vim-search=""
      data-desktop-vim="off"
      role="search"
      aria-label="Search this message"
      sx={{
        position: "absolute",
        top: uiSize(6),
        right: uiSize(8),
        maxWidth: `calc(100% - ${uiSize(16)})`,
        zIndex: 4,
        display: "flex",
        alignItems: "center",
        gap: uiSize(6),
        px: uiSize(8),
        border: `1px solid ${tokens.border.focus}`,
        borderRadius: `${UI_RADIUS.inset}px`,
        bgcolor: tokens.surface.panel,
        color: tokens.text.primary,
        boxShadow: tokens.shadow.overlay,
      }}
    >
      <SearchOutlined aria-hidden sx={{ fontSize: UI_ICON.sm, color: tokens.text.secondary }} />
      <InputBase
        inputRef={input}
        placeholder="Find in message"
        value={query}
        inputProps={{ "aria-label": "Find in message", "aria-invalid": missing }}
        onChange={(event) => {
          setQuery(event.target.value);
          setMissing(false);
        }}
        onKeyDown={(event) => {
          const key = shortcutKey(event.nativeEvent);
          if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
          if (key !== "Escape" && key !== "Enter") return;
          // The native fullscreen guard may already have prevented Escape.
          event.preventDefault();
          event.stopPropagation();
          if (key === "Escape") source.cancelSearch();
          else setMissing(!source.commitSearch(query));
        }}
        sx={{ width: "22ch", maxWidth: "100%", fontSize: UI_TYPE.sm }}
      />
      <Box
        component="span"
        role="status"
        sx={{
          flexShrink: 0,
          fontSize: UI_TYPE.xs,
          color: missing ? tokens.status.error.fg : tokens.text.muted,
        }}
      >
        {missing ? "No match" : "Enter · Esc"}
      </Box>
    </Box>
  );
}

/** Mounted only for a live selection session. The DOM Range's rectangle
 * covers the rendered grapheme; its duplicate glyph is paint-only. Visual
 * mode leaves the original text visible under the native selection. */
export function TranscriptVimCaretOverlay({ source }: { source: TranscriptVimOverlaySource }) {
  const { caret, mode, search } = useSyncExternalStore(
    source.subscribe,
    source.snapshot,
    source.snapshot,
  );
  const tokens = useUiTokens();
  const visual = mode !== "caret";
  return (
    <>
      {caret && (
        <Box
          aria-hidden
          data-transcript-vim-caret={mode}
          style={{
            left: caret.left,
            top: caret.top,
            width: caret.width,
            height: caret.height,
            lineHeight: `${caret.height}px`,
            fontFamily: caret.fontFamily,
            fontSize: caret.fontSize,
            fontWeight: caret.fontWeight,
            fontStyle: caret.fontStyle,
            letterSpacing: caret.letterSpacing,
            clipPath: caret.clipPath,
          }}
          sx={{
            position: "absolute",
            zIndex: 3,
            pointerEvents: "none",
            userSelect: "none",
            overflow: "hidden",
            whiteSpace: "pre",
            bgcolor: visual ? cssTint(tokens.accent.solid, 0.38) : tokens.accent.solid,
            color: tokens.accent.onSolid,
            // Human bubbles can themselves be solid accent. Keep the same
            // caret fill/glyph tokens but add a contrasting inner edge there.
            boxShadow: caret.onSolid
              ? `inset 0 0 0 1px ${tokens.accent.onSolid}`
              : visual
                ? `inset 0 0 0 1px ${tokens.accent.solid}`
                : undefined,
            "@media (forced-colors: active)": {
              bgcolor: "Highlight",
              color: "HighlightText",
              outline: "1px solid Highlight",
              forcedColorAdjust: "none",
            },
          }}
        >
          {!visual && caret.glyph}
        </Box>
      )}
      {search !== null && <FindInMessage initial={search} source={source} />}
    </>
  );
}
