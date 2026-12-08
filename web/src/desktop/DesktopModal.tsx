import { ScrollEdges } from "@cowboy/app-shell";
import { Box, Dialog, Divider, IconButton, Stack, Typography, type Theme } from "@mui/material";
import { Close } from "@mui/icons-material";
import {
  cloneElement,
  forwardRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type KeyboardEventHandler,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useVimSetting } from "../vimSetting";
import { focusLayerStore, KeyLayerGate, KeyScope } from "../ui/primitives/KeyScope";
import { KeyClaim, useModalLayer } from "../ui/primitives/KeyClaim";
import {
  DESKTOP_FOCUS_LAYER_ATTRIBUTE,
  DesktopModalHostContext,
  DESKTOP_STATUS_CLEARANCE,
  useDesktopFocusLayer,
} from "./desktopLayerFocusStore";
import { popupOwnsKeys } from "./commands/hintTargets";
import { desktopImeOwnsKey, shortcutKey } from "./commands/imeShortcut";
import { isTopmostDialog, owningDialog } from "./commands/modalGuard";
import { HintTooltip } from "../HintTooltip";
import { desktopModalBackdropSx, desktopModalPaperSx } from "./DesktopEmbeddedControl";
import { desktopFocusRootSx } from "./desktopFocusPrimitives";
import { DesktopShortcutBar, type DesktopShortcutGroup } from "./DesktopShortcutBar";
import { desktopModalShortcutGroups, useDesktopModalMode } from "./DesktopModalKeyHint";

function assignRef<T>(target: Ref<T> | undefined, value: T | null): void {
  if (typeof target === "function") target(value);
  else if (target && typeof target === "object") {
    (target as { current: T | null }).current = value;
  }
}

/** Desktop dialogs open immediately without MUI Fade's synchronous
 *  `node.scrollTop` reflow on mount. Forward all remaining MUI Modal /
 *  FocusTrap props (such as `tabIndex`, `onFocus`, `style`) so focus trapping
 *  and focus restoration remain intact. */
interface InstantModalTransitionProps {
  in?: boolean;
  children: ReactElement<{
    ref?: Ref<HTMLElement>;
    onFocus?: (event: unknown) => void;
    tabIndex?: number;
  }>;
  onEnter?: () => void;
  onEntered?: () => void;
  onExit?: () => void;
  onExited?: () => void;
  tabIndex?: number;
  onFocus?: (event: unknown) => void;
  style?: Record<string, unknown>;
  className?: string;
  appear?: boolean;
  timeout?: unknown;
  unmountOnExit?: boolean;
  mountOnEnter?: boolean;
  addEndListener?: unknown;
  nodeRef?: unknown;
  onEntering?: unknown;
  onExiting?: unknown;
  easing?: unknown;
}

/** Ignore Escape close when an active IME composition owns the keystroke. */
export function isImeBlockedEscape(event: object, reason: string): boolean {
  if (reason !== "escapeKeyDown") return false;
  const keyEvent =
    "nativeEvent" in event
      ? (event as { nativeEvent: KeyboardEvent }).nativeEvent
      : (event as KeyboardEvent);
  return desktopImeOwnsKey(keyEvent);
}

/** Close a Desktop dialog when an idle CJK input source reports physical
 *  `Escape` as `Process` (which MUI's raw `event.key === "Escape"` misses).
 *  Ordinary `Escape` is still handled once by MUI `onClose`. */
export function handleIdleCjkDialogEscape(
  event: ReactKeyboardEvent<HTMLElement>,
  onClose: () => void,
): void {
  const native = event.nativeEvent;
  if (event.defaultPrevented || native.defaultPrevented) return;
  if (event.key === "Escape" || desktopImeOwnsKey(native)) return;
  if (shortcutKey(native) !== "Escape") return;
  const dialogNode =
    owningDialog(event.currentTarget) ??
    (typeof event.currentTarget.querySelector === "function"
      ? event.currentTarget.querySelector<HTMLElement>("[role='dialog'][aria-modal='true']")
      : null);
  if (popupOwnsKeys() || !isTopmostDialog(dialogNode)) return;
  event.preventDefault();
  event.stopPropagation();
  onClose();
}

/** Shared MUI Dialog `slotProps` for Desktop frosted modals: unified glass
 *  material, backdrop scrim, zero-reflow InstantModalTransition, and idle-CJK
 *  Escape close parity. */
export function desktopDialogSlotProps(options?: {
  paperSx?: Record<string, unknown> | undefined;
  paperRef?: Ref<HTMLDivElement> | undefined;
  layerId?: string | undefined;
  root?:
    | (Record<string, unknown> & { onKeyDown?: KeyboardEventHandler<HTMLDivElement> | undefined })
    | undefined;
  onClose?: (() => void) | undefined;
}) {
  const existingOnKeyDown = options?.root?.onKeyDown;
  const onClose = options?.onClose;
  const rootOnKeyDown: KeyboardEventHandler<HTMLDivElement> | undefined =
    existingOnKeyDown || onClose
      ? (event): void => {
          existingOnKeyDown?.(event);
          if (onClose && !event.isPropagationStopped()) {
            handleIdleCjkDialogEscape(event, onClose);
          }
        }
      : undefined;
  const root =
    options?.root || rootOnKeyDown
      ? { ...options?.root, ...(rootOnKeyDown ? { onKeyDown: rootOnKeyDown } : {}) }
      : undefined;
  return {
    ...(root ? { root } : {}),
    // Keep Dialog's focus trap and backdrop full-viewport; the paper is
    // centered in the remaining content area, above the Desktop status bar.
    container: { sx: { height: `calc(100% - ${DESKTOP_STATUS_CLEARANCE})` } },
    paper: {
      ...(options?.paperRef ? { ref: options.paperRef } : {}),
      ...(options?.layerId ? { [DESKTOP_FOCUS_LAYER_ATTRIBUTE]: options.layerId } : {}),
      sx: {
        ...desktopModalPaperSx(),
        ...desktopFocusRootSx(),
        ...options?.paperSx,
        maxHeight: (theme: Theme) => {
          const margin = options?.paperSx?.m ?? 4;
          const length = typeof margin === "number" ? theme.spacing(margin) : String(margin);
          const fit = `calc(100% - 2 * ${length})`;
          const requested = options?.paperSx?.maxHeight;
          return typeof requested === "string" && requested !== "none"
            ? `min(${requested}, ${fit})`
            : fit;
        },
      },
    },
    backdrop: {
      slots: { transition: InstantModalTransition },
      sx: desktopModalBackdropSx(),
    },
  };
}

export const InstantModalTransition = forwardRef<HTMLElement, InstantModalTransitionProps>(
  function InstantModalTransition(props, ref) {
    const {
      in: open,
      children,
      onEnter,
      onEntered,
      onExit,
      onExited,
      appear: _appear,
      timeout: _timeout,
      unmountOnExit: _unmountOnExit,
      mountOnEnter: _mountOnEnter,
      addEndListener: _addEndListener,
      nodeRef: _nodeRef,
      onEntering: _onEntering,
      onExiting: _onExiting,
      easing: _easing,
      ...rest
    } = props;
    const childRef = children.props.ref;
    const mergedRef = useCallback(
      (node: HTMLElement | null): void => {
        assignRef(ref, node);
        assignRef(childRef, node);
      },
      [ref, childRef],
    );
    useEffect(() => {
      if (open) {
        onEnter?.();
        onEntered?.();
      } else {
        onExit?.();
        onExited?.();
      }
    }, [open, onEnter, onEntered, onExit, onExited]);
    if (!open) return null;
    const childOnFocus = children.props.onFocus;
    const restOnFocus = rest.onFocus;
    const mergedOnFocus =
      childOnFocus && restOnFocus
        ? (event: unknown): void => {
            restOnFocus(event);
            childOnFocus(event);
          }
        : (restOnFocus ?? childOnFocus);
    return cloneElement(children, {
      ...rest,
      ...(mergedOnFocus ? { onFocus: mergedOnFocus } : {}),
      ref: mergedRef,
    });
  },
);

/** The dialog content is mounted by MUI only while open. Register it
 * there, so closed dialog hosts do not subscribe to focus/field changes. */
export function DesktopDialogFocusLayer({
  id,
  label,
  groups,
  children,
}: {
  id: string;
  label: string;
  groups?: readonly DesktopShortcutGroup[] | undefined;
  children: ReactNode;
}) {
  const mode = useDesktopModalMode();
  const [claimOrder] = useState(() => focusLayerStore.reserveOrder());
  useModalLayer(claimOrder);
  const hints =
    groups?.flatMap((group) =>
      group.slots.flatMap((slot) =>
        slot.label && slot.availability !== "inactive"
          ? [{ keys: slot.shortcut, label: slot.label }]
          : [],
      ),
    ) ?? (mode === "insert" ? [{ keys: "Esc", label: "Normal" }] : undefined);
  useDesktopFocusLayer(
    { id, kind: "modal", label, mode: mode === "insert" ? "INSERT" : "NORMAL", hints },
    true,
  );
  return (
    <DesktopModalHostContext.Provider value={null}>
      <KeyLayerGate layerId={id} live>
        <KeyScope focused>
          <KeyClaim keys={["Esc", "↵", "⌘↵"]} active layer layerOrder={claimOrder}>
            {children}
          </KeyClaim>
        </KeyScope>
      </KeyLayerGate>
    </DesktopModalHostContext.Provider>
  );
}

/**
 * Matrix's Desktop dialog: title row, close, body and the modal key grammar.
 * `fill` makes it a workbench that takes the viewport less a margin.
 * @ux-role view
 * @ux-usage Desktop dialogs and immersive workbenches; phones use ConfirmSheet
 * or a pushed page instead.
 * @ux-status stable
 */
export function DesktopModal({
  open,
  onClose,
  title,
  description,
  icon,
  children,
  footer,
  shortcutGroups,
  onShortcutKeyDown,
  width = 920,
  fill = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  icon?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  shortcutGroups?: readonly DesktopShortcutGroup[];
  onShortcutKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  width?: number;
  /** A workbench rather than a form: take the whole viewport less a margin
   *  and let the content lay out its own scrolling regions. */
  fill?: boolean;
}): React.JSX.Element | null {
  const titleId = useId();
  if (!open) return null;
  return (
    <Dialog
      open={open}
      aria-labelledby={titleId}
      onClose={(event, reason): void => {
        if (isImeBlockedEscape(event, reason)) return;
        onClose();
      }}
      fullWidth
      maxWidth={false}
      disableScrollLock
      slots={{ transition: InstantModalTransition }}
      slotProps={desktopDialogSlotProps({
        root: { onKeyDown: onShortcutKeyDown },
        layerId: titleId,
        onClose,
        paperSx: fill
          ? {
              width: "min(1760px, calc(100vw - 48px))",
              height: "calc(100vh - 48px)",
              maxWidth: "none",
              maxHeight: "none",
              m: 3,
            }
          : {
              width: `min(${width}px, calc(100vw - 64px))`,
              maxHeight: "min(860px, calc(100vh - 64px))",
              m: 4,
            },
      })}
    >
      <DesktopDialogFocusLayer id={titleId} label={title} groups={shortcutGroups}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ px: 2.25, py: 1.55 }}>
          {icon}
          <Box sx={{ minWidth: 0 }}>
            <Typography id={titleId} variant="subtitle1" fontWeight={780}>
              {title}
            </Typography>
            {description && (
              <Typography variant="caption" color="text.secondary">
                {description}
              </Typography>
            )}
          </Box>
          <Box sx={{ flex: 1 }} />
          <HintTooltip title="Close" shortcut="Escape">
            <IconButton aria-label={`Close ${title}`} onClick={onClose} size="small">
              <Close fontSize="small" />
            </IconButton>
          </HintTooltip>
        </Stack>
        <Divider />
        <Box
          sx={
            fill
              ? { flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }
              : { minHeight: 0, overflow: "auto" }
          }
        >
          {children}
          {!fill && <ScrollEdges />}
        </Box>
        {footer && (
          <>
            <Divider />
            {footer}
          </>
        )}
        {shortcutGroups ? (
          <DesktopShortcutBar groups={shortcutGroups} />
        ) : (
          <DesktopModalGrammarBar />
        )}
      </DesktopDialogFocusLayer>
    </Dialog>
  );
}

const MODAL_EDITABLE_SELECTOR = [
  "input:not([type='checkbox']):not([type='radio']):not([type='button']):not([type='submit']):not([type='reset']):not([type='range']):not([type='file']):not([type='color']):not([type='hidden']):not([readonly])",
  "input[data-vim-readonly]",
  "textarea:not([readonly])",
  "textarea[data-vim-readonly]",
  "[contenteditable='true']",
].join(", ");

/** A dialog without its own keymap advertises the shared modal grammar,
 *  adapting to whether the dialog actually has text fields or top tabs. */
function DesktopModalGrammarBar(): React.JSX.Element {
  const mode = useDesktopModalMode();
  const vim = useVimSetting();
  const barRef = useRef<HTMLDivElement>(null);
  const [shape, setShape] = useState({ hasTextField: false, tabs: 0 });
  useEffect(() => {
    const dialog = barRef.current?.closest("[role='dialog']");
    if (!dialog) return undefined;
    const inspect = (): void => {
      const hasTextField = dialog.querySelector(MODAL_EDITABLE_SELECTOR) !== null;
      const tabs = dialog.querySelectorAll("[role='tablist'] [role='tab']").length;
      setShape((prev) =>
        prev.hasTextField === hasTextField && prev.tabs === tabs ? prev : { hasTextField, tabs },
      );
    };
    inspect();
    const observer = new MutationObserver(inspect);
    observer.observe(dialog, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return (
    <Box ref={barRef} sx={{ flexShrink: 0 }}>
      <DesktopShortcutBar
        groups={desktopModalShortcutGroups(mode, {
          tabs: shape.tabs,
          hasTextField: shape.hasTextField,
          vim,
          includeLeader: true,
        })}
      />
    </Box>
  );
}

/** Canonical padded content wrapper for non-workbench `DesktopModal` forms. */
export function DesktopModalBody({ children }: { children: ReactNode }): React.JSX.Element {
  return <Box sx={{ px: 2.25, py: 2 }}>{children}</Box>;
}

/** Canonical padded footer row for `DesktopModal` actions. */
export function DesktopModalFooter({
  leading,
  children,
}: {
  leading?: ReactNode;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={1}
      sx={{ px: 2.25, py: 1.25, width: "100%" }}
    >
      {leading ? <Box sx={{ minWidth: 0, flex: 1 }}>{leading}</Box> : <Box sx={{ flex: 1 }} />}
      <Stack direction="row" alignItems="center" spacing={1}>
        {children}
      </Stack>
    </Stack>
  );
}
