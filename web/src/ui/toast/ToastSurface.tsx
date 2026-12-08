import {
  CheckCircleOutline,
  CloseRounded,
  ErrorOutline,
  InfoOutlined,
  RuleOutlined,
  WarningAmber,
} from "@mui/icons-material";
import { Box, Stack } from "@mui/material";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Action } from "../primitives/Action";
import { useUiTokens } from "../primitives/useUiTokens";
import {
  type CowboyUiTokens,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
} from "../tokens/designTokens";
import { cssTint, tokenVar } from "../themes/variables";
import { LayerTTooltip } from "../tooltip/LayerTTooltip";
import { TOAST_MAX_WIDTH } from "./toastPlacement";

export type ToastVariant = "error" | "warning" | "info" | "success" | "action" | "approval";
type DataAttributes = { readonly [key: `data-${string}`]: string | boolean | undefined };

export interface ToastAction {
  /** Stable when a pending/toggle action changes its label. */
  id?: string | undefined;
  label: string;
  onClick: () => void;
  kind?: "primary" | "secondary" | "dismiss" | undefined;
  icon?: ReactNode;
  shortcut?: string | undefined;
  ariaLabel?: string | undefined;
  disabled?: boolean | undefined;
  pending?: boolean | undefined;
  iconOnly?: boolean | undefined;
  /** Host command dispatch markers; a programmatic click on this marker is
   * equivalent to pressing the button. No new global keys are installed. */
  attributes?: DataAttributes | undefined;
}

export interface ToastSurfaceProps {
  variant: ToastVariant;
  title: string;
  detail?: ReactNode;
  body?: ReactNode;
  icon?: ReactNode;
  actions?: readonly ToastAction[] | undefined;
  /** A producer owns resolution, not the timeout. Explicit dismissal (if
   * supplied) is still possible. */
  persistent?: boolean | undefined;
  durationMs?: number | undefined;
  onDismiss?: (() => void) | undefined;
  /** Determinate percentage, 0–100. */
  progress?: number | undefined;
  /** Diagnostic metadata, not user-facing headline copy. */
  metadata?: string | undefined;
  tooltip?: ReactNode;
  attributes?: DataAttributes | undefined;
  /** Preserve existing announcement contracts; errors default to alert. */
  role?: "alert" | "status" | undefined;
}

export function toastTone(variant: ToastVariant, tokens: CowboyUiTokens) {
  switch (variant) {
    case "error":
    case "warning":
    case "success":
      return tokens.tones[variant];
    default:
      return tokens.tones.accent;
  }
}

function ToastIcon({ variant }: { variant: ToastVariant }) {
  switch (variant) {
    case "error":
      return <ErrorOutline />;
    case "warning":
      return <WarningAmber />;
    case "success":
      return <CheckCircleOutline />;
    case "action":
    case "approval":
      return <RuleOutlined />;
    case "info":
      return <InfoOutlined />;
  }
}

export function toastWashOpacity(mode: CowboyUiTokens["mode"]): number {
  return mode === "dark" ? 0.16 : 0.09;
}

/** A transient notice starts again when interaction ends. Unlike a Snackbar,
 * it does not claim global Escape/click-away (a modal or editor may own it).
 * Key the surface by the producer's event id to restart a repeated notice. */
function useToastLifetime({ persistent, durationMs, onDismiss }: ToastSurfaceProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [windowActive, setWindowActive] = useState(true);
  const dismiss = useRef(onDismiss);
  useLayoutEffect(() => {
    dismiss.current = onDismiss;
  }, [onDismiss]);
  const timed = !persistent && durationMs !== undefined && onDismiss !== undefined;
  useEffect(() => {
    if (!timed) return;
    // A persistent/busy notice may have missed a focus event while untimed.
    setWindowActive(true);
    const pause = () => setWindowActive(false);
    const resume = () => setWindowActive(true);
    window.addEventListener("blur", pause);
    window.addEventListener("focus", resume);
    return () => {
      window.removeEventListener("blur", pause);
      window.removeEventListener("focus", resume);
    };
  }, [timed]);
  useEffect(() => {
    if (!timed || hovered || focused || !windowActive) return;
    const timer = globalThis.setTimeout(() => dismiss.current?.(), durationMs);
    return () => globalThis.clearTimeout(timer);
  }, [timed, durationMs, hovered, focused, windowActive]);
  return {
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false),
    onFocus: () => setFocused(true),
    onBlur: (event: React.FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    },
  };
}

function ToastActionButton({ action }: { action: ToastAction }) {
  const button = (
    <Action
      variant={
        action.kind === "primary" ? "primary" : action.kind === "dismiss" ? "ghost" : "secondary"
      }
      icon={action.icon}
      iconOnly={action.iconOnly}
      ariaLabel={action.ariaLabel ?? action.label}
      shortcut={action.shortcut}
      disabled={action.disabled}
      pending={action.pending}
      onClick={action.onClick}
      sx={{
        // Long localized/provider labels wrap instead of widening the card.
        minWidth: action.iconOnly ? uiSize(28) : 0,
        maxWidth: "100%",
        height: "auto",
        minHeight: uiSize(28),
        whiteSpace: "normal",
        overflowWrap: "anywhere",
        // The dismiss label rests directly on the semantic wash, where a
        // community theme's secondary text is not guaranteed 4.5:1.
        ...(action.kind === "dismiss" ? { color: tokenVar("text.primary") } : {}),
      }}
    >
      {action.iconOnly ? undefined : action.label}
    </Action>
  );
  return action.attributes ? (
    <Box
      {...action.attributes}
      sx={{ display: "inline-flex", minWidth: 0, maxWidth: "100%" }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !action.disabled && !action.pending)
          action.onClick();
      }}
    >
      {button}
    </Box>
  ) : (
    button
  );
}

function dismissAction(onDismiss: () => void): ToastAction {
  return {
    kind: "dismiss",
    label: "Dismiss",
    icon: <CloseRounded />,
    iconOnly: true,
    onClick: onDismiss,
  };
}

function ToastActions({
  actions = [],
  onDismiss,
}: Pick<ToastSurfaceProps, "actions" | "onDismiss">) {
  const dismiss = onDismiss && !actions.some((action) => action.kind === "dismiss");
  if (!actions.length && !dismiss) return null;
  return (
    <Stack
      data-ui-toast-actions
      direction="row"
      flexWrap="wrap"
      justifyContent="flex-end"
      gap={uiSize(6)}
    >
      {actions.map((action) => (
        <ToastActionButton key={action.id ?? action.label} action={action} />
      ))}
      {dismiss && <ToastActionButton action={dismissAction(onDismiss)} />}
    </Stack>
  );
}

function ToastProgress({ progress, variant }: { progress: number; variant: ToastVariant }) {
  const palette = toastTone(variant, useUiTokens());
  const percent = Number.isFinite(progress) ? Math.min(100, Math.max(0, progress)) : 0;
  return (
    <Box
      role="progressbar"
      aria-label="Notification progress"
      aria-valuenow={percent}
      sx={{
        bgcolor: palette.bg,
        height: uiSize(2),
        borderRadius: `${UI_RADIUS.pill}px`,
        overflow: "hidden",
      }}
    >
      <Box sx={{ bgcolor: palette.fg, height: "100%", width: `${percent}%` }} />
    </Box>
  );
}

/** Layer N: a compact, opaque semantic card, not a modal or a toolbar.
 * Plain messages and rich interactive carriers share exactly this grammar. */
export function ToastSurface(props: ToastSurfaceProps) {
  const {
    variant,
    title,
    detail,
    icon,
    body,
    actions,
    persistent,
    onDismiss,
    progress,
    metadata,
    tooltip,
    attributes,
    role,
  } = props;
  const tokens = useUiTokens();
  const tone = toastTone(variant, tokens);
  const wash = cssTint(tone.solid, toastWashOpacity(tokens.mode));
  const lifetime = useToastLifetime(props);
  const headerDismiss = onDismiss && !actions?.length;
  const heading = (
    <Box
      data-ui-toast-title
      sx={{
        minWidth: 0,
        overflowWrap: "anywhere",
        fontSize: UI_TYPE.base,
        fontWeight: UI_WEIGHT.heading,
      }}
    >
      {title}
    </Box>
  );
  return (
    <Stack
      {...attributes}
      {...lifetime}
      role={role ?? (variant === "error" ? "alert" : "status")}
      aria-live={variant === "error" && !persistent ? "assertive" : "polite"}
      data-ui-toast={variant}
      data-ui-toast-persistent={persistent ? "true" : undefined}
      data-ui-toast-metadata={metadata}
      gap={uiSize(8)}
      sx={{
        width: "fit-content",
        minWidth: `min(${uiSize(260)}, ${TOAST_MAX_WIDTH})`,
        maxWidth: TOAST_MAX_WIDTH,
        boxSizing: "border-box",
        flexShrink: 0,
        position: "relative",
        pointerEvents: "auto",
        bgcolor: tokens.surface.elevated,
        backgroundImage: `linear-gradient(${wash}, ${wash})`,
        border: `1px solid ${tone.border}`,
        borderLeft: `3px solid ${tone.fg}`,
        borderRadius: `${UI_RADIUS.panel}px`,
        // Shadows of adjacent cards live behind every card in the shared
        // stack's stacking context. Painting the overlay shadow on each
        // surface itself would darken the next card's text at a 6px gap.
        "&::before": {
          content: '""',
          position: "absolute",
          inset: 0,
          zIndex: -1,
          borderRadius: "inherit",
          boxShadow: tokens.shadow.overlay,
          pointerEvents: "none",
        },
        color: tokens.text.primary,
        fontFamily: UI_FONT_FAMILY.ui,
        lineHeight: 1.4,
        px: uiSize(10),
        py: uiSize(8),
      }}
    >
      <Stack direction="row" alignItems="flex-start" gap={uiSize(8)}>
        <Box
          data-ui-toast-medallion
          aria-hidden="true"
          sx={{
            width: uiSize(20),
            height: uiSize(20),
            flexShrink: 0,
            display: "grid",
            placeItems: "center",
            borderRadius: `${UI_RADIUS.control}px`,
            bgcolor: tone.bg,
            color: tone.fg,
            "& .MuiSvgIcon-root": { width: UI_ICON.md, height: UI_ICON.md, fontSize: UI_ICON.md },
          }}
        >
          {icon ?? <ToastIcon variant={variant} />}
        </Box>
        <Stack gap={uiSize(3)} sx={{ minWidth: 0, flex: "1 1 auto" }}>
          {tooltip != null || metadata ? (
            <LayerTTooltip density="card" describeChild title={tooltip ?? metadata}>
              {heading}
            </LayerTTooltip>
          ) : (
            heading
          )}
          {detail != null && (
            <Box sx={{ fontSize: UI_TYPE.md, overflowWrap: "anywhere" }}>{detail}</Box>
          )}
        </Stack>
        {headerDismiss && <ToastActionButton action={dismissAction(onDismiss)} />}
      </Stack>
      {body != null && (
        <Box
          data-ui-toast-body
          sx={{
            minWidth: 0,
            fontSize: UI_TYPE.md,
            overflowWrap: "anywhere",
            "& pre": { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
          }}
        >
          {body}
        </Box>
      )}
      <ToastActions actions={actions} onDismiss={headerDismiss ? undefined : onDismiss} />
      {progress !== undefined && <ToastProgress progress={progress} variant={variant} />}
    </Stack>
  );
}

/** Compact, inert status-bar counterpart of the notification card. */
export function ToastStatusPill({
  label,
  variant = "error",
  icon,
}: {
  label: string;
  variant?: ToastVariant | undefined;
  icon?: ReactNode;
}) {
  const tokens = useUiTokens();
  const tone = toastTone(variant, tokens);
  return (
    <Box
      component="span"
      data-ui-toast-pill={variant}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(4),
        height: uiSize(18),
        px: uiSize(6),
        boxSizing: "border-box",
        // status.bg is translucent. Composite it on the calibrated elevated
        // surface, not the bar's possibly darker/lighter subtle surface.
        bgcolor: tokens.surface.elevated,
        backgroundImage: `linear-gradient(${tone.bg}, ${tone.bg})`,
        border: `1px solid ${tone.border}`,
        borderRadius: `${UI_RADIUS.tail}px`,
        color: tone.fg,
        fontSize: UI_TYPE.sm,
        fontWeight: UI_WEIGHT.strong,
        lineHeight: 1,
        whiteSpace: "nowrap",
        "& .MuiSvgIcon-root": {
          width: UI_ICON.xs,
          height: UI_ICON.xs,
          fontSize: UI_ICON.xs,
          flexShrink: 0,
        },
      }}
    >
      {icon ?? <ToastIcon variant={variant} />}
      <span>{label}</span>
    </Box>
  );
}
