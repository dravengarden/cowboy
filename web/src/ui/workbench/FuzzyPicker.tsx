import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  type CowboyUiTokens,
  type UiTone,
  uiSize,
  UI_TYPE,
  UI_WEIGHT,
  UI_CHIP_LABEL,
} from "../tokens/designTokens";
import { Action } from "../primitives/Action";
import { Keycap } from "../primitives/Keycap";
import { isBareEscape, KeyScope } from "../primitives/KeyScope";
import { KeyClaim } from "../primitives/KeyClaim";
import { Divider, Surface, Text } from "../primitives/layout";
import { FirstLineGlyph } from "../primitives/FirstLineGlyph";
import { RowLeadingGlyph, RowTrailingBadge } from "../primitives/RowBadge";
import { useUiTokens } from "../primitives/useUiTokens";
import { CloseAction } from "./CloseAction";
import type { FuzzyTerm } from "./fuzzyQuery";
import { formatRecentAge, type FuzzyRankableItem, type FuzzySearchResult } from "./fuzzyScore";
import {
  createPickerSearch,
  loadFrecency,
  queryChips,
  rememberUse,
  type PickerSearchState,
} from "./fuzzyPickerSearch";

export interface FuzzyPickerItem extends FuzzyRankableItem {
  readonly scope: string;
  readonly icon?: ReactNode | undefined;
  readonly badge?: string | undefined;
  readonly badgeTone?: UiTone | undefined;
  readonly statusTone?: UiTone | undefined;
  readonly running?: boolean | undefined;
  /** Leader slot of a command, also searchable as `tr` / `space tr`. */
  readonly shortcut?: string | undefined;
  readonly previewMeta?: readonly { readonly label: string; readonly value: string }[] | undefined;
  readonly previewBody?: string | undefined;
  /** Extra searchable fields (branch, worktree, session id, headings…). */
  readonly searchFields?:
    | readonly { name: string; label: string; text: string; weight: number }[]
    | undefined;
  /** Facets for `p:` `m:` `a:` `f:` `is:` `k:` filters. */
  readonly facets?: Readonly<Record<string, string | readonly string[]>> | undefined;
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

type PickerResult = FuzzySearchResult<FuzzyPickerItem>;

/** Query syntax shown while the query is empty (the picker teaches itself). */
const SYNTAX_HINTS: readonly { keys: string; label: string }[] = [
  { keys: ">", label: "commands" },
  { keys: "@", label: "sessions" },
  { keys: "#", label: "docs" },
  { keys: ":", label: "settings" },
  { keys: "p:", label: "provider" },
  { keys: "m:", label: "machine" },
  { keys: "is:", label: "running · approval · failed" },
  { keys: "'", label: "exact" },
  { keys: "!", label: "exclude" },
  { keys: "|", label: "or" },
];

function Highlighted({
  text,
  indices,
  tokens,
}: {
  text: string;
  indices: readonly number[] | undefined;
  tokens: CowboyUiTokens;
}): React.JSX.Element {
  if (!indices || indices.length === 0) return <>{text}</>;
  const hit = new Set(indices);
  const runs: { text: string; hit: boolean }[] = [];
  Array.from(text).forEach((ch, idx) => {
    const isHit = hit.has(idx);
    const last = runs[runs.length - 1];
    if (last && last.hit === isHit) last.text += ch;
    else runs.push({ text: ch, hit: isHit });
  });
  return (
    <>
      {runs.map((run, i) =>
        run.hit ? (
          <Box
            key={i}
            component="mark"
            sx={{
              color: tokens.accent.fg,
              bgcolor: tokens.accent.softBg,
              fontWeight: UI_WEIGHT.heading,
              borderRadius: "2px",
              px: "1px",
            }}
          >
            {run.text}
          </Box>
        ) : (
          <span key={i}>{run.text}</span>
        ),
      )}
    </>
  );
}

function matchesFor(result: PickerResult, field: string): readonly number[] | undefined {
  return result.matches.find((m) => m.field === field)?.indices;
}

function fieldText(item: FuzzyPickerItem, field: string): string | undefined {
  if (field === "title") return item.title;
  if (field === "subtitle") return item.subtitle;
  if (field.startsWith("meta:")) {
    const label = field.slice(5);
    return item.previewMeta?.find((m) => m.label.toLowerCase() === label)?.value;
  }
  if (field === "body") return item.previewBody;
  if (field === "shortcut") return item.shortcut;
  return item.searchFields?.find((f) => f.name === field)?.text;
}

const CHIP_TONE: Record<FuzzyTerm["kind"], UiTone> = {
  term: "neutral",
  exact: "info",
  prefix: "info",
  suffix: "info",
  negate: "error",
  facet: "accent",
  or: "neutral",
};

function chipLabel(term: FuzzyTerm): string {
  if (term.kind === "facet") return `${term.key ?? "facet"}: ${term.value}`;
  if (term.kind === "negate") return `not ${term.value}`;
  if (term.kind === "exact") return `“${term.value}”`;
  if (term.kind === "prefix") return `starts ${term.value}`;
  if (term.kind === "suffix") return `ends ${term.value}`;
  return term.value;
}

function QueryChips({
  state,
  scopes,
  tokens,
  typing = true,
}: {
  /** R3-13: syntax keys only type in Insert; in Normal their caps are dimmed. */
  typing?: boolean;
  state: PickerSearchState<FuzzyPickerItem>;
  scopes: readonly FuzzyPickerScope[];
  tokens: CowboyUiTokens;
}): React.JSX.Element {
  const chips = queryChips(state.query);
  const scopeLabel = state.prefixTab
    ? (scopes.find((s) => s.id === state.prefixTab)?.label ?? state.prefixTab)
    : null;
  if (!chips.length && !scopeLabel) {
    return (
      <Box
        data-ui-fuzzy-syntax=""
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(10),
          flexWrap: "wrap",
          minWidth: 0,
        }}
      >
        {SYNTAX_HINTS.map((hint) => (
          <Box
            key={hint.keys}
            sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3) }}
          >
            <Keycap keys={hint.keys} size="xs" state={typing ? "available" : "inactive"} />
            <Text role="micro" tone="muted">
              {hint.label}
            </Text>
          </Box>
        ))}
      </Box>
    );
  }
  return (
    <Box
      data-ui-fuzzy-chips=""
      sx={{ display: "flex", alignItems: "center", gap: uiSize(4), flexWrap: "wrap", minWidth: 0 }}
    >
      {scopeLabel ? (
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            height: uiSize(20),
            px: uiSize(7),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            bgcolor: tokens.accent.main,
            color: tokens.accent.contrastText,
            ...UI_CHIP_LABEL,
          }}
        >
          {`in ${scopeLabel}`}
        </Box>
      ) : null}
      {chips.map((term, i) => {
        const tone = tokens.tones[CHIP_TONE[term.kind]];
        return (
          <Box
            key={`${term.raw}-${String(i)}`}
            component="span"
            data-ui-fuzzy-chip={term.kind}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              height: uiSize(20),
              px: uiSize(7),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tone.bg,
              border: `1px solid ${tone.border}`,
              color: tone.fg,
              fontFamily: term.kind === "term" ? UI_FONT_FAMILY.ui : UI_FONT_FAMILY.mono,
              ...UI_CHIP_LABEL,
              textDecoration: term.kind === "negate" ? "line-through" : "none",
              whiteSpace: "nowrap",
            }}
          >
            {chipLabel(term)}
          </Box>
        );
      })}
    </Box>
  );
}

function FuzzyPickerPreview({
  result,
  tokens,
  now,
  onSelect,
  onSelectSplit,
  onInspectItem,
  normalKeysLive,
}: {
  result: PickerResult | undefined;
  tokens: CowboyUiTokens;
  now: number;
  onSelect: (item: FuzzyPickerItem) => void;
  onSelectSplit: ((item: FuzzyPickerItem) => void) | undefined;
  onInspectItem: ((item: FuzzyPickerItem) => void) | undefined;
  normalKeysLive: boolean;
}): React.JSX.Element {
  if (!result) {
    return (
      <Box sx={{ flex: 1, display: "grid", placeItems: "center", p: uiSize(20) }}>
        <Text role="caption" tone="muted">
          No matching items to preview
        </Text>
      </Box>
    );
  }
  const item = result.item.payload;
  const matchedFields = result.matches
    .filter((m) => m.field !== "title" && fieldText(item, m.field))
    .map((m) => ({
      field: m.field,
      indices: m.indices,
      label:
        m.field === "subtitle"
          ? "Details"
          : (result.item.fields.find((f) => f.name === m.field)?.label ?? m.field),
      text: fieldText(item, m.field) ?? "",
    }));
  return (
    <Box
      data-ui-fuzzy-preview={item.id}
      sx={{
        flex: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        gap: uiSize(12),
        p: `${uiSize(14)} ${uiSize(16)}`,
        bgcolor: tokens.surface.canvas,
        overflowY: "auto",
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: uiSize(8),
        }}
      >
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(7), minWidth: 0 }}>
          <FirstLineGlyph sx={{ width: uiSize(16), color: tokens.text.muted }}>
            <RowLeadingGlyph row={item} />
          </FirstLineGlyph>
          <Text role="section" sx={{ overflowWrap: "anywhere" }}>
            <Highlighted text={item.title} indices={matchesFor(result, "title")} tokens={tokens} />
          </Text>
        </Box>
        <RowTrailingBadge row={item} />
      </Box>

      {matchedFields.length ? (
        <Box
          data-ui-fuzzy-matched=""
          sx={{ display: "flex", flexDirection: "column", gap: uiSize(4) }}
        >
          <Text role="overline" tone="muted">
            Matched in
          </Text>
          {matchedFields.map((m) => (
            <Box
              key={m.field}
              sx={{
                display: "grid",
                gridTemplateColumns: `minmax(${uiSize(64)}, max-content) minmax(0, 1fr)`,
                columnGap: uiSize(10),
                alignItems: "baseline",
              }}
            >
              <Text role="micro" tone="muted">
                {m.label}
              </Text>
              <Text role="mono" sx={{ fontSize: UI_TYPE.sm, overflowWrap: "anywhere" }}>
                <Highlighted text={m.text.slice(0, 240)} indices={m.indices} tokens={tokens} />
              </Text>
            </Box>
          ))}
        </Box>
      ) : null}

      <Surface variant="subtle" radius="control" padding="sm">
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: "auto minmax(0, 1fr)",
            rowGap: uiSize(5),
            columnGap: uiSize(12),
          }}
        >
          <Text role="micro" tone="muted">
            Kind
          </Text>
          <Text role="mono" sx={{ fontSize: UI_TYPE.sm }}>
            {item.category ?? item.scope}
          </Text>
          <Text role="micro" tone="muted">
            Last used
          </Text>
          <Text role="mono" sx={{ fontSize: UI_TYPE.sm }}>
            {formatRecentAge(item.lastUsedAt, now)}
          </Text>
          {item.previewMeta?.map((meta) => (
            <Box key={meta.label} sx={{ display: "contents" }}>
              <Text role="micro" tone="muted">
                {meta.label}
              </Text>
              <Text role="mono" sx={{ fontSize: UI_TYPE.sm, overflowWrap: "anywhere" }}>
                {meta.value}
              </Text>
            </Box>
          ))}
        </Box>
      </Surface>

      {item.previewBody ? (
        <Surface
          variant="panel"
          radius="control"
          padding="sm"
          sx={{ flex: 1, minHeight: uiSize(100) }}
        >
          <Text role="overline" tone="muted" as="div" sx={{ mb: uiSize(6) }}>
            Preview
          </Text>
          <Text
            role="reading"
            tone="secondary"
            sx={{ fontSize: UI_TYPE.base, whiteSpace: "pre-wrap" }}
          >
            <Highlighted
              text={item.previewBody}
              indices={matchesFor(result, "body")}
              tokens={tokens}
            />
          </Text>
        </Surface>
      ) : null}

      <Box
        sx={{ display: "flex", alignItems: "center", gap: uiSize(6), flexWrap: "wrap", mt: "auto" }}
      >
        <Action variant="primary" shortcut="↵" onClick={() => onSelect(item)}>
          Open
        </Action>
        {onSelectSplit ? (
          <Action variant="secondary" shortcut="⌘↵" onClick={() => onSelectSplit(item)}>
            Open in split
          </Action>
        ) : null}
        {onInspectItem ? (
          <KeyScope focused={normalKeysLive}>
            <Action variant="secondary" shortcut="S" onClick={() => onInspectItem(item)}>
              Settings
            </Action>
          </KeyScope>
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
  canSplit = false,
  canInspect = false,
  hasPreview = false,
}: {
  vimMode: "insert" | "normal";
  sortMode: "recent" | "fuzzy";
  count: number;
  total: number;
  /** R3-13: optional actions list their keys only when wired. */
  canSplit?: boolean;
  canInspect?: boolean;
  /** A result is selected: its preview pane draws the `↵` / `⌘↵` actions. */
  hasPreview?: boolean;
}): React.JSX.Element {
  const tokens = useUiTokens();
  // R3-13/L79: one live `Esc` on screen. In Normal, Close's `Esc` is the
  // header CloseAction's — the footer does not repeat it.
  // `↵` Open and `⌘↵` Split are drawn once, on the preview's actions (L74
  // one live binding per key); the footer lists them only with no preview.
  const hints = (
    vimMode === "insert"
      ? [
          { keys: "⌃J/⌃K", label: "Move" },
          { keys: "Tab", label: "Scope" },
          hasPreview ? null : { keys: "↵", label: "Open" },
          canSplit && !hasPreview ? { keys: "⌘↵", label: "Split" } : null,
          { keys: "⌃U", label: "Clear" },
          { keys: "Esc", label: "Normal" },
        ]
      : [
          { keys: "J/K", label: "Move" },
          { keys: "1–9", label: "Open nth" },
          { keys: "/", label: "Search" },
          { keys: hasPreview ? "L" : "L/↵", label: "Open" },
          canInspect && !hasPreview ? { keys: "S", label: "Settings" } : null,
        ]
  ).filter((h): h is { keys: string; label: string } => h !== null);
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: uiSize(10),
        flexWrap: "wrap",
        px: uiSize(14),
        py: uiSize(8),
        bgcolor: tokens.surface.subtle,
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(10), flexWrap: "wrap" }}>
        {hints.map((h) => (
          <Box key={h.keys} sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
            <Keycap keys={h.keys} size="xs" />
            <Text role="micro" tone="muted">
              {h.label}
            </Text>
          </Box>
        ))}
      </Box>
      <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.sm }}>
        {`${String(count)}/${String(total)} · ${sortMode === "recent" ? "frequent & recent" : "best match"}`}
      </Text>
    </Box>
  );
}

function ResultRow({
  result,
  idx,
  selected,
  fuzzy,
  now,
  tokens,
  onHover,
  onSelect,
  normalKeysLive = true,
}: {
  result: PickerResult;
  idx: number;
  selected: boolean;
  fuzzy: boolean;
  now: number;
  tokens: CowboyUiTokens;
  onHover: (idx: number) => void;
  onSelect: (item: FuzzyPickerItem) => void;
  /** Bare digit caps only fire in Normal mode (L70/L74). */
  normalKeysLive?: boolean;
}): React.JSX.Element {
  const item = result.item.payload;
  const titleHit = matchesFor(result, "title");
  const reasonText =
    fuzzy && result.reason.field !== "title" && result.reason.field !== "subtitle"
      ? fieldText(item, result.reason.field)
      : undefined;
  return (
    <ButtonBase
      role="option"
      aria-selected={selected}
      data-ui-fuzzy-row={item.id}
      onMouseEnter={() => onHover(idx)}
      onClick={() => onSelect(item)}
      sx={{
        width: "100%",
        display: "flex",
        alignItems: "flex-start",
        gap: uiSize(8),
        px: uiSize(8),
        py: uiSize(6),
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: selected ? tokens.surface.selected : "transparent",
        boxShadow: selected ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
        textAlign: "left",
        transition: `background-color ${UI_MOTION.instant}`,
      }}
    >
      <FirstLineGlyph
        sx={{ width: uiSize(16), color: selected ? tokens.accent.fg : tokens.text.muted }}
      >
        <RowLeadingGlyph row={item} />
      </FirstLineGlyph>
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "1px" }}>
        <Box
          component="span"
          sx={{
            fontSize: UI_TYPE.md,
            lineHeight: 1.38,
            fontWeight: selected ? UI_WEIGHT.strong : UI_WEIGHT.medium,
            color: tokens.text.primary,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          <Highlighted text={item.title} indices={titleHit} tokens={tokens} />
        </Box>
        {item.subtitle ? (
          <Text role="micro" tone="muted" truncate>
            <Highlighted
              text={item.subtitle}
              indices={matchesFor(result, "subtitle")}
              tokens={tokens}
            />
          </Text>
        ) : null}
        {reasonText ? (
          <Box
            component="span"
            data-ui-fuzzy-reason={result.reason.field}
            sx={{
              display: "flex",
              alignItems: "baseline",
              gap: uiSize(5),
              minWidth: 0,
              fontSize: UI_TYPE.xs,
              color: tokens.text.muted,
            }}
          >
            <Box component="span" sx={{ flexShrink: 0, fontWeight: UI_WEIGHT.strong }}>
              {`↳ ${result.reason.label}`}
            </Box>
            <Box
              component="span"
              sx={{
                fontFamily: UI_FONT_FAMILY.mono,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                minWidth: 0,
              }}
            >
              <Highlighted
                text={reasonText}
                indices={matchesFor(result, result.reason.field)}
                tokens={tokens}
              />
            </Box>
          </Box>
        ) : null}
      </Box>
      <Box
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(6),
          flexShrink: 0,
          alignSelf: "center",
        }}
      >
        <RowTrailingBadge row={item} />
        {item.shortcut ? <Keycap keys={item.shortcut} size="xs" /> : null}
        {!fuzzy ? (
          <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.xs, textAlign: "right" }}>
            {formatRecentAge(item.lastUsedAt, now)}
          </Text>
        ) : null}
        {idx < 9 ? (
          <Keycap
            keys={String(idx + 1)}
            size="xs"
            state={!normalKeysLive ? "inactive" : selected ? "active" : "available"}
          />
        ) : null}
      </Box>
    </ButtonBase>
  );
}

function FuzzyPickerResultsList({
  results,
  activeIndex,
  query,
  fuzzy,
  now,
  tokens,
  onHover,
  onSelect,
  normalKeysLive,
}: {
  results: readonly PickerResult[];
  activeIndex: number;
  query: string;
  fuzzy: boolean;
  now: number;
  tokens: CowboyUiTokens;
  onHover: (idx: number) => void;
  onSelect: (item: FuzzyPickerItem) => void;
  normalKeysLive: boolean;
}): React.JSX.Element {
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[role="option"][aria-selected="true"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);
  return (
    <Box
      ref={listRef}
      role="listbox"
      aria-label="Picker results"
      sx={{
        width: "52%",
        minWidth: uiSize(280),
        flexShrink: 0,
        borderRight: `1px solid ${tokens.border.subtle}`,
        overflowY: "auto",
        p: uiSize(6),
        display: "flex",
        flexDirection: "column",
        gap: "2px",
      }}
    >
      {results.length === 0 ? (
        <Box
          sx={{
            py: uiSize(32),
            px: uiSize(16),
            display: "flex",
            flexDirection: "column",
            gap: uiSize(6),
            alignItems: "center",
          }}
        >
          <Text role="caption" tone="muted">{`No results for “${query}”`}</Text>
          <Text role="micro" tone="muted">
            Try fewer words, another scope (Tab), or remove a filter
          </Text>
        </Box>
      ) : (
        results.map((result, idx) => (
          <ResultRow
            key={result.item.id}
            result={result}
            idx={idx}
            selected={idx === activeIndex}
            fuzzy={fuzzy}
            now={now}
            tokens={tokens}
            onHover={onHover}
            onSelect={onSelect}
            normalKeysLive={normalKeysLive}
          />
        ))
      )}
    </Box>
  );
}

/** The search field (R2-12: leaving it, e.g. a click on a tab, is Normal mode). */
function FuzzyPickerInput({
  inputRef,
  query,
  placeholder,
  onFocusInput,
  onBlurInput,
  onQueryChange,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  placeholder: string;
  onFocusInput: () => void;
  onBlurInput: (next: Element | null) => void;
  onQueryChange: (next: string) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <input
      ref={inputRef}
      type="text"
      value={query}
      onFocus={onFocusInput}
      onBlur={(e) => onBlurInput(e.relatedTarget instanceof Element ? e.relatedTarget : null)}
      onChange={(e) => onQueryChange(e.target.value)}
      placeholder={placeholder}
      aria-label="Fuzzy search"
      spellCheck={false}
      autoComplete="off"
      style={{
        flex: 1,
        minWidth: 0,
        border: 0,
        outline: "none",
        background: "transparent",
        color: tokens.text.primary,
        fontFamily: UI_FONT_FAMILY.ui,
        // Every single-line search / command field is `base`.
        fontSize: UI_TYPE.base,
      }}
    />
  );
}

function FuzzyPickerHeader({
  vimMode,
  query,
  placeholder,
  scope,
  scopes,
  state,
  inputRef,
  onFocusInput,
  onBlurInput,
  onQueryChange,
  onScopeChange,
  onClose,
}: {
  vimMode: "insert" | "normal";
  query: string;
  placeholder: string;
  scope: string;
  scopes: readonly FuzzyPickerScope[];
  state: PickerSearchState<FuzzyPickerItem>;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFocusInput: () => void;
  onBlurInput: (next: Element | null) => void;
  onQueryChange: (next: string) => void;
  onScopeChange: (next: string) => void;
  onClose?: (() => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const activeTab = state.prefixTab ?? scope;
  return (
    <>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(8),
          px: uiSize(14),
          pt: uiSize(10),
          pb: uiSize(6),
          bgcolor: tokens.surface.panel,
          flexShrink: 0,
        }}
      >
        {/* The Vim mode is a label, not a key: no keycap (it is never pressed). */}
        <Text
          role="micro"
          tone={vimMode === "insert" ? "accent" : "muted"}
          data-ui-fuzzy-mode-badge={vimMode}
          sx={{ fontFamily: UI_FONT_FAMILY.mono, flexShrink: 0, letterSpacing: "0.04em" }}
        >
          {vimMode === "insert" ? "INSERT" : "NORMAL"}
        </Text>
        <FuzzyPickerInput
          inputRef={inputRef}
          query={query}
          placeholder={placeholder}
          onFocusInput={onFocusInput}
          onBlurInput={onBlurInput}
          onQueryChange={onQueryChange}
        />
        {/* One live Esc: in Insert it returns to Normal, so Close's Esc is dimmed. */}
        {onClose ? <CloseAction subject="search" inScope={vimMode === "normal"} onClick={onClose} /> : null}
      </Box>
      <Box
        sx={{
          px: uiSize(14),
          pb: uiSize(9),
          bgcolor: tokens.surface.panel,
          flexShrink: 0,
          minHeight: uiSize(20),
        }}
      >
        <QueryChips state={state} scopes={scopes} tokens={tokens} typing={vimMode === "insert"} />
      </Box>
      <Divider />
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(8),
          px: uiSize(12),
          py: uiSize(6),
          bgcolor: tokens.surface.subtle,
          flexShrink: 0,
        }}
      >
        <Box
          role="tablist"
          sx={{ display: "flex", alignItems: "center", gap: uiSize(4), flexWrap: "wrap" }}
        >
          {scopes.map((s) => {
            const active = s.id === activeTab;
            const count = state.counts[s.id] ?? 0;
            return (
              <ButtonBase
                key={s.id}
                role="tab"
                aria-selected={active}
                data-ui-fuzzy-scope={s.id}
                onClick={() => onScopeChange(s.id)}
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: uiSize(5),
                  height: uiSize(24),
                  px: uiSize(8),
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: active ? tokens.accent.softBg : "transparent",
                  border: `1px solid ${active ? tokens.accent.softBorder : "transparent"}`,
                  color: active
                    ? tokens.accent.fg
                    : count === 0
                      ? tokens.text.muted
                      : tokens.text.secondary,
                  fontSize: UI_TYPE.sm,
                  fontWeight: active ? UI_WEIGHT.strong : UI_WEIGHT.medium,
                  opacity: count === 0 && !active ? 0.6 : 1,
                  transition: `background-color ${UI_MOTION.instant}`,
                }}
              >
                {s.label}
                <Box
                  component="span"
                  sx={{ fontFamily: UI_FONT_FAMILY.mono, fontSize: UI_TYPE.xs, opacity: 0.8 }}
                >
                  {String(count)}
                </Box>
              </ButtonBase>
            );
          })}
        </Box>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(5) }}>
          <Keycap keys="Tab" size="xs" />
          <Text role="micro" tone="muted">
            Scope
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
    results: readonly PickerResult[];
    activeIndex: number;
    inputRef: React.RefObject<HTMLInputElement | null>;
    rootRef: React.RefObject<HTMLDivElement | null>;
    pendingG: React.MutableRefObject<number>;
    cycleScope: (dir: 1 | -1) => void;
    setQuery: (q: string) => void;
    setVimMode: (m: "insert" | "normal") => void;
    setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
    select: (item: FuzzyPickerItem, split?: boolean) => void;
    onInspectItem: ((item: FuzzyPickerItem) => void) | undefined;
    onClose: () => void;
  },
): void {
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
  const last = Math.max(0, ctx.results.length - 1);
  const anyMod = event.metaKey || event.ctrlKey || event.altKey;
  const move = (delta: number): void => {
    ctx.setActiveIndex((i) => Math.min(last, Math.max(0, i + delta)));
  };
  // `⌃⇥` / `⌘⇥` stay with the browser / OS (R3-13); bare `Tab` / `⇧Tab` cycle scope.
  if (event.key === "Tab" && !anyMod) {
    event.preventDefault();
    ctx.cycleScope(event.shiftKey ? -1 : 1);
    return;
  }
  // R3-16: a modified `Esc` (`⇧Esc` Task Manager, `⌘⇧Esc`) is not ours; a
  // held `Esc` never closes the picker it just switched to Normal.
  if (isBareEscape(event.nativeEvent)) {
    event.preventDefault();
    if (ctx.vimMode === "insert") {
      ctx.setVimMode("normal");
      // Keep focus inside the picker (K-01): its root owns Normal-mode keys.
      ctx.rootRef.current?.focus({ preventScroll: true });
    } else {
      ctx.onClose();
    }
    return;
  }
  const current = ctx.results[ctx.activeIndex]?.item.payload;
  if (event.key === "Enter" && current && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    if (event.repeat) return; // a held Enter never opens twice
    ctx.select(current, event.metaKey || event.ctrlKey);
    return;
  }
  // `⌃⇧J` etc. stay with Chrome (DevTools), K-01/R2-12.
  if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    const key = event.key.toLowerCase();
    // `⌃J/⌃K` are the intentional Vim overrides; `⌃N` (New Window) and `⌃P`
    // (Print) stay with Chrome (chromeShortcutPolicy).
    if (key === "j") return void (event.preventDefault(), move(1));
    if (key === "k") return void (event.preventDefault(), move(-1));
    if (key === "d") return void (event.preventDefault(), move(8));
    if (key === "u" && ctx.vimMode === "insert")
      return void (event.preventDefault(), ctx.setQuery(""));
    if (key === "u") return void (event.preventDefault(), move(-8));
  }
  if (event.key === "ArrowDown") return void (event.preventDefault(), move(1));
  if (event.key === "ArrowUp") return void (event.preventDefault(), move(-1));
  if (ctx.vimMode !== "normal") return;
  // Bare Normal-mode keys never claim a modified chord (⌘S, ⌘D, ⌘L…).
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key;
  // A bare modifier never completes or cancels `gg` (R2-12).
  if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta") return;
  const gArmed = ctx.pendingG.current > 0 && Date.now() - ctx.pendingG.current < 1000;
  ctx.pendingG.current = 0;
  if (gArmed) {
    // `gg` jumps to the top; any other continuation is consumed (FOCUS.md
    // "Sequential chords").
    event.preventDefault();
    if (key === "g") ctx.setActiveIndex(0);
    return;
  }
  if (key === "j" || key === "J") return void (event.preventDefault(), move(1));
  if (key === "k" || key === "K") return void (event.preventDefault(), move(-1));
  if (key === "g") {
    event.preventDefault();
    if (!event.repeat) ctx.pendingG.current = Date.now();
    return;
  }
  if (key === "G") return void (event.preventDefault(), ctx.setActiveIndex(last));
  if (key === "/" || key === "i" || key === "a") {
    event.preventDefault();
    ctx.setVimMode("insert");
    return;
  }
  if ((key === "l" || key === "L") && current)
    return void (event.preventDefault(), ctx.select(current));
  if ((key === "s" || key === "S") && current && ctx.onInspectItem) {
    event.preventDefault();
    ctx.onInspectItem(current);
    return;
  }
  if (key >= "1" && key <= "9") {
    const picked = ctx.results[Number(key) - 1]?.item.payload;
    if (picked) {
      event.preventDefault();
      ctx.select(picked);
    }
  }
}

/**
 * R2-12: focus left the search field — Normal mode, and the picker keeps the
 * keys: a click that focused nothing hands them to the root (no Insert trap).
 */
function leaveInsert(
  rootRef: React.RefObject<HTMLDivElement | null>,
  next: Element | null,
  setVimMode: (mode: "insert" | "normal") => void,
): void {
  setVimMode("normal");
  if (next && rootRef.current?.contains(next)) return;
  // R3-13: only a click that focused nothing (focus fell to <body>) hands the
  // keys to the root. Focus that legitimately moved elsewhere (another
  // window, a host control, DevTools) is never pulled back.
  if (next) return;
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) rootRef.current?.focus({ preventScroll: true });
  });
}

/**
 * Global fuzzy picker (FOCUS.md "Recent" / `␣␣`): sessions, docs, surfaces,
 * commands and settings in one searchable list. Empty query ranks by
 * frecency; typing runs `searchFuzzy` (optimal alignment, acronyms, typo
 * tolerance, pinyin, facets, fzf operators, scope prefixes). The query is
 * echoed as chips, each tab counts its matches, and a row that matched in a
 * non-title field says where (`↳ Branch feat/…`).
 */
const DEFAULT_SCOPES: readonly FuzzyPickerScope[] = [
  { id: "all", label: "All" },
  { id: "sessions", label: "Sessions" },
  { id: "docs", label: "Docs" },
  { id: "surfaces", label: "Surfaces" },
  { id: "commands", label: "Commands" },
];

function fuzzyPickerRootSx(tokens: CowboyUiTokens, sx: SxProps<Theme> | undefined): SxProps<Theme> {
  return [
    {
      display: "flex",
      flexDirection: "column",
      width: `min(${uiSize(1060)}, calc(100vw - 48px))`,
      height: `min(${uiSize(680)}, calc(100vh - 72px))`,
      bgcolor: tokens.surface.elevated,
      border: `1px solid ${tokens.border.strong}`,
      borderRadius: `${String(UI_RADIUS.panel)}px`,
      boxShadow: tokens.shadow.overlay,
      overflow: "hidden",
      outline: "none",
    },
    ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
  ] as SxProps<Theme>;
}

export function FuzzyPicker({
  items,
  scopes = DEFAULT_SCOPES,
  initialScope = "all",
  placeholder = "Search sessions, docs, commands and settings…",
  now = Date.now(),
  onSelect,
  onSelectSplit,
  onInspectItem,
  onClose,
  sx,
}: FuzzyPickerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pendingG = useRef(0);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState(initialScope);
  const [vimMode, setVimMode] = useState<"insert" | "normal">("insert");
  const [activeIndex, setActiveIndex] = useState(0);

  const search = useMemo(
    () => createPickerSearch(items, { now, frecency: loadFrecency() }),
    [items, now],
  );
  const state = useMemo(() => search(query, scope), [search, query, scope]);
  const fuzzy = state.query.groups.length > 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [query, scope]);

  useEffect(() => {
    if (vimMode === "insert") inputRef.current?.focus();
  }, [vimMode]);

  const cycleScope = (dir: 1 | -1): void => {
    const idx = Math.max(0, scopes.findIndex((s) => s.id === scope));
    const next = scopes[(idx + dir + scopes.length) % scopes.length];
    if (next) setScope(next.id);
  };

  const select = (item: FuzzyPickerItem, split = false): void => {
    rememberUse(item.id, now);
    if (split && onSelectSplit) onSelectSplit(item);
    else onSelect(item);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    handleFuzzyPickerKeyDown(event, {
      vimMode,
      query,
      results: state.results,
      activeIndex,
      inputRef,
      rootRef,
      pendingG,
      cycleScope,
      setQuery,
      setVimMode,
      setActiveIndex,
      select,
      onInspectItem,
      onClose,
    });
  };

  return (
    <Box
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Search"
      tabIndex={-1}
      data-ui-fuzzy-picker={fuzzy ? "fuzzy" : "recent"}
      data-ui-fuzzy-mode={vimMode}
      // R3-13/L82: the one exclusive-layer marker — no router acts behind it.
      data-ui-exclusive-layer=""
      onKeyDown={handleKeyDown}
      sx={fuzzyPickerRootSx(tokens, sx)}
    >
      <FuzzyPickerHeader
        vimMode={vimMode}
        query={query}
        placeholder={placeholder}
        scope={scope}
        scopes={scopes}
        state={state}
        inputRef={inputRef}
        onFocusInput={() => setVimMode("insert")}
        onBlurInput={(next) => leaveInsert(rootRef, next, setVimMode)}
        onClose={onClose}
        onQueryChange={setQuery}
        onScopeChange={setScope}
      />

      <Divider />

      <Box sx={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
        <FuzzyPickerResultsList
          results={state.results}
          activeIndex={activeIndex}
          query={query}
          fuzzy={fuzzy}
          now={now}
          tokens={tokens}
          onHover={setActiveIndex}
          onSelect={(item) => select(item)}
          normalKeysLive={vimMode === "normal"}
        />

        <FuzzyPickerPreview
          result={state.results[activeIndex]}
          tokens={tokens}
          now={now}
          onSelect={(item) => select(item)}
          onSelectSplit={onSelectSplit ? (item) => select(item, true) : undefined}
          onInspectItem={onInspectItem}
          normalKeysLive={vimMode === "normal"}
        />
      </Box>

      <Divider />
      {/* R3-13/L74: in Insert, `Esc` returns to Normal — the footer's
          `Esc Normal` owns it and every Close `Esc` (header, host) dims; in
          Normal the header CloseAction is the one live `Esc`. */}
      <KeyClaim keys={["Esc"]} active={vimMode === "insert"}>
      <FuzzyPickerFooter
        vimMode={vimMode}
        sortMode={fuzzy ? "fuzzy" : "recent"}
        count={state.results.length}
        total={items.length}
        canSplit={onSelectSplit !== undefined}
        canInspect={onInspectItem !== undefined}
        hasPreview={state.results[activeIndex] !== undefined}
      />
      </KeyClaim>
    </Box>
  );
}
