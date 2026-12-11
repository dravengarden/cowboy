import { useStore } from "@cowboy/state-store";
import { ExpandLess, ExpandMore } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from "react";
import type { ContextDockAction } from "../ui/primitives/ContextDock";
import { Keycap } from "../ui/primitives/Keycap";
import { focusLayerStore, KeyScope, useKeyScope } from "../ui/primitives/KeyScope";
import { registerContextDock } from "../ui/primitives/layerT/contextDockHosts";
import type { DockRect } from "../ui/primitives/layerT/contextDockPlacement";
import { acquireLayerT } from "../ui/primitives/layerT/layerT";
import { type ContextDockPhase, tooltipStorm } from "../ui/primitives/layerT/tooltipStorm";
import { UI_ICON, UI_RADIUS, uiSize } from "../ui/tokens/designTokens";
import { tokenVar } from "../ui/themes/variables";
import { SIDEBAR_PEEK_KEY, sidebarPeekMode } from "./sidebarPeek";
import { SidebarPeekCard } from "./SidebarPeekCard";
import { notifySidebarPeekHints } from "./sidebarPeekHints";
import { toggleSidebarPeek } from "./useSidebarPeekCommands";

interface SidebarPeekProps {
  label: string;
  enabled: boolean;
  current?: boolean | undefined;
  actions: readonly ContextDockAction[];
  details: () => ReactNode;
  hasInformationGain?: ((anchor: HTMLElement) => boolean) | undefined;
}

function contains(element: HTMLElement | null, target: EventTarget | null): boolean {
  return target instanceof Node && element?.contains(target) === true;
}

function actionTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      "[data-sidebar-peek-toggle], [data-ui-context-dock-action], [data-ui-context-dock-info-action]",
    ) !== null
  );
}

function coversPointer(rect: DockRect | null, event: Event): boolean {
  return (
    !!rect &&
    event instanceof MouseEvent &&
    event.clientX >= rect.left &&
    event.clientX < rect.right &&
    event.clientY >= rect.top &&
    event.clientY < rect.bottom
  );
}

function useSidebarPeekHost(props: SidebarPeekProps) {
  const id = useId();
  const marker = useRef<HTMLSpanElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const covered = useRef<DockRect | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [view, setView] = useState<{ anchor: HTMLElement; phase: ContextDockPhase } | null>(null);
  useLayoutEffect(() => {
    if (!props.enabled) {
      setView(null);
      return;
    }
    const anchor = marker.current?.closest<HTMLElement>("[data-desktop-item]");
    if (!anchor) return;
    const onPhase = (phase: ContextDockPhase) => setView({ anchor, phase });
    const containsToggle = (target: EventTarget | null) =>
      contains(anchor, target) &&
      target instanceof Element &&
      target.closest("[data-sidebar-peek-toggle]") !== null;
    const stopWatching = acquireLayerT({ document, window, layers: focusLayerStore });
    const intent = {
      id,
      group: "list" as const,
      leaveDelay: 90,
      containsPointer: (target: EventTarget | null) =>
        contains(anchor, target) || contains(surface.current, target),
      onShow: () => onPhase("hover"),
      onDismiss: () => setView(null),
      dock: {
        onPhase,
        get fuseOnHover() {
          return sidebarPeekMode.get();
        },
        canFuse: (target: EventTarget | null) =>
          !contains(surface.current, target) &&
          !actionTarget(target) &&
          (latest.current.actions.length > 0 ||
            latest.current.hasInformationGain?.(anchor) !== false),
        // The inline toggle is the first action surface. Returning from it
        // to the header can start a fresh details dwell without new hover.
        containsSurface: (target: EventTarget | null) =>
          contains(surface.current, target) || containsToggle(target),
        coversPointer: (event: Event) => coversPointer(covered.current, event),
        containsAction: (target: EventTarget | null) =>
          (contains(anchor, target) || contains(surface.current, target)) && actionTarget(target),
        containsFocus: (target: EventTarget | null) => {
          const active = document.activeElement;
          const owner = contains(anchor, active)
            ? active
            : contains(anchor, target)
              ? target
              : null;
          return (
            owner instanceof Element &&
            !owner.closest(
              "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
            ) &&
            !anchor.hasAttribute("data-ui-inline-editing")
          );
        },
      },
    };
    const unregister = registerContextDock({
      anchor,
      intent,
      hasAction: (key) =>
        key === SIDEBAR_PEEK_KEY ||
        latest.current.actions.some((action) => action.key === key && !action.disabled),
      invoke: (key) => {
        if (key === SIDEBAR_PEEK_KEY) {
          toggleSidebarPeek(anchor);
          return true;
        }
        const action = latest.current.actions.find(
          (action) => action.key === key && !action.disabled,
        );
        if (!action) return false;
        action.onInvoke(anchor);
        return true;
      },
    });
    // Releasing Order/Move mode must restore an already-focused row without
    // requiring a blur/refocus (and while retaining the sticky preference).
    if (document.activeElement === anchor && !focusLayerStore.snapshot().length)
      tooltipStorm.focusDock(intent);
    return () => {
      unregister();
      stopWatching();
    };
  }, [id, props.enabled]);
  const keys = props.enabled
    ? [
        ...props.actions.filter((action) => !action.disabled).map((action) => action.key),
        SIDEBAR_PEEK_KEY,
      ].join(" ")
    : undefined;
  useLayoutEffect(() => {
    if (marker.current?.closest("[data-desktop-item]") === document.activeElement)
      notifySidebarPeekHints();
  }, [keys]);
  return { id, marker, surface, covered, view, keys };
}

interface PeekToggleProps {
  focused: boolean;
  sticky: boolean;
  expanded: boolean;
  controls?: string | undefined;
  onClick: () => void;
}

export function SidebarPeekToggle({
  focused,
  sticky,
  expanded,
  controls,
  onClick,
}: PeekToggleProps) {
  return (
    <KeyScope focused={focused}>
      <ButtonBase
        data-sidebar-peek-toggle=""
        aria-label="Toggle details peek (gh)"
        aria-pressed={sticky}
        aria-expanded={expanded}
        aria-controls={controls}
        tabIndex={-1}
        disableRipple
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
        sx={{
          px: uiSize(1),
          gap: uiSize(1),
          height: uiSize(18),
          color: tokenVar(expanded ? "accent.fg" : "text.muted"),
          borderRadius: uiSize(UI_RADIUS.inset),
          "&:hover": { bgcolor: tokenVar("element.hover") },
          "& svg": { width: UI_ICON.xs, height: UI_ICON.xs, fontSize: UI_ICON.xs },
        }}
      >
        <Keycap
          keys={SIDEBAR_PEEK_KEY}
          size="xs"
          state={!focused ? "inactive" : sticky ? "active" : "available"}
        />
        {expanded ? <ExpandLess aria-hidden /> : <ExpandMore aria-hidden />}
      </ButtonBase>
    </KeyScope>
  );
}

/** Subscribe to the sticky device preference only for the singleton visible
 * owner. Idle rows keep a marker/slot but no buttons, info or observers. */
function SidebarPeekReveal({
  props,
  anchor,
  phase,
  id,
  surface,
  covered,
}: {
  props: SidebarPeekProps;
  anchor: HTMLElement;
  phase: ContextDockPhase;
  id: string;
  surface: RefObject<HTMLDivElement | null>;
  covered: RefObject<DockRect | null>;
}) {
  const sticky = useStore(sidebarPeekMode);
  const parentScope = useKeyScope();
  const focused =
    (phase === "focus" || anchor.contains(document.activeElement)) &&
    parentScope?.focused !== false;
  const wantsExpansion =
    (sticky || phase === "fused") && !anchor.hasAttribute("data-ui-inline-editing");
  const [placed, setPlaced] = useState(false);
  return (
    <>
      <SidebarPeekToggle
        focused={focused}
        sticky={sticky}
        expanded={wantsExpansion && placed}
        controls={wantsExpansion ? `${id}-peek` : undefined}
        onClick={() => toggleSidebarPeek(anchor)}
      />
      {wantsExpansion && (
        <SidebarPeekCard
          id={id}
          anchor={anchor}
          surface={surface}
          covered={covered}
          label={props.label}
          current={props.current ?? false}
          focused={focused}
          actions={props.actions}
          details={props.hasInformationGain?.(anchor) !== false ? props.details() : null}
          onPlaced={setPlaced}
        />
      )}
    </>
  );
}

/** The reserved meta-line slot is part of the durable card, rather than an
 * exterior compact dock. Rich content and actions mount together on demand. */
export function SidebarPeek(props: SidebarPeekProps) {
  const host = useSidebarPeekHost(props);
  return (
    <Box
      component="span"
      ref={host.marker}
      data-sidebar-peek-host=""
      data-rename-yield=""
      data-ui-context-dock-anchor=""
      data-ui-context-dock-id={host.id}
      data-ui-context-dock-keys={host.keys}
      sx={{
        ml: "auto",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "flex-end",
        flexShrink: 0,
        width: uiSize(34),
        height: uiSize(18),
      }}
    >
      {props.enabled && host.view && (
        <SidebarPeekReveal
          props={props}
          anchor={host.view.anchor}
          phase={host.view.phase}
          id={host.id}
          surface={host.surface}
          covered={host.covered}
        />
      )}
    </Box>
  );
}
