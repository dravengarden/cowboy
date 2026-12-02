import { useStore as usePrefStore } from "@cowboy/state-store";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  collapseComposerStackPanel,
  composerStackExpandedStore,
  toggleComposerStackPanel,
} from "../composerStackAccordion";
import { swallowStrayDisclosureClick } from "../composerStackDisclosure";
import { handleDesktopPendingRowEditEvent } from "../desktop/DesktopPendingListChrome";
import { DESKTOP_PENDING_ROW_EDIT_EVENT } from "../desktop/promptBuffer";
import { trashAllSessionDrafts } from "../documents/sessionDraftTrash";
import { useConfirmEnter } from "../Kbd";
import { pendingPanelDisclosureDecision } from "../pendingEditLifecycle";
import { recoverPendingEditId } from "../pendingEditStore";
import {
  PENDING_ARRIVAL_FLASH_MS,
  type PendingArrival,
  scrollPendingRowIntoView,
  subscribePendingArrival,
} from "../pendingPanelState";
import type { AvailableCommand, Status } from "../protocol";
import type { SessionContext } from "../sessionContext";
import { useServices } from "../services";
import {
  activateAllDrafts,
  clearQueue,
  type QueuedMessage,
  reorderDrafts,
  reorderQueue,
  setQueueEditing,
  useStoreSelector,
} from "../store";
import { useReliableTouchTap } from "../useReliableTouchTap";
import { useSortable } from "../useSortable";
import type { PendingEditController } from "./pendingRowHelpers";

export interface PendingPanelProps {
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

function usePendingArrivalFlash(
  kind: "queued" | "draft",
  scrollRef: React.RefObject<HTMLDivElement | null>,
): { arrivalFlash: PendingArrival | null; revealArrivalRow: () => void } {
  const [arrivalFlash, setArrivalFlash] = useState<PendingArrival | null>(null);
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
  }, [arrivalFlash, scrollRef]);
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
  }, [arrivalFlash, revealArrivalRow, scrollRef]);
  return { arrivalFlash, revealArrivalRow };
}

function useDesktopPendingEvents({
  desktop,
  kind,
  sessionId,
  reordering,
  setReordering,
  scrollRef,
  sortableOrder,
  rowCallbacksRef,
}: {
  desktop: boolean;
  kind: "queued" | "draft";
  sessionId: string;
  reordering: boolean;
  setReordering: (next: boolean) => void;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  sortableOrder: string[];
  rowCallbacksRef: React.RefObject<{
    items: QueuedMessage[];
    onDesktopEditRow: PendingPanelProps["onDesktopEditRow"];
  }>;
}): void {
  useLayoutEffect(() => {
    const list = scrollRef.current;
    const region = list?.closest<HTMLElement>(`[data-desktop-region='prompt.${kind}']`);
    if (!desktop || !list || !region) return undefined;
    region.dataset.desktopReordering = reordering ? "true" : "false";
    return undefined;
  }, [desktop, kind, reordering, scrollRef]);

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
  }, [desktop, kind, scrollRef, setReordering]);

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
      const current = sortableOrder.indexOf(id);
      const next = Math.max(0, Math.min(sortableOrder.length - 1, current + delta));
      if (current < 0 || current === next) return;
      const order = [...sortableOrder];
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
  }, [desktop, kind, rowCallbacksRef, scrollRef, sessionId, sortableOrder]);
}

function usePendingRowCallbacks(
  props: Pick<
    PendingPanelProps,
    | "desktop"
    | "commands"
    | "items"
    | "onMoveDraft"
    | "onScheduleDraft"
    | "onResumeKeyboardSurface"
    | "onDesktopEditRow"
  >,
  scrollRef: React.RefObject<HTMLDivElement | null>,
  suppressEditFocusRestoreRef: React.RefObject<boolean>,
  setReordering: (next: boolean) => void,
  setEditingId: (next: string | null) => void,
) {
  const rowCallbacksRef = useRef({
    commands: props.commands,
    items: props.items,
    onMoveDraft: props.onMoveDraft,
    onScheduleDraft: props.onScheduleDraft,
    onResumeKeyboardSurface: props.onResumeKeyboardSurface,
    onDesktopEditRow: props.onDesktopEditRow,
  });
  rowCallbacksRef.current = {
    commands: props.commands,
    items: props.items,
    onMoveDraft: props.onMoveDraft,
    onScheduleDraft: props.onScheduleDraft,
    onResumeKeyboardSurface: props.onResumeKeyboardSurface,
    onDesktopEditRow: props.onDesktopEditRow,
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
      if (props.desktop && rowCallbacksRef.current.onDesktopEditRow) {
        const found = rowCallbacksRef.current.items.find((item) => item.id === id);
        if (found && !found.id.startsWith("opt-") && found.status === undefined) {
          rowCallbacksRef.current.onDesktopEditRow(found, "insert");
        }
        return;
      }
      setEditingId(id);
    },
    [props.desktop, setEditingId, setReordering],
  );
  const finishRowEdit = useCallback(
    (id: string): void => {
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
    },
    [scrollRef, setEditingId, suppressEditFocusRestoreRef],
  );
  return {
    rowCallbacksRef,
    rowCommands,
    resumeRowKeyboardSurface,
    moveRow,
    scheduleRow,
    editRow,
    finishRowEdit,
  };
}

function usePendingPanelDisclosure({
  desktop,
  kind,
  sessionId,
  items,
  desktopEmptyOpen,
  editingId,
  scrollRef,
  editControllerRef,
  suppressEditFocusRestoreRef,
}: {
  desktop: boolean;
  kind: "queued" | "draft";
  sessionId: string;
  items: QueuedMessage[];
  desktopEmptyOpen?: boolean | undefined;
  editingId: string | null;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  editControllerRef: React.RefObject<PendingEditController | null>;
  suppressEditFocusRestoreRef: React.RefObject<boolean>;
}) {
  const { haptics } = useServices();
  const collapsed = usePrefStore(composerStackExpandedStore()) !== kind;
  const [confirmCollapseEdit, setConfirmCollapseEdit] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState<"send-all" | "clear-all" | null>(null);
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
      haptics.navigation();
      await activateAllDrafts(sessionId);
    } else if (bulkConfirm === "clear-all") {
      haptics.important();
      if (kind === "queued" && items.some((item) => item.currentTurn)) return;
      if (kind === "queued") await clearQueue(sessionId);
      else await trashAllSessionDrafts(sessionId, items);
    }
    setBulkConfirm(null);
  };
  useConfirmEnter(bulkConfirm !== null, () => {
    void runBulkConfirm();
  });

  const toggleCollapsed = (): void => {
    haptics.navigation();
    const decision = pendingPanelDisclosureDecision({
      collapsed,
      editing: editingId !== null,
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
  return {
    confirmCollapseEdit,
    setConfirmCollapseEdit,
    bulkConfirm,
    setBulkConfirm,
    visuallyCollapsed,
    settleEditAndCollapse,
    runBulkConfirm,
    toggleTap,
  };
}

export function usePendingPanelController(props: PendingPanelProps) {
  const { desktop, keyboardOpen, kind, sessionId, items, desktopEditingHeld, desktopEmptyOpen } =
    props;
  const { haptics } = useServices();
  const scrollRef = useRef<HTMLDivElement>(null);
  const { arrivalFlash, revealArrivalRow } = usePendingArrivalFlash(kind, scrollRef);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editControllerRef = useRef<PendingEditController | null>(null);
  const suppressEditFocusRestoreRef = useRef(false);
  const registerEditController = useCallback((controller: PendingEditController | null): void => {
    editControllerRef.current = controller;
  }, []);
  const [panelMenuEl, setPanelMenuEl] = useState<HTMLElement | null>(null);
  const [queueSettingsOpen, setQueueSettingsOpen] = useState(false);
  const [reordering, setReordering] = useState(false);
  const {
    confirmCollapseEdit,
    setConfirmCollapseEdit,
    bulkConfirm,
    setBulkConfirm,
    visuallyCollapsed,
    settleEditAndCollapse,
    runBulkConfirm,
    toggleTap,
  } = usePendingPanelDisclosure({
    desktop,
    kind,
    sessionId,
    items,
    desktopEmptyOpen,
    editingId,
    scrollRef,
    editControllerRef,
    suppressEditFocusRestoreRef,
  });

  useEffect(() => {
    props.onEditingChange?.(editingId !== null);
    return (): void => props.onEditingChange?.(false);
  }, [editingId, props.onEditingChange]);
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
    if (recoveredId !== null) setEditingId(recoveredId);
  }, [desktop, editingId, items, kind, sessionId]);

  const rowCallbacks = usePendingRowCallbacks(
    props,
    scrollRef,
    suppressEditFocusRestoreRef,
    setReordering,
    setEditingId,
  );
  const count = items.length;
  const nativeItems = items.filter((item) => item.currentTurn);
  const queueHeld = useStoreSelector(
    (snapshot) =>
      kind === "queued" &&
      (snapshot.sessions.find((session) => session.id === sessionId)?.paused ?? false),
  );
  useEffect(() => {
    if (count < 2 && reordering) setReordering(false);
  }, [count, reordering]);
  useEffect(() => {
    if (desktop || kind !== "queued") return undefined;
    setQueueEditing(sessionId, editingId);
    return (): void => setQueueEditing(sessionId, null);
  }, [desktop, kind, sessionId, editingId]);

  const sortable = useSortable({
    ids: items.filter((m) => !m.currentTurn).map((m) => m.id),
    scrollContainer: () => scrollRef.current,
    onReorder: (order) =>
      kind === "queued" ? reorderQueue(sessionId, order) : reorderDrafts(sessionId, order),
    onDragStart: (): void => {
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

  useDesktopPendingEvents({
    desktop,
    kind,
    sessionId,
    reordering,
    setReordering,
    scrollRef,
    sortableOrder: sortable.order,
    rowCallbacksRef: rowCallbacks.rowCallbacksRef,
  });

  const mobileFloatingEdit = !desktop && editingId !== null && keyboardOpen;
  return {
    scrollRef,
    arrivalFlash,
    revealArrivalRow,
    editingId,
    registerEditController,
    confirmCollapseEdit,
    setConfirmCollapseEdit,
    panelMenuEl,
    setPanelMenuEl,
    queueSettingsOpen,
    setQueueSettingsOpen,
    bulkConfirm,
    setBulkConfirm,
    reordering,
    toggleReordering: (): void =>
      setReordering((r) => {
        if (!r) haptics.navigation();
        return !r;
      }),
    visuallyCollapsed,
    settleEditAndCollapse,
    runBulkConfirm,
    toggleTap,
    count,
    nativeItems,
    queueHeld,
    byId: new Map(items.map((m) => [m.id, m])),
    sortable,
    noun: kind === "queued" ? "Queued Message" : "Draft",
    mobileFloatingEdit,
    ...rowCallbacks,
  };
}
