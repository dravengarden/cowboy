import { Box, useTheme } from "@mui/material";
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ContextDockActionStrip, type ContextDockAction } from "../ui/primitives/ContextDock";
import { KeyScope } from "../ui/primitives/KeyScope";
import { uiFocusItemSx } from "../ui/primitives/focusStyles";
import type { DockRect } from "../ui/primitives/layerT/contextDockPlacement";
import { tooltipLayerZIndex } from "../ui/primitives/layerT/tooltipSurface";
import { UI_ICON, UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../ui/tokens/designTokens";
import { tokenVar } from "../ui/themes/variables";
import { observeSidebarPeekPosition } from "./sidebarPeekPlacement";
import { notifySidebarPeekHints } from "./sidebarPeekHints";

function joinedFill(focused: boolean, current: boolean): string {
  const tint = tokenVar(
    focused
      ? current
        ? "element.selectedHover"
        : "element.selected"
      : current
        ? "accent.bg"
        : "element.hover",
  );
  // The usual row tint is translucent. Composite it over the same opaque
  // sidebar material, so the rows under the extension cannot bleed through.
  return `linear-gradient(${tint}, ${tint}), ${tokenVar("surface.subtle")}`;
}

function SidebarPeekFooter({
  actions,
  focused,
  anchor,
}: {
  actions: readonly ContextDockAction[];
  focused: boolean;
  anchor: HTMLElement;
}) {
  const [captionKey, setCaptionKey] = useState<string | null>(null);
  const caption = actions.find((action) => action.key === captionKey);
  return (
    <Box
      data-sidebar-peek-footer=""
      role="toolbar"
      aria-label="Row actions"
      sx={{
        borderTop: `1px solid ${tokenVar("border.subtle")}`,
        // The joined width belongs to the row, not an intrinsic dock.
        // Keep every key and real action visible at a large display scale:
        // use the compact glyph/keycap step and yield padding before wrapping.
        containerType: "inline-size",
        containerName: "sidebar-peek-footer",
        fontSize: UI_TYPE.base,
        "@container sidebar-peek-footer (max-width: 25em)": {
          "& [data-ui-context-dock-action]": {
            px: uiSize(1),
            gap: uiSize(1),
            "& svg": { width: UI_ICON.xs, height: UI_ICON.xs, fontSize: UI_ICON.xs },
            "& kbd": { minWidth: uiSize(12), px: uiSize(1) },
          },
        },
      }}
    >
      {/* Stable caption space: hovering an action cannot move it, including
          when the card opens above its row. No second hover surface. */}
      <Box
        data-ui-context-dock-caption=""
        sx={{
          px: uiSize(8),
          height: uiSize(16),
          lineHeight: uiSize(16),
          color: tokenVar("text.muted"),
          fontSize: UI_TYPE.xs,
          fontWeight: UI_WEIGHT.medium,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {caption?.caption ?? caption?.label ?? "Actions"}
      </Box>
      <ContextDockActionStrip
        actions={actions}
        focused={focused}
        onCaption={setCaptionKey}
        onInvoke={(key) =>
          actions.find((action) => action.key === key && !action.disabled)?.onInvoke(anchor)
        }
      />
    </Box>
  );
}

export function SidebarPeekCard({
  id,
  anchor,
  surface,
  covered,
  label,
  focused,
  current,
  actions,
  details,
  onPlaced,
}: {
  id: string;
  anchor: HTMLElement;
  surface: RefObject<HTMLDivElement | null>;
  covered: RefObject<DockRect | null>;
  label: string;
  focused: boolean;
  current: boolean;
  actions: readonly ContextDockAction[];
  details: ReactNode;
  onPlaced: (placed: boolean) => void;
}) {
  const theme = useTheme();
  const hasDetails = details != null;
  const hasFooter = actions.length > 0;
  const fill = joinedFill(focused, current);
  const keys = focused
    ? actions
        .filter((action) => !action.disabled)
        .map((action) => action.key)
        .join(" ")
    : "";
  const latest = useRef({ fill, keys });
  latest.current = { fill, keys };
  // Placement, paint and status-bar ownership have the same lifetime.
  // Keep observers stable while live metadata/captions/row selection update.
  const project = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const element = surface.current;
    if (!element) return;
    let side: "bottom" | "top" | null = null;
    project.current = () => {
      const previousKeys = anchor.dataset.sidebarPeekFooterKeys;
      if (side) {
        anchor.dataset.sidebarPeekJoined = side;
        anchor.style.setProperty("--sidebar-peek-fill", latest.current.fill);
        anchor.dataset.sidebarPeekFooterKeys = latest.current.keys;
      } else {
        delete anchor.dataset.sidebarPeekJoined;
        anchor.style.removeProperty("--sidebar-peek-fill");
        delete anchor.dataset.sidebarPeekFooterKeys;
      }
      if (previousKeys !== anchor.dataset.sidebarPeekFooterKeys) notifySidebarPeekHints();
    };
    const stop = observeSidebarPeekPosition(element, anchor, (position, bounds) => {
      covered.current = bounds;
      const nextSide = position?.side ?? null;
      if (nextSide === side) return;
      side = nextSide;
      project.current?.();
      onPlaced(side !== null);
    });
    return () => {
      stop();
      project.current = null;
    };
  }, [anchor, surface, covered, onPlaced, hasDetails, hasFooter]);
  useLayoutEffect(() => {
    project.current?.();
  }, [fill, keys]);
  return createPortal(
    <Box
      ref={surface}
      id={`${id}-peek`}
      data-sidebar-peek-card=""
      data-ui-layer-t=""
      data-ui-context-dock={focused ? "focus" : "fused"}
      data-ui-context-dock-id={id}
      role="group"
      aria-label={label}
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={(event) => event.stopPropagation()}
      sx={{
        position: "fixed",
        visibility: "hidden",
        boxSizing: "border-box",
        pointerEvents: "none",
        overflow: "hidden",
        zIndex: tooltipLayerZIndex(theme.zIndex.snackbar),
        borderRadius: `${anchor.hasAttribute("data-session-child-row") ? UI_RADIUS.tail : UI_RADIUS.inset}px`,
        "&[data-sidebar-peek-placement='bottom']": { pt: "var(--sidebar-peek-header-height)" },
        "&[data-sidebar-peek-placement='top']": { pb: "var(--sidebar-peek-header-height)" },
        "&::after": {
          content: '""',
          position: "absolute",
          inset: 0,
          borderRadius: "inherit",
          pointerEvents: "none",
          ...(focused
            ? uiFocusItemSx(true)
            : { boxShadow: `inset 0 0 0 1px ${tokenVar("border.default")}` }),
        },
        "&[data-sidebar-peek-footer-only] [data-ui-context-dock-info]": {
          position: "absolute",
          left: 0,
          right: 0,
          visibility: "hidden",
        },
      }}
    >
      <Box
        data-sidebar-peek-extension=""
        sx={{
          background: fill,
          color: tokenVar("text.primary"),
          minWidth: 0,
          "[data-sidebar-peek-placement='bottom'] &": {
            boxShadow: `inset 0 1px 0 ${tokenVar("border.subtle")}`,
          },
          "[data-sidebar-peek-placement='top'] &": {
            boxShadow: `inset 0 -1px 0 ${tokenVar("border.subtle")}`,
          },
        }}
      >
        {details != null && (
          <Box
            data-ui-context-dock-info=""
            sx={{
              pointerEvents: "none",
              "& [data-ui-tooltip-card]": { maxWidth: "none" },
            }}
          >
            {details}
          </Box>
        )}
        {actions.length > 0 && (
          <KeyScope focused={focused}>
            <SidebarPeekFooter actions={actions} anchor={anchor} focused={focused} />
          </KeyScope>
        )}
      </Box>
    </Box>,
    document.body,
  );
}
