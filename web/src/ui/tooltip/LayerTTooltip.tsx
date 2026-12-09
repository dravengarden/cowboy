import { Tooltip, type TooltipProps, useTheme } from "@mui/material";
import {
  cloneElement,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type PointerEvent as ReactPointerEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { focusLayerStore } from "../primitives/KeyScope";
import { acquireLayerT, layerTGroup } from "./layerT";
import { contextDockOwnsHint } from "../primitives/layerT/contextDockHosts";
import { type TooltipGroup, tooltipStorm } from "./tooltipStorm";
import {
  type TooltipDensity,
  tooltipLayerZIndex,
  tooltipSurface,
  tooltipViewportModifiers,
  tooltipViewportPadding,
  TOOLTIP_VIEWPORT_PADDING,
} from "./tooltipSurface";

export type LazyTooltipContent = TooltipProps["title"] | (() => TooltipProps["title"]);

export function resolveLayerTTitle(
  title: LazyTooltipContent,
  open: boolean,
): TooltipProps["title"] {
  return typeof title === "function" ? (open ? title() : "") : title;
}

export interface LayerTTooltipProps extends Omit<TooltipProps, "title"> {
  title: LazyTooltipContent;
  density?: TooltipDensity | undefined;
  interactive?: boolean | undefined;
  suppressed?: boolean | undefined;
  tooltipGroup?: TooltipGroup | undefined;
  /** Evaluate at rested hover admission, so a truncated-title hint needs no
   * layout reads on swept-over rows or observer per resting row. */
  hasInformationGain?: ((anchor: Element) => boolean) | undefined;
}

type AnchorHandlers = {
  onMouseOver?: (event: ReactMouseEvent<Element>) => void;
  onMouseLeave?: (event: ReactMouseEvent<Element>) => void;
  onPointerOver?: (event: ReactPointerEvent<Element>) => void;
  onPointerLeave?: (event: ReactPointerEvent<Element>) => void;
  "data-ui-tooltip-group"?: TooltipGroup | undefined;
};

function contains(element: Element | null | undefined, target: EventTarget | null): boolean {
  return target instanceof Node && element?.contains(target) === true;
}

function layerTSlots({
  slotProps,
  componentsProps,
  density,
  canInteract,
  snackbar,
  open,
}: Pick<LayerTTooltipProps, "slotProps" | "componentsProps"> & {
  density: TooltipDensity;
  canInteract: boolean;
  snackbar: number;
  open: boolean;
}): TooltipProps["slotProps"] {
  const surface = tooltipSurface(density);
  const padding = open ? tooltipViewportPadding() : TOOLTIP_VIEWPORT_PADDING;
  return {
    ...slotProps,
    popper: (ownerState) => {
      const caller =
        typeof slotProps?.popper === "function"
          ? slotProps.popper(ownerState)
          : (slotProps?.popper ?? componentsProps?.popper);
      return {
        ...caller,
        sx: [
          { zIndex: tooltipLayerZIndex(snackbar), ...(!canInteract && { pointerEvents: "none" }) },
          ...(Array.isArray(caller?.sx) ? caller.sx : caller?.sx ? [caller.sx] : []),
        ],
        popperOptions: {
          ...caller?.popperOptions,
          modifiers: [
            { name: "offset", options: { offset: [0, 6] } },
            ...(caller?.popperOptions?.modifiers ?? []),
            ...tooltipViewportModifiers(padding),
          ],
        },
      };
    },
    tooltip: (ownerState) => {
      const caller =
        typeof slotProps?.tooltip === "function"
          ? slotProps.tooltip(ownerState)
          : (slotProps?.tooltip ?? componentsProps?.tooltip);
      return {
        ...caller,
        "data-ui-layer-t": "",
        "data-ui-tooltip-density": density,
        sx: [
          surface,
          {
            maxWidth: `min(${surface.maxWidth}, calc(100vw - 16px))`,
            maxHeight: `calc(100dvh - ${padding.top + padding.bottom}px)`,
            overflowY: "auto",
            margin: 0,
            ".MuiTooltip-popper[data-popper-placement] &": { margin: 0 },
            ...(canInteract && { userSelect: "text" }),
          },
          ...(Array.isArray(caller?.sx) ? caller.sx : caller?.sx ? [caller.sx] : []),
        ],
      };
    },
    transition: (ownerState) => {
      const caller =
        typeof slotProps?.transition === "function"
          ? slotProps.transition(ownerState)
          : (slotProps?.transition ?? componentsProps?.transition);
      return { ...caller, timeout: { enter: 120, exit: 0 } };
    },
  };
}

type HoverEvent = ReactMouseEvent<Element> | ReactPointerEvent<Element>;
interface IntentOptions {
  id: string;
  tooltipId: string;
  density: TooltipDensity;
  tooltipGroup?: TooltipGroup | undefined;
  hasInformationGain?: LayerTTooltipProps["hasInformationGain"];
  hasContent: boolean;
  suppressed: boolean;
  canHover: boolean;
  canInteract: boolean;
  requestedOpen?: boolean | undefined;
  leaveDelay: number;
  onOpen?: TooltipProps["onOpen"];
  onClose?: TooltipProps["onClose"];
}

/** One shared timer/observer, no pending React state on swept-over rows.
 * Even explicit open requests (e.g. a lazily mounted dock hint) pass through
 * the admission policy; a dismissed controlled hint needs a new open cycle. */
function useLayerTIntent(options: IntentOptions) {
  const { id, hasContent, suppressed, canHover, requestedOpen } = options;
  const latest = useRef(options);
  latest.current = options;
  const [shown, setShown] = useState(false);

  function arm(anchor?: Element, event?: HoverEvent) {
    const opts = latest.current;
    if (!opts.hasContent || opts.suppressed) return;
    if (anchor && (!opts.canHover || contextDockOwnsHint(anchor))) return;
    tooltipStorm.enter({
      id,
      group: layerTGroup(opts.density, opts.tooltipGroup, anchor),
      containsPointer: anchor
        ? (target) =>
            contains(anchor, target) ||
            (latest.current.canInteract &&
              contains(document.getElementById(latest.current.tooltipId), target))
        : undefined,
      leaveDelay: opts.leaveDelay,
      onShow: () => {
        const current = latest.current;
        if (
          current.suppressed ||
          !current.hasContent ||
          (anchor &&
            (!anchor.isConnected ||
              !current.canHover ||
              current.hasInformationGain?.(anchor) === false))
        ) {
          tooltipStorm.release(id);
          return;
        }
        setShown(true);
        if (event) latest.current.onOpen?.(event);
      },
      onDismiss: (dismissEvent) => {
        setShown(false);
        if (latest.current.requestedOpen !== false) latest.current.onClose?.(dismissEvent);
      },
    });
  }

  const observes = hasContent && (canHover || requestedOpen !== undefined);
  useLayoutEffect(
    () => (observes ? acquireLayerT({ document, window, layers: focusLayerStore }) : undefined),
    [observes],
  );
  useLayoutEffect(() => () => tooltipStorm.release(id), [id]);
  useLayoutEffect(() => {
    if (suppressed || !hasContent || (!canHover && requestedOpen !== true)) {
      tooltipStorm.cancel(id, new Event("tooltip-suppressed"));
    } else if (requestedOpen === false) {
      tooltipStorm.release(id);
      setShown(false);
    }
  }, [id, suppressed, hasContent, canHover, requestedOpen]);
  useLayoutEffect(() => {
    if (requestedOpen === true) arm();
  }, [requestedOpen]);

  function enter(event: HoverEvent) {
    // Ignore descendant transitions, which must never re-arm a cancelled hint.
    if (requestedOpen !== true && !contains(event.currentTarget, event.relatedTarget)) {
      arm(event.currentTarget, event);
    }
  }
  function leave(event: HoverEvent) {
    tooltipStorm.leave(id, event.relatedTarget, event.nativeEvent);
  }

  return {
    open: shown && hasContent && !suppressed && requestedOpen !== false,
    enter,
    leave,
  };
}

/**
 * MUI supplies placement, accessible descriptions, and the Popper surface.
 * Its global enterNextDelay hysteresis is intentionally disabled: Layer T
 * owns hover admission, scoped delays, pointer rest, and singleton dismissal.
 * Legacy enterDelay/enterNextDelay props remain source-compatible but the
 * group policy supplies the actual delays.
 */
export function LayerTTooltip({
  density = "compact",
  interactive = false,
  suppressed = false,
  tooltipGroup,
  hasInformationGain,
  title,
  open: requestedOpen,
  id,
  disableInteractive = !interactive,
  leaveDelay = disableInteractive ? 0 : 180,
  disableHoverListener,
  slotProps,
  componentsProps,
  onOpen,
  onClose,
  children,
  ...props
}: LayerTTooltipProps) {
  const generatedId = useId();
  const tooltipId = id ?? generatedId;
  const theme = useTheme();
  const hasContent = title !== "" && title != null && title !== false;
  const canHover = !(
    disableHoverListener ?? theme.components?.MuiTooltip?.defaultProps?.disableHoverListener
  );
  const canInteract = !disableInteractive && !props.followCursor;
  const intent = useLayerTIntent({
    id: generatedId,
    tooltipId,
    density,
    tooltipGroup,
    hasInformationGain,
    hasContent,
    suppressed,
    canHover,
    canInteract,
    requestedOpen,
    leaveDelay,
    onOpen,
    onClose,
  });
  const child = children as ReactElement<AnchorHandlers>;
  return (
    <Tooltip
      {...props}
      id={tooltipId}
      title={resolveLayerTTitle(title, intent.open)}
      describeChild={props.describeChild ?? true}
      open={intent.open}
      disableHoverListener
      disableFocusListener
      disableTouchListener
      disableInteractive={!canInteract}
      componentsProps={componentsProps}
      slotProps={layerTSlots({
        slotProps,
        componentsProps,
        density,
        canInteract,
        snackbar: theme.zIndex.snackbar,
        open: intent.open,
      })}
    >
      {cloneElement(child, {
        "data-ui-tooltip-group": tooltipGroup ?? (density === "card" ? "list" : undefined),
        // Support both pointer-capable browsers and mouse-only synthetic
        // entries. The coordinator deduplicates the two on the same anchor.
        onPointerOver: (event) => {
          if (event.pointerType !== "touch") intent.enter(event);
          child.props.onPointerOver?.(event);
        },
        onMouseOver: (event) => {
          intent.enter(event);
          child.props.onMouseOver?.(event);
        },
        onPointerLeave: (event) => {
          if (event.pointerType !== "touch") intent.leave(event);
          child.props.onPointerLeave?.(event);
        },
        onMouseLeave: (event) => {
          intent.leave(event);
          child.props.onMouseLeave?.(event);
        },
      })}
    </Tooltip>
  );
}
