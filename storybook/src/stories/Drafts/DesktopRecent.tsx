import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import { HistoryOutlined, SearchOutlined } from "@mui/icons-material";
import {
  Keycap,
  Overlay,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  KeyClaim,
} from "@cowboy/web/ui";
import { imeOwnsKey, isBrowserChord } from "./desktopKeyOwnership";
import { sidebarPickLabels, sidebarRecentAge } from "../../runtime/sidebarFlowFixtures";
import type { KeyHandlerRef } from "./desktopFormRows";
import { PickLabel } from "./DesktopMovePick";

export interface RecentEntry {
  readonly id: string;
  readonly title: string;
  readonly kindLabel: "Session" | "Draft" | "Doc" | "Browser" | "Database";
  /** `Cardea › Release v3 · hawk · Opus 5.5` */
  readonly detail: string;
  readonly at: number;
  readonly glyph: React.ReactNode;
}

/** Multi-token, case-insensitive (production `filterRecentItems`). */
export function filterRecent(items: readonly RecentEntry[], query: string): RecentEntry[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...items];
  return items.filter((it) => {
    const hay = `${it.title} ${it.detail} ${it.kindLabel}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });
}

const RESERVED = new Set(["j", "k", "g", "G", "l", "h", "/", "'", "i", "J", "K", "L", "H", "I"]);

/**
 * Recent (FOCUS.md "Recent"): the jump list of Sessions and Drafts this
 * device opened, newest first, without the current one. Opens on the
 * previous item, so `␣O` `Enter` equals `␣⇥`. Typing filters.
 */
export function DesktopRecent({
  entries,
  now,
  keyRef,
  onOpen,
  onClose,
}: {
  entries: readonly RecentEntry[];
  now: number;
  keyRef: KeyHandlerRef;
  onOpen: (id: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const [query, setQuery] = useState("");
  const [filtering, setFiltering] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [labels, setLabels] = useState<{ typed: string } | null>(null);
  // K-09: `g` waits Vim's timeoutlen (1000ms) for its continuation.
  const pendingG = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const list = filterRecent(entries, query);
  const pickLabels = sidebarPickLabels(list.length);
  const clamp = (i: number) => Math.max(0, Math.min(list.length - 1, i));
  // L-12: the cursor never points past a shrunken (filtered) list.
  useEffect(() => {
    setCursor((c) => (list.length === 0 ? 0 : Math.min(c, list.length - 1)));
  }, [list.length]);

  useEffect(() => {
    if (filtering) inputRef.current?.focus();
    else inputRef.current?.blur();
  }, [filtering]);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-ui-recent-index="${String(cursor)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const open = (i: number) => {
    const e = list[i];
    if (e) onOpen(e.id);
  };

  keyRef.current = (e) => {
    const k = e.key;
    // K-07: a composing IME owns every key.
    if (e.isComposing || imeOwnsKey(e)) return false;
    // R3-06: browser/OS chords (`⌘R`, `⌘W`, `⇧Esc`, …) pass through in every
    // mode (filter, labels, list); the shared rule, never a local copy.
    if (isBrowserChord(e)) return false;
    const mods = e.metaKey || e.ctrlKey || e.altKey;
    if (filtering) {
      if (mods) return false; // the field keeps its own editing chords
      if (k === "Escape") {
        setFiltering(false);
        return true;
      }
      if (k === "Enter") {
        open(cursor);
        return true;
      }
      if (k === "ArrowDown" || (k === "Tab" && !e.shiftKey)) return setCursor((c) => clamp(c + 1)), true;
      if (k === "ArrowUp" || (k === "Tab" && e.shiftKey)) return setCursor((c) => clamp(c - 1)), true;
      return false; // the field types (IME included)
    }
    // C-03: ⌘/⌃/⌥ chords stay with the browser (⌘R, ⌘W, ⌘L…); a bare
    // modifier never completes or cancels a sequence or a label (K-09).
    if (mods) return false;
    if (k === "Shift" || k === "Control" || k === "Alt" || k === "Meta") return false;
    if (labels) {
      if (k === "Escape") return setLabels(null), true;
      if (k === "Backspace") return setLabels({ typed: "" }), true;
      if (k.length === 1 && /[a-z]/i.test(k)) {
        const typed = labels.typed + k.toLowerCase();
        const hit = pickLabels.findIndex((l) => l === typed);
        if (hit >= 0) {
          setLabels(null);
          open(hit);
        } else if (pickLabels.some((l) => l.startsWith(typed))) setLabels({ typed });
        return true;
      }
      return true;
    }
    const gArmed = pendingG.current > 0 && Date.now() - pendingG.current < 1000;
    pendingG.current = 0;
    if (gArmed) {
      // `gg` goes to the top; FOCUS.md "Sequential chords": any other
      // continuation is consumed.
      if (k === "g") setCursor(0);
      return true;
    }
    if (k === "Escape" || k === "h") return onClose(), true;
    if (k === "j" || k === "ArrowDown" || (k === "Tab" && !e.shiftKey)) return setCursor((c) => clamp(c + 1)), true;
    if (k === "k" || k === "ArrowUp" || (k === "Tab" && e.shiftKey)) return setCursor((c) => clamp(c - 1)), true;
    if (k === "G") return setCursor(clamp(list.length - 1)), true;
    if (k === "g") {
      if (!e.repeat) pendingG.current = Date.now();
      return true;
    }
    if (k === "l" || k === "Enter") return open(cursor), true;
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (digit) return open(Number(digit[1]) - 1), true;
    if (k === "'") return setLabels({ typed: "" }), true;
    if (k === "/" || k === "i") return setFiltering(true), true;
    if (k === "Backspace" && query) {
      setQuery((q) => q.slice(0, -1));
      setCursor(0);
      return true;
    }
    if (k.length === 1 && !RESERVED.has(k) && !e.metaKey && !e.ctrlKey && !e.altKey && k !== " ") {
      setQuery((q) => q + k);
      setCursor(0);
      setFiltering(true);
      return true;
    }
    return true;
  };
  useEffect(() => () => {
    keyRef.current = null;
  }, [keyRef]);

  return (
    <Overlay
      intent="picker"
      size="wide"
      title="Recent"
      subtitle="Opened on this device · newest first"
      onClose={onClose}
      bodyPadding={false}
      shortcuts={
        filtering
          ? [
              { keys: "↵", label: "open" },
              { keys: "↑ ↓", label: "move" },
              { keys: "Esc", label: "list" },
            ]
          : labels
            ? [
                { keys: "a–z", label: "open labelled" },
                { keys: "Esc", label: "cancel" },
              ]
            : [
                { keys: "J K", label: "move" },
                { keys: "L ↵", label: "open" },
                { keys: "1–9", label: "open nth" },
                { keys: "'", label: "labels" },
                { keys: "/", label: "filter" },
                // Close `Esc` is the header's CloseAction (L79); `H` is the list's twin.
                { keys: "H", label: "close" },
              ]
      }
      sx={{ maxWidth: uiSize(640) }}
    >
      {/* R3-11: while filtering or labelling, `Esc` steps back inside the
          modal (footer `Esc`), not the header Close. */}
      <KeyClaim keys={["Esc"]} active={filtering || labels !== null}>
      <Box data-ui-recent="true" data-desktop-keys="own" sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(6),
            mx: uiSize(12),
            mb: uiSize(6),
            px: uiSize(8),
            height: uiSize(30),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            border: `1px solid ${filtering ? tokens.accent.softBorder : tokens.border.subtle}`,
            bgcolor: filtering ? tokens.surface.panel : tokens.surface.subtle,
          }}
        >
          <SearchOutlined sx={{ fontSize: uiSize(13.5), color: tokens.text.muted }} />
          <Box
            component="input"
            ref={inputRef}
            value={query}
            readOnly={!filtering}
            onFocus={() => setFiltering(true)}
            // L-12: leaving the field (click elsewhere) ends filtering.
            onBlur={() => setFiltering(false)}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            placeholder="Filter recent Sessions and Drafts…"
            aria-label="Filter recent"
            data-desktop-vim="off"
            sx={{
              all: "unset",
              flex: 1,
              minWidth: 0,
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.base,
              color: tokens.text.primary,
              "&::placeholder": { color: tokens.text.muted },
            }}
          />
          <Keycap keys="/" size="xs" state={filtering ? "active" : "available"} />
        </Box>
        <Box ref={listRef} role="listbox" aria-label="Recent" sx={{ overflowY: "auto", px: uiSize(6), pb: uiSize(8), maxHeight: `min(60vh, ${uiSize(520)})` }}>
          {list.length === 0 ? (
            <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8), px: uiSize(10), py: uiSize(16) }}>
              <HistoryOutlined sx={{ fontSize: uiSize(15), color: tokens.text.muted }} />
              <Text role="caption" tone="muted">
                {entries.length === 0 ? "Nothing opened yet on this device." : "No recent item matches."}
              </Text>
            </Box>
          ) : (
            list.map((it, i) => {
              const active = i === cursor;
              return (
                <ButtonBase
                  key={it.id}
                  role="option"
                  aria-selected={active}
                  data-ui-recent-index={i}
                  onMouseMove={() => setCursor(i)}
                  onClick={() => open(i)}
                  sx={{
                    width: "100%",
                    display: "grid",
                    gridTemplateColumns: `${uiSize(22)} ${uiSize(18)} minmax(0, auto) minmax(0, 1fr) auto`,
                    alignItems: "center",
                    columnGap: uiSize(8),
                    minHeight: uiSize(32),
                    px: uiSize(8),
                    textAlign: "left",
                    borderRadius: `${String(UI_RADIUS.control)}px`,
                    bgcolor: active ? tokens.surface.selected : "transparent",
                    boxShadow: active ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
                  }}
                >
                  <Box sx={{ display: "inline-flex", justifyContent: "center" }}>
                    {labels ? (
                      <PickLabel label={pickLabels[i] ?? ""} typed={labels.typed} />
                    ) : i < 9 ? (
                      // C-06: list digits are inactive while the filter field types.
                      <Keycap
                        keys={String(i + 1)}
                        size="xs"
                        state={filtering ? "inactive" : active ? "active" : "available"}
                      />
                    ) : null}
                  </Box>
                  <Box sx={{ display: "inline-flex", justifyContent: "center", color: tokens.text.secondary, "& svg": { fontSize: uiSize(13.5) } }}>
                    {it.glyph}
                  </Box>
                  <Text role="body" weight={active ? 650 : 560} truncate sx={{ maxWidth: uiSize(300) }}>
                    {it.title}
                  </Text>
                  <Text role="micro" tone="muted" truncate>
                    {`${it.kindLabel} · ${it.detail}`}
                  </Text>
                  <Text role="micro" tone="muted" tabular sx={{ fontFamily: UI_FONT_FAMILY.mono }}>
                    {sidebarRecentAge(it.at, now)}
                  </Text>
                </ButtonBase>
              );
            })
          )}
        </Box>
      </Box>
      </KeyClaim>
    </Overlay>
  );
}
