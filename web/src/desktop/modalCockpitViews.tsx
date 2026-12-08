import { Box, type BoxProps } from "@mui/material";
import type { ReactNode } from "react";
import { KeyLayerGate, KeyScope } from "../ui/primitives/KeyScope";
import {
  uiFocusModalPaneFrameSx,
  uiFocusModalPaneSx,
  uiFocusTransition,
} from "../ui/primitives/focusStyles";
import { useUiTokens } from "../ui/primitives/useUiTokens";
import { UI_RADIUS } from "../ui/tokens/designTokens";
import { useModalCockpit } from "../ui/workbench/Overlay";
import { modalItemPaint, MODAL_PANE_MOTIONS } from "./modalCockpit";

export function modalPaneActive(
  reading: ReturnType<typeof useModalCockpit>,
  id: string,
  fallback = false,
): boolean {
  return reading ? reading.live && reading.pane === id : fallback;
}

type ModalPaneProps = BoxProps & {
  pane: string;
  label: string;
  entry?: string | undefined;
  entryMode?: "input" | "normal" | undefined;
  order?: number | undefined;
  column?: number | undefined;
  row?: number | undefined;
  initial?: boolean | undefined;
  fallbackActive?: boolean | undefined;
  /** Only for a modal's own legacy read-only list/search keymap. Real inline
   * picker descendants must keep their claimed motions. */
  routeMotions?: string | undefined;
  /** Paint the focus border & inward halo above opaque descendants (for
   * non-scrolling pane hosts that wrap an inner scrollport). */
  frameOverlay?: boolean | undefined;
};

const MODAL_ITEM_SELECTOR =
  ":is([data-modal-item], [data-settings-row], [data-config-choice], [data-config-preset], [role='tab'], [role='treeitem'], [role='option'], [data-shortcut-catalog-row])";

/** A bounded modal pane is both a focus frame and a key scope. The local
 * gate also dims declared global/legacy child scopes, without silencing a
 * separately registered popup opened by one of its controls. */
export function ModalPane({
  pane,
  label,
  entry,
  entryMode,
  order,
  column,
  row,
  initial,
  fallbackActive,
  routeMotions,
  frameOverlay,
  children,
  sx,
  ...props
}: ModalPaneProps) {
  const tokens = useUiTokens();
  const reading = useModalCockpit();
  const focused = modalPaneActive(reading, pane, fallbackActive);
  const normal = focused && reading?.mode !== "INPUT";
  return (
    <Box
      tabIndex={-1}
      {...props}
      data-modal-pane={pane}
      data-modal-pane-label={label}
      data-modal-pane-focused={String(focused)}
      data-modal-pane-initial={initial ? "" : undefined}
      data-modal-pane-entry={entry}
      data-modal-pane-entry-mode={entryMode}
      data-modal-pane-order={order}
      data-modal-pane-column={column}
      data-modal-pane-row={row}
      data-modal-pane-route-motions={routeMotions}
      data-desktop-claims={MODAL_PANE_MOTIONS}
      sx={[
        {
          border: frameOverlay ? "none" : `1px solid ${tokens.border.subtle}`,
          borderRadius: `${UI_RADIUS.panel}px`,
          minWidth: 0,
          minHeight: 0,
          outline: "none",
          boxSizing: "border-box",
          ...(frameOverlay && { position: "relative" }),
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
        {
          ...(frameOverlay
            ? { "&::after": uiFocusModalPaneFrameSx(focused, tokens.border.subtle) }
            : uiFocusModalPaneSx(focused, tokens.border.subtle)),
          [`& ${MODAL_ITEM_SELECTOR}`]: { transition: uiFocusTransition("background-color") },
          // Selected-only controls in a pane must not look like its cursor.
          // These are the existing row/choice contracts, not new selection state.
          "&& :is([aria-selected='true'], [aria-pressed='true'], [data-selected='true'], .Mui-selected):not(:focus-within):not([data-modal-cursor='true'])":
            {
              boxShadow: "none",
              borderColor: "transparent",
            },
          // Legacy destination trees retain a roving tabindex even when
          // another pane owns the keyboard. That is not a focus ring.
          "&& [data-session-destination-row][tabindex='0']:not(:focus)": {
            boxShadow: "none",
            bgcolor: focused && reading?.mode === "PICKER" ? tokens.accent.softBg : "transparent",
          },
          "&& [data-session-destination-row][aria-selected='true']:not(:focus)": modalItemPaint(
            tokens,
            false,
            true,
          ),
          ...(focused
            ? {
                [`&& ${MODAL_ITEM_SELECTOR}:focus`]: modalItemPaint(tokens, true, false),
                "&& [data-settings-row]:focus-within, && [data-settings-cursor='true']":
                  modalItemPaint(tokens, true, false),
                "&& [data-shortcut-catalog-cursor]": modalItemPaint(tokens, true, false),
              }
            : {
                "&& [data-settings-cursor]": { boxShadow: "none", bgcolor: "transparent" },
                "&& [data-shortcut-catalog-cursor]": modalItemPaint(tokens, false, true),
                // The old Kbd primitive is not context-aware. Modern Keycap
                // instances receive their actual inactive state from the gate.
                "& kbd:not([data-ui-keycap])": { opacity: 0.48 },
              }),
        },
      ]}
    >
      <KeyLayerGate live={focused}>
        <KeyScope focused={normal}>{children}</KeyScope>
      </KeyLayerGate>
    </Box>
  );
}

/** Do not add wrappers to touch layouts; these panes belong to Desktop only. */
export function DesktopOnlyModalPane({
  desktop,
  children,
  ...props
}: ModalPaneProps & { desktop: boolean; children: ReactNode }) {
  return desktop ? <ModalPane {...props}>{children}</ModalPane> : <>{children}</>;
}
