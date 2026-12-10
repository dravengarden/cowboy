import { desktopCommandShortcut } from "./workspaceShortcuts";
import { ScrollEdges } from "@cowboy/app-shell";
import {
  Box,
  List,
  ListItemButton,
  ListItemText,
  Typography,
  Unstable_TrapFocus as FocusTrap,
} from "@mui/material";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uiSize } from "../../ui/tokens/designTokens";
import { useUiTokens } from "../../ui/primitives/useUiTokens";
import { InputPickerSearchBar, inputPickerRowSx } from "../../ui/workbench/InputPickerChrome";
import { useProgressiveRows } from "../../ui/workbench/FuzzyPickerViews";
import {
  Overlay,
  ModalLayer,
  useModalCockpit,
  type ModalCockpitFocus,
} from "../../ui/workbench/Overlay";
import { ModalPane, modalPaneActive } from "../modalCockpitViews";
import { modalItemPaint } from "../modalCockpit";
import { SegmentedTabs } from "../../SegmentedTabs";
import {
  createPickerSearch,
  loadFrecency,
  rememberUse,
} from "../../ui/workbench/fuzzyPickerSearch";
import { firstSelectablePaletteIndex, stepPaletteSelection } from "./commandPaletteModel";
import { isBrowserChord } from "./desktopKeyOwnership";
import { comparePalettePriority, type DesktopPaletteItem } from "./desktopPaletteItems";
import { DesktopShortcut } from "./DesktopKeycap";
import { desktopImeOwnsKey, shortcutKey } from "./imeShortcut";
import {
  consumeInputPickerKey,
  inputPickerMotionDelta,
  inputPickerMotionKey,
} from "./inputPickerNavigation";
import { useDesktopPaletteItems } from "./useDesktopPaletteItems";
import { popupListChordMotion } from "./menuNavigation";

interface PaletteControls {
  readonly entries: readonly DesktopPaletteItem[];
  readonly query: string;
  readonly selected: number;
  readonly listId: string;
  readonly go: { current: number | null };
  setQuery: (query: string) => void;
  setSelected: React.Dispatch<React.SetStateAction<number>>;
  run: (item: DesktopPaletteItem) => void;
}

function handlePaletteKeyDown(
  event: React.KeyboardEvent<HTMLDivElement>,
  { entries, query, selected, go, setQuery, setSelected, run }: PaletteControls,
  onClose: () => void,
): void {
  if (event.defaultPrevented) return;
  const native = event.nativeEvent;
  if (desktopImeOwnsKey(native)) {
    go.current = null;
    event.stopPropagation();
    return;
  }
  const move = (delta: number) =>
    setSelected((value) => {
      // Skip unavailable commands on each step, including during paging.
      for (let step = 0; step < Math.abs(delta); step++) {
        value = stepPaletteSelection(entries, value, delta > 0 ? 1 : -1);
      }
      return value;
    });
  const activate = () => {
    const item = entries[selected];
    if (!event.repeat && item?.available) run(item);
  };
  const motion = inputPickerMotionKey(native);
  if (!motion && isBrowserChord(native)) return;
  const fromSearch = event.target instanceof HTMLInputElement;
  const ctrlNav = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  // Keep native macOS Ctrl+N/P as aliases of Ctrl+J/K. Browser policy leaves
  // New Window and Print to Chrome on Windows/Linux.
  const down = ctrlNav && (event.code === "KeyJ" || event.code === "KeyN");
  const up = ctrlNav && (event.code === "KeyK" || event.code === "KeyP");
  if (motion || (fromSearch && (down || up))) {
    go.current = null;
    consumeInputPickerKey(event);
    if (motion === "h") {
      if (event.repeat) return;
      if (query) setQuery("");
      else onClose();
    } else if (motion === "l") activate();
    else if (down || up) move(down ? 1 : -1);
    else if (motion) move(inputPickerMotionDelta(motion));
    return;
  }
  const key = shortcutKey(native);
  const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  if (bare && key === "Escape") {
    consumeInputPickerKey(event);
    if (!event.repeat) onClose();
    return;
  }
  const inResults =
    event.target instanceof Element && !!event.target.closest("[data-modal-pane='results']");
  if (!fromSearch && !inResults) return;
  const alias = popupListChordMotion(native, go, { search: fromSearch });
  if (inResults && (alias === "g" || alias === "Home" || alias === "End")) {
    consumeInputPickerKey(event);
    if (alias === "Home") setSelected(firstSelectablePaletteIndex(entries));
    else if (alias === "End") {
      const last = entries.findLastIndex((entry) => entry.available);
      setSelected(last < 0 ? Math.max(0, entries.length - 1) : last);
    }
    return;
  }
  if (inResults && bare && key === "h") {
    consumeInputPickerKey(event);
    if (!event.repeat) onClose();
    return;
  }
  if (bare && (key === "ArrowDown" || (inResults && key === "j"))) {
    consumeInputPickerKey(event);
    move(1);
  } else if (bare && (key === "ArrowUp" || (inResults && key === "k"))) {
    consumeInputPickerKey(event);
    move(-1);
  } else if (
    (key === "Enter" || (inResults && bare && key === "l")) &&
    !event.altKey &&
    !event.shiftKey
  ) {
    consumeInputPickerKey(event);
    activate();
  } else if (inResults && bare && key === "/") {
    consumeInputPickerKey(event);
    event.currentTarget
      .querySelector<HTMLInputElement>("[data-modal-pane='search'] input")
      ?.focus();
  }
}

function PaletteSearch({
  entries,
  query,
  selected,
  listId,
  setQuery,
}: Pick<
  PaletteControls,
  "entries" | "query" | "selected" | "listId" | "setQuery"
>): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <ModalPane
      pane="search"
      label="Filter"
      order={0}
      entry="input"
      entryMode="input"
      sx={{ p: uiSize(5), flexShrink: 0 }}
    >
      <InputPickerSearchBar
        inputRef={input}
        autoFocus
        fullWidth
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search sessions, docs, commands and settings…"
        inputProps={{
          "aria-label": "Search",
          "data-desktop-vim": "off",
          "data-desktop-escape": "close",
          "data-desktop-claims": "j k d u",
          "aria-controls": listId,
          "aria-activedescendant": entries[selected] ? `${listId}-${selected}` : undefined,
        }}
        sx={{ minWidth: 0 }}
      />
    </ModalPane>
  );
}

function PaletteList({
  entries,
  query,
  selected,
  listId,
  setSelected,
  run,
}: PaletteControls): React.JSX.Element {
  const tokens = useUiTokens();
  const focused = modalPaneActive(useModalCockpit(), "results");
  const list = useRef<HTMLUListElement>(null);
  const { limit, onScroll } = useProgressiveRows(query, selected);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-palette-index="${String(selected)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected, entries.length]);
  return (
    <ModalPane
      pane="results"
      label="Results"
      order={2}
      entry="self"
      id={listId}
      role="listbox"
      aria-label="Search results"
      aria-activedescendant={entries[selected]?.available ? `${listId}-${selected}` : undefined}
      sx={{ display: "flex", flexDirection: "column", overflow: "hidden", minHeight: uiSize(80) }}
    >
      <List
        ref={list}
        onScroll={onScroll}
        role="presentation"
        dense
        sx={{ maxHeight: "min(52vh, 460px)", overflowY: "auto", px: uiSize(6), py: uiSize(5) }}
      >
        {entries.length === 0 && (
          <Typography
            data-palette-empty
            variant="body2"
            color="text.secondary"
            sx={{ px: 1.5, py: 3, textAlign: "center" }}
          >
            {query.trim() ? `No items match “${query.trim()}”.` : "No items available."}
          </Typography>
        )}
        {entries.slice(0, limit).map((item, index) => (
          <ListItemButton
            disableRipple
            key={item.id}
            id={`${listId}-${index}`}
            data-palette-index={index}
            role="option"
            aria-selected={item.available && index === selected}
            tabIndex={-1}
            data-modal-cursor={focused && index === selected && item.available ? "true" : undefined}
            selected={item.available && index === selected}
            disabled={!item.available}
            onMouseMove={(event) => {
              if (!item.available) return;
              const prev = lastPointer.current;
              if (prev?.x === event.clientX && prev.y === event.clientY) return;
              lastPointer.current = { x: event.clientX, y: event.clientY };
              setSelected(index);
            }}
            onClick={() => run(item)}
            onFocus={() => setSelected(index)}
            sx={{
              ...inputPickerRowSx(tokens, index === selected && item.available),
              ...modalItemPaint(
                tokens,
                focused && index === selected && item.available,
                index === selected && item.available,
              ),
            }}
          >
            <ListItemText
              primary={item.title}
              secondary={
                !item.available && item.kind === "command"
                  ? typeof item.command.disabledReason === "function"
                    ? item.command.disabledReason()
                    : (item.command.disabledReason ?? "Unavailable")
                  : (item.subtitle ?? item.category)
              }
            />
            {item.kind === "command" && desktopCommandShortcut(item.command) && (
              <DesktopShortcut
                shortcut={desktopCommandShortcut(item.command) ?? ""}
                availability={item.available ? "available" : "inactive"}
              />
            )}
          </ListItemButton>
        ))}
        <ScrollEdges />
      </List>
    </ModalPane>
  );
}

const PALETTE_SCOPES = [
  { value: "all", label: "All" },
  { value: "sessions", label: "Sessions" },
  { value: "docs", label: "Docs" },
  { value: "commands", label: "Commands" },
  { value: "settings", label: "Settings" },
] as const;

function paletteHints(focus: ModalCockpitFocus) {
  if (focus.pane === "scope") return [{ keys: "h/l", label: "Scope" }];
  return [
    { keys: focus.pane === "search" ? "⌃J/K" : "j/k", label: "Move" },
    { keys: "⌃D/U", label: "Half page" },
    { keys: focus.pane === "search" ? "↵" : "l/↵", label: "Run" },
    ...(focus.pane === "results" ? [{ keys: "/", label: "Filter" }] : []),
  ];
}

/** One global fuzzy search, including the old command-only embedding: live
 * rows use the shared picker ranking (pinyin, facets, scope prefixes, MRU).
 * ModalLayer's own KeyClaim/KeyLayerGate govern the exclusive layer. */
export function DesktopCommandPalette({
  onClose,
  onOpenItem,
  initialScope = "all",
}: {
  onClose: () => void;
  onOpenItem?: ((key: string) => void) | undefined;
  initialScope?: "all" | "sessions";
}): React.JSX.Element {
  const { registry, items, openPinnedReview } = useDesktopPaletteItems(!!onOpenItem);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<string>(initialScope);
  useEffect(() => setScope(initialScope), [initialScope]);
  const [selected, setSelected] = useState(0);
  const listId = useId();
  const go = useRef<number | null>(null);
  const openedAt = useRef(Date.now());
  const frecency = useMemo(() => loadFrecency(), []);
  const search = useMemo(
    () => createPickerSearch(items, { now: openedAt.current, frecency }),
    [items, frecency],
  );
  const found = useMemo(() => search(query, scope), [search, query, scope]);
  const activeScope = found.prefixTab ?? scope;
  const entries = useMemo(
    () =>
      found.results
        .map((result) => result.item.payload)
        .sort(comparePalettePriority),
    [found],
  );
  useEffect(() => {
    go.current = null;
    setSelected(firstSelectablePaletteIndex(entries));
  }, [query, scope]); // Re-anchor search, not every live update.
  useEffect(() => {
    if (
      !entries[selected] ||
      (!entries[selected].available && entries.some((entry) => entry.available))
    ) {
      setSelected(firstSelectablePaletteIndex(entries));
    }
  }, [entries, selected]);
  const run = (item: DesktopPaletteItem): void => {
    if (!item.available || !items.includes(item)) return;
    if (item.kind === "review") {
      rememberUse(item.id, Date.now());
      onClose();
      void openPinnedReview(item.pick);
      return;
    }
    if (item.kind === "workspace") {
      rememberUse(item.id, Date.now());
      onClose();
      onOpenItem?.(item.key);
      return;
    }
    // Stale command rows (e.g. a changed permission request) cannot execute.
    if (registry.list().find((command) => command.id === item.command.id) !== item.command) return;
    if (registry.execute(item.command.id, { anyScope: true })) {
      rememberUse(item.id, Date.now());
      onClose();
    }
  };
  const controls = { entries, query, selected, listId, go, setQuery, setSelected, run };
  const scopeLabel =
    PALETTE_SCOPES.find((option) => option.value === activeScope)?.label ?? activeScope;
  const changeScope = (next: string) => {
    setScope(next);
    if (found.prefixTab) setQuery(query.slice(1).trimStart());
  };
  return createPortal(
    <Box
      data-desktop-palette=""
      sx={{ position: "fixed", inset: 0, zIndex: (theme) => theme.zIndex.modal + 1 }}
    >
      <ModalLayer onDismiss={onClose} closeOnEscape>
        <FocusTrap open>
          <Box tabIndex={-1} sx={{ minHeight: 0, maxWidth: "100%", outline: "none" }}>
            <Overlay
              intent="picker"
              title="Search"
              subtitle="@ sessions · # docs · > commands · : settings"
              bodyPadding={false}
              onClose={onClose}
              shortcuts={paletteHints}
              statusDetail={`${scopeLabel} · ${entries.length} results`}
            >
              <Box
                data-desktop-modal-keys="own"
                data-desktop-keys="own"
                onKeyDownCapture={(event) => handlePaletteKeyDown(event, controls, onClose)}
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  minHeight: 0,
                  gap: uiSize(6),
                  p: uiSize(8),
                }}
              >
                <PaletteSearch {...controls} />
                <ModalPane
                  pane="scope"
                  label="Scope"
                  order={1}
                  entry="[aria-selected='true']"
                  sx={{ p: uiSize(4), overflowX: "auto", flexShrink: 0 }}
                >
                  <SegmentedTabs
                    value={activeScope}
                    onChange={changeScope}
                    aria-label="Search scope"
                    vimKeys
                    options={PALETTE_SCOPES}
                  />
                </ModalPane>
                <PaletteList {...controls} />
              </Box>
            </Overlay>
          </Box>
        </FocusTrap>
      </ModalLayer>
    </Box>,
    document.body,
  );
}
