import { ScrollEdges } from "@cowboy/app-shell";
import {
  Box,
  List,
  ListItemButton,
  ListItemText,
  Typography,
  Unstable_TrapFocus as FocusTrap,
} from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uiSize } from "../../ui/tokens/designTokens";
import { useUiTokens } from "../../ui/primitives/useUiTokens";
import {
  InputPickerFooter,
  InputPickerSearchBar,
  inputPickerRowSx,
} from "../../ui/workbench/InputPickerChrome";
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
import { desktopImeOwnsKey, shortcutKey } from "./imeShortcut";
import {
  consumeInputPickerKey,
  INPUT_PICKER_CLAIMS,
  inputPickerMotionDelta,
  inputPickerMotionKey,
} from "./inputPickerNavigation";
import { useDesktopPaletteItems } from "./useDesktopPaletteItems";

interface PaletteControls {
  readonly entries: readonly DesktopPaletteItem[];
  readonly query: string;
  readonly selected: number;
  setQuery: (query: string) => void;
  setSelected: React.Dispatch<React.SetStateAction<number>>;
  run: (item: DesktopPaletteItem) => void;
}

function handlePaletteKeyDown(
  event: React.KeyboardEvent<HTMLDivElement>,
  { entries, query, selected, setQuery, setSelected, run }: PaletteControls,
  onClose: () => void,
): void {
  const native = event.nativeEvent;
  if (desktopImeOwnsKey(native)) {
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
  if (!fromSearch) return;
  if (bare && key === "ArrowDown") {
    consumeInputPickerKey(event);
    move(1);
  } else if (bare && key === "ArrowUp") {
    consumeInputPickerKey(event);
    move(-1);
  } else if (key === "Enter" && !event.altKey && !event.shiftKey) {
    consumeInputPickerKey(event);
    activate();
  }
}

function PaletteSearch({
  query,
  setQuery,
}: Pick<PaletteControls, "query" | "setQuery">): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <Box sx={{ p: uiSize(8) }}>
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
  const tokens = useUiTokens();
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
      sx={{ maxHeight: "min(52vh, 460px)", overflowY: "auto", px: uiSize(6), pt: 0 }}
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
          onFocus={() => setSelected(index)}
          sx={inputPickerRowSx(tokens, index === selected && item.available)}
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
    if (
      !entries[selected] ||
      (!entries[selected].available && entries.some((entry) => entry.available))
    ) {
      setSelected(firstSelectablePaletteIndex(entries));
    }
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
              <Box
                data-desktop-modal-keys="own"
                data-desktop-keys="own"
                data-desktop-claims={INPUT_PICKER_CLAIMS}
                onKeyDownCapture={(event) => handlePaletteKeyDown(event, controls, onClose)}
                sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}
              >
                <PaletteSearch {...controls} />
                <PaletteList key={initialScope} {...controls} />
                <InputPickerFooter
                  hints={[
                    { keys: "⌃J/K", label: "Move" },
                    { keys: "⌃D/U", label: "Half page" },
                    { keys: "⌃H", label: query ? "Clear" : "Close" },
                    { keys: "⌃L/↵", label: "Run" },
                  ]}
                />
              </Box>
            </Overlay>
          </Box>
        </FocusTrap>
      </ModalLayer>
    </Box>,
    document.body,
  );
}
