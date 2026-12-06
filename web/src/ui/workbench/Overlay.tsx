import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { UI_RADIUS, UI_VIEWPORT_MARGIN_PX, uiSize } from "../tokens/designTokens";
import { CloseAction } from "./CloseAction";
import { Keycap } from "../primitives/Keycap";
import { Divider, Surface, Text } from "../primitives/layout";
import { useUiTokens } from "../primitives/useUiTokens";

export type OverlayIntent = "confirm" | "picker" | "inspector" | "form" | "floating";
export type OverlaySize = "compact" | "wide" | "workspace";

export interface OverlayShortcutHint {
  readonly keys: string;
  readonly label: string;
}

export interface OverlayProps {
  intent: OverlayIntent;
  surface?: "desktop" | "mobile" | undefined;
  /** Desktop sizing tier; defaults to `workspace` for inspector/form, `wide` for picker, `compact` for confirm. */
  size?: OverlaySize | undefined;
  title?: string | undefined;
  subtitle?: string | undefined;
  headerActions?: ReactNode | undefined;
  /** Unified keyboard legend bar displayed in the Desktop modal footer. */
  shortcuts?: readonly OverlayShortcutHint[] | undefined;
  footer?: ReactNode | undefined;
  bodyPadding?: boolean | undefined;
  onClose?: (() => void) | undefined;
  children: ReactNode;
  sx?: SxProps<Theme> | undefined;
}

function OverlayHeader({
  title,
  subtitle,
  headerActions,
  isMobile,
  onClose,
}: {
  title: string;
  subtitle?: string | undefined;
  headerActions?: ReactNode | undefined;
  isMobile: boolean;
  onClose?: (() => void) | undefined;
}): React.JSX.Element {
  return (
    <>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(12),
          px: uiSize(14),
          py: uiSize(10),
          flexShrink: 0,
        }}
      >
        <Box sx={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
          <Text role="section">
            {title}
          </Text>
          {subtitle ? (
            <Text role="caption" tone="muted">
              {subtitle}
            </Text>
          ) : null}
        </Box>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6), flexShrink: 0 }}>
          {headerActions}
          {onClose && !isMobile ? <CloseAction subject="dialog" onClick={onClose} /> : null}
        </Box>
      </Box>
      <Divider />
    </>
  );
}

function OverlayFooter({
  isMobile,
  shortcutItems,
  footer,
}: {
  isMobile: boolean;
  shortcutItems: readonly OverlayShortcutHint[];
  footer?: ReactNode | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <>
      <Divider />
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: uiSize(10),
          flexWrap: "wrap",
          px: uiSize(14),
          py: uiSize(8),
          bgcolor: tokens.surface.subtle,
          flexShrink: 0,
        }}
      >
        {!isMobile && shortcutItems.length > 0 ? (
          <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(10), flexWrap: "wrap" }}>
            {shortcutItems.map((hint) => (
              <Box
                key={`${hint.keys}-${hint.label}`}
                sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}
              >
                <Keycap keys={hint.keys} size="xs" />
                <Text role="micro" tone="muted">
                  {hint.label}
                </Text>
              </Box>
            ))}
          </Box>
        ) : null}
        {footer ? (
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(6),
              ml: isMobile ? 0 : "auto",
              width: isMobile ? "100%" : undefined,
            }}
          >
            {footer}
          </Box>
        ) : null}
      </Box>
    </>
  );
}

/**
 * Single adaptive Overlay presentation contract owned by Cowboy Core:
 * - Desktop `inspector`/`form`: space-maximizing workspace modal (`min(1240px, 95vw)` × `min(820px, 88vh)`)
 *   with unified `Keycap` shortcut legend and full keyboard navigation.
 * - Desktop `picker`: generous wide modal (`min(760px, 94vw)`).
 * - Desktop `confirm`: focused dialog (`460px`) with explicit `Y`/`N`/`Esc` shortcuts.
 * - Mobile `confirm`: restrained `12px` inset card docked at bottom.
 * - Mobile `inspector`/`form`/`picker`: raised Detent sheet (`12px` top radius)
 *   keeping part of the page visible above (`P-MOBILE-003`).
 */
export function Overlay({
  intent,
  surface = "desktop",
  size,
  title,
  subtitle,
  headerActions,
  shortcuts,
  footer,
  bodyPadding = true,
  onClose,
  children,
  sx,
}: OverlayProps): React.JSX.Element {
  const tokens = useUiTokens();
  const isMobile = surface === "mobile";

  if (intent === "floating") {
    return (
      <Surface
        variant="elevated"
        radius="control"
        sx={[
          {
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(4),
            p: uiSize(4),
            boxShadow: tokens.shadow.panel,
          },
          ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
        ]}
      >
        {children}
      </Surface>
    );
  }

  const resolvedSize: OverlaySize =
    size ?? (intent === "confirm" ? "compact" : intent === "picker" ? "wide" : "workspace");

  const desktopDimensions =
    resolvedSize === "workspace"
      ? {
          width: "min(1240px, calc(100vw - 48px))",
          maxWidth: uiSize(1240),
          height: "min(820px, calc(100vh - 56px))",
          maxHeight: "calc(100vh - 56px)",
        }
      : resolvedSize === "wide"
        ? {
            width: "min(760px, calc(100vw - 48px))",
            maxWidth: uiSize(760),
            maxHeight: "calc(100vh - 72px)",
          }
        : {
            width: "100%",
            maxWidth: uiSize(460),
          };

  const radiusStyle = isMobile
    ? intent === "confirm"
      ? `${String(UI_RADIUS.actionSheet)}px`
      : `${String(UI_RADIUS.sheet)}px ${String(UI_RADIUS.sheet)}px 0 0`
    : `${String(UI_RADIUS.panel)}px`;

  // One live binding per key (L74): with a header × (CloseAction, Esc), the
  // footer never repeats Esc; footer buttons carry their own keycaps, so hints
  // are only for keys no control shows (e.g. "again to confirm").
  const shortcutItems: readonly OverlayShortcutHint[] = (shortcuts ?? []).filter(
    (hint) => !(onClose && /^esc$/i.test(hint.keys.trim())),
  );

  return (
    <Box
      role="dialog"
      aria-modal="true"
      data-ui-overlay={intent}
      data-ui-overlay-size={isMobile ? "mobile" : resolvedSize}
      data-ui-overlay-surface={surface}
      sx={[
        {
          display: "flex",
          flexDirection: "column",
          ...(isMobile ? { width: "100%", maxWidth: "100%" } : desktopDimensions),
          bgcolor: isMobile ? tokens.surface.panel : tokens.surface.elevated,
          border: `1px solid ${tokens.border.strong}`,
          borderRadius: radiusStyle,
          boxShadow: tokens.shadow.overlay,
          overflow: "hidden",
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {isMobile && intent !== "confirm" ? (
        <Box sx={{ display: "flex", justifyContent: "center", pt: uiSize(8), pb: uiSize(4) }}>
          <Box
            sx={{
              width: uiSize(34),
              height: uiSize(4),
              borderRadius: "99px",
              bgcolor: tokens.border.strong,
            }}
          />
        </Box>
      ) : null}

      {title ? (
        <OverlayHeader
          title={title}
          subtitle={subtitle}
          headerActions={headerActions}
          isMobile={isMobile}
          onClose={onClose}
        />
      ) : null}

      <Box
        sx={{
          p: bodyPadding ? uiSize(14) : 0,
          flex: 1,
          minHeight: 0,
          overflowY: bodyPadding ? "auto" : "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {children}
      </Box>

      {footer || (!isMobile && shortcutItems.length > 0) ? (
        <OverlayFooter isMobile={isMobile} shortcutItems={shortcutItems} footer={footer} />
      ) : null}
    </Box>
  );
}

export interface ModalLayerProps {
  /**
   * Backdrop click closes every modal (core rule, owner): required, so no
   * modal can ship without it. Unsaved input is handled by the modal's own
   * close path (e.g. a discard confirm), never by ignoring the backdrop.
   */
  onDismiss: () => void;
  /** Stacking order inside the workbench; later layers sit above earlier ones. */
  zIndex?: number | undefined;
  children: ReactNode;
}

/**
 * The one global-modal layer: scrim + optical centering.
 *
 * Every Desktop global modal (pickers, palette, inspectors, forms, confirms)
 * renders inside a `ModalLayer`, which centers it on both axes in the
 * workbench. Callers never position modals themselves and never wrap the
 * `Overlay` in a sizing box — `Overlay` owns its size tier, this layer owns
 * placement, so a modal can never drift off-center.
 */
export function ModalLayer({
  onDismiss,
  zIndex = 40,
  children,
}: ModalLayerProps): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      data-ui-modal-layer="true"
      onClick={onDismiss}
      sx={{
        position: "absolute",
        inset: 0,
        zIndex,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        p: `${String(UI_VIEWPORT_MARGIN_PX)}px`,
        bgcolor: tokens.surface.scrim,
        overflow: "hidden",
      }}
    >
      <Box
        onClick={(event) => event.stopPropagation()}
        sx={{
          display: "flex",
          justifyContent: "center",
          maxWidth: "100%",
          maxHeight: "100%",
          minHeight: 0,
        }}
      >
        {children}
      </Box>
    </Box>
  );
}
