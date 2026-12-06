import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import { CheckRounded, SearchRounded } from "@mui/icons-material";
import {
  ChromeAction,
  FocusFrame,
  Keycap,
  KeyScope,
  ModalLayer,
  Overlay,
  StatusGlyph,
  Text,
  THEMES,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  UI_TYPE,
  previewTheme,
  resolvedTheme,
  searchFuzzy,
  setThemeForAppearance,
  setThemeMode,
  uiSize,
  useThemeSettings,
  useUiTokens,
  type FuzzySearchItem,
  type OverlayShortcutHint,
  type SyntaxKey,
  type ThemeAppearance,
  type ThemeDefinition,
  type ThemeMode,
  KeyClaim,
} from "@cowboy/web/ui";
import { desktopKeyIntent } from "@cowboy/web/desktop/commands/keyIntent";
import { isMac } from "@cowboy/web/platform";
import { isBrowserChord } from "./desktopKeyOwnership";
import { useHostAppearance } from "./CockpitThemeStage";

/**
 * Theme picker (requirements L60, docs/design/color-system.md §7).
 *
 * One list grouped Dark / Light (the appearance in use first). The cursor
 * previews live on the whole app through `previewTheme`, so the specimen on
 * the right simply paints with the live semantic tokens. `Enter` keeps the
 * row for its appearance's slot; `Esc` restores the theme and the Mode the
 * picker opened with.
 *
 * Normal mode (list owns keys):
 *   j / k, ↓ / ↑, ⌃N / ⌃P  move          gg / G   first / last
 *   Tab / ⇧Tab              other group    m        cycle Mode System → Dark → Light
 *   / (or any other letter) filter         Enter    keep
 *   Esc                     restore and close
 * Filter mode (the field owns keys):
 *   ↓ / ↑, ⌃N / ⌃P move · Tab group · Enter keep · Esc back to the list
 *   (Backspace on an empty filter also returns to the list).
 * Names that start with j, k, g or m are filtered with `/` first.
 */
export interface DesktopThemePickerProps {
  open: boolean;
  /** Group the cursor starts in; defaults to the appearance in use. */
  initialSlot?: "dark" | "light" | undefined;
  onClose: () => void;
}

const G_TIMEOUT_MS = 1000;

const MODES: readonly { id: ThemeMode; label: string }[] = [
  { id: "system", label: "System" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];


function lineage(def: ThemeDefinition): string {
  return def.source ? `${def.source.name} · ${def.source.license}` : "Cowboy original";
}

const SEARCH_ITEMS: readonly FuzzySearchItem<ThemeDefinition>[] = THEMES.map((def) => ({
  id: def.id,
  scope: def.appearance,
  title: def.name,
  fields: [
    { name: "family", label: "Family", text: def.family, weight: 1.2 },
    { name: "lineage", label: "Lineage", text: lineage(def), weight: 0.9 },
    { name: "keywords", label: "Keywords", text: `${def.appearance} theme`, weight: 0.6 },
  ],
  payload: def,
}));

interface Row {
  readonly def: ThemeDefinition;
  readonly hits: readonly number[];
}

interface Group {
  readonly appearance: ThemeAppearance;
  readonly rows: readonly Row[];
}

// ---------------------------------------------------------------------------
// Row parts
// ---------------------------------------------------------------------------

/** Swatch strip from the row's own resolved tokens (never literals). */
function SwatchStrip({ def }: { def: ThemeDefinition }): React.JSX.Element {
  const tokens = useUiTokens();
  const t = resolvedTheme(def).nested;
  const colours = [
    t.surface.canvas,
    t.surface.panel,
    t.text.primary,
    t.accent.solid,
    t.status.success.solid,
    t.status.warning.solid,
    t.status.error.solid,
    t.syntax.keyword,
    t.syntax.string,
    t.syntax.function,
  ];
  return (
    <Box
      component="span"
      aria-hidden
      data-theme-swatch={def.id}
      sx={{
        display: "inline-flex",
        flexShrink: 0,
        borderRadius: `${String(UI_RADIUS.tail)}px`,
        overflow: "hidden",
        border: `1px solid ${tokens.border.strong}`,
      }}
    >
      {colours.map((colour, i) => (
        <Box
          key={i}
          component="span"
          sx={{ width: uiSize(i < 3 ? 11 : 8), height: uiSize(16), bgcolor: colour }}
        />
      ))}
    </Box>
  );
}

function Highlighted({ text, hits }: { text: string; hits: readonly number[] }): React.JSX.Element {
  const tokens = useUiTokens();
  if (hits.length === 0) return <>{text}</>;
  const hit = new Set(hits);
  return (
    <>
      {[...text].map((ch, i) =>
        hit.has(i) ? (
          <Box
            key={i}
            component="span"
            sx={{ color: tokens.accent.fg, fontWeight: 700 }}
          >
            {ch}
          </Box>
        ) : (
          <React.Fragment key={i}>{ch}</React.Fragment>
        ),
      )}
    </>
  );
}

function ThemeRow({
  row,
  cursor,
  inSlot,
  onPick,
  onHover,
  rowRef,
}: {
  row: Row;
  cursor: boolean;
  inSlot: boolean;
  onPick: () => void;
  onHover: () => void;
  rowRef: (el: HTMLElement | null) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  // L13: in-slot = accent tint, cursor = neutral raised fill, both = deeper tint.
  const bg = cursor && inSlot
    ? tokens.element.selectedHover
    : inSlot
      ? tokens.element.selected
      : cursor
        ? tokens.element.active
        : "transparent";
  return (
    <ButtonBase
      ref={rowRef}
      role="option"
      aria-selected={cursor}
      data-desktop-item=""
      data-theme-row={row.def.id}
      data-theme-cursor={cursor ? "true" : undefined}
      onClick={onPick}
      onMouseMove={onHover}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(10),
        width: "100%",
        minHeight: uiSize(30),
        px: uiSize(10),
        py: uiSize(5),
        // Full selectable row: the control radius (FOCUS.md row geometry).
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: bg,
        textAlign: "left",
        transition: `background-color ${UI_MOTION.instant}`,
      }}
    >
      <SwatchStrip def={row.def} />
      {/* Space first: lineage sits beside the name and folds under it when short. */}
      <Box
        sx={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "baseline",
          columnGap: uiSize(8),
          minWidth: 0,
          flex: 1,
        }}
      >
        <Text role="body" weight={cursor ? 600 : 500} sx={{ whiteSpace: "nowrap", flexShrink: 0 }}>
          <Highlighted text={row.def.name} hits={row.hits} />
        </Text>
        <Text role="caption" tone="muted" truncate sx={{ flex: `1 1 ${uiSize(96)}`, minWidth: 0, maxWidth: "100%" }}>
          {lineage(row.def)}
        </Text>
      </Box>
      {inSlot ? (
        <Box
          component="span"
          title={`Current ${row.def.appearance} theme`}
          sx={{ display: "inline-flex", color: tokens.accent.fg, flexShrink: 0 }}
        >
          <CheckRounded sx={{ fontSize: uiSize(14) }} />
        </Box>
      ) : null}
      {cursor ? (
        <KeyScope focused>
          <Keycap keys="↵" size="xs" />
        </KeyScope>
      ) : null}
    </ButtonBase>
  );
}

function ModeSwitch({
  mode,
  onMode,
}: {
  mode: ThemeMode;
  onMode: (mode: ThemeMode) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(8), flexShrink: 0 }}>
      <Text role="caption" tone="secondary" weight={600}>
        Mode
      </Text>
      <Box
        role="radiogroup"
        aria-label="Theme mode"
        sx={{
          display: "inline-flex",
          p: uiSize(2),
          gap: uiSize(2),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          border: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.panel,
        }}
      >
        {MODES.map((item) => {
          const active = item.id === mode;
          return (
            <ButtonBase
              key={item.id}
              role="radio"
              aria-checked={active}
              onClick={() => onMode(item.id)}
              sx={{
                height: uiSize(20),
                px: uiSize(9),
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                fontFamily: UI_FONT_FAMILY.ui,
                fontSize: UI_TYPE.md,
                fontWeight: active ? 600 : 500,
                color: active ? tokens.accent.fg : tokens.text.secondary,
                bgcolor: active ? tokens.accent.bg : "transparent",
                boxShadow: active ? `inset 0 0 0 1px ${tokens.accent.border}` : "none",
              }}
            >
              {item.label}
            </ButtonBase>
          );
        })}
      </Box>
      <Keycap keys="M" size="xs" />
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Specimen — paints with the live tokens, i.e. the previewed theme
// ---------------------------------------------------------------------------

type Span = readonly [string, SyntaxKey | null];

const CODE: readonly (readonly Span[])[] = [
  [["// Resolve the theme for one appearance slot", "comment"]],
  [
    ["export ", "keyword"],
    ["function ", "keyword"],
    ["pickTheme", "function"],
    ["(", "punctuation"],
    ["slot", "variable"],
    [": ", "punctuation"],
    ["Appearance", "type"],
    [") {", "punctuation"],
  ],
  [
    ["  const ", "keyword"],
    ["id", "variable"],
    [" = ", "operator"],
    ["settings", "variable"],
    [".", "punctuation"],
    ["darkThemeId", "property"],
    [" ?? ", "operator"],
    ['"draven-garden"', "string"],
    [";", "punctuation"],
  ],
  [
    ["  if ", "keyword"],
    ["(", "punctuation"],
    ["!", "operator"],
    ["/^[a-z-]+$/", "regexp"],
    [".", "punctuation"],
    ["test", "function"],
    ["(", "punctuation"],
    ["id", "variable"],
    [")) ", "punctuation"],
    ["return ", "keyword"],
    ["null", "constant"],
    [";", "punctuation"],
  ],
  [
    ["  return ", "keyword"],
    ["contrast", "function"],
    ["(", "punctuation"],
    ["id", "variable"],
    [", ", "punctuation"],
    ["4.5", "number"],
    [', "', "string"],
    ["\\n", "escape"],
    ['");', "string"],
  ],
  [["}", "punctuation"]],
];

function SpecimenBlock({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(6), minWidth: 0 }}>
      <Text role="overline" tone="muted">
        {label}
      </Text>
      {children}
    </Box>
  );
}

function CodeSpecimen(): React.JSX.Element {
  const tokens = useUiTokens();
  const activeLine = 2;
  return (
    <Box
      sx={{
        bgcolor: tokens.editor.background,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${String(UI_RADIUS.control)}px`,
        py: uiSize(6),
        overflowX: "auto",
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.md,
        lineHeight: 1.6,
      }}
    >
      {CODE.map((line, n) => (
        <Box
          key={n}
          sx={{
            display: "flex",
            whiteSpace: "pre",
            bgcolor: n === activeLine ? tokens.editor.lineHighlight : "transparent",
          }}
        >
          <Box
            component="span"
            sx={{
              width: uiSize(34),
              flexShrink: 0,
              pr: uiSize(10),
              textAlign: "right",
              bgcolor: tokens.editor.gutter,
              color: n === activeLine ? tokens.editor.lineNumberActive : tokens.editor.lineNumber,
            }}
          >
            {n + 1}
          </Box>
          <Box component="span" sx={{ pl: uiSize(8), pr: uiSize(12) }}>
            {line.map(([text, key], i) => {
              const colour = key ? tokens.syntax[key] : tokens.text.primary;
              // Line 3: a selection on `settings`, a find match on `id`, the caret.
              if (n === activeLine && text === "settings") {
                return (
                  <Box key={i} component="span" sx={{ color: colour, bgcolor: tokens.editor.selection }}>
                    {text}
                  </Box>
                );
              }
              if (n === activeLine && text === "id") {
                return (
                  <Box
                    key={i}
                    component="span"
                    sx={{ color: colour, bgcolor: tokens.editor.findMatchActive }}
                  >
                    {text}
                  </Box>
                );
              }
              if (n !== activeLine && text === "id") {
                return (
                  <Box key={i} component="span" sx={{ color: colour, bgcolor: tokens.editor.findMatch }}>
                    {text}
                  </Box>
                );
              }
              return (
                <Box key={i} component="span" sx={{ color: colour }}>
                  {text}
                  {n === activeLine && text === ";" ? (
                    <Box
                      component="span"
                      aria-hidden
                      sx={{
                        display: "inline-block",
                        width: "2px",
                        height: "1.1em",
                        verticalAlign: "text-bottom",
                        bgcolor: tokens.editor.cursor,
                      }}
                    />
                  ) : null}
                </Box>
              );
            })}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

type DiffKind = "context" | "added" | "removed" | "hunk";
const DIFF: readonly { kind: DiffKind; old?: number; new?: number; parts: readonly [string, boolean][] }[] = [
  { kind: "hunk", parts: [["@@ -12,4 +12,5 @@ function applyTheme", false]] },
  { kind: "context", old: 12, new: 12, parts: [["  const mode = settings.mode;", false]] },
  {
    kind: "removed",
    old: 13,
    parts: [["  const theme = ", false], ["accentThemes[mode]", true], [";", false]],
  },
  {
    kind: "added",
    new: 13,
    parts: [["  const theme = ", false], ["themeForAppearance(mode, slot)", true], [";", false]],
  },
  { kind: "added", new: 14, parts: [["  previewTheme(null);", false]] },
  { kind: "context", old: 14, new: 15, parts: [["  return theme;", false]] },
];

function DiffSpecimen(): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        bgcolor: tokens.editor.background,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${String(UI_RADIUS.control)}px`,
        overflowX: "auto",
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.md,
        lineHeight: 1.6,
      }}
    >
      {DIFF.map((line, n) => {
        const side = line.kind === "added" || line.kind === "removed" ? tokens.diff[line.kind] : null;
        const hunk = line.kind === "hunk";
        return (
          <Box
            key={n}
            sx={{
              display: "flex",
              whiteSpace: "pre",
              bgcolor: side ? side.bg : hunk ? tokens.diff.modified.bg : "transparent",
              color: side ? side.fg : hunk ? tokens.diff.modified.fg : tokens.text.primary,
            }}
          >
            {[line.old, line.new].map((num, i) => (
              <Box
                key={i}
                component="span"
                sx={{
                  width: uiSize(28),
                  flexShrink: 0,
                  pr: uiSize(6),
                  textAlign: "right",
                  color: tokens.editor.lineNumber,
                  // The gutter token marks the change as a tint of the number
                  // cell (no edge stripe, L9/L43); the +/− sign carries it too.
                  bgcolor: side
                    ? `color-mix(in oklch, ${side.gutter} 32%, ${tokens.editor.gutter})`
                    : tokens.editor.gutter,
                }}
              >
                {num ?? ""}
              </Box>
            ))}
            <Box
              component="span"
              sx={{ width: uiSize(16), textAlign: "center", flexShrink: 0, color: side ? side.gutter : undefined }}
            >
              {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : ""}
            </Box>
            <Box component="span" sx={{ pr: uiSize(12) }}>
              {line.parts.map(([text, word], i) => (
                <Box
                  key={i}
                  component="span"
                  sx={{ bgcolor: word && side ? side.word : "transparent", borderRadius: "2px" }}
                >
                  {text}
                </Box>
              ))}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

const ANSI_ROW = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const;

function TerminalSpecimen(): React.JSX.Element {
  const tokens = useUiTokens();
  const ansi = tokens.terminal.ansi;
  const c = (colour: string, text: string, extra?: Record<string, unknown>) => (
    <Box component="span" sx={{ color: colour, ...extra }}>
      {text}
    </Box>
  );
  return (
    <Box
      sx={{
        bgcolor: tokens.terminal.background,
        color: tokens.terminal.foreground,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${String(UI_RADIUS.control)}px`,
        px: uiSize(10),
        py: uiSize(8),
        overflowX: "auto",
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.md,
        lineHeight: 1.6,
        whiteSpace: "pre",
      }}
    >
      <Box>
        {c(ansi.cyan, "~/cowboy")} {c(ansi.magenta, "feat/themes")} {c(ansi.green, "$")} just verify
      </Box>
      <Box>
        {c(ansi.brightBlack, "  bun test ")}
        {c(ansi.green, "✓ 412 passed")} {c(ansi.yellow, "⚠ 2 warnings")} {c(ansi.red, "✗ 1 failed")}
      </Box>
      <Box>
        {c(ansi.blue, "  info ")}
        <Box component="span" sx={{ bgcolor: tokens.terminal.selection }}>
          bundle 1.2 MB
        </Box>
        {" → "}
        {c(ansi.brightCyan, "dist/")}
      </Box>
      <Box>
        {c(ansi.green, "$")}{" "}
        <Box
          component="span"
          aria-hidden
          sx={{
            display: "inline-block",
            width: "0.6em",
            height: "1.15em",
            verticalAlign: "text-bottom",
            bgcolor: tokens.terminal.cursor,
          }}
        />
      </Box>
      <Box sx={{ display: "flex", gap: uiSize(3), mt: uiSize(6) }}>
        {ANSI_ROW.map((key) => {
          const bright = `bright${key[0]!.toUpperCase()}${key.slice(1)}` as keyof typeof ansi;
          return (
            <Box key={key} title={key} sx={{ display: "flex", flexDirection: "column", gap: "1px" }}>
              <Box sx={{ width: uiSize(18), height: uiSize(8), bgcolor: ansi[key] }} />
              <Box sx={{ width: uiSize(18), height: uiSize(8), bgcolor: ansi[bright] }} />
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

const TONES = ["info", "success", "warning", "error", "neutral"] as const;

function StatusSpecimen(): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: uiSize(8) }}>
      {(["running", "done", "waiting", "failed", "interrupted"] as const).map((status) => (
        <StatusGlyph key={status} status={status} size={14} />
      ))}
      <Box sx={{ width: "1px", height: uiSize(16), bgcolor: tokens.border.default, mx: uiSize(2) }} />
      {TONES.map((tone) => {
        const t = tokens.status[tone];
        return (
          <Box key={tone} sx={{ display: "inline-flex", gap: uiSize(3) }}>
            <Box
              sx={{
                px: uiSize(7),
                height: uiSize(20),
                display: "inline-flex",
                alignItems: "center",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: t.bg,
                border: `1px solid ${t.border}`,
                color: t.fg,
                fontFamily: UI_FONT_FAMILY.ui,
                fontSize: UI_TYPE.sm,
                fontWeight: 600,
              }}
            >
              {tone}
            </Box>
            <Box
              title={`${tone} solid`}
              sx={{
                width: uiSize(20),
                height: uiSize(20),
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: t.solid,
                color: t.onSolid,
                fontFamily: UI_FONT_FAMILY.ui,
                fontSize: UI_TYPE.sm,
                fontWeight: 700,
              }}
            >
              A
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

function ChromeSpecimen(): React.JSX.Element {
  const tokens = useUiTokens();
  // Reference material (FOCUS.md: data-shortcut-reference): these chips only
  // show the theme's colours; they are not live shortcuts or clickable.
  return (
    <Box
      data-shortcut-reference=""
      aria-hidden
      sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: uiSize(8), pointerEvents: "none" }}
    >
      <Keycap keys="␣UT" />
      <Keycap keys="⌘↵" state="active" />
      <Keycap keys="Esc" state="inactive" />
      <ChromeAction label="Search" icon={<SearchRounded fontSize="inherit" />} shortcut="/" onClick={() => {}} />
      <ChromeAction label="Send" icon={<CheckRounded fontSize="inherit" />} shortcut="⌘↵" tone="primary" onClick={() => {}} />
      <Text role="body" sx={{ color: tokens.text.link, textDecoration: "underline" }}>
        link
      </Text>
    </Box>
  );
}

function SelectionFocusSpecimen(): React.JSX.Element {
  const tokens = useUiTokens();
  const rows: readonly { label: string; bg: string; note: string }[] = [
    { label: "Plan the migration", bg: "transparent", note: "row" },
    { label: "Theme engine", bg: tokens.element.selected, note: "open" },
    { label: "Contrast matrix", bg: tokens.element.active, note: "cursor" },
    { label: "Picker draft", bg: tokens.element.selectedHover, note: "open + cursor" },
  ];
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(min(${uiSize(224)}, 100%), 1fr))`, gap: uiSize(10) }}>
      <Box
        sx={{
          bgcolor: tokens.surface.panel,
          border: `1px solid ${tokens.border.subtle}`,
          borderRadius: `${String(UI_RADIUS.control)}px`,
          p: uiSize(4),
        }}
      >
        {rows.map((row) => (
          <Box
            key={row.label}
            sx={{
              display: "flex",
              justifyContent: "space-between",
              gap: uiSize(8),
              px: uiSize(8),
              py: uiSize(4),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: row.bg,
            }}
          >
            <Text role="body" truncate>
              {row.label}
            </Text>
            <Text role="caption" tone="muted" sx={{ whiteSpace: "nowrap" }}>
              {row.note}
            </Text>
          </Box>
        ))}
        <Box sx={{ px: uiSize(8), pt: uiSize(6) }}>
          <Text role="body">
            Text with a{" "}
            <Box component="span" sx={{ bgcolor: tokens.selection.bg, color: tokens.selection.fg }}>
              selected phrase
            </Box>{" "}
            and a{" "}
            <Box component="span" sx={{ bgcolor: tokens.highlight.match }}>
              search
            </Box>{" "}
            <Box component="span" sx={{ bgcolor: tokens.highlight.matchActive }}>
              match
            </Box>
            .
          </Text>
        </Box>
      </Box>
      <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(10) }}>
        <FocusFrame focused radius="control" sx={{ bgcolor: tokens.surface.panel }}>
          <Box sx={{ px: uiSize(10), py: uiSize(8) }}>
            <Text role="caption" tone="secondary">
              Focused pane
            </Text>
          </Box>
        </FocusFrame>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            height: uiSize(26),
            px: uiSize(8),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: tokens.surface.inset,
            border: `1px solid ${tokens.border.default}`,
            outline: `2px solid ${tokens.focus.ring}`,
            outlineOffset: "1px",
          }}
        >
          <Text role="body" tone="secondary">
            Focus ring
          </Text>
          <Box
            component="span"
            sx={{ width: "1px", height: "1.1em", ml: "1px", bgcolor: tokens.text.primary }}
          />
        </Box>
      </Box>
    </Box>
  );
}

function Specimen({ def }: { def: ThemeDefinition | undefined }): React.JSX.Element {
  return (
    <Box
      data-theme-specimen={def?.id ?? ""}
      sx={{ display: "flex", flexDirection: "column", gap: uiSize(14), p: uiSize(14), minWidth: 0 }}
    >
      <Box sx={{ display: "flex", alignItems: "baseline", gap: uiSize(8), flexWrap: "wrap" }}>
        <Text role="title">{def?.name ?? "No match"}</Text>
        {def ? (
          <Text role="caption" tone="muted">
            {def.appearance === "dark" ? "Dark" : "Light"} · {def.family} ·{" "}
            {def.source ? `${def.source.name}, ${def.source.license}` : "Cowboy original"}
          </Text>
        ) : null}
      </Box>
      <SpecimenBlock label="Code">
        <CodeSpecimen />
      </SpecimenBlock>
      <SpecimenBlock label="Diff">
        <DiffSpecimen />
      </SpecimenBlock>
      <SpecimenBlock label="Terminal">
        <TerminalSpecimen />
      </SpecimenBlock>
      <SpecimenBlock label="Status">
        <StatusSpecimen />
      </SpecimenBlock>
      <SpecimenBlock label="Keycaps & controls">
        <ChromeSpecimen />
      </SpecimenBlock>
      <SpecimenBlock label="Selection & focus">
        <SelectionFocusSpecimen />
      </SpecimenBlock>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Picker
// ---------------------------------------------------------------------------

function buildGroups(query: string, order: readonly ThemeAppearance[]): Group[] {
  const trimmed = query.trim();
  const rows: Row[] = trimmed
    ? searchFuzzy(SEARCH_ITEMS, trimmed, { now: 0 }).map((result) => ({
        def: result.item.payload,
        hits: result.matches.find((m) => m.field === "title")?.indices ?? [],
      }))
    : THEMES.map((def) => ({ def, hits: [] }));
  return order.map((appearance) => ({
    appearance,
    rows: rows.filter((row) => row.def.appearance === appearance),
  }));
}

function PickerBody({
  initialSlot,
  onClose,
  dismissRef,
}: {
  initialSlot?: "dark" | "light" | undefined;
  onClose: () => void;
  /** Backdrop click behaves like Esc: restore and close. */
  dismissRef: React.MutableRefObject<(() => void) | null>;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const settings = useThemeSettings();
  // "System" resolves against the host appearance (the OS in the app, the
  // review toolbar in Storybook), the same source the stage paints from.
  const host = useHostAppearance();
  // Snapshot at open: what Esc restores and which group comes first.
  const [opened] = useState(() => {
    const inUse = settings.mode === "system" ? host : settings.mode;
    const start = initialSlot ?? inUse;
    return {
      mode: settings.mode,
      order: (inUse === "dark" ? ["dark", "light"] : ["light", "dark"]) as ThemeAppearance[],
      cursorId: start === "dark" ? settings.darkThemeId : settings.lightThemeId,
    };
  });
  const [query, setQuery] = useState("");
  const [filtering, setFiltering] = useState(false);
  const [cursorId, setCursorId] = useState<string | null>(opened.cursorId);
  const groups = useMemo(() => buildGroups(query, opened.order), [query, opened.order]);
  const flat = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const cursorDef = flat.find((row) => row.def.id === cursorId)?.def;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const pendingG = useRef(0);

  // Live preview: the cursor theme paints the whole app.
  useEffect(() => {
    previewTheme(cursorDef?.id ?? null);
  }, [cursorDef?.id]);
  // Whatever closes the picker, a preview never outlives it.
  useEffect(() => () => previewTheme(null), []);

  // Keep the cursor on a visible row when the filter changes, preferring the
  // group it was in.
  const lastAppearance = useRef<ThemeAppearance>(opened.order[0]!);
  if (cursorDef) lastAppearance.current = cursorDef.appearance;
  useEffect(() => {
    if (cursorId && flat.some((row) => row.def.id === cursorId)) return;
    const sameGroup = groups.find((g) => g.appearance === lastAppearance.current)?.rows[0];
    setCursorId((sameGroup ?? flat[0])?.def.id ?? null);
  }, [flat, groups, cursorId]);

  useLayoutEffect(() => {
    if (cursorId) rowRefs.current.get(cursorId)?.scrollIntoView({ block: "nearest" });
  }, [cursorId]);

  useEffect(() => {
    if (filtering) {
      const input = inputRef.current;
      input?.focus();
      // Continue after the existing query, never select-and-replace it.
      if (input) input.setSelectionRange(input.value.length, input.value.length);
    } else listRef.current?.focus({ preventScroll: true });
  }, [filtering]);

  const keep = useCallback(
    (def: ThemeDefinition | undefined) => {
      if (!def) return;
      setThemeForAppearance(def.appearance, def.id);
      // Enter keeps what is on screen: a Mode fixed to the other appearance
      // would hide the kept theme, so it follows the kept row — unless the
      // picker was opened for that slot on purpose (Settings → Light theme
      // while Mode is pinned Dark): then the slot changes and Mode stays.
      // System always stays.
      const slotIntent = initialSlot !== undefined && initialSlot === def.appearance;
      if (settings.mode !== "system" && settings.mode !== def.appearance && !slotIntent) {
        setThemeMode(def.appearance);
      }
      onClose();
    },
    [onClose, settings.mode, initialSlot],
  );

  const restore = useCallback(() => {
    previewTheme(null);
    setThemeMode(opened.mode);
    onClose();
  }, [onClose, opened.mode]);
  dismissRef.current = restore;

  const cycleMode = useCallback(() => {
    const index = MODES.findIndex((m) => m.id === settings.mode);
    setThemeMode(MODES[(index + 1) % MODES.length]!.id);
  }, [settings.mode]);

  const move = useCallback(
    (delta: number | "first" | "last") => {
      if (flat.length === 0) return;
      const index = flat.findIndex((row) => row.def.id === cursorId);
      const next =
        delta === "first"
          ? 0
          : delta === "last"
            ? flat.length - 1
            : Math.min(flat.length - 1, Math.max(0, (index < 0 ? 0 : index) + delta));
      setCursorId(flat[next]!.def.id);
    },
    [flat, cursorId],
  );

  const switchGroup = useCallback(() => {
    const current = cursorDef?.appearance ?? opened.order[0]!;
    const other = groups.find((g) => g.appearance !== current && g.rows.length > 0);
    if (!other) return;
    const slotId = other.appearance === "dark" ? settings.darkThemeId : settings.lightThemeId;
    const target = other.rows.find((row) => row.def.id === slotId) ?? other.rows[0]!;
    setCursorId(target.def.id);
  }, [cursorDef?.appearance, groups, opened.order, settings.darkThemeId, settings.lightThemeId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const intent = desktopKeyIntent(event);
      // The picker owns the keyboard while open; nothing reaches the workbench.
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (intent.owner === "ime") return;
      const { key } = intent;
      const ctrl = event.ctrlKey && !event.metaKey && !event.altKey;
      const mods = event.metaKey || event.ctrlKey || event.altKey;
      const handled = (): void => event.preventDefault();
      // Browser / OS chords pass through before any binding (R3-06): ⌃Tab /
      // ⌘⌥Arrow tab switching, ⌘↑↓, ⇧Esc Task Manager, ⌘R … On macOS ⌃N /
      // ⌃P are Emacs motions, not Chrome's (⌘N / ⌘P are).
      if (isBrowserChord(event) && !(isMac && ctrl)) return;
      if (key === "Escape" && (mods || event.shiftKey)) return;

      // Motions shared by both modes.
      if ((key === "ArrowDown" || key === "ArrowUp") && mods) return;
      if (key === "ArrowDown" || (isMac && ctrl && key === "n")) return handled(), move(1);
      if (key === "ArrowUp" || (isMac && ctrl && key === "p")) return handled(), move(-1);
      if (key === "Tab") {
        if (mods) return; // ⌃Tab / ⌃⇧Tab are Chrome's tab switching.
        return handled(), switchGroup();
      }
      if (key === "Enter") {
        if (mods) return;
        handled();
        if (!event.repeat) keep(cursorDef);
        return;
      }

      if (filtering) {
        // The field owns its keys only while it has focus; a click elsewhere
        // (Mode, specimen) already left filter mode through its blur.
        if (key === "Escape") return handled(), setFiltering(false);
        if (key === "Backspace" && query === "") return handled(), setFiltering(false);
        return; // the field owns every other key
      }

      if (key === "Escape") {
        handled();
        if (pendingG.current > 0) pendingG.current = 0;
        else restore();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return; // browser chords stay
      if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta") return;
      // `gg` (FOCUS.md "Sequential chords"): 1 s timeout; an unrelated key
      // after `g` is consumed, never run; auto-repeat cannot complete it.
      const armed = pendingG.current > 0 && Date.now() - pendingG.current < G_TIMEOUT_MS;
      pendingG.current = 0;
      if (armed) {
        handled();
        if (key === "g" && !event.repeat) move("first");
        return;
      }
      if (key === "g") {
        handled();
        if (!event.repeat) pendingG.current = Date.now();
        return;
      }
      if (key === "G") return handled(), move("last");
      if (key === "j") return handled(), move(1);
      if (key === "k") return handled(), move(-1);
      if (key === "m" || key === "M") return handled(), cycleMode();
      if (key === "/") return handled(), setFiltering(true);
      // Typing filters: any other printable character extends the query
      // (re-entering never wipes what was already typed).
      if (event.key.length === 1 && event.key !== " ") {
        handled();
        setQuery((prev) => prev + event.key);
        setFiltering(true);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [filtering, query, cursorDef, move, switchGroup, keep, restore, cycleMode]);

  const shortcuts: readonly OverlayShortcutHint[] = filtering
    ? [
        { keys: "↓↑", label: "Move" },
        { keys: "Tab", label: "Dark / Light" },
        // ↵ (keep) is shown on the cursor row: no duplicate hint (L79).
        { keys: "Esc", label: "Back to list" },
      ]
    : [
        { keys: "j/k", label: "Move" },
        { keys: "gg/G", label: "Ends" },
        { keys: "Tab", label: "Dark / Light" },
        { keys: "/", label: "Filter" },
        { keys: "M", label: "Mode" },
        // ↵ (keep) is shown on the cursor row; Esc (restore) is the header ×'s own key: one live Esc (L79).
      ];

  const slotName = (appearance: ThemeAppearance): string =>
    THEMES.find(
      (def) => def.id === (appearance === "dark" ? settings.darkThemeId : settings.lightThemeId),
    )?.name ?? "";
  const effective = settings.mode === "system" ? host : settings.mode;

  return (
    <Overlay
      intent="picker"
      size="workspace"
      title="Theme"
      subtitle="The cursor previews on the whole app · Enter keeps it for its slot · Esc restores"
      onClose={restore}
      shortcuts={shortcuts}
      bodyPadding={false}
      // Scaled target width (list + specimen columns), clamped to the viewport
      // minus the fixed margin (L50); the columns scroll sideways below that.
      sx={{ minWidth: `min(${uiSize(736)}, calc(100vw - 48px))`, maxWidth: "calc(100vw - 48px)" }}
    >
      <Box
        data-desktop-modal-keys="own"
        data-theme-picker=""
        sx={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
      >
        {/* Mode + the two slots, then the filter. */}
        <KeyScope focused={!filtering}>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: uiSize(14),
              px: uiSize(14),
              py: uiSize(8),
              borderBottom: `1px solid ${tokens.border.subtle}`,
            }}
          >
            <ModeSwitch mode={settings.mode} onMode={(mode) => setThemeMode(mode)} />
            {(["dark", "light"] as const).map((appearance) => (
              <Box
                key={appearance}
                sx={{ display: "inline-flex", alignItems: "baseline", gap: uiSize(6), minWidth: 0 }}
              >
                <Text role="caption" tone="muted" sx={{ whiteSpace: "nowrap" }}>
                  {appearance === "dark" ? "Dark theme" : "Light theme"}
                </Text>
                <Text
                  role="caption"
                  weight={600}
                  tone={appearance === effective ? "primary" : "secondary"}
                  sx={{ whiteSpace: "nowrap" }}
                >
                  {slotName(appearance)}
                </Text>
                {appearance === effective ? (
                  <Text role="micro" tone="accent" sx={{ whiteSpace: "nowrap" }}>
                    in use
                  </Text>
                ) : null}
              </Box>
            ))}
          </Box>
        </KeyScope>

        <Box sx={{ display: "flex", flex: 1, minHeight: 0, overflowX: "auto" }}>
          {/* List column */}
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              flex: "0 1 42%",
              minWidth: uiSize(330),
              minHeight: 0,
              borderRight: `1px solid ${tokens.border.subtle}`,
            }}
          >
            {/* L74: in filter mode the field's Esc (back to the list) owns the key. */}
            <KeyClaim keys={["Esc"]} active={filtering}>
            <Box sx={{ px: uiSize(10), pt: uiSize(10), pb: uiSize(6) }}>
              <Box
                onClick={() => setFiltering(true)}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: uiSize(6),
                  height: uiSize(28),
                  px: uiSize(8),
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  bgcolor: tokens.surface.inset,
                  border: `1px solid ${filtering ? tokens.border.focus : tokens.border.default}`,
                  cursor: "text",
                }}
              >
                <SearchRounded sx={{ fontSize: uiSize(14), color: tokens.text.muted }} />
                <Box
                  component="input"
                  ref={inputRef}
                  value={query}
                  placeholder="Filter themes"
                  aria-label="Filter themes"
                  data-desktop-escape="normal"
                  onFocus={() => setFiltering(true)}
                  // Clicking Mode or the specimen blurs the field: back to the
                  // list so j/k/g/G/M/Esc work again (the query stays).
                  onBlur={() => setFiltering(false)}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    border: "none",
                    outline: "none",
                    bgcolor: "transparent",
                    color: tokens.text.primary,
                    fontFamily: UI_FONT_FAMILY.ui,
                    fontSize: UI_TYPE.base,
                    "&::placeholder": { color: tokens.text.placeholder, opacity: 1 },
                  }}
                />
                <KeyScope focused={!filtering}>
                  <Keycap keys="/" size="xs" />
                </KeyScope>
              </Box>
            </Box>
            </KeyClaim>
            <FocusFrame focused={!filtering} sx={{ flex: 1, minHeight: 0, display: "flex" }}>
              <Box
                ref={listRef}
                tabIndex={-1}
                role="listbox"
                aria-label="Themes"
                data-desktop-keys="own"
                sx={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: "auto",
                  outline: "none",
                  px: uiSize(6),
                  pb: uiSize(8),
                }}
              >
                {groups.map((group, gi) => {
                  const current = (cursorDef?.appearance ?? opened.order[0]) === group.appearance;
                  return (
                    <Box key={group.appearance} role="group" aria-label={group.appearance}>
                      <Box
                        sx={{
                          display: "flex",
                          alignItems: "center",
                          gap: uiSize(6),
                          px: uiSize(6),
                          pt: uiSize(gi === 0 ? 6 : 12),
                          pb: uiSize(4),
                        }}
                      >
                        <Text role="overline" tone={current ? "secondary" : "muted"}>
                          {group.appearance === "dark" ? "Dark" : "Light"}
                        </Text>
                        <Text role="micro" tone="muted" tabular>
                          {group.rows.length}
                        </Text>
                        <Box sx={{ flex: 1 }} />
                        {!current && group.rows.length > 0 ? (
                          // Tab works in both list and filter mode.
                          <KeyScope focused>
                            <Keycap keys="Tab" size="xs" />
                          </KeyScope>
                        ) : null}
                      </Box>
                      {group.rows.length === 0 ? (
                        <Box sx={{ px: uiSize(10), py: uiSize(4) }}>
                          <Text role="caption" tone="muted">
                            No {group.appearance} theme matches “{query}”
                          </Text>
                        </Box>
                      ) : (
                        group.rows.map((row) => (
                          <ThemeRow
                            key={row.def.id}
                            row={row}
                            cursor={row.def.id === cursorId}
                            inSlot={
                              row.def.id ===
                              (row.def.appearance === "dark"
                                ? settings.darkThemeId
                                : settings.lightThemeId)
                            }
                            onPick={() => keep(row.def)}
                            onHover={() => {
                              if (cursorId !== row.def.id) setCursorId(row.def.id);
                            }}
                            rowRef={(el) => {
                              if (el) rowRefs.current.set(row.def.id, el);
                              else rowRefs.current.delete(row.def.id);
                            }}
                          />
                        ))
                      )}
                    </Box>
                  );
                })}
              </Box>
            </FocusFrame>
          </Box>

          {/* Specimen column: the live tokens, i.e. the previewed theme. */}
          <Box sx={{ flex: 1, minWidth: uiSize(380), minHeight: 0, overflowY: "auto" }}>
            <Specimen def={cursorDef} />
          </Box>
        </Box>
      </Box>
    </Overlay>
  );
}

/**
 * The theme picker modal. Renders its own `ModalLayer` (scrim + placement);
 * mount it inside the workbench's positioned stage like the other modals.
 */
export function DesktopThemePicker({
  open,
  initialSlot,
  onClose,
}: DesktopThemePickerProps): React.JSX.Element {
  const dismissRef = React.useRef<(() => void) | null>(null);
  if (!open) return <></>;
  return (
    <ModalLayer zIndex={50} onDismiss={() => (dismissRef.current ?? onClose)()}>
      <PickerBody initialSlot={initialSlot} onClose={onClose} dismissRef={dismissRef} />
    </ModalLayer>
  );
}
