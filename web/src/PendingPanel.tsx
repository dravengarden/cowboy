import { ScrollEdges } from "@cowboy/app-shell";
import { useStore as usePrefStore } from "@cowboy/state-store";
import { DragIndicator } from "@mui/icons-material";
import { Box, Collapse, IconButton, Stack, Typography } from "@mui/material";
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  COMPOSER_STACK_DISCLOSURE_TIMEOUT,
  composerStackDisclosureSx,
  swallowStrayDisclosureClick,
} from "./composerStackDisclosure";
import {
  collapseComposerStackPanel,
  composerStackExpandedStore,
  toggleComposerStackPanel,
} from "./composerStackAccordion";
import {
  DesktopEmptyDraftsRow,
  handleDesktopPendingRowEditEvent,
} from "./desktop/DesktopPendingListChrome";
import { DESKTOP_PENDING_ROW_EDIT_EVENT } from "./desktop/promptBuffer";
import { trashAllSessionDrafts } from "./documents/sessionDraftTrash";
import { haptic, importantHaptic, navigationHaptic } from "./haptic";
import { HintTooltip } from "./HintTooltip";
import { useConfirmEnter } from "./Kbd";
import { mobileComposerPanelFrameSx } from "./mobileComposerPrimitives";
import { NativeDeliveryRow } from "./NativeDeliveryRow";
import { OptimisticDraftRow } from "./pending/OptimisticDraftRow";
import { DesktopContextShortcut, TOOLBAR_ICON_BTN } from "./pending/PendingComposeBar";
import { PendingPanelDialogs, PendingPanelHeader } from "./pending/PendingPanelHeader";
import { PendingPanelRow } from "./pending/PendingRow";
import {
  desktopPendingRowSx,
  type PendingEditController,
  ROW_ACTIONS_INLINE,
} from "./pending/pendingRowHelpers";
import { pendingPanelDisclosureDecision } from "./pendingEditLifecycle";
import { recoverPendingEditId } from "./pendingEditStore";
import {
  PENDING_ARRIVAL_FLASH_MS,
  type PendingArrival,
  pendingRowMatchesArrival,
  scrollPendingRowIntoView,
  subscribePendingArrival,
} from "./pendingPanelState";
import type { AvailableCommand, Status } from "./protocol";
import type { SessionContext } from "./sessionContext";
import {
  activateAllDrafts,
  clearQueue,
  type QueuedMessage,
  reorderDrafts,
  reorderQueue,
  setQueueEditing,
  useStoreSelector,
} from "./store";
import { useReliableTouchTap } from "./useReliableTouchTap";
import { useSortable } from "./useSortable";

export { AttachmentPreviews } from "./pending/AttachmentPreviews";
export { OptimisticDraftRow, uploadPulse } from "./pending/OptimisticDraftRow";
export {
  ComposeBar,
  DesktopContextShortcut,
  DesktopListJumpKeycap,
  DesktopRegionShortcut,
  TOOLBAR_ICON_BTN,
} from "./pending/PendingComposeBar";
export { PendingPanelRow, PendingRow, type PendingRowProps } from "./pending/PendingRow";
export {
  desktopPendingRowSx,
  type PendingEditController,
  pendingContentCleared,
  ROW_ACTIONS_INLINE,
} from "./pending/pendingRowHelpers";

// Collapsible header ("N Queued Messages" / "N Drafts"). Bulk Send all /
// Clear all live in the header kebab so the collapsed bar stays one line.
// Drafts sit BELOW the queue and above the composer (see the Composer render).
interface PendingPanelProps {
  desktop: boolean;
  keyboardOpen: boolean;
  kind: "queued" | "draft";
  sessionId: string;
  items: QueuedMessage[];
  status: Status;
  nextAgentContext?: SessionContext | undefined;
  commands: () => AvailableCommand[];
  onMoveDraft?: ((id: string) => void) | undefined;
  onScheduleDraft?: ((id: string) => void) | undefined;
  onEditingChange?: ((editing: boolean) => void) | undefined;
  onResumeKeyboardSurface?: (() => void) | undefined;
  desktopActiveEditId?: string | null | undefined;
  desktopEditingHeld?: boolean | undefined;
  desktopPreferredFocusId?: string | null | undefined;
  desktopEmptyOpen?: boolean | undefined;
  onDesktopEditRow?: ((msg: QueuedMessage, entryMode: "insert" | "normal") => void) | undefined;
  onDesktopNewDraft?: (() => void) | undefined;
}

export function PendingPanel({
  desktop,
  keyboardOpen,
  kind,
  sessionId,
  items,
  status,
  nextAgentContext,
  commands,
  onMoveDraft,
  onScheduleDraft,
  onEditingChange,
  onResumeKeyboardSurface,
  desktopActiveEditId,
  desktopEditingHeld,
  desktopPreferredFocusId,
  desktopEmptyOpen,
  onDesktopEditRow,
  onDesktopNewDraft,
}: PendingPanelProps): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  // Plan / Queue / Draft share one exclusive accordion: opening this panel
  // folds the other two; tapping the already-open panel folds all three.
  const collapsed = usePrefStore(composerStackExpandedStore()) !== kind;
  const [arrivalFlash, setArrivalFlash] = useState<PendingArrival | null>(null);
  // One viewport/focus observer per panel, not per message row. A long queue can
  // contain dozens of rows; registering the iOS keyboard listeners in every row
  // makes one dismissal fan out through unnecessary handlers and causes jank.
  const [editingId, setEditingId] = useState<string | null>(null);
  const editControllerRef = useRef<PendingEditController | null>(null);
  const suppressEditFocusRestoreRef = useRef(false);
  const registerEditController = useCallback((controller: PendingEditController | null): void => {
    editControllerRef.current = controller;
  }, []);
  const [confirmCollapseEdit, setConfirmCollapseEdit] = useState(false);
  const [panelMenuEl, setPanelMenuEl] = useState<HTMLElement | null>(null);
  const [queueSettingsOpen, setQueueSettingsOpen] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState<"send-all" | "clear-all" | null>(null);
  // Accordion disclosure is a view preference; edit ownership is a transaction.
  // A transaction always wins visually so persisted/local disclosure state can
  // never hide the only active Mobile composer.
  const visuallyCollapsed = desktop && desktopEmptyOpen ? false : collapsed && editingId === null;
  const settleEditAndCollapse = (resolution: "save" | "discard"): void => {
    const controller = editControllerRef.current;
    if (controller === null) return;
    suppressEditFocusRestoreRef.current = true;
    if (resolution === "save") {
      void controller
        .save()
        .then(() => {
          setConfirmCollapseEdit(false);
          collapseComposerStackPanel(kind);
        })
        .catch(() => {
          suppressEditFocusRestoreRef.current = false;
        });
    } else {
      controller.discard();
      setConfirmCollapseEdit(false);
      collapseComposerStackPanel(kind);
    }
  };
  useConfirmEnter(confirmCollapseEdit, () => settleEditAndCollapse("save"));
  const runBulkConfirm = async (): Promise<void> => {
    if (bulkConfirm === "send-all") {
      navigationHaptic();
      await activateAllDrafts(sessionId);
    } else if (bulkConfirm === "clear-all") {
      importantHaptic();
      if (kind === "queued" && items.some((item) => item.currentTurn)) return;
      if (kind === "queued") await clearQueue(sessionId);
      else await trashAllSessionDrafts(sessionId, items);
    }
    setBulkConfirm(null);
  };
  useConfirmEnter(bulkConfirm !== null, () => {
    void runBulkConfirm();
  });
  useEffect(() => {
    return subscribePendingArrival((arrival) => {
      if (arrival.kind !== kind) return;
      setArrivalFlash(arrival);
    });
  }, [kind]);
  const revealArrivalRow = useCallback((): void => {
    if (arrivalFlash === null) return;
    const row = scrollRef.current?.querySelector<HTMLElement>('[data-pending-row-flash="true"]');
    if (row) scrollPendingRowIntoView(row);
  }, [arrivalFlash]);
  useEffect(() => {
    if (arrivalFlash === null) return undefined;
    const timer = globalThis.setTimeout(() => setArrivalFlash(null), PENDING_ARRIVAL_FLASH_MS);
    let laterFrame = 0;
    let imageFrame = 0;
    const frame = globalThis.requestAnimationFrame(() => {
      laterFrame = globalThis.requestAnimationFrame(revealArrivalRow);
    });
    const settle = globalThis.setTimeout(revealArrivalRow, 180);
    const lateSettle = globalThis.setTimeout(revealArrivalRow, 420);
    const list = scrollRef.current;
    const onImageLoad = (event: Event): void => {
      const row = list?.querySelector<HTMLElement>('[data-pending-row-flash="true"]');
      if (
        row === null ||
        row === undefined ||
        !(event.target instanceof HTMLImageElement) ||
        !row.contains(event.target)
      )
        return;
      globalThis.cancelAnimationFrame(imageFrame);
      imageFrame = globalThis.requestAnimationFrame(revealArrivalRow);
    };
    list?.addEventListener("load", onImageLoad, true);
    return (): void => {
      globalThis.clearTimeout(timer);
      globalThis.clearTimeout(settle);
      globalThis.clearTimeout(lateSettle);
      globalThis.cancelAnimationFrame(frame);
      if (laterFrame !== 0) globalThis.cancelAnimationFrame(laterFrame);
      if (imageFrame !== 0) globalThis.cancelAnimationFrame(imageFrame);
      list?.removeEventListener("load", onImageLoad, true);
    };
  }, [arrivalFlash, revealArrivalRow]);
  const toggleCollapsed = (): void => {
    // Explicit haptic: the collapse/expand header is a custom clickable row, NOT a
    // MuiButtonBase, so the global delegation doesn't see it. Light disclosure tap.
    haptic();
    const decision = pendingPanelDisclosureDecision({
      collapsed,
      editing: editingId !== null,
      // Missing controller is treated as dirty: a transient registration race
      // must fail safe and keep the edit visible rather than lose its buffer.
      dirty: editControllerRef.current?.isDirty() ?? true,
    });
    if (decision === "confirm-dirty-edit") {
      setConfirmCollapseEdit(true);
      return;
    }
    if (decision === "discard-clean-edit-and-collapse") {
      settleEditAndCollapse("discard");
      return;
    }
    toggleComposerStackPanel(kind);
    if (desktop && decision === "expand") {
      requestAnimationFrame(() =>
        scrollRef.current
          ?.querySelector<HTMLElement>("[data-desktop-item]")
          ?.focus({ preventScroll: true }),
      );
    }
  };
  const toggleTap = useReliableTouchTap<HTMLButtonElement>(
    toggleCollapsed,
    swallowStrayDisclosureClick,
  );
  useEffect(() => {
    onEditingChange?.(editingId !== null);
    return (): void => onEditingChange?.(false);
  }, [editingId, onEditingChange]);
  useEffect(() => {
    if (editingId !== null && !items.some((item) => item.id === editingId)) {
      editControllerRef.current = null;
      setConfirmCollapseEdit(false);
      setEditingId(null);
    }
  }, [editingId, items]);
  useEffect(() => {
    if (desktop || editingId !== null || items.length === 0) return;
    const recoveredId = recoverPendingEditId(sessionId, kind, items);
    if (recoveredId !== null) {
      setEditingId(recoveredId);
    }
  }, [desktop, editingId, items, kind, sessionId]);
  // Reorder is a low-frequency action, so the per-row drag grips are hidden by
  // default (they'd waste ~40px on every row of a narrow phone) and revealed
  // only in this opt-in "reorder mode" (iOS list-Edit pattern). Local + ephemeral
  // like `collapsed`. Per-panel state → drafts and queue toggle independently.
  const [reordering, setReordering] = useState(false);
  // Disclosure, arrival flash and reorder mode re-render this panel but never
  // change a row. Every fold used to re-render every PendingRow, the heaviest
  // subtree here; the first fold after a load runs that code cold and cost
  // about twice the later ones. Rows are memoized (PendingPanelRow), so their
  // callbacks must keep one identity; the parent's inline closures are read
  // through this ref instead.
  const rowCallbacksRef = useRef({
    commands,
    items,
    onMoveDraft,
    onScheduleDraft,
    onResumeKeyboardSurface,
    onDesktopEditRow,
  });
  rowCallbacksRef.current = {
    commands,
    items,
    onMoveDraft,
    onScheduleDraft,
    onResumeKeyboardSurface,
    onDesktopEditRow,
  };
  const rowCommands = useCallback((): AvailableCommand[] => rowCallbacksRef.current.commands(), []);
  const resumeRowKeyboardSurface = useCallback((): void => {
    rowCallbacksRef.current.onResumeKeyboardSurface?.();
  }, []);
  const moveRow = useCallback((id: string): void => {
    rowCallbacksRef.current.onMoveDraft?.(id);
  }, []);
  const scheduleRow = useCallback((id: string): void => {
    rowCallbacksRef.current.onScheduleDraft?.(id);
  }, []);
  const editRow = useCallback(
    (id: string): void => {
      setReordering(false);
      if (desktop && rowCallbacksRef.current.onDesktopEditRow) {
        const found = rowCallbacksRef.current.items.find((item) => item.id === id);
        if (found && !found.id.startsWith("opt-") && found.status === undefined) {
          rowCallbacksRef.current.onDesktopEditRow(found, "insert");
        }
        return;
      }
      setEditingId(id);
    },
    [desktop],
  );
  const finishRowEdit = useCallback((id: string): void => {
    const restoreFocus = !suppressEditFocusRestoreRef.current;
    suppressEditFocusRestoreRef.current = false;
    setEditingId(null);
    if (restoreFocus) {
      requestAnimationFrame(() =>
        scrollRef.current
          ?.querySelector<HTMLElement>(`[data-desktop-item="${CSS.escape(id)}"]`)
          ?.focus({ preventScroll: true }),
      );
    }
  }, []);
  const count = items.length;
  const nativeItems = items.filter((item) => item.currentTurn);
  // The manual queue pause holds the QUEUE drain only (drafts never auto-drain),
  // so the "Paused" badge shows on the queued panel — that's why its messages
  // aren't advancing. The pause/resume CONTROL itself is session-level and lives
  // in the navbar (AutoScrollAndStop), reachable even with an empty queue; here we
  // only surface the status badge. Read live so it tracks the toggle.
  const queueHeld = useStoreSelector(
    (snapshot) =>
      kind === "queued" &&
      (snapshot.sessions.find((session) => session.id === sessionId)?.paused ?? false),
  );
  // Reordering 0/1 items is meaningless — drop out of the mode (and hide its
  // toggle) so a cleared/sent-down panel never sits stuck in an empty mode.
  useEffect(() => {
    if (count < 2 && reordering) setReordering(false);
  }, [count, reordering]);
  useLayoutEffect(() => {
    const list = scrollRef.current;
    const region = list?.closest<HTMLElement>(`[data-desktop-region='prompt.${kind}']`);
    if (!desktop || !list || !region) return undefined;
    region.dataset.desktopReordering = reordering ? "true" : "false";
    return undefined;
  }, [desktop, kind, reordering]);
  useEffect(() => {
    const list = scrollRef.current;
    const region = list?.closest<HTMLElement>(`[data-desktop-region='prompt.${kind}']`);
    if (!desktop || !list || !region) return undefined;
    const onToggle = (): void => {
      const next = region.dataset.desktopReordering !== "true";
      region.dataset.desktopReordering = next ? "true" : "false";
      setReordering(next);
    };
    const onRelease = (): void => {
      region.dataset.desktopReordering = "false";
      setReordering(false);
    };
    list.addEventListener("cowboy:desktop-toggle-reorder", onToggle);
    list.addEventListener("cowboy:desktop-release-reorder", onRelease);
    return () => {
      delete region.dataset.desktopReordering;
      list.removeEventListener("cowboy:desktop-toggle-reorder", onToggle);
      list.removeEventListener("cowboy:desktop-release-reorder", onRelease);
    };
  }, [desktop, kind]);
  // Bridge the locally-edited QUEUED message id to the store so the auto-drain
  // holds that message (and everything behind it) until the edit finishes.
  // Desktop owns this hold inside DesktopPendingBufferEditor.
  useEffect(() => {
    if (desktop || kind !== "queued") return undefined;
    setQueueEditing(sessionId, editingId);
    return (): void => setQueueEditing(sessionId, null);
  }, [desktop, kind, sessionId, editingId]);
  // Drag-to-reorder. For the QUEUE, a drag behaves like an edit: hold the head so
  // the WHOLE queue pauses (drain is front-to-back) until the drop commits the
  // new order and releases. Drafts don't drain, so no hold.
  const byId = new Map(items.map((m) => [m.id, m]));
  const sortable = useSortable({
    ids: items.filter((m) => !m.currentTurn).map((m) => m.id),
    scrollContainer: () => scrollRef.current,
    onReorder: (order) =>
      kind === "queued" ? reorderQueue(sessionId, order) : reorderDrafts(sessionId, order),
    onDragStart: (): void => {
      // Pickup haptic is fired centrally in useSortable (covers every list). Here
      // we only need the QUEUE-specific hold: holding the head pauses the drain.
      if (kind === "queued" && !desktopEditingHeld) {
        const head = items[0];
        if (head) setQueueEditing(sessionId, head.id);
      }
    },
    onDragEnd:
      kind === "queued"
        ? (): void => {
            if (!desktopEditingHeld) setQueueEditing(sessionId, null);
          }
        : undefined,
  });
  useEffect(() => {
    const list = scrollRef.current;
    if (!desktop || !list) return undefined;
    const onDesktopRowEdit = (event: Event): void =>
      handleDesktopPendingRowEditEvent(
        event,
        rowCallbacksRef.current.items,
        rowCallbacksRef.current.onDesktopEditRow,
      );
    const onKeyboardReorder = (event: Event): void => {
      const detail = (event as CustomEvent<{ delta?: number }>).detail;
      const item =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-desktop-item]")
          : null;
      const id = item?.dataset.desktopItem;
      const delta = detail?.delta;
      if (!id || (delta !== -1 && delta !== 1)) return;
      const current = sortable.order.indexOf(id);
      const next = Math.max(0, Math.min(sortable.order.length - 1, current + delta));
      if (current < 0 || current === next) return;
      const order = [...sortable.order];
      order.splice(current, 1);
      order.splice(next, 0, id);
      if (kind === "queued") reorderQueue(sessionId, order);
      else reorderDrafts(sessionId, order);
      requestAnimationFrame(() =>
        list
          .querySelector<HTMLElement>(`[data-desktop-item="${CSS.escape(id)}"]`)
          ?.focus({ preventScroll: true }),
      );
    };
    list.addEventListener("cowboy:desktop-reorder", onKeyboardReorder);
    list.addEventListener(DESKTOP_PENDING_ROW_EDIT_EVENT, onDesktopRowEdit);
    return () => {
      list.removeEventListener("cowboy:desktop-reorder", onKeyboardReorder);
      list.removeEventListener(DESKTOP_PENDING_ROW_EDIT_EVENT, onDesktopRowEdit);
    };
  }, [desktop, kind, sessionId, sortable.order]);
  const noun = kind === "queued" ? "Queued Message" : "Draft";
  const mobileFloatingEdit = !desktop && editingId !== null && keyboardOpen;
  return (
    <Box
      data-mobile-pending-panel={!desktop ? kind : undefined}
      data-mobile-floating-edit={mobileFloatingEdit ? "true" : undefined}
      {...(desktop
        ? {
            "data-desktop-region": `prompt.${kind}`,
            "data-desktop-reorderable": "true",
            "data-desktop-focus-default": true,
            "data-desktop-empty-drafts": desktopEmptyOpen && count === 0 ? "true" : undefined,
            tabIndex: -1,
          }
        : {})}
      sx={{
        mb: 0,
        // Only Desktop adopts the borderless disclosure rail. Mobile keeps its
        // established staging cards and touch geometry.
        ...(desktop
          ? {
              border: 0,
              borderBottom: 1,
              borderColor: "divider",
              borderRadius: 0,
              overflow: "hidden",
              bgcolor: "transparent",
            }
          : {
              ...mobileComposerPanelFrameSx,
              bgcolor: kind === "draft" ? "action.selected" : "action.hover",
            }),
        ...(mobileFloatingEdit && {
          border: 0,
          bgcolor: "transparent",
          boxShadow: "none",
          "& [data-mobile-pending-row]:not([data-mobile-pending-row-editing='true'])": {
            display: "none",
          },
        }),
        ...(desktop && {
          flexShrink: 0,
        }),
        // Query container for the rows: their secondary actions go inline on a
        // roomy panel (iPad / desktop) and collapse to a kebab on a narrow phone
        // one (ROW_ACTIONS_INLINE). Keyed on the ACTUAL panel width, so the
        // desktop sidebar drag / portal iframe / orientation all resolve right —
        // a viewport breakpoint can't, since iPad shares the phone "mobile" bucket.
        containerType: "inline-size",
        containerName: "pendingPanel",
      }}
    >
      <PendingPanelHeader
        desktop={desktop}
        kind={kind}
        noun={noun}
        count={count}
        items={items}
        nativeItemCount={nativeItems.length}
        mobileFloatingEdit={mobileFloatingEdit}
        visuallyCollapsed={visuallyCollapsed}
        editingId={editingId}
        reordering={reordering}
        queueHeld={queueHeld}
        desktopActiveEditId={desktopActiveEditId}
        desktopEditingHeld={desktopEditingHeld}
        toggleTap={toggleTap}
        panelMenuEl={panelMenuEl}
        setPanelMenuEl={setPanelMenuEl}
        onToggleReordering={(): void =>
          setReordering((r) => {
            if (!r) haptic();
            return !r;
          })
        }
        onOpenQueueSettings={(): void => setQueueSettingsOpen(true)}
        bulkConfirm={bulkConfirm}
        setBulkConfirm={setBulkConfirm}
        onRunBulkConfirm={runBulkConfirm}
      />
      {/* Match PlanDock's disclosure motion. Non-editing rows stay mounted for
          preview/sort stability, but an active edit forces the panel open until
          its transaction is saved or discarded. Hiding an unresolved edit would
          strand Mobile's sole composer ownership and remove the main input too. */}
      <Collapse
        in={!visuallyCollapsed}
        timeout={COMPOSER_STACK_DISCLOSURE_TIMEOUT}
        onEntered={revealArrivalRow}
        sx={{
          ...composerStackDisclosureSx(!visuallyCollapsed),
          // Layout containment can leave iOS WebKit's parent overflow layer
          // with a stale scroll range until a later layout pass. That
          // presents as a temporarily frozen Queue/Drafts stack after a
          // disclosure, so only Desktop takes the paint isolation.
          ...(desktop && {
            "& .MuiCollapse-wrapperInner": { contain: "layout paint" },
          }),
        }}
      >
        <Stack
          spacing={desktop ? 0 : 0.5}
          ref={scrollRef}
          data-mobile-pending-scrollport={!desktop && !visuallyCollapsed ? "true" : undefined}
          data-desktop-pending-list={desktop ? "true" : undefined}
          data-desktop-aux-list={desktop ? "true" : undefined}
          sx={{
            // Keep the row arrival outline clear of the inner scrollport edge.
            px: mobileFloatingEdit ? 0 : 0.5,
            pt: mobileFloatingEdit ? 0 : 0.5,
            pb: mobileFloatingEdit ? 0 : 0.5,
            // Exclusive accordion means only one body is open, so each panel
            // owns its own cap + scrollbar. Keyboard-up floating edit is the
            // writing surface and must not clip the editor at 30vh.
            // Collapse keeps children mounted. A hidden
            // `-webkit-overflow-scrolling: touch` tile still becomes its own
            // iOS compositor scroller and freezes the transcript until reload.
            ...(!desktop &&
              !mobileFloatingEdit && {
                maxHeight: "30vh",
                overflowY: visuallyCollapsed ? "hidden" : "auto",
                overscrollBehavior: visuallyCollapsed ? "auto" : "contain",
                WebkitOverflowScrolling: visuallyCollapsed ? "auto" : "touch",
              }),
            ...(desktop && {
              maxHeight: 176,
              overflowY: "auto",
              overscrollBehavior: "contain",
              transition: "max-height 150ms ease, padding 150ms ease",
              "[data-desktop-focused='true'] &": {
                maxHeight: "min(52vh, 640px)",
              },
            }),
          }}
        >
          {nativeItems.length > 0 && (
            <Box sx={{ px: 1, pb: 1 }}>
              <Typography variant="caption" color="text.secondary">
                Current turn
              </Typography>
              {nativeItems.map((item) => (
                <NativeDeliveryRow key={item.id} sessionId={sessionId} row={item} />
              ))}
              {sortable.order.length > 0 && (
                <Typography variant="caption" color="text.secondary">
                  Next turn
                </Typography>
              )}
            </Box>
          )}
          {desktop && desktopEmptyOpen && count === 0 && (
            <DesktopEmptyDraftsRow onNewDraft={onDesktopNewDraft} />
          )}
          {sortable.order.map((id) => {
            const index = sortable.order.indexOf(id);
            const m = byId.get(id);
            if (!m) return null;
            // A LOCAL optimistic draft (carries `status`) renders a lightweight
            // row with no grip / edit / reorder — it isn't a server item yet.
            const optimistic = m.status !== undefined;
            const leadingHandle = editingId !== m.id && !optimistic && count > 1;
            const gripSize = 44;
            const arrivalFlashActive = pendingRowMatchesArrival(m, arrivalFlash);
            const isCurrentDesktopRow = desktop ? desktopActiveEditId === m.id : editingId === m.id;
            return (
              <Stack
                key={m.id}
                data-mobile-pending-row={!desktop ? "true" : undefined}
                data-mobile-pending-row-editing={
                  !desktop && editingId === m.id ? "true" : undefined
                }
                data-pending-row-flash={arrivalFlashActive ? "true" : undefined}
                {...(desktop
                  ? {
                      "data-desktop-item": m.id,
                      "data-desktop-current": isCurrentDesktopRow ? "true" : undefined,
                      "data-desktop-preferred":
                        desktopPreferredFocusId === m.id ? "true" : undefined,
                      tabIndex: -1,
                    }
                  : {})}
                ref={sortable.registerItem(m.id)}
                style={sortable.itemStyle(m.id)}
                direction="row"
                alignItems="center"
                spacing={0.5}
                sx={desktop ? desktopPendingRowSx(index, leadingHandle) : undefined}
              >
                {/* The leading slot is the reorder grip. Wide rows show it; narrow
                    rows and Mobile allocate nothing until reorder mode. Jumping
                    uses transient `'` labels (FOCUS.md "Labels"), never a
                    per-row number. A single row needs no ordering affordance. */}
                {leadingHandle && desktop && (
                  // Desktop is keyboard-first: `O` pins reorder mode (J/K
                  // move, Esc done) and Shift+J/K moves directly. The pointer
                  // grip is a slim edge handle revealed on hover or focus, not
                  // a permanent gutter beside every message.
                  <Box
                    className="cowboy-pending-grip"
                    sx={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      bottom: 0,
                      // rem: the Desktop grip follows the global font size.
                      width: "1.25rem",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: reordering ? 1 : 0,
                      transition: "opacity 120ms ease",
                    }}
                  >
                    <Suspense fallback={null}>
                      <DesktopContextShortcut badge="O" itemScoped placement="corner">
                        <HintTooltip
                          title="Drag to reorder"
                          shortcut="O"
                          detail="J/K move · Shift+J/K moves directly · Esc done"
                        >
                          <IconButton
                            {...sortable.handleProps(m.id)}
                            aria-label="Drag to reorder"
                            sx={{
                              width: "1.25rem",
                              height: "2rem",
                              p: 0,
                              borderRadius: 1,
                              color: "text.disabled",
                              cursor: "grab",
                              "& .MuiSvgIcon-root": { fontSize: "1rem" },
                            }}
                          >
                            <DragIndicator />
                          </IconButton>
                        </HintTooltip>
                      </DesktopContextShortcut>
                    </Suspense>
                  </Box>
                )}
                {leadingHandle && !desktop && (
                  <Box
                    sx={{
                      position: "relative",
                      width: gripSize,
                      height: gripSize,
                      flexShrink: 0,
                      display: reordering ? "inline-flex" : "none",
                      [ROW_ACTIONS_INLINE]: {
                        display: "inline-flex",
                        width: gripSize,
                      },
                    }}
                  >
                    <IconButton
                      {...sortable.handleProps(m.id)}
                      aria-label="Drag to reorder"
                      sx={{
                        ...TOOLBAR_ICON_BTN,
                        position: "absolute",
                        inset: 0,
                        width: gripSize,
                        height: gripSize,
                        color: "text.disabled",
                        display: reordering ? "inline-flex" : "none",
                        [ROW_ACTIONS_INLINE]: { display: "inline-flex" },
                      }}
                    >
                      <DragIndicator fontSize="small" />
                    </IconButton>
                  </Box>
                )}
                <Box
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    borderRadius: 1,
                    outline: "2px solid",
                    outlineColor: arrivalFlashActive ? "primary.main" : "transparent",
                    transition: (theme) =>
                      theme.transitions.create("outline-color", {
                        duration: 400,
                      }),
                    "@media (prefers-reduced-motion: reduce)": {
                      transition: "none",
                    },
                  }}
                >
                  {optimistic ? (
                    <OptimisticDraftRow sessionId={sessionId} kind={kind} message={m} />
                  ) : (
                    <PendingPanelRow
                      desktop={desktop}
                      kind={kind}
                      sessionId={sessionId}
                      message={m}
                      status={status}
                      nextAgentContext={nextAgentContext}
                      onlyQueuedMessage={count === 1}
                      commands={rowCommands}
                      editing={!desktop && editingId === m.id}
                      desktopEditing={desktop && desktopActiveEditId === m.id}
                      keyboardOpen={keyboardOpen}
                      onResumeKeyboardSurface={
                        onResumeKeyboardSurface ? resumeRowKeyboardSurface : undefined
                      }
                      onEditRow={editRow}
                      onEditRowDone={finishRowEdit}
                      onEditController={registerEditController}
                      onMoveRow={onMoveDraft ? moveRow : undefined}
                      onScheduleRow={onScheduleDraft ? scheduleRow : undefined}
                    />
                  )}
                </Box>
              </Stack>
            );
          })}
          <ScrollEdges />
        </Stack>
      </Collapse>
      <PendingPanelDialogs
        sessionId={sessionId}
        kind={kind}
        queueSettingsOpen={queueSettingsOpen}
        onCloseQueueSettings={(): void => setQueueSettingsOpen(false)}
        confirmCollapseEdit={confirmCollapseEdit}
        onCloseConfirmCollapseEdit={(): void => setConfirmCollapseEdit(false)}
        onSettleEditAndCollapse={settleEditAndCollapse}
      />
    </Box>
  );
}
