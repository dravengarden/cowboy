import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  type CowboyUiTokens,
  type UiTone,
} from "../tokens/designTokens";
import { Action } from "../primitives/Action";
import { Keycap } from "../primitives/Keycap";
import { Divider, Surface, Text } from "../primitives/layout";
import { LoadingMark, StatusBadge, StatusDot } from "../primitives/StatusBadge";
import { useUiTokens } from "../primitives/useUiTokens";
import {
  formatRecentAge,
  rankFuzzyItems,
  type FuzzyRankableItem,
  type FuzzyRankedResult,
} from "./fuzzyScore";

export interface FuzzyPickerItem extends FuzzyRankableItem {
  readonly scope: string;
  readonly icon?: ReactNode | undefined;
  readonly badge?: string | undefined;
  readonly badgeTone?: UiTone | undefined;
  readonly statusTone?: UiTone | undefined;
  readonly running?: boolean | undefined;
  readonly previewMeta?: readonly { readonly label: string; readonly value: string }[] | undefined;
  readonly previewBody?: string | undefined;
}

export interface FuzzyPickerScope {
  readonly id: string;
  readonly label: string;
}

export interface FuzzyPickerProps {
  items: readonly FuzzyPickerItem[];
  scopes?: readonly FuzzyPickerScope[] | undefined;
  initialScope?: string | undefined;
  placeholder?: string | undefined;
  now?: number | undefined;
  onSelect: (item: FuzzyPickerItem) => void;
  onSelectSplit?: ((item: FuzzyPickerItem) => void) | undefined;
  onInspectItem?: ((item: FuzzyPickerItem) => void) | undefined;
  onClose: () => void;
  sx?: SxProps<Theme> | undefined;
}

function HighlightedTitle({
  text,
  matches,
  accentColor,
}: {
  text: string;
  matches: readonly number[];
  accentColor: string;
}): React.JSX.Element {
  if (matches.length === 0) return <>{text}</>;
  const matchSet = new Set(matches);
  return (
    <>
      {Array.from(text).map((ch, idx) =>
        matchSet.has(idx) ? (
          <Box
            key={idx}
            component="span"
            sx={{
              color: accentColor,
              fontWeight: 750,
              textDecoration: "underline",
              textUnderlineOffset: "2px",
            }}
          >
            {ch}
          </Box>
        ) : (
          <span key={idx}>{ch}</span>
        ),
      )}
    </>
  );
}

function FuzzyPickerPreview({
  result,
  tokens,
  now,
  onSelect,
  onSelectSplit,
  onInspectItem,
}: {
  result: FuzzyRankedResult<FuzzyPickerItem> | undefined;
  tokens: CowboyUiTokens;
  now: number;
  onSelect: (item: FuzzyPickerItem) => void;
  onSelectSplit: ((item: FuzzyPickerItem) => void) | undefined;
  onInspectItem: ((item: FuzzyPickerItem) => void) | undefined;
}): React.JSX.Element {
  if (!result) {
    return (
      <Box sx={{ flex: 1, display: "grid", placeItems: "center", p: "20px" }}>
        <Text role="caption" tone="muted">
          No matching items to preview
        </Text>
      </Box>
    );
  }
  const { item } = result;
  return (
    <Box
      data-ui-fuzzy-preview={item.id}
      sx={{
        flex: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        gap: "12px",
        p: "14px 16px",
        bgcolor: tokens.surface.canvas,
        overflowY: "auto",
      }}
    >
      <Box
        sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: "7px", minWidth: 0 }}>
          {item.running ? (
            <LoadingMark tone="accent" size={14} />
          ) : item.statusTone ? (
            <StatusDot tone={item.statusTone} size={7} />
          ) : null}
          <Text role="section" truncate>
            {item.title}
          </Text>
        </Box>
        {item.badge ? (
          <StatusBadge label={item.badge} tone={item.badgeTone ?? "neutral"} size="xs" />
        ) : null}
      </Box>

      <Surface variant="subtle" radius="control" padding="sm">
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: "auto 1fr",
            rowGap: "5px",
            columnGap: "12px",
          }}
        >
          <Text role="micro" tone="muted">
            Scope
          </Text>
          <Text role="mono" sx={{ fontSize: "0.72rem" }}>
            {item.category ?? item.scope}
          </Text>
          <Text role="micro" tone="muted">
            Last used
          </Text>
          <Text role="mono" sx={{ fontSize: "0.72rem" }}>
            {formatRecentAge(item.lastUsedAt, now)}
          </Text>
          {item.previewMeta?.map((meta) => (
            <Box key={meta.label} sx={{ display: "contents" }}>
              <Text role="micro" tone="muted">
                {meta.label}
              </Text>
              <Text role="mono" sx={{ fontSize: "0.72rem" }}>
                {meta.value}
              </Text>
            </Box>
          ))}
        </Box>
      </Surface>

      {item.previewBody ? (
        <Surface variant="panel" radius="control" padding="sm" sx={{ flex: 1, minHeight: "100px" }}>
          <Text role="overline" tone="muted" as="div" sx={{ mb: "6px" }}>
            Live Context Preview
          </Text>
          <Text
            role="reading"
            tone="secondary"
            sx={{ fontSize: "0.88rem", whiteSpace: "pre-wrap" }}
          >
            {item.previewBody}
          </Text>
        </Surface>
      ) : null}

      <Box sx={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", mt: "auto" }}>
        <Action variant="primary" shortcut="↵" onClick={() => onSelect(item)}>
          Open
        </Action>
        {onSelectSplit ? (
          <Action variant="secondary" shortcut="⌘↵" onClick={() => onSelectSplit(item)}>
            Open Split
          </Action>
        ) : null}
        {onInspectItem ? (
          <Action variant="ghost" shortcut="s" onClick={() => onInspectItem(item)}>
            Settings
          </Action>
        ) : null}
      </Box>
    </Box>
  );
}

function FuzzyPickerFooter({
  vimMode,
  sortMode,
  count,
  total,
}: {
  vimMode: "insert" | "normal";
  sortMode: "recent" | "fuzzy";
  count: number;
  total: number;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const hints =
    vimMode === "insert"
      ? [
          { keys: "↑↓ / ^J^K", label: "Move" },
          { keys: "Tab", label: "Scope" },
          { keys: "↵", label: "Open" },
          { keys: "⌘↵", label: "Split" },
          { keys: "Esc", label: "Normal" },
        ]
      : [
          { keys: "j/k", label: "Move" },
          { keys: "1–9", label: "Jump" },
          { keys: "/", label: "Search" },
          { keys: "l / ↵", label: "Open" },
          { keys: "Esc", label: "Close" },
        ];
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "10px",
        flexWrap: "wrap",
        px: "14px",
        py: "8px",
        bgcolor: tokens.surface.subtle,
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        {hints.map((h) => (
          <Box key={h.keys} sx={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <Keycap keys={h.keys} size="xs" />
            <Text role="micro" tone="muted">
              {h.label}
            </Text>
          </Box>
        ))}
      </Box>
      <Text role="mono" tone="muted" sx={{ fontSize: "0.7rem" }}>
        {`${String(count)}/${String(total)} · ${sortMode === "recent" ? "MRU order" : "Similarity order"}`}
      </Text>
    </Box>
  );
}

function FuzzyPickerResultsList({
  ranked,
  activeIndex,
  query,
  now,
  tokens,
  onHover,
  onSelect,
}: {
  ranked: readonly FuzzyRankedResult<FuzzyPickerItem>[];
  activeIndex: number;
  query: string;
  now: number;
  tokens: CowboyUiTokens;
  onHover: (idx: number) => void;
  onSelect: (item: FuzzyPickerItem) => void;
}): React.JSX.Element {
  return (
    <Box
      role="listbox"
      aria-label="Picker results"
      sx={{
        width: "52%",
        flexShrink: 0,
        borderRight: `1px solid ${tokens.border.subtle}`,
        overflowY: "auto",
        p: "6px",
        display: "flex",
        flexDirection: "column",
        gap: "2px",
      }}
    >
      {ranked.length === 0 ? (
        <Box sx={{ py: "32px", textAlign: "center" }}>
          <Text role="caption" tone="muted">{`No results for “${query}”`}</Text>
        </Box>
      ) : (
        ranked.map((entry, idx) => {
          const selected = idx === activeIndex;
          const { item } = entry;
          return (
            <ButtonBase
              key={item.id}
              role="option"
              aria-selected={selected}
              data-ui-fuzzy-row={item.id}
              onMouseEnter={() => onHover(idx)}
              onClick={() => onSelect(item)}
              sx={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: "8px",
                px: "8px",
                py: "6px",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: selected ? tokens.surface.selected : "transparent",
                boxShadow: selected ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
                textAlign: "left",
                transition: `background-color ${UI_MOTION.instant}`,
              }}
            >
              <Box
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "16px",
                  flexShrink: 0,
                  color: selected ? tokens.accent.main : tokens.text.muted,
                }}
              >
                {item.running ? (
                  <LoadingMark tone="accent" size={12} />
                ) : (
                  (item.icon ??
                  (item.statusTone ? <StatusDot tone={item.statusTone} size={6} /> : null))
                )}
              </Box>
              <Box
                sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "1px" }}
              >
                <Box
                  component="span"
                  sx={{
                    fontSize: "0.82rem",
                    fontWeight: selected ? 640 : 520,
                    color: tokens.text.primary,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  <HighlightedTitle
                    text={item.title}
                    matches={entry.titleMatches}
                    accentColor={tokens.accent.main}
                  />
                </Box>
                {item.subtitle ? (
                  <Text role="micro" tone="muted" truncate>
                    {item.subtitle}
                  </Text>
                ) : null}
              </Box>
              <Box sx={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                {item.badge ? (
                  <StatusBadge label={item.badge} tone={item.badgeTone ?? "neutral"} size="xs" />
                ) : null}
                <Text
                  role="mono"
                  tone={entry.mode === "fuzzy" ? "accent" : "muted"}
                  sx={{ fontSize: "0.68rem", minWidth: "28px", textAlign: "right" }}
                >
                  {entry.mode === "recent"
                    ? formatRecentAge(item.lastUsedAt, now)
                    : `${String(entry.confidence)}%`}
                </Text>
                {idx < 9 ? (
                  <Keycap
                    keys={String(idx + 1)}
                    size="xs"
                    state={selected ? "active" : "available"}
                  />
                ) : null}
              </Box>
            </ButtonBase>
          );
        })
      )}
    </Box>
  );
}

function FuzzyPickerHeader({
  vimMode,
  sortMode,
  query,
  placeholder,
  scope,
  scopes,
  inputRef,
  onFocusInput,
  onQueryChange,
  onScopeChange,
}: {
  vimMode: "insert" | "normal";
  sortMode: "recent" | "fuzzy";
  query: string;
  placeholder: string;
  scope: string;
  scopes: readonly FuzzyPickerScope[];
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFocusInput: () => void;
  onQueryChange: (next: string) => void;
  onScopeChange: (next: string) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: "8px",
          px: "14px",
          height: "46px",
          bgcolor: tokens.surface.panel,
          flexShrink: 0,
        }}
      >
        <StatusBadge
          label={vimMode === "insert" ? "INSERT" : "NORMAL"}
          tone={vimMode === "insert" ? "accent" : "info"}
          mono
          size="xs"
        />
        <Box
          component="span"
          sx={{
            color: tokens.accent.main,
            fontFamily: UI_FONT_FAMILY.mono,
            fontWeight: 700,
            fontSize: "0.95rem",
          }}
        >
          ❯
        </Box>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={onFocusInput}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={placeholder}
          aria-label="Fuzzy search"
          style={{
            flex: 1,
            minWidth: 0,
            border: 0,
            outline: "none",
            background: "transparent",
            color: tokens.text.primary,
            fontFamily: UI_FONT_FAMILY.ui,
            fontSize: "0.92rem",
          }}
        />
        <StatusBadge
          label={sortMode === "recent" ? "SORT: RECENT (MRU)" : "SORT: SIMILARITY"}
          tone={sortMode === "recent" ? "neutral" : "accent"}
          mono
          size="xs"
        />
      </Box>
      <Divider />
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          px: "12px",
          py: "6px",
          bgcolor: tokens.surface.subtle,
          flexShrink: 0,
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
          {scopes.map((s) => {
            const active = s.id === scope;
            return (
              <ButtonBase
                key={s.id}
                onClick={() => onScopeChange(s.id)}
                sx={{
                  height: "24px",
                  px: "8px",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: active ? tokens.accent.softBg : "transparent",
                  border: `1px solid ${active ? tokens.accent.softBorder : "transparent"}`,
                  color: active ? tokens.accent.main : tokens.text.secondary,
                  fontSize: "0.74rem",
                  fontWeight: active ? 650 : 520,
                  transition: `background-color ${UI_MOTION.instant}`,
                }}
              >
                {s.label}
              </ButtonBase>
            );
          })}
        </Box>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
          <Keycap keys="Tab" size="xs" />
          <Text role="micro" tone="muted">
            Cycle scope
          </Text>
        </Box>
      </Box>
    </>
  );
}

function handleFuzzyPickerKeyDown(
  event: React.KeyboardEvent<HTMLDivElement>,
  ctx: {
    vimMode: "insert" | "normal";
    query: string;
    ranked: readonly FuzzyRankedResult<FuzzyPickerItem>[];
    activeIndex: number;
    inputRef: React.RefObject<HTMLInputElement | null>;
    cycleScope: (dir: 1 | -1) => void;
    setVimMode: (m: "insert" | "normal") => void;
    setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
    onSelect: (item: FuzzyPickerItem) => void;
    onSelectSplit: ((item: FuzzyPickerItem) => void) | undefined;
    onInspectItem: ((item: FuzzyPickerItem) => void) | undefined;
    onClose: () => void;
  },
): void {
  if (event.nativeEvent.isComposing) return;
  if (event.key === "Tab") {
    event.preventDefault();
    ctx.cycleScope(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    if (ctx.vimMode === "insert" && ctx.query.length > 0) {
      ctx.setVimMode("normal");
      ctx.inputRef.current?.blur();
    } else {
      ctx.onClose();
    }
    return;
  }
  const current = ctx.ranked[ctx.activeIndex]?.item;
  if (event.key === "Enter" && current) {
    event.preventDefault();
    if ((event.metaKey || event.ctrlKey) && ctx.onSelectSplit) ctx.onSelectSplit(current);
    else ctx.onSelect(current);
    return;
  }
  if (event.key === "ArrowDown" || (event.ctrlKey && event.key.toLowerCase() === "j")) {
    event.preventDefault();
    ctx.setActiveIndex((i) => Math.min(Math.max(0, ctx.ranked.length - 1), i + 1));
    return;
  }
  if (event.key === "ArrowUp" || (event.ctrlKey && event.key.toLowerCase() === "k")) {
    event.preventDefault();
    ctx.setActiveIndex((i) => Math.max(0, i - 1));
    return;
  }
  if (ctx.vimMode !== "normal") return;
  if (event.key === "j") {
    event.preventDefault();
    ctx.setActiveIndex((i) => Math.min(Math.max(0, ctx.ranked.length - 1), i + 1));
  } else if (event.key === "k") {
    event.preventDefault();
    ctx.setActiveIndex((i) => Math.max(0, i - 1));
  } else if (event.key === "g") {
    event.preventDefault();
    ctx.setActiveIndex(0);
  } else if (event.key === "G") {
    event.preventDefault();
    ctx.setActiveIndex(Math.max(0, ctx.ranked.length - 1));
  } else if (event.key === "/" || event.key === "i") {
    event.preventDefault();
    ctx.setVimMode("insert");
  } else if (event.key === "l" && current) {
    event.preventDefault();
    ctx.onSelect(current);
  } else if (event.key === "s" && current && ctx.onInspectItem) {
    event.preventDefault();
    ctx.onInspectItem(current);
  } else if (event.key >= "1" && event.key <= "9") {
    const picked = ctx.ranked[Number(event.key) - 1]?.item;
    if (picked) {
      event.preventDefault();
      ctx.onSelect(picked);
    }
  }
}

/**
 * Neovim Telescope / Snacks.picker-inspired Global Fuzzy Picker Modal.
 *
 * Defaults to MRU (Recently Used) ordering when empty; seamlessly shifts to
 * multi-token fuzzy similarity ranking with character-level highlights as soon
 * as the user types. Supports Insert & Normal Vim modes, scope cycling (`Tab`),
 * direct `1–9` jump, and a live right-hand preview pane.
 */
export function FuzzyPicker({
  items,
  scopes = [
    { id: "all", label: "All" },
    { id: "sessions", label: "Sessions" },
    { id: "docs", label: "Docs" },
    { id: "surfaces", label: "Surfaces" },
    { id: "commands", label: "Commands" },
  ],
  initialScope = "all",
  placeholder = "Jump to session, doc, surface, or command…",
  now = Date.now(),
  onSelect,
  onSelectSplit,
  onInspectItem,
  onClose,
  sx,
}: FuzzyPickerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState(initialScope);
  const [vimMode, setVimMode] = useState<"insert" | "normal">("insert");
  const [activeIndex, setActiveIndex] = useState(0);

  const scopedItems = useMemo(
    () => (scope === "all" ? items : items.filter((item) => item.scope === scope)),
    [items, scope],
  );
  const ranked = useMemo(() => rankFuzzyItems(scopedItems, query), [scopedItems, query]);
  const sortMode: "recent" | "fuzzy" = query.trim().length > 0 ? "fuzzy" : "recent";

  useEffect(() => {
    setActiveIndex(0);
  }, [query, scope]);

  useEffect(() => {
    if (vimMode === "insert") inputRef.current?.focus();
  }, [vimMode]);

  const cycleScope = (dir: 1 | -1): void => {
    const idx = Math.max(
      0,
      scopes.findIndex((s) => s.id === scope),
    );
    const next = scopes[(idx + dir + scopes.length) % scopes.length];
    if (next) setScope(next.id);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    handleFuzzyPickerKeyDown(event, {
      vimMode,
      query,
      ranked,
      activeIndex,
      inputRef,
      cycleScope,
      setVimMode,
      setActiveIndex,
      onSelect,
      onSelectSplit,
      onInspectItem,
      onClose,
    });
  };

  return (
    <Box
      role="dialog"
      aria-modal="true"
      aria-label="Global Fuzzy Picker"
      tabIndex={-1}
      data-ui-fuzzy-picker={sortMode}
      data-ui-fuzzy-mode={vimMode}
      onKeyDown={handleKeyDown}
      sx={[
        {
          display: "flex",
          flexDirection: "column",
          width: "min(1060px, calc(100vw - 48px))",
          height: "min(660px, calc(100vh - 72px))",
          bgcolor: tokens.surface.elevated,
          border: `1px solid ${tokens.border.strong}`,
          borderRadius: `${String(UI_RADIUS.panel)}px`,
          boxShadow: tokens.shadow.overlay,
          overflow: "hidden",
          outline: "none",
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <FuzzyPickerHeader
        vimMode={vimMode}
        sortMode={sortMode}
        query={query}
        placeholder={placeholder}
        scope={scope}
        scopes={scopes}
        inputRef={inputRef}
        onFocusInput={() => setVimMode("insert")}
        onQueryChange={setQuery}
        onScopeChange={setScope}
      />

      <Divider />

      {/* Split 2-Pane Body: Left Ranked Results + Right Live Preview */}
      <Box sx={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
        <FuzzyPickerResultsList
          ranked={ranked}
          activeIndex={activeIndex}
          query={query}
          now={now}
          tokens={tokens}
          onHover={setActiveIndex}
          onSelect={onSelect}
        />

        <FuzzyPickerPreview
          result={ranked[activeIndex]}
          tokens={tokens}
          now={now}
          onSelect={onSelect}
          onSelectSplit={onSelectSplit}
          onInspectItem={onInspectItem}
        />
      </Box>

      <Divider />
      <FuzzyPickerFooter
        vimMode={vimMode}
        sortMode={sortMode}
        count={ranked.length}
        total={scopedItems.length}
      />
    </Box>
  );
}
