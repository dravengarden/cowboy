import { tokenVar } from "../ui/themes/variables";
import { UI_ICON, UI_TYPE, UI_WEIGHT, UI_RADIUS, uiSize } from "../ui/tokens/designTokens";
import {
  type TabMenuAnchor as TabMenu,
  TabStripActionsButton,
  TabStripContextMenu,
} from "./DesktopTabStripMenus";
import { Box } from "@mui/material";
import { Close, PushPin } from "@mui/icons-material";
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { HintTooltip } from "../HintTooltip";
import { DESKTOP_TOP_STRIP_HEIGHT } from "./DesktopEmbeddedControl";
import { useTabActions, useTabCommands } from "./shell/useDesktopTabActions";
import { LeaderKeycap } from "./commands/DesktopKeycap";
import { TabStripOverflowButton, TabStripOverflowEdges } from "./DesktopTabOverflowButton";
import { partitionDesktopTabWorkingSet } from "./desktopTabWorkingSet";

const TAB_DRAG_TYPE = "application/x-cowboy-workspace-tab";

/** A tab resolved against the live Sessions and Drafts. */
export interface DesktopTabItem {
  readonly key: string;
  readonly title: string;
  readonly kind: "session" | "draft";
  readonly pinned: boolean;
  readonly preview: boolean;
  /** Status dot and Provider icon, or the Draft glyph. */
  readonly leading: ReactNode;
}

/**
 * The Desktop tab strip (FOCUS.md "Tabs"). It owns every tab command: the
 * pointer (click, middle click, double click, drag, context menu) and the
 * leader (`␣[` `␣]`, the `␣B` group) run the same functions.
 */
export const DesktopTabStrip = memo(function DesktopTabStrip({
  items,
  currentKey,
  visits,
  exists,
  onOpen,
  onRename,
  sx,
}: {
  items: readonly DesktopTabItem[];
  currentKey: string | null;
  /** Most recently visited keys first: where closing the current tab goes. */
  visits: readonly string[];
  exists: (key: string) => boolean;
  onOpen: (key: string) => void;
  /** Rename a Session; a Draft's name is its title. */
  onRename: (key: string) => void;
  sx?: object;
}): React.JSX.Element {
  const [menu, setMenu] = useState<TabMenu | null>(null);
  const [drop, setDrop] = useState<{ key: string; after: boolean } | null>(null);
  const [overflow, setOverflow] = useState({ left: false, right: false });
  const strip = useRef<HTMLDivElement | null>(null);
  const updateOverflow = useCallback((): void => {
    const el = strip.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);
  const workingSet = useMemo(
    () => partitionDesktopTabWorkingSet(items, currentKey, visits, 10),
    [items, currentKey, visits],
  );
  const live = useRef({
    items,
    visible: workingSet.visible,
    overflow: workingSet.overflow,
    currentKey,
    visits,
    exists,
    onOpen,
    onRename,
  });
  live.current = {
    items,
    visible: workingSet.visible,
    overflow: workingSet.overflow,
    currentKey,
    visits,
    exists,
    onOpen,
    onRename,
  };

  const actions = useTabActions(live);
  useTabCommands(live, actions);

  // Typing in the item makes its preview tab permanent, as editing a file
  // does in VS Code.
  useEffect(() => {
    const keep = (event: Event): void => {
      const { currentKey: current, items: tabs } = live.current;
      if (!current || !tabs.some((tab) => tab.key === current && tab.preview)) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("[data-desktop-pane='prompt'], [data-workspace-document]"))
        actions.keep(current);
    };
    document.addEventListener("beforeinput", keep, true);
    document.addEventListener("input", keep, true);
    return () => {
      document.removeEventListener("beforeinput", keep, true);
      document.removeEventListener("input", keep, true);
    };
  }, [actions]);

  useLayoutEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>("[aria-selected='true']")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    updateOverflow();
  }, [currentKey, items.length, updateOverflow]);

  useEffect(() => {
    const el = strip.current;
    if (!el) return undefined;
    updateOverflow();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(updateOverflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateOverflow]);

  return (
    <Box
      data-desktop-tabs-shell
      sx={{
        position: "relative",
        flexShrink: 0,
        minWidth: 0,
      }}
    >
      <Box
        ref={strip}
        role="tablist"
        aria-label="Open Sessions and Drafts"
        data-desktop-tabs
        // Every tab is reached by its digit slot or the group slot at the end.
        data-desktop-shortcut-owner
        onScroll={updateOverflow}
        onWheel={(event): void => {
          if (event.deltaY !== 0 && event.deltaX === 0) {
            event.currentTarget.scrollLeft += event.deltaY;
          }
        }}
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(2.6),
          height: DESKTOP_TOP_STRIP_HEIGHT,
          minHeight: DESKTOP_TOP_STRIP_HEIGHT,
          boxSizing: "border-box",
          px: uiSize(3.9),
          minWidth: 0,
          overflowX: "auto",
          overflowY: "hidden",
          scrollbarWidth: "none",
          "&::-webkit-scrollbar": { display: "none" },
          borderBottom: 1,
          borderColor: "divider",
          bgcolor: tokenVar("surface.subtle"),
          ...sx,
        }}
      >
        {workingSet.visible.map((item, index) => (
          <DesktopTab
            key={item.key}
            item={item}
            index={index}
            selected={item.key === currentKey}
            closable={items.length > 1}
            digits={true}
            onOpen={onOpen}
            actions={actions}
            drop={drop}
            setDrop={setDrop}
            setMenu={setMenu}
          />
        ))}
        <Box
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: 0.5,
            ml: "auto",
            flexShrink: 0,
            position: "sticky",
            right: 0,
            zIndex: 2,
          }}
        >
          <TabStripOverflowButton
            overflow={workingSet.overflow}
            onOpen={onOpen}
            onCloseAllOverflow={actions.closeKeys}
          />
          <TabStripActionsButton
            overflowRight={overflow.right}
            onOpenMenu={(rect): void => {
              const targetKey = currentKey ?? items[0]?.key;
              if (!targetKey) return;
              setMenu({ key: targetKey, left: rect.left, top: rect.bottom });
            }}
          />
        </Box>
      </Box>
      <TabStripOverflowEdges overflow={overflow} />
      <TabStripContextMenu
        menu={menu}
        items={items}
        currentKey={currentKey}
        actions={actions}
        onClose={(): void => setMenu(null)}
        onRename={onRename}
      />
    </Box>
  );
});

type TabDrop = { key: string; after: boolean } | null;
interface DesktopTabProps {
  item: DesktopTabItem;
  index: number;
  selected: boolean;
  closable: boolean;
  digits: boolean;
  onOpen: (key: string) => void;
  actions: ReturnType<typeof useTabActions>;
  drop: TabDrop;
  setDrop: (drop: TabDrop) => void;
  setMenu: (menu: TabMenu) => void;
}
type TabPointerProps = Omit<DesktopTabProps, "index" | "closable" | "digits">;
function tabPointerHandlers({
  item,
  selected,
  onOpen,
  actions,
  drop,
  setDrop,
  setMenu,
}: TabPointerProps): React.HTMLAttributes<HTMLDivElement> {
  return {
    onClick: () => {
      if (!selected) onOpen(item.key);
    },
    onDoubleClick: () => actions.keep(item.key),
    onAuxClick: (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      actions.close(item.key, "one");
    },
    onMouseDown: (event) => {
      if (event.button === 1) event.preventDefault();
    },
    onContextMenu: (event) => {
      event.preventDefault();
      setMenu({ key: item.key, left: event.clientX, top: event.clientY });
    },
    onDragStart: (event) => {
      event.dataTransfer.setData(TAB_DRAG_TYPE, item.key);
      event.dataTransfer.effectAllowed = "move";
    },
    onDragOver: (event) => {
      if (!event.dataTransfer.types.includes(TAB_DRAG_TYPE)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const box = event.currentTarget.getBoundingClientRect();
      const after = event.clientX > box.left + box.width / 2;
      if (drop?.key !== item.key || drop.after !== after) setDrop({ key: item.key, after });
    },
    onDragLeave: () => {
      if (drop?.key === item.key) setDrop(null);
    },
    onDragEnd: () => setDrop(null),
    onDrop: (event) => {
      const moved = event.dataTransfer.getData(TAB_DRAG_TYPE);
      const after = drop?.key === item.key && drop.after;
      setDrop(null);
      if (!moved || moved === item.key) return;
      event.preventDefault();
      actions.moveRelative(moved, item.key, !!after);
    },
  };
}
function DesktopTab({
  item,
  index,
  selected,
  closable,
  digits,
  onOpen,
  actions,
  drop,
  setDrop,
  setMenu,
}: DesktopTabProps) {
  return (
    <HintTooltip
      title={item.title}
      detail={item.preview ? "Preview tab · double-click to keep open" : undefined}
      enterDelay={450}
    >
      <Box
        role="tab"
        aria-selected={selected}
        tabIndex={-1}
        data-desktop-tab={item.key}
        data-desktop-tab-digit={index < 10 ? String((index + 1) % 10) : undefined}
        data-desktop-tab-state={item.pinned ? "pinned" : item.preview ? "preview" : "kept"}
        draggable
        {...tabPointerHandlers({ item, selected, onOpen, actions, drop, setDrop, setMenu })}
        sx={{
          position: "relative",
          display: "flex",
          alignItems: "center",
          gap: uiSize(3.9),
          // Row 1 is shared with the Navigator header. Fit the tab within
          // that row at every reading scale instead of clipping its top.
          height: `calc(${DESKTOP_TOP_STRIP_HEIGHT} - 2px)`,
          flex: item.pinned ? "0 0 auto" : `1 1 ${uiSize(114.4)}`,
          minWidth: item.pinned ? 0 : uiSize(67.6),
          maxWidth: item.pinned ? uiSize(98.8) : uiSize(145.6),
          pl: uiSize(5.72),
          pr: uiSize(3.12),
          borderRadius: `${UI_RADIUS.control}px`,
          border: 1,
          borderColor: selected ? tokenVar("accent.border") : "transparent",
          cursor: "pointer",
          userSelect: "none",
          fontSize: UI_TYPE.md,
          color: selected ? "text.primary" : "text.secondary",
          "&:hover": { bgcolor: "action.hover", color: "text.primary" },
          ...(selected && { bgcolor: tokenVar("surface.panel"), fontWeight: UI_WEIGHT.strong }),
          ...(drop?.key === item.key && {
            "&::after": {
              content: '""',
              position: "absolute",
              top: uiSize(2.6),
              bottom: uiSize(2.6),
              width: "2px",
              bgcolor: "primary.main",
              ...(drop.after ? { right: "-1px" } : { left: "-1px" }),
            },
          }),
        }}
      >
        {index < 10 && (
          <LeaderKeycap leaderKey={String((index + 1) % 10)} scopeAvailable={digits} />
        )}
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(2.6),
            flexShrink: 0,
            // The Provider or Draft glyph only: the status dot keeps
            // its own, smaller size.
            "& [data-desktop-tab-icon]": { fontSize: UI_ICON.xs },
          }}
        >
          {item.leading}
        </Box>
        <Box
          component="span"
          sx={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            fontStyle: item.preview ? "italic" : "normal",
          }}
        >
          {item.title}
        </Box>
        {(item.pinned || (selected && closable)) && (
          <Box
            component="button"
            type="button"
            data-desktop-tab-close
            aria-label={item.pinned ? `Unpin ${item.title}` : `Close ${item.title}`}
            tabIndex={-1}
            onClick={(event): void => {
              event.stopPropagation();
              if (item.pinned) actions.pin(item.key);
              else actions.close(item.key, "one");
            }}
            onDoubleClick={(event): void => event.stopPropagation()}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              width: uiSize(13),
              height: uiSize(13),
              p: 0,
              border: 0,
              borderRadius: `${UI_RADIUS.tail}px`,
              bgcolor: "transparent",
              color: "inherit",
              cursor: "pointer",
              // Only the selected closable tab shows a close action.
              opacity: item.pinned ? 0.7 : 1,
              "&:hover": { bgcolor: "action.selected", opacity: 1 },
              "& .MuiSvgIcon-root": { fontSize: UI_ICON.xs },
            }}
          >
            {item.pinned ? <PushPin /> : <Close />}
          </Box>
        )}
      </Box>
    </HintTooltip>
  );
}
