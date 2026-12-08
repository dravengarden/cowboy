import { Box, type SxProps, type Theme } from "@mui/material";
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { UI_RADIUS, UI_VIEWPORT_MARGIN_PX, uiSize } from "../tokens/designTokens";
import { CloseAction } from "./CloseAction";
import { uiFocusDesktopControlsSx, uiFocusSurfaceSx } from "../primitives/focusStyles";
import { Keycap, type KeycapState } from "../primitives/Keycap";
import { claimKeys, KeyClaim, useModalLayer } from "../primitives/KeyClaim";
import {
  focusLayerStore,
  isBareEscape,
  KeyLayerGate,
  KeyScope,
  ModalFocusHostContext,
  STATUS_CLEARANCE,
  useFocusLayer,
  useFocusLayerObservation,
  useFocusLayerTop,
  type FocusLayerEntry,
} from "../primitives/KeyScope";
import { Divider, Surface, Text } from "../primitives/layout";
import { useUiTokens } from "../primitives/useUiTokens";

export type OverlayIntent = "confirm" | "picker" | "inspector" | "form" | "floating";
export type OverlaySize = "compact" | "wide" | "workspace";

export interface OverlayShortcutHint {
  readonly keys: string;
  readonly label: string;
}

/** One keycap of a footer hint; only the `Esc` cap of a mode hint is a claim hint. */
export interface FooterHintCap {
  readonly keys: string;
  readonly claimHint: boolean;
}

type FooterHint = ModalCockpitHint & {
  /** True when the hint's `Esc` describes a field's claim (see `caps`). */
  readonly claimHint: boolean;
  /** The caps to draw: a compound mode hint (`H Esc · back`) splits so `H` stays live. */
  readonly caps: readonly FooterHintCap[];
};

/**
 * A footer `Esc` hint that only restates what the header × does (L79: Close /
 * Cancel / Dismiss). A mode exit (`stop filter`, `Normal`, `back to list`) is
 * not closing.
 */
const CLOSE_MEANING = /^(close|cancel|dismiss)\b/i;

/** The keys of a compound label, one cap each (`H Esc`, `h/Esc`). */
function splitHintKeys(keys: string): string[] {
  return keys
    .trim()
    .split(/\s+|\//)
    .filter((k) => k.length > 0);
}

/**
 * Footer hints after the one-live-binding rule (L74/L79). With a header ×
 * (`CloseAction`, Esc), an `Esc` hint that merely restates closing is dropped
 * (`H Esc · close` keeps `H`). An `Esc` hint with another meaning (`Normal`,
 * `stop filter`) is a mode the focused field owns: it stays, its `Esc` cap
 * drawn as a claim hint — live only while a `KeyClaim` inside the modal holds
 * Esc, which also dims the header ×. The other keys of a compound mode hint
 * (`H` in `H Esc · back`) are ordinary caps and stay live.
 */
export function overlayFooterHints(
  shortcuts: readonly ModalCockpitHint[],
  hasClose: boolean,
): readonly FooterHint[] {
  return shortcuts.flatMap((hint): FooterHint[] => {
    const keys = claimKeys(hint.keys);
    const esc = keys.includes("Esc");
    const plain = (k: string): FooterHintCap => ({ keys: k, claimHint: false });
    if (!hasClose || !esc) return [{ ...hint, claimHint: false, caps: [plain(hint.keys)] }];
    const isEsc = (k: string): boolean => claimKeys(k)[0] === "Esc";
    const rest = splitHintKeys(hint.keys).filter((k) => !isEsc(k));
    if (CLOSE_MEANING.test(hint.label.trim())) {
      // Keep the other keys of a compound label (`H Esc` → `H`).
      const joined = rest.join(" ");
      return rest.length > 0
        ? [{ ...hint, keys: joined, claimHint: false, caps: [plain(joined)] }]
        : [];
    }
    return [
      {
        ...hint,
        claimHint: true,
        caps: [...rest.map(plain), { keys: "Esc", claimHint: true }],
      },
    ];
  });
}

export type ModalCockpitMode = "NORMAL" | "INPUT" | "PICKER";

export interface ModalCockpitFocus {
  readonly pane: string | null;
  readonly paneLabel: string;
  readonly mode: ModalCockpitMode;
  readonly motionKeys: string;
  readonly hasTextField: boolean;
  readonly tabs: number;
  /** True only while Esc belongs to a local mode rather than the dialog. */
  readonly escapeClaim: boolean;
}

export interface ModalCockpitHint extends OverlayShortcutHint {
  readonly state?: KeycapState | undefined;
}

export type ModalCockpitHints =
  | readonly ModalCockpitHint[]
  | ((focus: ModalCockpitFocus) => readonly ModalCockpitHint[]);

const INITIAL_MODAL_FOCUS: ModalCockpitFocus = {
  pane: null,
  paneLabel: "",
  mode: "NORMAL",
  motionKeys: "",
  hasTextField: false,
  tabs: 0,
  escapeClaim: false,
};

/** The generic UI never imports the Desktop router. The product supplies its
 * physical/IME-aware pane navigator just as it supplies layer observation. */
interface ModalCockpitPort {
  observe(id: string, report: (focus: ModalCockpitFocus) => void): () => void;
  freshEscape(event: KeyboardEvent): boolean;
}

let cockpitPort: ModalCockpitPort | undefined;
export function installModalCockpitPort(port: ModalCockpitPort): void {
  cockpitPort = port;
}

export interface ModalCockpitReading extends ModalCockpitFocus {
  readonly id: string;
  readonly label: string;
  readonly live: boolean;
  readonly coveredBy: FocusLayerEntry["kind"] | undefined;
  readonly detail: string | undefined;
  readonly hints: readonly ModalCockpitHint[];
  readonly hasClose: boolean;
}

export const ModalCockpitContext = createContext<ModalCockpitReading | null>(null);
export const useModalCockpit = () => useContext(ModalCockpitContext);

/** A covered cockpit retains its own cursor, but never advertises live keys.
 * A popup directly over it owns PICKER mode; a nested modal is a new cockpit. */
export function modalCockpitReading(
  focus: ModalCockpitFocus,
  layers: readonly FocusLayerEntry[],
  id: string,
): Pick<ModalCockpitReading, "live" | "mode" | "coveredBy"> {
  const top = layers.at(-1);
  const live = !top || top.id === id;
  const index = layers.findIndex((layer) => layer.id === id);
  const picker =
    !live && index >= 0 && layers.slice(index + 1).every((layer) => layer.kind === "popup");
  return {
    live,
    mode: picker ? "PICKER" : focus.mode,
    coveredBy: live ? undefined : top?.kind,
  };
}

/** Shared N-layer registration and presentation for both modal shells. The
 * DOM observer lives only as long as the open modal, not its closed host. */
export function ModalCockpitScope({
  id,
  label,
  detail,
  hints = [],
  hasClose = false,
  claimEscape = false,
  children,
}: {
  id: string;
  label: string;
  detail?: string | undefined;
  hints?: ModalCockpitHints | undefined;
  hasClose?: boolean | undefined;
  claimEscape?: boolean | undefined;
  children: ReactNode;
}) {
  const [focus, setFocus] = useState(INITIAL_MODAL_FOCUS);
  const coverage = () => {
    const { live, mode, coveredBy } = modalCockpitReading(focus, focusLayerStore.snapshot(), id);
    return `${live}/${mode}/${coveredBy}`;
  };
  useSyncExternalStore(focusLayerStore.subscribe, coverage, coverage);
  const reading = modalCockpitReading(focus, focusLayerStore.snapshot(), id);
  const supplied = typeof hints === "function" ? hints(focus) : hints;
  const keys: readonly ModalCockpitHint[] = [
    ...(focus.motionKeys ? [{ keys: focus.motionKeys, label: "Pane" }] : []),
    ...supplied,
    ...(hasClose && !supplied.some((hint) => claimKeys(hint.keys).includes("Esc"))
      ? [{ keys: "Esc", label: "Close" }]
      : []),
  ];
  useFocusLayer(
    {
      id,
      kind: "modal",
      label,
      subLabel: [focus.paneLabel, detail, focus.mode === "PICKER" ? "Picker" : ""]
        .filter(Boolean)
        .join(" · "),
      mode: focus.mode === "INPUT" ? "INSERT" : "NORMAL",
      hints: keys.filter((hint) => hint.state !== "inactive"),
    },
    true,
  );
  useLayoutEffect(() => cockpitPort?.observe(id, setFocus), [id]);
  return (
    <ModalCockpitContext.Provider
      value={{ ...focus, ...reading, id, label, detail, hints: keys, hasClose }}
    >
      <KeyClaim keys={["Esc"]} active={reading.live && (focus.escapeClaim || claimEscape)}>
        {null}
      </KeyClaim>
      {children}
    </ModalCockpitContext.Provider>
  );
}

function ModalHintItems({ items }: { items: readonly FooterHint[] }) {
  const reading = useModalCockpit();
  return items.map((hint) => (
    <Box
      key={`${hint.keys}-${hint.label}`}
      data-desktop-shortcut-slot=""
      data-desktop-shortcut-state={reading?.live ? (hint.state ?? "available") : "inactive"}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(4),
        flexShrink: 0,
        whiteSpace: "nowrap",
      }}
    >
      {hint.caps.map((cap) => (
        <Keycap
          key={cap.keys}
          keys={cap.keys}
          size="xs"
          claimHint={cap.claimHint}
          state={hint.state}
        />
      ))}
      <Text role="micro" tone="muted">
        {hint.label}
      </Text>
    </Box>
  ));
}

/** The footer of a mini-cockpit is a status reading, not another key router.
 * Header-close deduplication uses exactly the same L79 rule as Overlay. */
export function ModalStatusStrip({ omit = [] }: { omit?: readonly string[] }) {
  const reading = useModalCockpit();
  const tokens = useUiTokens();
  if (!reading) return null;
  const hints = reading.hints.filter((hint) => !omit.includes(hint.label));
  const items = overlayFooterHints(hints, reading.hasClose);
  return (
    <Box
      component="footer"
      data-modal-status-strip=""
      data-desktop-shortcut-bar
      data-shortcut-reference
      data-modal-status-pane={reading.pane ?? ""}
      data-modal-status-mode={reading.mode}
      data-modal-status-layer="modal"
      data-modal-status-live={String(reading.live)}
      data-modal-status-covered-by={reading.coveredBy}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(6),
        px: uiSize(10),
        py: uiSize(5),
        minHeight: uiSize(26),
        flexShrink: 0,
        minWidth: 0,
        borderTop: `1px solid ${tokens.border.subtle}`,
        bgcolor: tokens.surface.subtle,
      }}
    >
      <Text
        role="micro"
        weight={680}
        truncate
        sx={{
          color: reading.live ? tokens.text.primary : tokens.text.muted,
          maxWidth: "38%",
          flexShrink: 0,
        }}
      >
        {[reading.label.toUpperCase(), reading.paneLabel].filter(Boolean).join(" · ")}
      </Text>
      <Text
        role="mono"
        tone={reading.live ? "accent" : "muted"}
        sx={{ fontSize: "0.88em", flexShrink: 0 }}
      >
        {reading.mode}
      </Text>
      {reading.detail && (
        <Text role="micro" tone="muted" truncate sx={{ maxWidth: "25%", flexShrink: 0 }}>
          {reading.detail}
        </Text>
      )}
      <KeyLayerGate live={reading.live}>
        <KeyScope focused>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(6),
              ml: "auto",
              minWidth: 0,
              overflowX: "auto",
              overflowY: "hidden",
              scrollbarWidth: "thin",
            }}
          >
            <ModalHintItems items={items} />
          </Box>
        </KeyScope>
      </KeyLayerGate>
    </Box>
  );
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
  shortcuts?: ModalCockpitHints | undefined;
  /** Additional live scope/count shown beside the modal pane. */
  statusDetail?: string | undefined;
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
          <Text role="section">{title}</Text>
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
  footer,
}: {
  isMobile: boolean;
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

function overlayDesktopDimensions(resolvedSize: OverlaySize) {
  // L50: the target size follows the font scale (design px); the viewport
  // margins do not. A modal never exceeds its layer and scrolls inside.
  const margin = `${String(UI_VIEWPORT_MARGIN_PX * 2)}px`;
  const desktopHeight = `calc(100vh - ${margin} - ${STATUS_CLEARANCE})`;
  const fit = (designPx: number, axis: "vw" | "vh") =>
    `min(${uiSize(designPx)}, ${axis === "vh" ? desktopHeight : `calc(100vw - ${margin})`})`;
  return resolvedSize === "workspace"
    ? {
        width: fit(1240, "vw"),
        height: fit(820, "vh"),
        maxWidth: "100%",
        maxHeight: desktopHeight,
      }
    : resolvedSize === "wide"
      ? {
          width: fit(760, "vw"),
          maxWidth: "100%",
          maxHeight: desktopHeight,
        }
      : {
          width: fit(460, "vw"),
          minWidth: fit(360, "vw"),
          maxWidth: "100%",
          maxHeight: desktopHeight,
        };
}

function useOverlayFocusLayer(intent: OverlayIntent, isMobile: boolean) {
  const hostId = useContext(ModalFocusHostContext);
  const ownId = useId();
  return {
    layerId: hostId ?? ownId,
    desktopLayer: !isMobile && intent !== "floating",
    hosted: hostId !== null,
  };
}

/**
 * Single adaptive Overlay presentation contract owned by Matrix Core:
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
  statusDetail,
  footer,
  bodyPadding = true,
  onClose,
  children,
  sx,
}: OverlayProps): React.JSX.Element {
  const tokens = useUiTokens();
  const isMobile = surface === "mobile";
  const { layerId, desktopLayer, hosted } = useOverlayFocusLayer(intent, isMobile);
  const live = useFocusLayerTop(layerId, desktopLayer);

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

  const desktopDimensions = overlayDesktopDimensions(resolvedSize);

  const radiusStyle = isMobile
    ? intent === "confirm"
      ? `${String(UI_RADIUS.actionSheet)}px`
      : `${String(UI_RADIUS.sheet)}px ${String(UI_RADIUS.sheet)}px 0 0`
    : `${String(UI_RADIUS.panel)}px`;

  const dialog = (
    <Box
      role="dialog"
      aria-modal="true"
      data-desktop-focus-layer={desktopLayer ? layerId : undefined}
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
          ...(!isMobile && { ...uiFocusSurfaceSx(live), ...uiFocusDesktopControlsSx(live) }),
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

      {footer ? <OverlayFooter isMobile={isMobile} footer={footer} /> : null}
      {desktopLayer && <ModalStatusStrip />}
    </Box>
  );

  return desktopLayer ? (
    <OverlayFocusScope layerId={layerId} hosted={hosted}>
      <ModalCockpitScope
        id={layerId}
        label={title ?? "Dialog"}
        detail={statusDetail}
        hints={shortcuts ?? (onClose && !title ? [{ keys: "Esc", label: "Close" }] : undefined)}
        hasClose={Boolean(title && onClose)}
      >
        {dialog}
      </ModalCockpitScope>
    </OverlayFocusScope>
  ) : (
    dialog
  );
}

function OverlayFocusScope({
  layerId,
  hosted,
  children,
}: {
  layerId: string;
  hosted: boolean;
  children: ReactNode;
}) {
  const [order] = useState(() => focusLayerStore.reserveOrder());
  return (
    <ModalFocusHostContext.Provider value={null}>
      <KeyLayerGate layerId={layerId} live>
        <KeyScope focused>
          {hosted ? (
            children
          ) : (
            <KeyClaim keys={MODAL_KEYS} active layer layerOrder={order}>
              {children}
            </KeyClaim>
          )}
        </KeyScope>
      </KeyLayerGate>
    </ModalFocusHostContext.Provider>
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
 * `Esc`/`↵`/`⌘↵` so the page behind never shows a second live binding. While
 * another modal covers it (nested, or a sibling layer opened from elsewhere)
 * its `KeyLayerGate` is shut: every keycap inside is inactive, global ones
 * and regions that mark themselves focused included, and its claims own no
 * key.
 */
export function ModalLayer({
  onDismiss,
  closeOnEscape = false,
  zIndex = 40,
  children,
}: ModalLayerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const layerId = useId();
  useFocusLayerObservation(true);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const escapeRef = useRef(closeOnEscape);
  escapeRef.current = closeOnEscape;
  const [order] = useState(() => focusLayerStore.reserveOrder());
  const { isTop, isTopNow } = useModalLayer(order);
  const live = useFocusLayerTop(layerId, isTop);
  const isTopNowRef = useRef(isTopNow);
  isTopNowRef.current = isTopNow;
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Only a plain Esc: `⌘⇧Esc` (release a captured browser) and other
      // chords pass through; a held Esc never closes a stack of modals.
      if (!escapeRef.current || !(cockpitPort?.freshEscape(event) ?? isBareEscape(event))) return;
      if (event.defaultPrevented || !isTopNowRef.current()) return;
      const top = focusLayerStore.top();
      if (top && top.id !== layerId) return;
      event.preventDefault();
      dismissRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [layerId]);
  // A backdrop click dismisses only when the press also started on the
  // backdrop: a text selection dragged out of the modal never closes it.
  const pressedBackdrop = useRef(false);
  return (
    <Box
      data-ui-modal-layer="true"
      data-desktop-modal-focus-host={layerId}
      data-ui-exclusive-layer=""
      data-ui-modal-top={isTop ? "true" : "false"}
      data-ui-modal-order={order}
      onMouseDown={(event) => {
        const top = focusLayerStore.top();
        pressedBackdrop.current =
          event.target === event.currentTarget && (!top || top.id === layerId);
      }}
      onClick={(event) => {
        const fromBackdrop = pressedBackdrop.current && event.target === event.currentTarget;
        pressedBackdrop.current = false;
        const top = focusLayerStore.top();
        if (fromBackdrop && (!top || top.id === layerId)) onDismiss();
      }}
      sx={{
        position: "absolute",
        inset: 0,
        zIndex,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        p: `${String(UI_VIEWPORT_MARGIN_PX)}px`,
        pb: `calc(${String(UI_VIEWPORT_MARGIN_PX)}px + ${STATUS_CLEARANCE})`,
        boxSizing: "border-box",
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
          ...uiFocusDesktopControlsSx(live),
          // Legacy direct workbenches (Settings, Theme picker, lineage) can
          // specify a viewport height. Their own status strip must never sit
          // underneath the persistent Desktop status line.
          "& > [role='dialog'], & > [role='alertdialog']": {
            maxHeight: `calc(100vh - ${String(UI_VIEWPORT_MARGIN_PX * 2)}px - ${STATUS_CLEARANCE})`,
            ...uiFocusSurfaceSx(live),
          },
        }}
      >
        {/* Only the topmost modal is the focused region: a modal under a
            nested or sibling one shows no live key (L74). */}
        <ModalFocusHostContext.Provider value={layerId}>
          <KeyLayerGate layerId={layerId} live={isTop}>
            <KeyScope focused>
              <KeyClaim keys={MODAL_KEYS} active layer layerOrder={order}>
                {children}
              </KeyClaim>
            </KeyScope>
          </KeyLayerGate>
        </ModalFocusHostContext.Provider>
      </Box>
    </Box>
  );
}
