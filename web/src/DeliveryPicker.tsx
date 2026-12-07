import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Box,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  type PopoverActions,
  type Theme,
} from "@mui/material";
import {
  AltRoute,
  ArrowForward,
  FirstPage,
  PauseCircleOutline,
  SkipNext,
} from "@mui/icons-material";
import type { DeliveryTarget } from "./currentTurnDelivery";
import {
  cachedDeliveryOptions,
  type DeliveryOptions,
  readDeliveryOptionsRetrying,
} from "./deliveryPolicy";
import {
  desktopIdleDeliveryMenu,
  handleDeliveryPickerKey,
  registerDeliveryPickerCommands,
} from "./deliveryPickerCommands";
import { DesktopShortcut } from "./desktop/commands/DesktopKeycap";
import { resolveDeliveryPickerState } from "./wrapUpDelivery";
import { useSurfaceProfile } from "./surface/SurfaceProfile";

// The worker names a cycle the agent runs on its own (for example Claude's
// follow-up to a finished background task) with this prefix. Steering joins
// that cycle instead of waiting for it to end.
const NATIVE_CYCLE_PREFIX = "native-";

export interface DeliveryPickerProps {
  sessionId: string;
  anchor: HTMLElement | null;
  busy: boolean;
  paused: boolean;
  queueCount: number;
  onClose: () => void;
  onNextTurn: () => void;
  onQueueFront: () => void;
  /** `target` is the live turn this opening read; absent when the read has
   *  not returned yet, in which case the delivery captures it on submit. */
  onSteer: (target: DeliveryTarget | undefined, nextCheckpoint?: boolean) => void;
  onSendAndPause: () => void;
  onStop: () => void;
  /** A message already in the Queue: it can Steer into the current turn or
   *  move to the front; "Next turn" (it is queued) and "Send & pause" do not
   *  apply. `queueCount` is then the number of messages ahead of it. */
  queued?: boolean;
  /** Desktop's held queue editor can save and deliver its existing row.
   * Unlike the list's push-forward action, it needs a Send/Next turn choice. */
  queuedEditor?: boolean;
  /** Preparing, disconnected or awaiting-input sessions still need the
   * full delivery menu even when they are not executing an active turn. */
  idleReady?: boolean;
  /** The client's live view (connected, busy, current-turn capable). Steer is
   *  offered from it at once instead of waiting for the options read. */
  steerReady?: boolean;
  /** Live readiness for Antigravity wrap-up steering. */
  wrapUpReady?: boolean;
  /** Whether the session's current agent context has no pending/unresolved switch. */
  contextReady?: boolean;
  /** True when the message is Owner-authored (false for Peer/Automation/legacy rows). */
  ownerAuthored?: boolean;
  /** Row id held for editing by this very editor so self-editing does not block wrap-up. */
  editingRowId?: string | null;
  /** Confirmed edit-hold lease token matching `editingRowId`. */
  editingToken?: string | null;
  /** Antigravity wrap-up action (front-queue + target-fenced wrap-up hint). */
  onWrapUp?: (target: DeliveryTarget | undefined) => void;
  /** Disable Steer/checkpoint regardless of legacy Controller capability flags. */
  disallowSteer?: boolean;
  /** Optional pre-resolved delivery policy (skips live network fetch in pure views/stories). */
  deliveryOptions?: DeliveryOptions;
}

export function DeliveryPicker(props: DeliveryPickerProps): React.JSX.Element | null {
  const desktop = useSurfaceProfile().kind === "desktop";
  const opening = useRef(0);
  const wasOpen = useRef(false);
  const [loaded, setLoaded] = useState<{ key: string; options: DeliveryOptions } | null>(null);
  const [errorState, setErrorState] = useState<{ key: string; message: string } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const position = useRef<PopoverActions>(null);
  const interacted = useRef(false);
  const initializedFocus = useRef(false);
  // Options are fetched for each opening. The picker stays mounted while
  // closed, so the previous opening's options are still in state on reopen;
  // only a reply for this opening may choose the initial row.
  const optionsCurrent = useRef(false);
  const idleOpening = useRef(false);
  const open = props.anchor !== null;
  const idleReady = desktopIdleDeliveryMenu({ desktop, ...props });
  if (open && !wasOpen.current) {
    opening.current += 1;
    interacted.current = false;
    initializedFocus.current = false;
    idleOpening.current = idleReady;
  }
  // A busy opening must never lose a focused Steer/Queue-first row just
  // because the turn ended or the queue drained while the menu was open.
  if (!idleReady) idleOpening.current = false;
  const compactIdle = idleOpening.current && idleReady;
  wasOpen.current = open;
  const openingKey = open ? `${props.sessionId}:${opening.current}` : "";
  const fresh = Boolean(open && loaded?.key === openingKey);
  const options = props.deliveryOptions ?? (fresh ? loaded!.options : (open ? cachedDeliveryOptions(props.sessionId) : null));
  const error = errorState?.key === openingKey ? errorState.message : null;
  const anchorRect = useRef<DOMRect | null>(null);
  // Keyboard dismissal and busy/idle transitions can replace the real button.
  // Retain the last visible rect instead of letting Popover fall back to body.
  if (props.anchor?.isConnected) {
    const rect = props.anchor.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) anchorRect.current = rect;
  }
  const virtualAnchor = useRef({
    nodeType: 1 as const,
    getBoundingClientRect: (): DOMRect => anchorRect.current ?? new DOMRect(),
  });
  useEffect(() => {
    if (!open || !window.visualViewport) return;
    const viewport = window.visualViewport;
    let frame = 0;
    const reposition = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (props.anchor?.isConnected) {
          const rect = props.anchor.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) anchorRect.current = rect;
        }
        position.current?.updatePosition();
      });
    };
    // iOS can animate the visual viewport without a window resize while the
    // software keyboard closes. Follow the send anchor without moving focus.
    viewport.addEventListener("resize", reposition);
    viewport.addEventListener("scroll", reposition);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", reposition);
      viewport.removeEventListener("scroll", reposition);
    };
  }, [open, props.anchor]);
  useEffect(() => {
    if (!open || props.deliveryOptions) return;
    let live = true;
    // The default row comes from the best-known policy immediately; nothing
    // waits for the network to show or move.
    optionsCurrent.current = true;
    const key = openingKey;
    void readDeliveryOptionsRetrying(props.sessionId).then((value) => {
      if (!live) return;
      setLoaded({ key, options: value });
    }).catch((reason: unknown) => {
      if (live) setErrorState({ key, message: String(reason) });
    });
    return () => {
      live = false;
      optionsCurrent.current = false;
      initializedFocus.current = false;
    };
  }, [open, openingKey, props.deliveryOptions, props.sessionId]);
  const {
    target,
    steer,
    checkpoint,
    showWrapUp,
    wrapUp,
    unavailable,
    wrapUpUnavailable,
    preferred: policyPreferred,
  } = resolveDeliveryPickerState({
    busy: props.busy,
    paused: props.paused,
    queued: Boolean(props.queued),
    queueCount: props.queueCount,
    steerReady: Boolean(props.steerReady),
    wrapUpReady: Boolean(props.wrapUpReady),
    contextReady: props.contextReady ?? true,
    ownerAuthored: props.ownerAuthored ?? true,
    editingRowId: props.editingRowId ?? null,
    editingToken: props.editingToken ?? null,
    disallowSteer: Boolean(props.disallowSteer),
    fresh,
    error,
    options,
  });
  const preferred =
    compactIdle ||
    (props.queuedEditor && (policyPreferred === "front" && props.queueCount === 0 ||
      !props.busy && !props.paused))
      ? "next"
      : policyPreferred;
  const preferredRef = useRef(preferred);
  preferredRef.current = preferred;
  // The list mounts a frame after `open` (MUI portals on its own effect), and
  // the options reply may land before or after it. Whichever comes second
  // focuses the preferred row; until then the list itself holds focus so the
  // Vim keys already move. Only an actually focused row completes this.
  const focusInitial = (): void => {
    const root = list.current;
    if (!root || initializedFocus.current || interacted.current) return;
    const row = compactIdle || props.deliveryOptions || optionsCurrent.current
      ? root.querySelector<HTMLElement>(
        `[data-delivery-command="${preferredRef.current}"]`,
      )
      : null;
    if (row) {
      initializedFocus.current = true;
      row.focus();
    } else if (!root.contains(document.activeElement)) {
      root.focus();
    }
  };
  useEffect(() => {
    if (open && (compactIdle || options)) focusInitial();
  }, [open, options, preferred, compactIdle]);
  // Keep a disabled row focusable after live invalidation. Activation must not
  // advance to a different action just because the original turn has ended.
  const choose = (id: string | undefined): void => {
    if (id === "wrap_up" && wrapUp) props.onWrapUp?.(target);
    else if (id === "steer" && steer) props.onSteer(target);
    else if (id === "checkpoint" && checkpoint) props.onSteer(target, true);
    else if (id === "next") props.onNextTurn();
    else if (id === "front" && props.queueCount > 0) props.onQueueFront();
    else if (id === "pause") props.onSendAndPause();
  };
  const commands = useRef({
    interact: (): void => {
      interacted.current = true;
    },
    activate: choose,
    close: props.onClose,
    stop: props.onStop,
  });
  commands.current = {
    interact: (): void => {
      interacted.current = true;
    },
    activate: choose,
    close: props.onClose,
    stop: props.onStop,
  };
  if (!open) return null;
  return (<Menu open action={position}
      anchorEl={virtualAnchor.current}
      onClose={props.onClose}
      disableRestoreFocus
      autoFocus={false}
      disableAutoFocusItem
      anchorOrigin={{ vertical: "top", horizontal: "right" }}
      transformOrigin={{ vertical: "bottom", horizontal: "right" }}
      slotProps={{
        paper: {
          sx: {
            width: "max-content",
            minWidth: "max(200px, 14rem)",
            maxWidth: "calc(100vw - 24px)",
            mb: 1,
            borderRadius: "0.875rem",
            "& .MuiMenuItem-root": {
              minHeight: 40,
              px: 1.25,
              py: 0.75,
              gap: 1,
              fontSize: "0.875rem",
              borderRadius: "0.5rem",
              "&.Mui-disabled": {
                color: "text.disabled",
                bgcolor: "transparent",
                opacity: 1,
              },
            },
            // Desktop is a keyboard list: the cursor row is always visible,
            // including after a pointer opened the picker. It must outrank the
            // global touch rule that clears latched focus fills, which also
            // matches a touchscreen laptop (any-pointer: coarse).
            ...(desktop && {
              "& .MuiMenuItem-root:focus": {
                backgroundColor: (theme: Theme) =>
                  theme.palette.action.focus + " !important",
              },
            }),
            "& .MuiListItemText-root": { my: 0 },
            "& .MuiListItemIcon-root": { minWidth: "1.5rem", color: "inherit" },
            "& .MuiSvgIcon-root": { fontSize: "1.125rem" },
            "& .MuiListItemText-primary": { fontSize: "inherit" },
            "& .MuiListItemText-secondary": {
              color: "inherit",
              fontSize: "0.75rem",
              lineHeight: 1.4,
              whiteSpace: "normal",
            },
          },
        },
        list: {
          sx: { p: 0.5 },
          ref: (element: HTMLUListElement | null): void => {
            list.current = element;
            if (element) {
              element.dataset.deliveryPicker = "true";
              registerDeliveryPickerCommands(element, () => commands.current);
            }
            if (element) focusInitial();
          },
          tabIndex: -1,
          "aria-label": "Choose delivery",
          "aria-busy": !compactIdle && !fresh && !error,
          disabledItemsFocusable: true,
          onKeyDownCapture: (
            event: ReactKeyboardEvent<HTMLUListElement>,
          ): void => {
            // Desktop handles this at capture in its central dispatcher;
            // mobile hardware keyboards use the same scoped registry here.
            if (event.nativeEvent.defaultPrevented) return;
            if (handleDeliveryPickerKey(event.nativeEvent)) {
              event.stopPropagation();
            }
          },
        },
      }}
    >
      {!compactIdle && <PrimaryDeliveryRow
        showWrapUp={showWrapUp}
        wrapUp={wrapUp}
        wrapUpUnavailable={wrapUpUnavailable}
        steer={steer}
        unavailable={unavailable}
        paused={props.paused}
        nativeCycle={Boolean(target?.turn_id.startsWith(NATIVE_CYCLE_PREFIX))}
        onChoose={choose}
      />}
      {(!props.queued || props.queuedEditor) && (<MenuItem
        data-delivery-command="next"
        onClick={() => choose("next")}
      >
        <ListItemIcon>
          <ArrowForward />
        </ListItemIcon>
        <ListItemText
          primary={compactIdle ? "Send" : "Next turn"}
          secondary={props.paused ? "Queue stays paused" : undefined}
        />
      </MenuItem>)}
      {!compactIdle && <MenuItem
        data-delivery-command="front"
        disabled={props.queueCount === 0}
        onClick={() => choose("front")}
      >
        <ListItemIcon>
          <FirstPage sx={{ transform: "rotate(90deg)" }} />
        </ListItemIcon>
        <ListItemText
          primary="Queue first"
          secondary={props.queueCount === 0
            ? props.queued ? "Already first" : "No queued messages"
            : props.queued && !props.paused
            ? "Runs when the current turn ends"
            : props.paused
            ? "Queue stays paused"
            : undefined}
        />
      </MenuItem>}
      {!compactIdle && (options?.controls.next_checkpoint ||
        options?.policy.mode === "tool_boundary") && (
        <MenuItem
          data-delivery-command="checkpoint"
          disabled={!checkpoint}
          onClick={() => choose("checkpoint")}
        >
          <ListItemIcon>
            <SkipNext />
          </ListItemIcon>
          <ListItemText
            primary={props.paused
              ? "Next checkpoint · once"
              : "Next checkpoint"}
            secondary={!checkpoint
              ? steer ? "Not available on this worker" : unavailable
              : props.paused
              ? "Queue stays paused"
              : undefined}
          />
        </MenuItem>
      )}
      {!props.queued && <MenuItem data-delivery-command="pause" onClick={() => choose("pause")}>
        <ListItemIcon>
          <PauseCircleOutline />
        </ListItemIcon>
        <ListItemText
          primary="Send & pause"
          secondary={compactIdle ? "Enqueue · queue stays paused" : "Enqueue · current turn continues"}
        />
      </MenuItem>}
      {desktop && <DeliveryPickerHints />}
    </Menu>
  );
}

function DeliveryPickerHints(): React.JSX.Element {
  return (
    <Box
      component="li"
      role="presentation"
      data-delivery-picker-hints
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 0.75,
        mt: 0.5,
        px: 1.25,
        pt: 0.75,
        pb: 0.25,
        typography: "caption",
        color: "text.secondary",
        fontSize: "0.6875rem",
        whiteSpace: "nowrap",
      }}
    >
      <DesktopShortcut shortcut="J/K" quiet />Move
      <DesktopShortcut shortcut="Enter" quiet />Send
      <DesktopShortcut shortcut="Esc" quiet />Close
    </Box>
  );
}

function PrimaryDeliveryRow(props: {
  showWrapUp: boolean;
  wrapUp: boolean;
  wrapUpUnavailable: string;
  steer: boolean;
  unavailable: string;
  paused: boolean;
  nativeCycle: boolean;
  onChoose: (id: string) => void;
}): React.JSX.Element {
  if (props.showWrapUp) {
    return (
      <MenuItem
        data-delivery-command="wrap_up"
        disabled={!props.wrapUp}
        onClick={() => props.onChoose("wrap_up")}
      >
        <ListItemIcon>
          <AltRoute />
        </ListItemIcon>
        <ListItemText
          primary="Wrap up & send next"
          secondary={props.wrapUp
            ? "Asks agent to finish current step, then sends next"
            : props.wrapUpUnavailable}
        />
      </MenuItem>
    );
  }
  return (
    <MenuItem
      data-delivery-command="steer"
      disabled={!props.steer}
      onClick={() => props.onChoose("steer")}
    >
      <ListItemIcon>
        <AltRoute />
      </ListItemIcon>
      <ListItemText
        primary={props.paused ? "Steer once" : "Steer"}
        secondary={!props.steer
          ? props.unavailable
          : props.paused
          ? "Queue stays paused"
          : props.nativeCycle
          ? "Joins the agent's follow-up now"
          : undefined}
      />
    </MenuItem>
  );
}
