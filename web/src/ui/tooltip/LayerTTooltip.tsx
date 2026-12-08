import { Tooltip, type TooltipProps, useTheme } from "@mui/material";
import {
  cloneElement,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { focusLayerStore } from "../primitives/KeyScope";
import { watchLayerT } from "./layerT";
import {
  type TooltipDensity,
  tooltipLayerZIndex,
  tooltipSurface,
  tooltipViewportModifiers,
  tooltipViewportPadding,
  TOOLTIP_VIEWPORT_PADDING,
} from "./tooltipSurface";

export interface LayerTTooltipProps extends TooltipProps {
  density?: TooltipDensity | undefined;
  interactive?: boolean | undefined;
  suppressed?: boolean | undefined;
}

type AnchorHandlers = {
  onMouseOver?: (event: ReactMouseEvent<Element>) => void;
  onMouseLeave?: (event: ReactMouseEvent<Element>) => void;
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

/**
 * MUI still supplies positioning, pointer intent delays and listener policy.
 * We control visibility so even a lost mouseleave, a pending enter delay or
 * an externally controlled anchor cannot leave a hint over the workspace.
 */
export function LayerTTooltip({
  density = "compact",
  interactive = false,
  suppressed = false,
  title,
  open: requestedOpen,
  id,
  enterDelay = density === "card" ? 520 : 420,
  enterNextDelay = density === "card" ? 520 : 140,
  disableInteractive = !interactive,
  leaveDelay = disableInteractive ? 0 : 180,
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
  const anchor = useRef<Element | null>(null);
  const hasContent = title !== "" && title != null && title !== false;
  const cancelled = useRef(suppressed || !hasContent);
  const [dismissed, setDismissed] = useState(suppressed || !hasContent);
  const [pending, setPending] = useState(false);
  const [hovered, setHovered] = useState(false);
  const open = hasContent && !suppressed && !dismissed && (requestedOpen ?? hovered);
  const canHover = !(
    props.disableHoverListener ?? theme.components?.MuiTooltip?.defaultProps?.disableHoverListener
  );
  const canInteract = !disableInteractive && !props.followCursor;

  const cancel = () => {
    cancelled.current = true;
    setDismissed(true);
    setHovered(false);
    setPending(false);
  };
  const arm = () => {
    cancelled.current = false;
    setDismissed(false);
    setPending(true);
  };
  const close = (event: Event | React.SyntheticEvent) => {
    const wasOpen = open && !cancelled.current;
    cancel();
    if (wasOpen) onClose?.(event);
  };

  useLayoutEffect(() => {
    // Do not toggle MUI's hover listener when suppressed: doing so would
    // orphan its leave handler. A new pointer entry must re-arm the hint.
    if (suppressed || !hasContent) cancel();
  }, [suppressed, hasContent]);
  useLayoutEffect(() => {
    // Honour a new explicit open/close cycle after an external dismissal.
    if (requestedOpen === false) {
      cancelled.current = false;
      setDismissed(false);
      setHovered(false);
      setPending(false);
    }
  }, [requestedOpen]);
  useLayoutEffect(() => {
    if ((!pending && !open) || suppressed || !hasContent) return undefined;
    return watchLayerT({
      document,
      window,
      layers: focusLayerStore,
      trackPointer: anchor.current !== null,
      insideAnchor: (target) => contains(anchor.current, target),
      insideCard: (target) => contains(document.getElementById(tooltipId), target),
      interactive: canInteract,
      leaveDelay,
      onDismiss: close,
    });
  }, [pending, open, suppressed, hasContent, tooltipId, canInteract, leaveDelay, onClose]);

  const child = children as ReactElement<AnchorHandlers>;
  return (
    <Tooltip
      {...props}
      id={tooltipId}
      title={title}
      describeChild={props.describeChild ?? true}
      open={open}
      enterDelay={enterDelay}
      enterNextDelay={enterNextDelay}
      leaveDelay={leaveDelay}
      disableInteractive={!canInteract}
      componentsProps={componentsProps}
      onOpen={(event) => {
        if (suppressed || !hasContent || cancelled.current) return;
        setHovered(true);
        setPending(true);
        onOpen?.(event);
      }}
      onClose={close}
      slotProps={layerTSlots({
        slotProps,
        componentsProps,
        density,
        canInteract,
        snackbar: theme.zIndex.snackbar,
        open,
      })}
    >
      {cloneElement(child, {
        // MUI uses mouseover (including descendant transitions). Only a
        // genuinely new anchor entry clears a cancelled hover intent.
        onMouseOver: (event) => {
          const element = event.currentTarget;
          if (!contains(element, event.relatedTarget)) {
            anchor.current = element;
            if (canHover && !suppressed && hasContent) arm();
          }
          child.props.onMouseOver?.(event);
        },
        onMouseLeave: (event) => {
          if (!open) {
            cancelled.current = true;
            setPending(false);
          }
          child.props.onMouseLeave?.(event);
        },
      })}
    </Tooltip>
  );
}
