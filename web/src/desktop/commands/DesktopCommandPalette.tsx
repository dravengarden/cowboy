import { ScrollEdges } from "@cowboy/app-shell";
import FocusTrap from "@mui/material/Unstable_TrapFocus";
import { Search } from "@mui/icons-material";
import { Box, InputBase, List, ListItemButton, ListItemText, Typography } from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { desktopSize } from "../../surface/desktopSize";
import { UI_ICON } from "../../ui/tokens/designTokens";
import { useProgressiveRows } from "../../ui/workbench/FuzzyPickerViews";
import { Overlay, ModalLayer } from "../../ui/workbench/Overlay";
import {
  createPickerSearch,
  loadFrecency,
  rememberUse,
} from "../../ui/workbench/fuzzyPickerSearch";
import { firstSelectablePaletteIndex, stepPaletteSelection } from "./commandPaletteModel";
import { isBrowserChord } from "./desktopKeyOwnership";
import type { DesktopPaletteItem } from "./desktopPaletteItems";
import { DesktopShortcut } from "./DesktopKeycap";
import { desktopImeOwnsKey } from "./imeShortcut";
import { useDesktopPaletteItems } from "./useDesktopPaletteItems";

interface PaletteControls {
  readonly entries: readonly DesktopPaletteItem[];
  readonly query: string;
  readonly selected: number;
  setQuery: (query: string) => void;
  setSelected: React.Dispatch<React.SetStateAction<number>>;
  run: (item: DesktopPaletteItem) => void;
}

function PaletteSearch({
  entries,
  query,
  selected,
  setQuery,
  setSelected,
  run,
}: PaletteControls): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        borderBottom: 1,
        borderColor: "divider",
        px: 1.5,
        minHeight: desktopSize(44),
      }}
    >
      <Search aria-hidden sx={{ flexShrink: 0, color: "text.secondary", fontSize: UI_ICON.sm }} />
      <InputBase
        inputRef={input}
        autoFocus
        fullWidth
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (desktopImeOwnsKey(event.nativeEvent) || isBrowserChord(event.nativeEvent)) return;
          const ctrlNav = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
          // Preserve the native macOS text-navigation aliases Ctrl+N/P, but
          // on Windows/Linux Ctrl+N/P belong to Chrome, not the picker.
          if (
            event.key === "ArrowDown" ||
            (ctrlNav && (event.code === "KeyJ" || event.code === "KeyN"))
          ) {
            event.preventDefault();
            setSelected((value) => stepPaletteSelection(entries, value, 1));
          } else if (
            event.key === "ArrowUp" ||
            (ctrlNav && (event.code === "KeyK" || event.code === "KeyP"))
          ) {
            event.preventDefault();
            setSelected((value) => stepPaletteSelection(entries, value, -1));
          } else if (event.key === "Enter" && !event.repeat && !event.altKey && !event.shiftKey) {
            const item = entries[selected];
            if (item?.available) {
              event.preventDefault();
              run(item);
            }
          }
        }}
        placeholder="Search sessions, docs, commands and settings…"
        inputProps={{
          "aria-label": "Search",
          "data-desktop-vim": "off",
          "data-desktop-escape": "close",
        }}
        sx={{ minWidth: 0 }}
      />
    </Box>
  );
}

function PaletteList({
  entries,
  query,
  selected,
  setSelected,
  run,
}: PaletteControls): React.JSX.Element {
  const list = useRef<HTMLUListElement>(null);
  const { limit, onScroll } = useProgressiveRows(query, selected);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-palette-index="${String(selected)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected, entries.length]);
  return (
    <List
      ref={list}
      onScroll={onScroll}
      dense
      sx={{ maxHeight: "min(52vh, 460px)", overflowY: "auto", pt: 1 }}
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
          data-palette-index={index}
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
          sx={{ borderRadius: 1.5 }}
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
          {item.kind === "command" && (item.command.shortcut || item.command.sequence) && (
            <DesktopShortcut
              shortcut={item.command.shortcut ?? item.command.sequence?.join(" → ") ?? ""}
              availability={item.available ? "available" : "inactive"}
            />
          )}
        </ListItemButton>
      ))}
      <ScrollEdges />
    </List>
  );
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
  const { registry, items } = useDesktopPaletteItems(!!onOpenItem);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const openedAt = useRef(Date.now());
  const frecency = useMemo(() => loadFrecency(), []);
  const search = useMemo(
    () => createPickerSearch(items, { now: openedAt.current, frecency }),
    [items, frecency],
  );
  const entries = useMemo(
    () =>
      search(query, initialScope)
        .results.map((result) => result.item.payload)
        .sort((a, b) => Number(b.available) - Number(a.available)),
    [search, query, initialScope],
  );
  useEffect(() => {
    setSelected(firstSelectablePaletteIndex(entries));
  }, [query, initialScope]); // Re-anchor search, not every live update.
  useEffect(() => {
    if (!entries[selected]?.available) setSelected(firstSelectablePaletteIndex(entries));
  }, [entries, selected]);
  const run = (item: DesktopPaletteItem): void => {
    if (!item.available || !items.includes(item)) return;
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
  const controls = { entries, query, selected, setQuery, setSelected, run };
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
            >
              <Box data-desktop-modal-keys="own" data-desktop-keys="own">
                <PaletteSearch {...controls} />
                <PaletteList key={initialScope} {...controls} />
              </Box>
            </Overlay>
          </Box>
        </FocusTrap>
      </ModalLayer>
    </Box>,
    document.body,
  );
}
