import { UI_ICON, UI_WEIGHT, uiSize } from "../../ui/tokens/designTokens";
import { ScrollEdges } from "@cowboy/app-shell";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Box, ButtonBase, Stack, Typography, Unstable_TrapFocus as FocusTrap } from "@mui/material";
import { ChatBubbleOutline, DescriptionOutlined } from "@mui/icons-material";
import { ProviderIcon } from "../../ProviderIcon";
import { useUiTokens } from "../../ui/primitives/useUiTokens";
import {
  InputPickerFooter,
  InputPickerSearchBar,
  inputPickerRowSx,
  type InputPickerHint,
} from "../../ui/workbench/InputPickerChrome";
import { ModalLayer, Overlay } from "../../ui/workbench/Overlay";
import { KeyClaim } from "../../ui/primitives/KeyClaim";
import type { DesktopRecentItem } from "../sessionVisits";
import { DesktopKeycap } from "./DesktopKeycap";
import { isBrowserChord } from "./desktopKeyOwnership";
import { desktopImeOwnsKey, shortcutKey } from "./imeShortcut";
import {
  consumeInputPickerKey,
  INPUT_PICKER_CLAIMS,
  inputPickerMotionDelta,
  inputPickerMotionKey,
} from "./inputPickerNavigation";

/** `now`, `5m`, `3h`, `2d`: how long ago the item was last opened. */
export function desktopRecentAge(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)}h`;
  return `${String(Math.floor(hours / 24))}d`;
}

/** The digit a physical key selects (`1`…`9`, top row or keypad), else null. */
export function desktopRecentDigit(code: string): number | null {
  const match = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  return match ? Number(match[1]) : null;
}

/** Multi-token case-insensitive filter over recent items' title and detail. */
export function filterRecentItems(
  items: readonly DesktopRecentItem[],
  query: string,
): DesktopRecentItem[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...items];
  return items.filter((item) => {
    const haystack = `${item.title} ${item.detail ?? ""} ${item.kind}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Safe index stepping that never produces `-1` on an empty list. */
export function stepRecentIndex(
  count: number,
  current: number,
  action: "next" | "prev" | "first" | "last",
): number {
  if (count <= 0) return 0;
  const last = count - 1;
  if (action === "first") return 0;
  if (action === "last") return last;
  if (action === "next") return current >= last ? 0 : current + 1;
  return current <= 0 ? last : current - 1;
}

/** A step wraps like the existing Recent list; paging clamps at its ends. */
export function moveRecentIndex(count: number, current: number, delta: number): number {
  if (Math.abs(delta) === 1) return stepRecentIndex(count, current, delta > 0 ? "next" : "prev");
  return Math.max(0, Math.min(count - 1, current + delta));
}

export function recentFilterKeyAction(event: KeyboardEvent): number | "cancel" | "choose" | null {
  const motion = inputPickerMotionKey(event);
  if (motion === "h") return "cancel";
  if (motion === "l") return "choose";
  if (motion) return inputPickerMotionDelta(motion);
  if (isBrowserChord(event)) return null;
  const key = shortcutKey(event);
  if (key === null || event.metaKey || event.altKey || event.shiftKey) return null;
  if (event.ctrlKey) {
    if (key === "n") return 1;
    if (key === "p") return -1;
    return null;
  }
  if (key === "Escape") return "cancel";
  if (key === "Enter") return "choose";
  if (key === "ArrowDown") return 1;
  if (key === "ArrowUp") return -1;
  return null;
}

/**
 * Recent (`␣O`): the jump list of Sessions and Drafts this device opened,
 * newest first (FOCUS.md "Recent"). It opens on the previous item, so
 * `␣O` `Enter` equals `␣⇥`. Digits open a row at once; `J/K` move, `/` filters,
 * `L` or `Enter` open, `H` or `Esc` close.
 */
export function DesktopRecentDialog({
  open,
  items,
  onClose,
  onOpen,
}: {
  open: boolean;
  items: readonly DesktopRecentItem[];
  onClose: () => void;
  onOpen: (key: string) => void;
}): React.JSX.Element | null {
  if (!open) return null;
  return <DesktopRecentDialogContent items={items} onClose={onClose} onOpen={onOpen} />;
}

function handleRecentDialogKeyDown(
  event: React.KeyboardEvent<HTMLDivElement>,
  count: number,
  selected: number,
  setSelected: React.Dispatch<React.SetStateAction<number>>,
  choose: (index: number) => void,
  onClose: () => void,
  onStartFilter: () => void,
  pendingGo: React.MutableRefObject<number>,
): void {
  const native = event.nativeEvent;
  if (desktopImeOwnsKey(native)) {
    event.stopPropagation();
    return;
  }
  const motion = inputPickerMotionKey(native);
  if (motion) {
    consumeInputPickerKey(event);
    pendingGo.current = 0;
    if (motion === "h") {
      if (!event.repeat) onClose();
    } else if (motion === "l") {
      if (!event.repeat) choose(selected);
    } else setSelected((index) => moveRecentIndex(count, index, inputPickerMotionDelta(motion)));
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const digit = desktopRecentDigit(event.code);
  const key = shortcutKey(native);
  if (key === null) return;
  const now = Date.now();
  const armed = pendingGo.current > 0 && now - pendingGo.current <= 1200;
  if (armed) {
    if (["Shift", "Control", "Meta", "Alt", "AltGraph"].includes(key)) return;
    pendingGo.current = 0;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && key === "g" && count > 0) setSelected(0);
    return;
  }
  pendingGo.current = 0;
  if (key === "g") {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) pendingGo.current = now;
    return;
  }
  let handled = true;
  if (key === "/") onStartFilter();
  else if (key === "h" || (key === "Escape" && !event.shiftKey)) {
    if (!event.repeat) onClose();
  } else if (count <= 0) {
    handled =
      digit !== null ||
      key === "j" ||
      key === "k" ||
      key === "ArrowDown" ||
      key === "ArrowUp" ||
      key === "Home" ||
      key === "End" ||
      key === "Tab" ||
      key === "G" ||
      key === "l" ||
      key === "Enter";
  } else if (digit !== null) choose(digit - 1);
  else if (key === "j" || key === "ArrowDown" || (key === "Tab" && !event.shiftKey)) {
    setSelected((index) => stepRecentIndex(count, index, "next"));
  } else if (key === "k" || key === "ArrowUp" || key === "Tab") {
    setSelected((index) => stepRecentIndex(count, index, "prev"));
  } else if (key === "Home") setSelected(0);
  else if (key === "End" || key === "G") setSelected(stepRecentIndex(count, selected, "last"));
  else if (key === "l" || key === "Enter") choose(selected);
  else handled = false;
  if (handled) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function RecentFilterBar({
  inputRef,
  query,
  selected,
  onQueryChange,
  onStep,
  onChoose,
  onCancel,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  selected: number;
  onQueryChange: (value: string) => void;
  onStep: (delta: number) => void;
  onChoose: (index: number) => void;
  onCancel: () => void;
}): React.JSX.Element {
  return (
    <Box sx={{ px: uiSize(8), pt: uiSize(6), pb: uiSize(4) }}>
      <InputPickerSearchBar
        inputRef={inputRef}
        fullWidth
        value={query}
        onChange={(event): void => onQueryChange(event.target.value)}
        onKeyDown={(event): void => {
          if (desktopImeOwnsKey(event.nativeEvent)) {
            event.stopPropagation();
            return;
          }
          const action = recentFilterKeyAction(event.nativeEvent);
          if (action === null) return;
          consumeInputPickerKey(event);
          if (typeof action === "number") onStep(action);
          else if (!event.repeat && action === "cancel") onCancel();
          else if (!event.repeat && action === "choose") onChoose(selected);
        }}
        placeholder="Filter recent Sessions and Drafts…"
        inputProps={{
          "aria-label": "Filter recent items",
          "data-desktop-escape": "close",
          "data-desktop-vim": "off",
          "data-desktop-claims": INPUT_PICKER_CLAIMS,
        }}
      />
    </Box>
  );
}

function RecentRow({
  item,
  index,
  active,
  now,
  onPointerHover,
  onSelect,
}: {
  item: DesktopRecentItem;
  index: number;
  active: boolean;
  now: number;
  onPointerHover: (x: number, y: number, index: number) => void;
  onSelect: (index: number) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      id={`desktop-recent-${String(index)}`}
      role="option"
      aria-selected={active}
      tabIndex={-1}
      data-desktop-recent-index={index}
      data-desktop-recent-key={item.key}
      onMouseMove={(event): void => onPointerHover(event.clientX, event.clientY, index)}
      onClick={(): void => onSelect(index)}
      sx={{
        ...inputPickerRowSx(tokens, active),
        width: "100%",
        justifyContent: "flex-start",
        gap: 1.25,
        px: 1.25,
        py: 0.9,
        textAlign: "left",
      }}
    >
      {index < 9 ? (
        <DesktopKeycap keyLabel={String(index + 1)} accent={active} />
      ) : (
        <Box sx={{ width: uiSize(15.6) }} />
      )}
      <Box
        component="span"
        sx={{ display: "inline-flex", color: "text.secondary", fontSize: UI_ICON.xs }}
      >
        {item.kind === "draft" ? (
          <DescriptionOutlined fontSize="inherit" />
        ) : item.provider ? (
          <ProviderIcon provider={item.provider} fontSize="inherit" />
        ) : (
          <ChatBubbleOutline fontSize="inherit" />
        )}
      </Box>
      <Stack sx={{ minWidth: 0, flex: 1 }}>
        <Typography
          variant="body2"
          fontWeight={active ? UI_WEIGHT.strong : UI_WEIGHT.medium}
          noWrap
        >
          {item.title}
        </Typography>
        {item.detail && (
          <Typography variant="caption" color="text.secondary" noWrap>
            {item.detail}
          </Typography>
        )}
      </Stack>
      {item.status === "busy" && (
        <Box
          component="span"
          aria-label="Working"
          sx={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            bgcolor: "warning.main",
            flexShrink: 0,
          }}
        />
      )}
      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
        {desktopRecentAge(item.at, now)}
      </Typography>
    </ButtonBase>
  );
}

function recentHints(filtering: boolean): readonly InputPickerHint[] {
  return filtering
    ? [
        { keys: "⌃J/K", label: "Move" },
        { keys: "⌃D/U", label: "Half page" },
        { keys: "⌃L/↵", label: "Open" },
        { keys: "⌃H/Esc", label: "Cancel filter" },
      ]
    : [
        { keys: "1…9", label: "Open row" },
        { keys: "J/K", label: "Move" },
        { keys: "⌃D/U", label: "Half page" },
        { keys: "L/↵", label: "Open" },
        { keys: "/", label: "Filter" },
        { keys: "H", label: "Close" },
      ];
}

function RecentOverlay({
  onClose,
  onKeyDown,
  filtering,
  children,
}: {
  onClose: () => void;
  onKeyDown: React.KeyboardEventHandler<HTMLDivElement>;
  filtering: boolean;
  children: ReactNode;
}) {
  return createPortal(
    <Box sx={{ position: "fixed", inset: 0, zIndex: (theme) => theme.zIndex.modal + 1 }}>
      <ModalLayer onDismiss={onClose} closeOnEscape>
        <FocusTrap open>
          <Box tabIndex={-1} sx={{ minHeight: 0, maxWidth: "100%", outline: "none" }}>
            <Overlay
              intent="picker"
              title="Recent"
              subtitle="Sessions and Drafts you opened on this device, newest first."
              onClose={onClose}
              bodyPadding={false}
              sx={{ width: `min(${uiSize(560)}, calc(100vw - 48px))` }}
            >
              <Box
                data-desktop-modal-keys="own"
                data-desktop-keys="own"
                data-desktop-claims={INPUT_PICKER_CLAIMS}
                onKeyDownCapture={onKeyDown}
                sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}
              >
                {children}
                <KeyClaim keys={["Esc"]} active={filtering}>
                  <InputPickerFooter hints={recentHints(filtering)} />
                </KeyClaim>
              </Box>
            </Overlay>
          </Box>
        </FocusTrap>
      </ModalLayer>
    </Box>,
    document.body,
  );
}

function DesktopRecentDialogContent({
  items,
  onClose,
  onOpen,
}: {
  items: readonly DesktopRecentItem[];
  onClose: () => void;
  onOpen: (key: string) => void;
}): React.JSX.Element {
  const [selected, setSelected] = useState(0);
  const [filtering, setFiltering] = useState(false);
  const [query, setQuery] = useState("");
  const [now] = useState(() => Date.now());
  const listRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const pendingGo = useRef(0);
  const visible = useMemo(() => filterRecentItems(items, query), [items, query]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => listRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    setSelected(0);
  }, [query]);
  useEffect(() => {
    if (selected >= visible.length) {
      setSelected(Math.max(0, visible.length - 1));
    }
  }, [visible.length, selected]);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-desktop-recent-index="${String(selected)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected, visible.length]);

  const startFilter = (): void => {
    setFiltering(true);
    requestAnimationFrame(() => filterRef.current?.focus());
  };
  const stopFilter = (): void => {
    setQuery("");
    setFiltering(false);
    requestAnimationFrame(() => listRef.current?.focus({ preventScroll: true }));
  };
  const choose = (index: number): void => {
    const item = visible[index];
    if (!item) return;
    onClose();
    onOpen(item.key);
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (document.activeElement === filterRef.current) return;
    handleRecentDialogKeyDown(
      event,
      visible.length,
      selected,
      setSelected,
      choose,
      onClose,
      startFilter,
      pendingGo,
    );
  };
  return (
    <RecentOverlay onClose={onClose} onKeyDown={onKeyDown} filtering={filtering}>
      {filtering && (
        <RecentFilterBar
          inputRef={filterRef}
          query={query}
          selected={selected}
          onQueryChange={setQuery}
          onStep={(delta) => setSelected((index) => moveRecentIndex(visible.length, index, delta))}
          onChoose={choose}
          onCancel={stopFilter}
        />
      )}
      <Box
        ref={listRef}
        role="listbox"
        aria-label="Recent sessions and drafts"
        aria-activedescendant={visible[selected] ? `desktop-recent-${String(selected)}` : undefined}
        tabIndex={-1}
        data-desktop-recent
        data-desktop-keys="own"
        data-desktop-modal-keys="own"
        data-desktop-claims={INPUT_PICKER_CLAIMS}
        sx={{ px: 1, pb: 1, outline: "none", overflowY: "auto" }}
      >
        {visible.length === 0 && (
          <Typography color="text.secondary" sx={{ px: 1.5, py: 3 }}>
            {items.length === 0
              ? "Open another Session or Draft and it will appear here."
              : `No recent items match “${query.trim()}”.`}
          </Typography>
        )}
        {visible.map((item, index) => (
          <RecentRow
            key={item.key}
            item={item}
            index={index}
            active={index === selected}
            now={now}
            onPointerHover={(x, y, rowIndex): void => {
              const prev = lastPointer.current;
              if (prev && prev.x === x && prev.y === y) return;
              lastPointer.current = { x, y };
              setSelected(rowIndex);
            }}
            onSelect={choose}
          />
        ))}
        <ScrollEdges />
      </Box>
    </RecentOverlay>
  );
}
