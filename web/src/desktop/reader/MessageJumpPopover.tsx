import { PersonOutline, SmartToyOutlined } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RenderItem } from "../../derive";
import { HintTooltip } from "../../HintTooltip";
import {
  DropdownCaret,
  isBareEscape,
  Keycap,
  Text,
  UI_CHIP_LABEL,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_TYPE,
  uiHitSlop,
  uiSize,
  useUiTokens,
} from "../../ui";
import { shortcutKey } from "../commands/imeShortcut";

export type TranscriptMessage = Extract<RenderItem, { kind: "message" }>;

export interface MessageJumpEntry {
  key: string;
  index: number;
  role: TranscriptMessage["role"];
  preview: string;
}

/** Chronological, 1-based ordinals in the already hydrated transcript. No
 * paging, index endpoint, or provider subscription is needed by the picker. */
export function messageJumpEntries(messages: readonly TranscriptMessage[]): MessageJumpEntry[] {
  return messages.map((message, index) => ({
    key: message.key,
    index: index + 1,
    role: message.role,
    preview:
      message.chunks
        .map((chunk) =>
          chunk.type === "text"
            ? chunk.text
            : chunk.type === "image"
              ? ` ${chunk.alt || "Image"} `
              : ` ${chunk.name} `,
        )
        .join("")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 240) || "Empty message",
  }));
}

export function filterMessageJumpEntries(entries: readonly MessageJumpEntry[], input: string) {
  const query = input.trim().toLocaleLowerCase();
  if (/^#?\d+$/.test(query)) {
    return entries.filter((entry) => entry.index === Number(query.replace(/^#/, "")));
  }
  return query
    ? entries.filter((entry) => entry.preview.toLocaleLowerCase().includes(query))
    : entries;
}

export function MessageJumpTrigger({
  triggerRef,
  id,
  open,
  index,
  total,
  inScope = true,
  onClick,
}: {
  triggerRef: RefObject<HTMLButtonElement | null>;
  id: string;
  open: boolean;
  index: number | undefined;
  total: number;
  inScope?: boolean;
  onClick: () => void;
}) {
  const tokens = useUiTokens();
  return (
    <HintTooltip
      title="Jump to message"
      detail="Search loaded messages or enter a message number."
      suppressed={open}
    >
      <Box component="span" sx={{ display: "inline-flex" }}>
        <ButtonBase
          ref={triggerRef}
          data-message-jump-trigger=""
          data-desktop-claims="Space Enter"
          aria-label="Jump to message"
          aria-description={`${index ?? "No message focused"} of ${total} loaded messages`}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          disabled={total === 0}
          onClick={onClick}
          onKeyDown={(event) => {
            const key = shortcutKey(event.nativeEvent);
            if (
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              event.shiftKey ||
              (key !== "Enter" && key !== " ")
            )
              return;
            // These are the native button activation keys claimed above,
            // not new workspace shortcuts. Activate once, before the
            // browser's synthetic click (and before focus moves to input).
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) onClick();
          }}
          sx={{
            ...UI_CHIP_LABEL,
            ...uiHitSlop(24),
            height: uiSize(24),
            minWidth: uiSize(44),
            px: uiSize(8),
            gap: uiSize(5),
            display: "inline-flex",
            justifyContent: "center",
            color: open ? tokens.accent.fg : tokens.text.secondary,
            bgcolor: open ? tokens.accent.softBg : tokens.surface.panel,
            border: `1px solid ${open ? tokens.accent.softBorder : tokens.border.subtle}`,
            borderRadius: `${UI_RADIUS.control}px`,
            "&:hover": { bgcolor: tokens.surface.hover },
            "&.Mui-disabled": { opacity: 0.45 },
          }}
        >
          <Text role="mono" tabular truncate sx={{ fontSize: UI_TYPE.sm }}>
            {index ?? "—"}/{total}
          </Text>
          <DropdownCaret open={open} />
          <Keycap keys="M" size="xs" state={inScope && total > 0 ? "available" : "inactive"} />
        </ButtonBase>
      </Box>
    </HintTooltip>
  );
}

function JumpEntryRow({
  entry,
  id,
  selected,
  onSelect,
}: {
  entry: MessageJumpEntry;
  id: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      id={id}
      role="option"
      aria-selected={selected}
      data-message-jump-entry={entry.key}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(6),
        px: uiSize(6),
        minHeight: uiSize(28),
        minWidth: 0,
        borderRadius: `${UI_RADIUS.inset}px`,
        bgcolor: selected ? tokens.accent.focusFill : "transparent",
        boxShadow: selected ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
        cursor: "pointer",
        "&:hover": { bgcolor: tokens.surface.hover },
      }}
    >
      <Text role="mono" tone="muted" tabular sx={{ minWidth: uiSize(36), textAlign: "right" }}>
        #{entry.index}
      </Text>
      {entry.role === "user" ? (
        <PersonOutline titleAccess="You" sx={{ fontSize: UI_ICON.sm, color: tokens.text.muted }} />
      ) : (
        <SmartToyOutlined
          titleAccess="Agent"
          sx={{ fontSize: UI_ICON.sm, color: tokens.accent.fg }}
        />
      )}
      <Text role="caption" truncate sx={{ flex: 1 }}>
        {entry.preview}
      </Text>
    </Box>
  );
}

function JumpSearchInput({
  id,
  activeId,
  inputRef,
  query,
  onEdit,
  onChange,
}: {
  id: string;
  activeId: string | undefined;
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onEdit: () => void;
  onChange: (value: string) => void;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      component="input"
      ref={inputRef}
      role="combobox"
      aria-label="Message number or search"
      aria-expanded
      aria-controls={`${id}-list`}
      aria-activedescendant={activeId}
      aria-autocomplete="list"
      placeholder="Jump to # or search messages…"
      value={query}
      onPointerDown={onEdit}
      onChange={(event) => onChange(event.target.value)}
      sx={{
        minWidth: 0,
        flexShrink: 0,
        height: uiSize(28),
        px: uiSize(8),
        font: "inherit",
        fontSize: UI_TYPE.md,
        color: tokens.text.primary,
        bgcolor: tokens.surface.inset,
        border: `1px solid ${tokens.border.default}`,
        borderRadius: `${UI_RADIUS.control}px`,
        "&:focus": { outline: `1px solid ${tokens.border.focus}` },
      }}
    />
  );
}

function useJumpPopoverDismiss(
  root: RefObject<HTMLDivElement | null>,
  inputRef: RefObject<HTMLInputElement | null>,
  triggerRef: RefObject<HTMLButtonElement | null>,
  onDismiss: (restoreFocus: boolean) => void,
) {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!root.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) {
        dismiss.current(false);
      }
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [root, inputRef, triggerRef]);
}

function JumpMessageList({
  id,
  listRef,
  entries,
  selectedKey,
  onSelect,
}: {
  id: string;
  listRef: RefObject<HTMLDivElement | null>;
  entries: readonly MessageJumpEntry[];
  selectedKey: string | undefined;
  onSelect: (key: string) => void;
}) {
  return (
    <Box
      ref={listRef}
      id={`${id}-list`}
      role="listbox"
      aria-label="Loaded messages"
      sx={{ minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" }}
    >
      {entries.map((entry) => (
        <JumpEntryRow
          key={entry.key}
          entry={entry}
          id={`${id}-message-${entry.index}`}
          selected={entry.key === selectedKey}
          onSelect={() => onSelect(entry.key)}
        />
      ))}
      {!selectedKey && (
        <Text role="caption" tone="muted" sx={{ p: uiSize(6) }}>
          No matching messages
        </Text>
      )}
    </Box>
  );
}

export function MessageJumpPopover({
  id,
  messages,
  currentKey,
  triggerRef,
  onDismiss,
  onSelect,
}: {
  id: string;
  messages: readonly TranscriptMessage[];
  currentKey: string | undefined;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onDismiss: (restoreFocus: boolean) => void;
  onSelect: (key: string) => void;
}) {
  const tokens = useUiTokens();
  const root = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(currentKey ?? null);
  const [navigating, setNavigating] = useState(true);
  const entries = useMemo(() => messageJumpEntries(messages), [messages]);
  const filtered = useMemo(() => filterMessageJumpEntries(entries, query), [entries, query]);
  const cursor = Math.max(
    0,
    filtered.findIndex((entry) => entry.key === highlight),
  );
  const selected = filtered[cursor];
  const activeId = selected ? `${id}-message-${selected.index}` : undefined;
  useJumpPopoverDismiss(root, inputRef, triggerRef, onDismiss);
  useLayoutEffect(() => {
    if (!activeId) return;
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !row) return;
    const view = list.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    // Move only the list, never a scrollable ancestor or the pane itself.
    if (item.top < view.top) list.scrollTop += item.top - view.top;
    else if (item.bottom > view.bottom) list.scrollTop += item.bottom - view.bottom;
  }, [activeId]);

  return (
    <Box
      ref={root}
      id={id}
      role="dialog"
      aria-label="Jump to message"
      data-message-jump-popover=""
      data-ui-exclusive-layer=""
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !root.current?.contains(event.relatedTarget) &&
          !triggerRef.current?.contains(event.relatedTarget)
        )
          onDismiss(false);
      }}
      onKeyDown={(event) => {
        const key = shortcutKey(event.nativeEvent);
        if (key === null || event.ctrlKey || event.altKey || event.metaKey) return;
        if (isBareEscape(event.nativeEvent)) {
          event.preventDefault();
          event.stopPropagation();
          onDismiss(true);
          return;
        }
        if (key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && selected) onSelect(selected.key);
          return;
        }
        const delta =
          key === "ArrowDown" || (navigating && key === "j")
            ? 1
            : key === "ArrowUp" || (navigating && key === "k")
              ? -1
              : 0;
        if (delta) {
          event.preventDefault();
          event.stopPropagation();
          setNavigating(true);
          setHighlight(
            filtered[Math.max(0, Math.min(filtered.length - 1, cursor + delta))]?.key ?? null,
          );
        } else if (navigating && key === "/") {
          event.preventDefault();
          event.stopPropagation();
          setNavigating(false);
          inputRef.current?.focus();
        }
      }}
      sx={{
        position: "absolute",
        bottom: "var(--cowboy-pane-dock-overlay-bottom)",
        left: "50%",
        transform: "translateX(-50%)",
        width: `min(${uiSize(360)}, calc(100% - 16px))`,
        maxHeight: `min(${uiSize(320)}, calc(100% - var(--cowboy-pane-dock-overlay-bottom) - 6px))`,
        pointerEvents: "auto",
        display: "flex",
        flexDirection: "column",
        gap: uiSize(4),
        p: uiSize(6),
        overflow: "hidden",
        boxSizing: "border-box",
        bgcolor: tokens.surface.elevated,
        color: tokens.text.primary,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.panel}px`,
        boxShadow: tokens.shadow.overlay,
        fontFamily: UI_FONT_FAMILY.ui,
      }}
    >
      <JumpSearchInput
        id={id}
        activeId={activeId}
        inputRef={inputRef}
        query={query}
        onEdit={() => setNavigating(false)}
        onChange={(value) => {
          setQuery(value);
          setHighlight(null);
          setNavigating(value === "");
        }}
      />
      <JumpMessageList
        id={id}
        listRef={listRef}
        entries={filtered}
        selectedKey={selected?.key}
        onSelect={onSelect}
      />
      <Text role="micro" tone="muted" sx={{ flexShrink: 0 }}>
        ↑/↓ or j/k · / search · Enter jump · Esc close
      </Text>
    </Box>
  );
}
