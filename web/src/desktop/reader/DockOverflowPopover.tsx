import { MoreHorizOutlined } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { HintTooltip } from "../../HintTooltip";
import {
  isBareEscape,
  Keycap,
  UI_CHIP_LABEL,
  UI_DEFAULT_ROOT_PX,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_TYPE,
  uiHitSlop,
  uiSize,
  useUiTokens,
} from "../../ui";

export type DockDensity = "full" | "compact" | "narrow";

/** Scale-relative design-px breakpoints for progressive PaneControlDock compaction:
 * - `full`: all 12 controls with icons + keycaps (~570 design px)
 * - `compact`: all 12 controls, icons only (keycaps shed, shortcuts in tooltips, ~345 design px)
 * - `narrow`: essential pinned controls + overflow menu for secondary actions (~180 design px) */
export const DOCK_FULL_MIN_DESIGN_PX = 595;
export const DOCK_COMPACT_MIN_DESIGN_PX = 365;

export function resolveDockDensity(availablePx: number, rootFontPx: number): DockDensity {
  if (!Number.isFinite(availablePx) || availablePx <= 0) return "full";
  const scale = Number.isFinite(rootFontPx) && rootFontPx > 0 ? rootFontPx / UI_DEFAULT_ROOT_PX : 1;
  const designPx = availablePx / scale;
  if (designPx >= DOCK_FULL_MIN_DESIGN_PX) return "full";
  if (designPx >= DOCK_COMPACT_MIN_DESIGN_PX) return "compact";
  return "narrow";
}

function readRootFontPx(): number {
  const root = globalThis.document?.documentElement;
  if (!root || typeof globalThis.getComputedStyle !== "function") return UI_DEFAULT_ROOT_PX;
  const parsed = Number.parseFloat(globalThis.getComputedStyle(root).fontSize);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : UI_DEFAULT_ROOT_PX;
}

export function useDockDensity(
  hostRef: RefObject<HTMLDivElement | null>,
  override?: DockDensity | undefined,
): DockDensity {
  const [measured, setMeasured] = useState<DockDensity>("full");
  useLayoutEffect(() => {
    if (override) return;
    const host = hostRef.current;
    if (!host) return;
    const measure = () => {
      const style =
        typeof globalThis.getComputedStyle === "function" ? globalThis.getComputedStyle(host) : null;
      const pad =
        (style ? Number.parseFloat(style.paddingLeft) || 0 : 0) +
        (style ? Number.parseFloat(style.paddingRight) || 0 : 0);
      const next = resolveDockDensity(Math.max(0, host.clientWidth - pad), readRootFontPx());
      setMeasured((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [hostRef, override]);
  return override ?? measured;
}

export interface DockOverflowItem {
  id: string;
  label: string;
  icon: ReactNode;
  shortcut: string;
  disabled?: boolean | undefined;
  active?: boolean | undefined;
  inScope?: boolean | undefined;
  section?: "message" | "view" | undefined;
  onSelect: () => void;
}

export function DockOverflowTrigger({
  triggerRef,
  open,
  controlsId,
  onClick,
}: {
  triggerRef: RefObject<HTMLButtonElement | null>;
  open: boolean;
  controlsId: string;
  onClick: () => void;
}) {
  const tokens = useUiTokens();
  return (
    <HintTooltip title="More conversation actions" suppressed={open}>
      <Box component="span" sx={{ display: "inline-flex" }}>
        <ButtonBase
          ref={triggerRef}
          data-dock-overflow-trigger=""
          aria-label="More conversation actions"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? controlsId : undefined}
          onClick={(event) => {
            event.stopPropagation();
            onClick();
          }}
          sx={{
            ...UI_CHIP_LABEL,
            ...uiHitSlop(24),
            height: uiSize(24),
            px: uiSize(5),
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            color: open ? tokens.accent.fg : tokens.text.secondary,
            bgcolor: open ? tokens.accent.softBg : tokens.surface.panel,
            border: `1px solid ${open ? tokens.accent.softBorder : tokens.border.subtle}`,
            borderRadius: `${UI_RADIUS.control}px`,
            "& .MuiSvgIcon-root": { fontSize: UI_ICON.sm },
            "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
          }}
        >
          <MoreHorizOutlined />
        </ButtonBase>
      </Box>
    </HintTooltip>
  );
}

export function DockOverflowPopover({
  id,
  items,
  triggerRef,
  onDismiss,
}: {
  id: string;
  items: readonly DockOverflowItem[];
  triggerRef: RefObject<HTMLButtonElement | null>;
  onDismiss: (restoreFocus: boolean) => void;
}) {
  const tokens = useUiTokens();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onDismiss(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isBareEscape(event)) return;
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onDismiss, triggerRef]);

  return (
    <Box
      ref={panelRef}
      id={id}
      role="menu"
      aria-label="More conversation actions"
      data-dock-overflow-popover=""
      onClick={(event) => event.stopPropagation()}
      sx={{
        position: "absolute",
        bottom: "var(--cowboy-pane-dock-overlay-bottom)",
        maxWidth: `min(${uiSize(260)}, calc(100% - ${uiSize(16)}))`,
        minWidth: uiSize(200),
        maxHeight: `min(${uiSize(320)}, calc(100% - ${uiSize(60)}))`,
        overflowY: "auto",
        p: uiSize(4),
        pointerEvents: "auto",
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tokens.border.strong}`,
        borderRadius: `${UI_RADIUS.panel}px`,
        boxShadow: tokens.shadow.overlay,
        fontFamily: UI_FONT_FAMILY.ui,
        display: "flex",
        flexDirection: "column",
        gap: uiSize(2),
      }}
    >
      {items.map((item, idx) => {
        const showDivider = idx > 0 && item.section !== items[idx - 1]?.section;
        return (
          <Box key={item.id} sx={{ display: "flex", flexDirection: "column", gap: uiSize(2) }}>
            {showDivider && (
              <Box
                role="separator"
                sx={{ height: "1px", bgcolor: tokens.border.subtle, my: uiSize(2), mx: uiSize(4) }}
              />
            )}
            <ButtonBase
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                onDismiss(false);
                item.onSelect();
              }}
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: uiSize(8),
                width: "100%",
                px: uiSize(8),
                py: uiSize(5),
                borderRadius: `${UI_RADIUS.control}px`,
                fontSize: UI_TYPE.sm,
                color: item.active ? tokens.accent.fg : tokens.text.primary,
                bgcolor: item.active ? tokens.accent.softBg : "transparent",
                textAlign: "left",
                "& .MuiSvgIcon-root": {
                  fontSize: UI_ICON.sm,
                  color: item.active ? tokens.accent.fg : tokens.text.secondary,
                  flexShrink: 0,
                },
                "&:hover": { bgcolor: tokens.surface.hover },
                "&.Mui-disabled": { opacity: 0.45 },
              }}
            >
              <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6), minWidth: 0 }}>
                {item.icon}
                <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {item.label}
                </Box>
              </Box>
              <Keycap
                keys={item.shortcut}
                size="xs"
                state={item.disabled || item.inScope === false ? "inactive" : item.active ? "active" : "available"}
              />
            </ButtonBase>
          </Box>
        );
      })}
    </Box>
  );
}
