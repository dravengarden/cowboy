import { DND_WORKSPACE_ITEM } from "./DesktopWorkspaceSidebar";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Box, ButtonBase, Popover, Tooltip } from "@mui/material";
import {
  ArticleOutlined,
  CloseRounded,
  EditNoteOutlined,
  LanguageOutlined,
  PushPinOutlined,
  StorageOutlined,
  TabOutlined,
} from "@mui/icons-material";
import {
  DropdownCaret,
  Keycap,
  LoadingMark,
  StatusDot,
  Text,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  UI_WEIGHT,
} from "@cowboy/web/ui";
import type { WorkspaceItemKind } from "./cockpitFixtures";
import type { KeyHandlerRef } from "./desktopFormRows";
import { PickLabel } from "./DesktopMovePick";

const SIDEBAR_ITEM_DROP = "__sidebar-item__";

export interface TopTabView {
  readonly id: string;
  readonly title: string;
  readonly kind: WorkspaceItemKind;
  readonly pinned: boolean;
  readonly preview: boolean;
  readonly running?: boolean | undefined;
  readonly tone?: "accent" | "warning" | "success" | "info" | "neutral" | undefined;
  readonly attention?: boolean | undefined;
}

export type TabMenuAction =
  | "close"
  | "others"
  | "right"
  | "left"
  | "all"
  | "pin"
  | "keep"
  | "reopen"
  | "move"
  | "rename";

const TAB_MENU: readonly {
  id: TabMenuAction;
  label: (t: TopTabView) => string;
  key: string;
  slot: string;
  dividerBefore?: boolean;
}[] = [
  { id: "close", label: () => "Close", key: "D", slot: "␣BD" },
  { id: "others", label: () => "Close Others", key: "O", slot: "␣BO" },
  { id: "right", label: () => "Close to the Right", key: "R", slot: "␣BR" },
  { id: "left", label: () => "Close to the Left", key: "L", slot: "␣BL" },
  { id: "all", label: () => "Close All", key: "A", slot: "␣BA" },
  {
    id: "pin",
    label: (t) => (t.pinned ? "Unpin" : "Pin"),
    key: "P",
    slot: "␣BP",
    dividerBefore: true,
  },
  { id: "keep", label: () => "Keep Open", key: "K", slot: "␣BK" },
  { id: "reopen", label: () => "Reopen Closed Tab", key: "U", slot: "␣BU" },
  { id: "move", label: () => "Move…", key: "M", slot: "␣SM", dividerBefore: true },
  { id: "rename", label: () => "Rename…", key: "I", slot: "␣R" },
];

/** List motions inside the tab menus; they never double as row letters. */
const MOTION_KEYS: ReadonlySet<string> = new Set(["h", "j", "k", "l", "g"]);

/** Design widths (px at the default scale) — a tab never shrinks into a stub. */
const TAB_MIN = 150;
const TAB_MAX = 228;
const PIN_MAX = 184;
const RESERVED = 132; // overflow chip + ␣B slot + gaps

function TabGlyph({ tab }: { tab: TopTabView }): React.JSX.Element {
  const tokens = useUiTokens();
  const sx = { fontSize: uiSize(12.5), flexShrink: 0 } as const;
  if (tab.kind === "session") {
    if (tab.running) return <LoadingMark tone="accent" size={11} />;
    return (
      <Box
        component="span"
        sx={{
          display: "inline-flex",
          width: uiSize(12.5),
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <StatusDot tone={tab.attention ? "warning" : (tab.tone ?? "neutral")} size={7} />
      </Box>
    );
  }
  const color = tokens.text.secondary;
  if (tab.kind === "draft") return <EditNoteOutlined sx={{ ...sx, color }} />;
  if (tab.kind === "doc") return <ArticleOutlined sx={{ ...sx, color }} />;
  if (tab.kind === "remote") return <LanguageOutlined sx={{ ...sx, color }} />;
  return <StorageOutlined sx={{ ...sx, color }} />;
}

export interface DesktopTopTabStripProps {
  tabs: readonly TopTabView[];
  activeId: string;
  canReopen: boolean;
  groupArmed: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onKeep: (id: string) => void;
  onMenuAction: (id: string, action: TabMenuAction) => void;
  onReorder: (id: string, gap: number) => void;
  /** A sidebar item dropped on the strip opens as a tab at that gap. */
  onDropItem?: ((itemId: string, gap: number) => void) | undefined;
  onOpenGroup: () => void;
  onVisibleChange: (visibleIds: readonly string[]) => void;
  /** Move pick: letters for gaps, keyed by full-list gap index. */
  pick?:
    | {
        gapLabels: ReadonlyMap<number, string>;
        typed: string;
        movingId?: string | undefined;
        /** Clicking a lettered gap files the tab there (L-14). */
        onPickGap?: ((gap: number) => void) | undefined;
      }
    | undefined;
  overflowOpen: boolean;
  onOverflowOpenChange: (open: boolean) => void;
  menuKeyRef: KeyHandlerRef;
}

/**
 * The top tab strip (FOCUS.md "Tabs"): a recessed rail of the Sessions and
 * Drafts kept open on this device. Pinned tabs lead and are narrower; the
 * preview tab is italic; `␣1…␣9` show on the first nine and always mean the
 * tabs (approvals answer with `␣A` + a letter, L64); tabs keep a readable
 * minimum width and the rest fold into a `+N` menu; the `␣B` slot ends it.
 */
export function DesktopTopTabStrip({
  tabs,
  activeId,
  canReopen,
  groupArmed,
  onSelect,
  onClose,
  onKeep,
  onMenuAction,
  onReorder,
  onDropItem,
  onOpenGroup,
  onVisibleChange,
  pick,
  overflowOpen,
  onOverflowOpenChange,
  menuKeyRef,
}: DesktopTopTabStripProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const overflowRef = useRef<HTMLButtonElement | null>(null);
  const [width, setWidth] = useState(0);
  const [rootPx, setRootPx] = useState(10.4);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; index: number } | null>(
    null,
  );
  const [overflowIndex, setOverflowIndex] = useState(0);
  const [drop, setDrop] = useState<{ id: string; gap: number } | null>(null);
  const dragId = useRef<string | null>(null);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.getBoundingClientRect().width);
      setRootPx(Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 10.4);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // S-02: the global font scale lives on <html>; re-measure when it changes.
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-font-scale"] });
    return () => {
      ro.disconnect();
      mo?.disconnect();
    };
  }, []);

  // Capacity from the real width and the current font scale (L50).
  const px = (design: number) => (design * rootPx) / 10.4;
  const pinned = tabs.filter((t) => t.pinned);
  const unpinned = tabs.filter((t) => !t.pinned);
  const gapW = pick ? px(28) : 0;
  const free = width - px(RESERVED) - pinned.length * (px(PIN_MAX) + gapW);
  const capacity = Math.max(1, Math.floor(free / (px(TAB_MIN) + gapW + 2)));
  let shown = unpinned.slice(0, capacity);
  const active = unpinned.find((t) => t.id === activeId);
  if (active && !shown.includes(active))
    shown = [...shown.slice(0, Math.max(0, capacity - 1)), active];
  const visible = [...pinned, ...shown];
  const overflow = unpinned.filter((t) => !shown.includes(t));
  const visibleKey = visible.map((t) => t.id).join("|");
  useEffect(() => {
    onVisibleChange(visible.map((t) => t.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey]);

  const menuTab = menu ? tabs.find((t) => t.id === menu.id) : undefined;
  const menuItems = menuTab
    ? TAB_MENU.filter((m) => (m.id === "keep" ? menuTab.preview : true)).map((m) => ({
        ...m,
        disabled:
          m.id === "reopen"
            ? !canReopen
            : tabs.length < 2 && m.id !== "pin" && m.id !== "move" && m.id !== "rename",
      }))
    : [];

  // Menus own the keys while open (Vim list grammar + each row's letter).
  // Vim motions (h/j/k/l, gg/G) win over row letters, so `l` activates and
  // `k` moves up; rows whose ␣B letter is a motion show no row letter (C-07).
  const pendingMenuG = useRef(0);
  useEffect(() => {
    const listKeys = (
      e: KeyboardEvent,
      count: number,
      setIndex: (fn: (i: number) => number) => void,
    ): boolean | null => {
      const k = e.key;
      const gArmed = pendingMenuG.current > 0 && Date.now() - pendingMenuG.current < 1000;
      pendingMenuG.current = 0;
      if (gArmed) {
        if (k === "g") setIndex(() => 0);
        return true; // any other continuation is consumed
      }
      if (k === "g") {
        if (!e.repeat) pendingMenuG.current = Date.now();
        return true;
      }
      if (k === "G" || k === "End") return (setIndex(() => Math.max(0, count - 1)), true);
      if (k === "Home") return (setIndex(() => 0), true);
      if (k === "j" || k === "ArrowDown") return (setIndex((i) => Math.min(count - 1, i + 1)), true);
      if (k === "k" || k === "ArrowUp") return (setIndex((i) => Math.max(0, i - 1)), true);
      return null;
    };
    if (menu) {
      menuKeyRef.current = (e) => {
        // C-03: browser/OS chords are never the menu's.
        if (e.metaKey || e.ctrlKey || e.altKey) return false;
        const k = e.key;
        if (k === "Escape" || k === "h") return (setMenu(null), true);
        const moved = listKeys(e, menuItems.length, (fn) =>
          setMenu((m) => (m ? { ...m, index: fn(m.index) } : m)),
        );
        if (moved !== null) return moved;
        const run = (i: number) => {
          const item = menuItems[i];
          if (item && !item.disabled) {
            setMenu(null);
            onMenuAction(menu.id, item.id);
          }
        };
        if (k === "Enter" || k === "l") return (run(menu.index), true);
        const lk = k.toLowerCase();
        const byKey = MOTION_KEYS.has(lk) ? -1 : menuItems.findIndex((m) => m.key.toLowerCase() === lk);
        if (byKey >= 0) return (run(byKey), true);
        return true;
      };
      return () => {
        menuKeyRef.current = null;
      };
    }
    if (overflowOpen) {
      menuKeyRef.current = (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return false;
        const k = e.key;
        if (k === "Escape" || k === "h") return (onOverflowOpenChange(false), true);
        const moved = listKeys(e, overflow.length, (fn) => setOverflowIndex(fn));
        if (moved !== null) return moved;
        if (k === "Enter" || k === "l") {
          const t = overflow[overflowIndex];
          if (t) onSelect(t.id);
          onOverflowOpenChange(false);
          return true;
        }
        if (k === "x" || k === "X") {
          const t = overflow[overflowIndex];
          if (t) onClose(t.id);
          return true;
        }
        return true;
      };
      return () => {
        menuKeyRef.current = null;
      };
    }
    return undefined;
  }, [menu, overflowOpen, overflowIndex, menuItems, overflow, menuKeyRef, onMenuAction, onSelect, onClose, onOverflowOpenChange]);

  const fullIndex = (id: string) => tabs.findIndex((t) => t.id === id);
  const gapNode = (gap: number) => {
    const label = pick?.gapLabels.get(gap);
    const dropHere = drop?.gap === gap;
    if (label) {
      return (
        <Box
          key={`gap-${String(gap)}`}
          data-ui-tab-gap={gap}
          role="button"
          tabIndex={-1}
          onClick={() => pick?.onPickGap?.(gap)}
          sx={{
            cursor: pick?.onPickGap ? "pointer" : undefined,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: uiSize(26),
            flexShrink: 0,
          }}
        >
          <PickLabel label={label} typed={pick?.typed} />
        </Box>
      );
    }
    if (dropHere) {
      return (
        <Box
          key={`gap-${String(gap)}`}
          sx={{
            width: "2px",
            alignSelf: "stretch",
            my: uiSize(5),
            bgcolor: tokens.accent.main,
            borderRadius: "1px",
            flexShrink: 0,
          }}
        />
      );
    }
    return null;
  };

  return (
    <Box
      ref={rootRef}
      data-ui-top-tabs="true"
      role="tablist"
      aria-label="Open Sessions and Drafts"
      sx={{
        flex: 1,
        minWidth: 0,
        height: "100%",
        display: "flex",
        alignItems: "center",
        gap: "2px",
        overflow: "hidden",
      }}
    >
      {visible.map((tab, vi) => {
        const idx = fullIndex(tab.id);
        const selected = tab.id === activeId;
        const digit = idx < 9 ? String(idx + 1) : idx === 9 ? "0" : null;
        const moving = pick?.movingId === tab.id;
        return (
          <React.Fragment key={tab.id}>
            {vi === 0 || !contiguousGap(visible, vi, fullIndex) ? gapNode(idx) : null}
            <Tooltip
              title={`${tab.title}${tab.preview ? " — preview tab (double-click or ␣BK keeps it)" : ""}${tab.pinned ? " — pinned" : ""}`}
              placement="bottom"
              enterDelay={600}
              disableInteractive
            >
              <ButtonBase
                role="tab"
                aria-selected={selected}
                data-ui-top-tab={tab.id}
                data-ui-tab-preview={tab.preview ? "true" : undefined}
                data-ui-tab-pinned={tab.pinned ? "true" : undefined}
                draggable
                onDragStart={(e) => {
                  dragId.current = tab.id;
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", tab.title);
                }}
                onDragEnd={() => {
                  dragId.current = null;
                  setDrop(null);
                }}
                onDragOver={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  const gap = e.clientX > r.left + r.width / 2 ? idx + 1 : idx;
                  // A sidebar row dragged onto the strip (sidebar ⇄ tabs, keyboard: M).
                  if (!dragId.current && onDropItem && e.dataTransfer.types.includes(DND_WORKSPACE_ITEM)) {
                    if (tab.pinned) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                    setDrop({ id: SIDEBAR_ITEM_DROP, gap });
                    return;
                  }
                  const src = tabs.find((t) => t.id === dragId.current);
                  if (!src || src.pinned !== tab.pinned) return;
                  e.preventDefault();
                  setDrop({ id: src.id, gap });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (drop?.id === SIDEBAR_ITEM_DROP) {
                    try {
                      const { itemId } = JSON.parse(e.dataTransfer.getData(DND_WORKSPACE_ITEM)) as { itemId: string };
                      onDropItem?.(itemId, drop.gap);
                    } catch {
                      /* foreign payload */
                    }
                  } else if (drop) onReorder(drop.id, drop.gap);
                  setDrop(null);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
                }}
                onClick={() => onSelect(tab.id)}
                onDoubleClick={() => onKeep(tab.id)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onClose(tab.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ id: tab.id, x: e.clientX, y: e.clientY, index: 0 });
                }}
                sx={{
                  position: "relative",
                  flex: tab.pinned ? "0 0 auto" : "1 1 0",
                  minWidth: tab.pinned ? 0 : uiSize(TAB_MIN),
                  maxWidth: uiSize(tab.pinned ? PIN_MAX : TAB_MAX),
                  height: uiSize(26),
                  display: "flex",
                  alignItems: "center",
                  gap: uiSize(5),
                  pl: uiSize(7),
                  pr: uiSize(4),
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  justifyContent: "flex-start",
                  color: selected ? tokens.text.primary : tokens.text.secondary,
                  bgcolor: selected ? tokens.surface.panel : "transparent",
                  border: `1px solid ${selected ? tokens.border.strong : "transparent"}`,
                  boxShadow: selected ? tokens.shadow.control : "none",
                  outline: moving ? `1px dashed ${tokens.accent.main}` : "none",
                  outlineOffset: "-1px",
                  "&:hover": { bgcolor: selected ? tokens.surface.panel : tokens.surface.hover },
                  "&:hover [data-tab-close]": { display: "inline-flex" },
                }}
              >
                <TabGlyph tab={tab} />
                <Text
                  role="caption"
                  truncate
                  weight={selected ? UI_WEIGHT.strong : UI_WEIGHT.medium}
                  sx={{
                    flex: 1,
                    minWidth: tab.pinned ? uiSize(56) : 0,
                    maxWidth: tab.pinned ? uiSize(124) : undefined,
                    fontStyle: tab.preview ? "italic" : "normal",
                    color: "inherit",
                  }}
                >
                  {tab.title}
                </Text>
                {digit ? (
                  <Keycap
                    keys={`␣${digit}`}
                    size="xs"
                    // D-02/L70: `␣1…␣9` are global leader slots — reachable on
                    // every tab, never dimmed as if scoped.
                    state={groupArmed ? "active" : "available"}
                  />
                ) : null}
                <Box
                  component="span"
                  role="button"
                  data-tab-close=""
                  aria-label={tab.pinned ? `Unpin ${tab.title}` : `Close ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (tab.pinned) onMenuAction(tab.id, "pin");
                    else onClose(tab.id);
                  }}
                  sx={{
                    // L4: × only on the selected tab (and on hover); a pin always shows.
                    // Hidden, it takes no width, so the title keeps the room.
                    display: tab.pinned || selected ? "inline-flex" : "none",
                    alignItems: "center",
                    justifyContent: "center",
                    width: uiSize(18),
                    height: uiSize(18),
                    flexShrink: 0,
                    borderRadius: `${String(UI_RADIUS.tail)}px`,
                    color: tab.pinned ? tokens.accent.main : tokens.text.muted,
                    "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                    "& svg": { fontSize: uiSize(12.5) },
                  }}
                >
                  {tab.pinned ? <PushPinOutlined /> : <CloseRounded />}
                </Box>
              </ButtonBase>
            </Tooltip>
            {gapNode(idx + 1)}
          </React.Fragment>
        );
      })}

      {overflow.length > 0 ? (
        <Tooltip
          title={`${String(overflow.length)} more tabs (␣BB)`}
          placement="bottom"
          disableInteractive
        >
          <ButtonBase
            ref={overflowRef}
            data-ui-tab-overflow={overflow.length}
            aria-haspopup="listbox"
            aria-expanded={overflowOpen}
            onClick={() => onOverflowOpenChange(!overflowOpen)}
            sx={{
              flexShrink: 0,
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(4),
              height: uiSize(24),
              pl: uiSize(6),
              pr: uiSize(4),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              border: `1px solid ${tokens.border.subtle}`,
              bgcolor: overflowOpen ? tokens.accent.softBg : tokens.surface.subtle,
              color: tokens.text.secondary,
              fontSize: UI_TYPE.sm,
              fontWeight: UI_WEIGHT.strong,
              "&:hover": { bgcolor: tokens.surface.hover },
            }}
          >
            {`+${String(overflow.length)}`}
            <DropdownCaret open={overflowOpen} />
            <Keycap keys="␣BB" size="xs" state={groupArmed ? "active" : "available"} />
          </ButtonBase>
        </Tooltip>
      ) : null}

      <Box sx={{ flex: overflow.length > 0 ? "0 0 auto" : "1 1 auto" }} />
      <Tooltip
        title="Tabs — close, pin, keep, reopen, move (␣B)"
        placement="bottom"
        disableInteractive
      >
        <ButtonBase
          data-ui-tabs-group-slot="true"
          aria-label="Tabs group (␣B)"
          onClick={onOpenGroup}
          sx={{
            flexShrink: 0,
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(4),
            height: uiSize(24),
            px: uiSize(5),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            border: `1px solid ${groupArmed ? tokens.accent.softBorder : tokens.border.subtle}`,
            bgcolor: groupArmed ? tokens.accent.softBg : "transparent",
            color: groupArmed ? tokens.accent.main : tokens.text.secondary,
            "&:hover": { bgcolor: tokens.surface.hover },
          }}
        >
          <TabOutlined sx={{ fontSize: uiSize(13.5) }} />
          <Keycap keys="␣B" size="xs" state={groupArmed ? "active" : "available"} />
        </ButtonBase>
      </Tooltip>

      <Popover
        open={overflowOpen && overflow.length > 0}
        anchorEl={overflowRef.current}
        onClose={() => onOverflowOpenChange(false)}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        disableAutoFocus
        disableEnforceFocus
        slotProps={{
          paper: {
            sx: {
              mt: uiSize(4),
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              borderRadius: `${String(UI_RADIUS.control)}px`,
              minWidth: uiSize(260),
              maxWidth: uiSize(380),
            },
          },
        }}
      >
        {/* R2-04: the one exclusive-layer marker (not only MUI's modal root). */}
        <Box role="listbox" aria-label="More tabs" data-ui-exclusive-layer="" sx={{ py: uiSize(4) }}>
          {overflow.map((t, i) => {
            const idx = fullIndex(t.id);
            return (
              <ButtonBase
                key={t.id}
                onClick={() => {
                  onSelect(t.id);
                  onOverflowOpenChange(false);
                }}
                onMouseMove={() => setOverflowIndex(i)}
                sx={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: uiSize(6),
                  px: uiSize(10),
                  minHeight: uiSize(28),
                  justifyContent: "flex-start",
                  bgcolor: i === overflowIndex ? tokens.surface.selected : "transparent",
                }}
              >
                <TabGlyph tab={t} />
                <Text
                  role="caption"
                  truncate
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    textAlign: "left",
                    fontStyle: t.preview ? "italic" : "normal",
                  }}
                >
                  {t.title}
                </Text>
                {idx < 10 ? (
                  <Keycap
                    keys={`␣${idx === 9 ? "0" : String(idx + 1)}`}
                    size="xs"
                    state="available"
                  />
                ) : null}
              </ButtonBase>
            );
          })}
          <Box
            sx={{
              display: "flex",
              gap: uiSize(8),
              px: uiSize(10),
              pt: uiSize(6),
              pb: uiSize(2),
              borderTop: `1px solid ${tokens.border.subtle}`,
              mt: uiSize(4),
            }}
          >
            {[
              ["J K", "move"],
              ["↵", "open"],
              ["X", "close tab"],
            ].map(([k, l]) => (
              <Box key={k} sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
                <Keycap keys={k!} size="xs" />
                <Text role="micro" tone="muted">
                  {l}
                </Text>
              </Box>
            ))}
          </Box>
        </Box>
      </Popover>

      <Popover
        open={menu !== null}
        anchorReference="anchorPosition"
        anchorPosition={menu ? { top: menu.y, left: menu.x } : undefined}
        onClose={() => setMenu(null)}
        disableAutoFocus
        disableEnforceFocus
        slotProps={{
          paper: {
            sx: {
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              borderRadius: `${String(UI_RADIUS.control)}px`,
              minWidth: uiSize(232),
            },
          },
        }}
      >
        <Box role="menu" aria-label="Tab" data-ui-tab-menu={menu?.id} data-ui-exclusive-layer="" sx={{ py: uiSize(4) }}>
          {menuItems.map((m, i) => (
            <React.Fragment key={m.id}>
              {m.dividerBefore ? (
                <Box sx={{ my: uiSize(4), height: "1px", bgcolor: tokens.border.subtle }} />
              ) : null}
              <ButtonBase
                role="menuitem"
                disabled={m.disabled}
                onMouseMove={() => setMenu((cur) => (cur ? { ...cur, index: i } : cur))}
                onClick={() => {
                  if (!menu) return;
                  setMenu(null);
                  onMenuAction(menu.id, m.id);
                }}
                sx={{
                  width: "100%",
                  display: "grid",
                  gridTemplateColumns: `${uiSize(16)} minmax(0, 1fr) auto`,
                  alignItems: "center",
                  columnGap: uiSize(8),
                  px: uiSize(10),
                  minHeight: uiSize(28),
                  textAlign: "left",
                  opacity: m.disabled ? 0.45 : 1,
                  bgcolor: menu?.index === i ? tokens.surface.selected : "transparent",
                }}
              >
                <Text role="micro" weight={UI_WEIGHT.heading} tone="muted" sx={{ fontFamily: "inherit" }}>
                  {MOTION_KEYS.has(m.key.toLowerCase()) ? "" : m.key}
                </Text>
                <Text role="caption">{menuTab ? m.label(menuTab) : ""}</Text>
                {/* The ␣B slots show only when the menu acts on the current tab. */}
                {menuTab && menuTab.id === activeId ? (
                  <Keycap keys={m.slot} size="xs" state="available" />
                ) : (
                  <span />
                )}
              </ButtonBase>
            </React.Fragment>
          ))}
        </Box>
      </Popover>
    </Box>
  );
}

/** True when visible tab `vi` directly follows the previous visible tab. */
function contiguousGap(
  visible: readonly TopTabView[],
  vi: number,
  fullIndex: (id: string) => number,
): boolean {
  const prev = visible[vi - 1];
  const cur = visible[vi];
  if (!prev || !cur) return false;
  return fullIndex(cur.id) === fullIndex(prev.id) + 1;
}
