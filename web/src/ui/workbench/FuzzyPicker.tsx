import { Box, type SxProps, type Theme } from "@mui/material";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { UI_RADIUS, type CowboyUiTokens, type UiTone, uiSize } from "../tokens/designTokens";
import { isBareEscape } from "../primitives/KeyScope";
import { KeyClaim } from "../primitives/KeyClaim";
import { Divider } from "../primitives/layout";
import { useUiTokens } from "../primitives/useUiTokens";
import { type FuzzyRankableItem, type FuzzySearchResult } from "./fuzzyScore";
import { createPickerSearch, loadFrecency, rememberUse } from "./fuzzyPickerSearch";

import { FuzzyPickerPreview } from "./FuzzyPickerPreview";
import { FuzzyPickerFooter, FuzzyPickerResultsList, FuzzyPickerHeader } from "./FuzzyPickerViews";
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

export type PickerResult = FuzzySearchResult<FuzzyPickerItem>;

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
    if (active === null || active === document.body)
      rootRef.current?.focus({ preventScroll: true });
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
    const idx = Math.max(
      0,
      scopes.findIndex((s) => s.id === scope),
    );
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
