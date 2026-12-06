import { Box, type SxProps, type Theme } from "@mui/material";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { UI_RADIUS, UI_VIEWPORT_MARGIN_PX, uiSize } from "../tokens/designTokens";
import { CloseAction } from "./CloseAction";
import { Keycap } from "../primitives/Keycap";
import { claimKeys, KeyClaim } from "../primitives/KeyClaim";
import { KeyScope } from "../primitives/KeyScope";
import { Divider, Surface, Text } from "../primitives/layout";
import { useUiTokens } from "../primitives/useUiTokens";

export type OverlayIntent = "confirm" | "picker" | "inspector" | "form" | "floating";
export type OverlaySize = "compact" | "wide" | "workspace";

export interface OverlayShortcutHint {
  readonly keys: string;
  readonly label: string;
}

type FooterHint = OverlayShortcutHint & { readonly claimHint: boolean };

/**
 * A footer `Esc` hint that only restates what the header × does. A mode exit
 * (`stop filter`, `Normal`, `list`, `cancel` labelling) is not closing.
 */
const CLOSE_MEANING = /^(close|dismiss)\b/i;

/**
 * Footer hints after the one-live-binding rule (L74/L79). With a header ×
 * (`CloseAction`, Esc), an `Esc` hint that merely restates closing is dropped
 * (`H Esc · close` keeps `H`). An `Esc` hint with another meaning (`Normal`,
 * `stop filter`) is a mode the focused field owns: it stays, drawn as a claim
 * hint — live only while a `KeyClaim` inside the modal holds Esc, which also
 * dims the header ×.
 */
export function overlayFooterHints(
  shortcuts: readonly OverlayShortcutHint[],
  hasClose: boolean,
): readonly FooterHint[] {
  return shortcuts.flatMap((hint): FooterHint[] => {
    const keys = claimKeys(hint.keys);
    const esc = keys.includes("Esc");
    if (!hasClose || !esc) return [{ ...hint, claimHint: false }];
    if (CLOSE_MEANING.test(hint.label.trim())) {
      // Keep the other keys of a compound label (`H Esc` → `H`).
      const rest = hint.keys
        .trim()
        .split(/\s+|\//)
        .filter((k) => k.length > 0 && claimKeys(k)[0] !== "Esc");
      return rest.length > 0 ? [{ ...hint, keys: rest.join(" "), claimHint: false }] : [];
    }
    return [{ ...hint, claimHint: true }];
  });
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
  shortcutItems: readonly FooterHint[];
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
                <Keycap keys={hint.keys} size="xs" claimHint={hint.claimHint} />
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

  // L50: the target size follows the font scale (design px); the viewport
  // margins do not. A modal never exceeds its layer and scrolls inside.
  const margin = `${String(UI_VIEWPORT_MARGIN_PX * 2)}px`;
  const fit = (designPx: number, axis: "vw" | "vh") =>
    `min(${uiSize(designPx)}, calc(100${axis} - ${margin}))`;
  const desktopDimensions =
    resolvedSize === "workspace"
      ? {
          width: fit(1240, "vw"),
          height: fit(820, "vh"),
          maxWidth: "100%",
          maxHeight: `calc(100vh - ${margin})`,
        }
      : resolvedSize === "wide"
        ? {
            width: fit(760, "vw"),
            maxWidth: "100%",
            maxHeight: `calc(100vh - ${margin})`,
          }
        : {
            width: fit(460, "vw"),
            minWidth: fit(360, "vw"),
            maxWidth: "100%",
            maxHeight: `calc(100vh - ${margin})`,
          };

  const radiusStyle = isMobile
    ? intent === "confirm"
      ? `${String(UI_RADIUS.actionSheet)}px`
      : `${String(UI_RADIUS.sheet)}px ${String(UI_RADIUS.sheet)}px 0 0`
    : `${String(UI_RADIUS.panel)}px`;

  // One live binding per key (L74/L79): footer buttons carry their own
  // keycaps, so hints are only for keys no control shows.
  // The header × exists only with a title (OverlayHeader), so a title-less
  // overlay keeps its footer `Esc` hint.
  const shortcutItems = overlayFooterHints(
    shortcuts ?? [],
    Boolean(title) && Boolean(onClose) && !isMobile,
  );

  return (
    <Box
      role="dialog"
      aria-modal="true"
      data-ui-exclusive-layer=""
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
          // Padded bodies scroll; unpadded bodies own their own scroll panes.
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
  /**
   * Also run `onDismiss` on an `Esc` nobody inside consumed (L72), for the
   * topmost layer only. Opt-in while modals still route Esc themselves: a
   * modal whose own handler takes Esc must `preventDefault()` it.
   */
  closeOnEscape?: boolean | undefined;
  /** Stacking order inside the workbench; later layers sit above earlier ones. */
  zIndex?: number | undefined;
  children: ReactNode;
}

/**
 * Open modal layers. Order is mount order, taken during render (parents
 * render before their children, so a modal and a nested modal opened in the
 * same commit stack correctly — effects would run child first). The layer with
 * the highest order is on top: only it answers `Esc` and keeps its keys live.
 */
class LayerStack {
  private open: readonly number[] = [];
  private readonly listeners = new Set<() => void>();
  readonly subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  readonly top = (): number | undefined =>
    this.open.length === 0 ? undefined : Math.max(...this.open);
  add(order: number): void {
    this.open = [...this.open, order];
    this.emit();
  }
  remove(order: number): void {
    this.open = this.open.filter((o) => o !== order);
    this.emit();
  }
  private emit(): void {
    for (const l of this.listeners) l();
  }
}

const LAYERS = new LayerStack();
let nextLayerOrder = 0;

/** Test seam: the order of the topmost open layer. */
export function topModalLayerOrder(): number | undefined {
  return LAYERS.top();
}

/** The keys a modal owns while it is open (L74): nothing behind it shows them live. */
const MODAL_KEYS = ["Esc", "↵", "⌘↵"] as const;

/**
 * The one global-modal layer: scrim + optical centering.
 *
 * Every Desktop global modal (pickers, palette, inspectors, forms, confirms)
 * renders inside a `ModalLayer`, which centers it on both axes in the
 * workbench. Callers never position modals themselves and never wrap the
 * `Overlay` in a sizing box — `Overlay` owns its size tier, this layer owns
 * placement, so a modal can never drift off-center.
 *
 * Keys: the modal is the focused region (`KeyScope focused`), and it claims
 * `Esc`/`↵`/`⌘↵` so the page behind never shows a second live binding.
 */
export function ModalLayer({
  onDismiss,
  closeOnEscape = false,
  zIndex = 40,
  children,
}: ModalLayerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const escapeRef = useRef(closeOnEscape);
  escapeRef.current = closeOnEscape;
  const [order] = useState(() => {
    nextLayerOrder += 1;
    return nextLayerOrder;
  });
  const top = useSyncExternalStore(LAYERS.subscribe, LAYERS.top, LAYERS.top);
  // Before the first effect registers this layer it is the newest one.
  const isTop = top === undefined || top <= order;
  useEffect(() => {
    LAYERS.add(order);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!escapeRef.current || event.key !== "Escape" || event.isComposing) return;
      if (event.defaultPrevented || LAYERS.top() !== order) return;
      event.preventDefault();
      dismissRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      LAYERS.remove(order);
    };
  }, [order]);
  // A backdrop click dismisses only when the press also started on the
  // backdrop: a text selection dragged out of the modal never closes it.
  const pressedBackdrop = useRef(false);
  return (
    <Box
      data-ui-modal-layer="true"
      data-ui-exclusive-layer=""
      data-ui-modal-top={isTop ? "true" : "false"}
      data-ui-modal-order={order}
      onMouseDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const fromBackdrop = pressedBackdrop.current && event.target === event.currentTarget;
        pressedBackdrop.current = false;
        if (fromBackdrop) onDismiss();
      }}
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
        {/* Only the topmost modal is the focused region: a modal under a
            nested one shows no live key (L74). */}
        <KeyScope focused={isTop}>
          <KeyClaim keys={MODAL_KEYS} active layer>
            {children}
          </KeyClaim>
        </KeyScope>
      </Box>
    </Box>
  );
}
