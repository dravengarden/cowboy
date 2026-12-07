import { useEffect, useMemo, useRef, useState } from "react";
import type { DeliveryTarget } from "../../currentTurnDelivery";
import { trashAllSessionDrafts, trashSessionDraft } from "../../documents/sessionDraftTrash";
import { moveSessionDraftToDocument } from "../../documents/sessionDraftImport";
import {
  activateAllDrafts,
  activateDraft,
  clearQueue,
  currentTurnPrompt,
  discardQueued,
  notify,
  heldDeliveryDetails,
  saveHeldDeliveryAsDraft,
  queuedToDraft,
  removeQueued,
  reorderDrafts,
  reorderQueue,
  requestSendQueued,
  retryQueued,
  returnFailedQueued,
  setPaused,
  setQueueEditing,
  wrapUpQueued,
  type QueuedMessage,
  currentSessions,
} from "../../store";
import {
  getQueueEditHoldId,
  useQueueEditHoldStatus,
  useRemoteQueueEditing,
} from "../../queueEditingHold";
import type { Status } from "../../protocol";
import type { SessionContext } from "../../sessionContext";
import { isOnlyConfirmedQueuedMessage, loadStagedQueuePrompt } from "../../stagedQueuePrompt";
import { useSortable } from "../../useSortable";
import { DESKTOP_PENDING_ROW_EDIT_EVENT } from "../promptBuffer";
import { useDesktopCommandActions, type DesktopCommand } from "../commands/DesktopCommandProvider";
import { desktopLeaderSequence } from "../commands/workspaceShortcuts";
import { resolveShellAction } from "../shell/shellActionBindings";
import { requestPromptStop } from "./usePromptSessionActions";
import { useDeliveryOptions, releaseDeliveryHold } from "../../deliveryPolicy";
import { useConnected } from "../../store";

type Kind = "queued" | "draft";
export interface PendingListProps {
  kind: Kind;
  sessionId: string;
  status: Status;
  paused: boolean;
  items: readonly QueuedMessage[];
  open: boolean;
  activeEditId: string | null;
  preferredId?: string | null | undefined;
  nextAgentContext?: SessionContext | undefined;
  canSteer: boolean;
  wrapUpAvailable: boolean;
  contextReady: boolean;
  onEdit: (row: QueuedMessage, mode: "normal" | "insert") => void;
  onNewDraft: () => void;
  onMoveDraft?: ((id: string) => void) | undefined;
  onScheduleDraft: (id: string) => void;
  onFocusPrompt: () => void;
}

export function editablePendingRow(row: QueuedMessage): boolean {
  return !row.currentTurn && row.status === undefined && !row.id.startsWith("opt-");
}

export function reorderedPending(
  items: readonly QueuedMessage[],
  id: string,
  delta: -1 | 1,
): string[] | null {
  const order = items.filter((row) => !row.currentTurn).map((row) => row.id);
  const from = order.indexOf(id);
  const next = from + delta;
  if (from < 0 || next < 0 || next >= order.length) return null;
  const row = items.find((item) => item.id === id);
  const neighbor = items.find((item) => item.id === order[next]);
  if (!row || !neighbor || !editablePendingRow(row) || !editablePendingRow(neighbor)) return null;
  [order[from], order[next]] = [order[next]!, order[from]!];
  return order;
}

function run(action: () => Promise<unknown>): void {
  void action().catch((error: unknown) =>
    notify(error instanceof Error ? error.message : "Message action failed."),
  );
}

function useManualQueueHold(props: PendingListProps) {
  const held = useRemoteQueueEditing(props.sessionId);
  const holdStatus = useQueueEditHoldStatus(props.sessionId);
  const manual = useRef<string | null>(null);
  const release = (): void => {
    if (manual.current && getQueueEditHoldId(props.sessionId) === manual.current)
      setQueueEditing(props.sessionId, null);
    manual.current = null;
  };
  useEffect(() => release, [props.sessionId]);
  useEffect(() => {
    if (manual.current && !props.items.some((row) => row.id === manual.current)) release();
  }, [props.items]);
  const toggle = (row: QueuedMessage): void => {
    if (props.activeEditId !== null || !editablePendingRow(row)) return;
    if (manual.current === row.id) release();
    else if (!getQueueEditHoldId(props.sessionId) && !held) {
      manual.current = row.id;
      setQueueEditing(props.sessionId, row.id);
    }
  };
  return { held, holdStatus, toggle, release, manual };
}

function useListEvents(
  props: PendingListProps,
  listRef: React.RefObject<HTMLDivElement | null>,
  reorder: (order: string[]) => void,
  edit: (row: QueuedMessage, mode: "normal" | "insert") => void,
) {
  const [reordering, setReordering] = useState(false);
  const latest = useRef({ props, reorder, edit });
  latest.current = { props, reorder, edit };
  useEffect(() => {
    if (!props.open) setReordering(false);
  }, [props.open]);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const rowFor = (event: Event) =>
      latest.current.props.items.find(
        (row) =>
          row.id ===
          (event.target as Element | null)?.closest<HTMLElement>("[data-desktop-item]")?.dataset
            .desktopItem,
      );
    const onEdit = (event: Event): void => {
      const row = rowFor(event);
      if (!row || !editablePendingRow(row)) return;
      event.preventDefault();
      setReordering(false);
      latest.current.edit(
        row,
        (event as CustomEvent<{ entryMode: "normal" | "insert" }>).detail?.entryMode ?? "normal",
      );
    };
    const onReorder = (event: Event): void => {
      const row = rowFor(event);
      const delta = (event as CustomEvent<{ delta: number }>).detail?.delta;
      if (!row || (delta !== 1 && delta !== -1)) return;
      const order = reorderedPending(latest.current.props.items, row.id, delta);
      if (order) latest.current.reorder(order);
    };
    const toggle = () => setReordering((value) => !value);
    const release = () => setReordering(false);
    el.addEventListener(DESKTOP_PENDING_ROW_EDIT_EVENT, onEdit);
    el.addEventListener("cowboy:desktop-reorder", onReorder);
    el.addEventListener("cowboy:desktop-toggle-reorder", toggle);
    el.addEventListener("cowboy:desktop-release-reorder", release);
    return () => {
      el.removeEventListener(DESKTOP_PENDING_ROW_EDIT_EVENT, onEdit);
      el.removeEventListener("cowboy:desktop-reorder", onReorder);
      el.removeEventListener("cowboy:desktop-toggle-reorder", toggle);
      el.removeEventListener("cowboy:desktop-release-reorder", release);
    };
  }, [listRef]);
  return reordering;
}

function focusRowAction(action: string): void {
  document.activeElement
    ?.closest("[data-desktop-item]")
    ?.querySelector<HTMLElement>(`[data-desktop-item-action="${action}"]`)
    ?.click();
}

function useListCommands(
  props: PendingListProps,
  togglePause: () => void,
  retryHeld: () => void,
  canRetry: () => boolean,
) {
  const { register } = useDesktopCommandActions();
  const latest = useRef({ props, togglePause, retryHeld, canRetry });
  latest.current = { props, togglePause, retryHeld, canRetry };
  const { kind } = props;
  useEffect(() => {
    const region = `prompt.${kind}`;
    const rowCommand = (
      id: string,
      title: string,
      shortcut: string,
      action: string,
    ): DesktopCommand => ({
      id: `pending.${kind}.${id}`,
      title,
      group: "Pending messages",
      contexts: ["prompt"],
      regions: [region],
      shortcut,
      run: () => focusRowAction(action),
      when: () =>
        !!document.activeElement
          ?.closest("[data-desktop-item]")
          ?.querySelector(`[data-desktop-item-action="${action}"]:not(:disabled)`),
    });
    const headerCommand = (id: string, title: string, path: string): DesktopCommand => {
      const button = () => document.querySelector<HTMLButtonElement>(
        `[data-desktop-region="${region}"] [data-composer-action="${id}"]:not(:disabled)`,
      );
      return {
        id: `pending.${kind}.${id}`,
        title,
        group: "Pending messages",
        contexts: ["prompt"],
        regions: [region],
        sequence: desktopLeaderSequence(path),
        when: () => latest.current.props.open && !!button(),
        run: () => button()?.click(),
      };
    };
    const commands: DesktopCommand[] = [
      headerCommand("clear-all", kind === "queued" ? "Clear queue" : "Trash all", "TC"),
      ...(kind === "queued" ? [
        headerCommand("queue-settings", "Queue delivery", "TD"),
        headerCommand("release-hold", "Release delivery hold", "TH"),
      ] : [headerCommand("send-all", "Send all", "TS")]),
      rowCommand(
        "enqueue",
        kind === "queued" ? "Send queued message" : "Enqueue draft",
        "E",
        "default",
      ),
      rowCommand("retry", "Retry delivery", "Y", "retry"),
      ...(kind === "queued" ? [rowCommand("hold", "Hold or release drain", "P", "hold")] : []),
      {
        id: `pending.${kind}.retryHeld`,
        title: "Retry held message",
        group: "Pending messages",
        contexts: ["prompt"],
        regions: [region],
        sequence: desktopLeaderSequence("."),
        fallback: true,
        when: () => latest.current.canRetry(),
        run: () => latest.current.retryHeld(),
      },
      ...(kind === "queued"
        ? [
            {
              id: "prompt.pauseQueue",
              title: "Pause or resume queue",
              group: "Prompt",
              sequence: desktopLeaderSequence("TP"),
              leaderAnywhere: true,
              run: () => latest.current.togglePause(),
            } satisfies DesktopCommand,
          ]
        : []),
    ];
    const cleanup = commands.map(register);
    return () => cleanup.forEach((remove) => remove());
  }, [kind, register]);
}

function confirmPendingAction(
  props: PendingListProps,
  captured: { row: QueuedMessage | null; action: "remove" | "clear" | "sendAll" } | null,
): void {
  const { sessionId, items, kind } = props;
  const queued = kind === "queued";
  if (!captured) return;
  if (captured.action === "clear") {
    if (props.activeEditId || (queued && items.some((item) => item.currentTurn))) return;
    run(() => (queued ? clearQueue(sessionId) : trashAllSessionDrafts(sessionId, items)));
  } else if (captured.action === "sendAll") run(() => activateAllDrafts(sessionId));
  else if (captured.row) {
    const row = captured.row;
    const live = items.find((item) => item.id === row.id && item.cmid === row.cmid);
    if (!live || props.activeEditId === row.id) return;
    if (
      live.text !== row.text ||
      JSON.stringify(live.attachments) !== JSON.stringify(row.attachments)
    ) {
      notify("This message changed. Review it before removing it.", "info");
      return;
    }
    run(() =>
      row.currentTurn || (queued && row.status !== undefined)
        ? row.cmid
          ? discardQueued(sessionId, row.cmid)
          : Promise.resolve()
        : queued
          ? removeQueued(sessionId, row.id)
          : trashSessionDraft(sessionId, row),
    );
  }
}

function usePendingSortable(
  props: PendingListProps,
  listRef: React.RefObject<HTMLDivElement | null>,
  reorder: (order: string[]) => void,
  manual: ReturnType<typeof useManualQueueHold>,
) {
  const { sessionId, items, kind } = props;
  const queued = kind === "queued";
  const sortableIds = useMemo(
    () => items.filter((row) => !row.currentTurn).map((row) => row.id),
    [items],
  );
  const dragHold = useRef<string | null>(null);
  const releaseDrag = () => {
    if (dragHold.current && getQueueEditHoldId(sessionId) === dragHold.current)
      setQueueEditing(sessionId, null);
    dragHold.current = null;
  };
  useEffect(() => releaseDrag, [sessionId]);
  const sortable = useSortable({
    ids: sortableIds,
    scrollContainer: () => listRef.current,
    onReorder: reorder,
    onDragStart: () => {
      const head = items.find(editablePendingRow);
      if (queued && head && !getQueueEditHoldId(sessionId) && !manual.held) {
        dragHold.current = head.id;
        setQueueEditing(sessionId, head.id);
      }
    },
    onDragEnd: releaseDrag,
  });
  return sortable;
}

export function usePendingListController(props: PendingListProps) {
  const { sessionId, kind, items } = props;
  const queued = kind === "queued";
  const manual = useManualQueueHold(props);
  const [confirmation, setConfirmation] = useState<{
    row: QueuedMessage | null;
    action: "remove" | "clear" | "sendAll";
  } | null>(null);
  const [delivery, setDelivery] = useState<{ anchor: HTMLElement; row: QueuedMessage } | null>(
    null,
  );
  const listRef = useRef<HTMLDivElement>(null);
  const connected = useConnected();
  const { options } = useDeliveryOptions(sessionId, props.open && queued && connected);
  const reorder = (order: string[]) =>
    queued ? reorderQueue(sessionId, order) : reorderDrafts(sessionId, order);
  const edit = (row: QueuedMessage, mode: "normal" | "insert") => {
    if (editablePendingRow(row)) {
      manual.release();
      props.onEdit(row, mode);
    }
  };
  const reordering = useListEvents(props, listRef, reorder, edit);
  const sortable = usePendingSortable(props, listRef, reorder, manual);
  const togglePause = (): void => {
    const session = currentSessions().find((s) => s.id === sessionId);
    if (session && connected) setPaused(sessionId, !session.paused);
  };
  const retry = (row: QueuedMessage): void => {
    if (row.cmid) retryQueued(sessionId, row.cmid);
  };
  const remove = (row: QueuedMessage): void => setConfirmation({ row, action: "remove" });
  const returnToDrafts = (row: QueuedMessage): void => {
    if (row.currentTurn || (queued && row.id === props.activeEditId)) return;
    run(() =>
      row.status === "failed" && row.cmid
        ? returnFailedQueued(sessionId, row.cmid)
        : queuedToDraft(sessionId, row.id),
    );
  };
  const primary = (row: QueuedMessage, anchor: HTMLElement): void => {
    if (!editablePendingRow(row) || props.activeEditId === row.id) return;
    if (!queued) run(() => activateDraft(sessionId, row.id));
    else if (props.nextAgentContext) {
      if (isOnlyConfirmedQueuedMessage(sessionId, row))
        run(() => loadStagedQueuePrompt(sessionId, props.nextAgentContext!.revision, row));
    } else if (props.status === "busy" || props.status === "starting") {
      setDelivery({ anchor, row });
    } else run(() => requestSendQueued(sessionId, row.id));
  };
  const focusedFailed = (): QueuedMessage | undefined => {
    const id =
      document.activeElement?.closest<HTMLElement>("[data-desktop-item]")?.dataset.desktopItem;
    return items.find((row) => row.status === "failed" && row.id === id);
  };
  const holdNotice = (row: QueuedMessage) => {
    const opId = row.id.startsWith("opt-") ? row.id.slice(4) : row.cmid;
    const heldId = heldDeliveryDetails(sessionId).find(
      (held) => held.id === opId || held.id === row.cmid,
    )?.id;
    return {
      message: {
        id: heldId ?? row.cmid ?? row.id,
        text: row.text,
        attachments: row.attachments.length,
      },
      reason: row.failure ? ("refused" as const) : ("timeout" as const),
      retry: () => (heldId ? retryQueued(sessionId, heldId) : retry(row)),
      draft: () =>
        heldId ? run(() => saveHeldDeliveryAsDraft(sessionId, heldId)) : returnToDrafts(row),
      discard: () => remove(row),
    };
  };
  useListCommands(
    props,
    togglePause,
    () => {
      const row = focusedFailed();
      if (row && !row.currentTurn) resolveShellAction({ hold: holdNotice(row) }, "␣.").action?.();
    },
    () => props.open && !!focusedFailed(),
  );
  const confirm = (): void => {
    confirmPendingAction(props, confirmation);
    setConfirmation(null);
  };
  const chooseDelivery = (
    mode: "front" | "wrap_up" | "steer",
    target?: DeliveryTarget,
    checkpoint = false,
  ): void => {
    const source = delivery;
    setDelivery(null);
    if (!source || !items.some((row) => row === source.row)) return;
    const { row } = source;
    if (mode === "front") run(() => requestSendQueued(sessionId, row.id));
    else if (mode === "wrap_up" && target) run(() => wrapUpQueued(sessionId, row.id, target));
    else if (target) {
      run(() =>
        currentTurnPrompt(
          sessionId,
          row.text,
          structuredClone(row.attachments),
          target,
          checkpoint,
          { kind: "queued", id: row.id },
        ),
      );
    }
  };
  return {
    listRef,
    manual,
    reordering,
    sortable,
    togglePause,
    connected,
    options,
    edit,
    primary,
    retry,
    returnToDrafts,
    remove,
    holdNotice,
    confirmation,
    confirm,
    cancelConfirm: () => setConfirmation(null),
    openClear: () => setConfirmation({ row: null, action: "clear" }),
    openSendAll: () => setConfirmation({ row: null, action: "sendAll" }),
    delivery,
    chooseDelivery,
    closeDelivery: () => setDelivery(null),
    stop: () => {
      setDelivery(null);
      requestPromptStop(sessionId);
    },
    promote: (row: QueuedMessage) => run(() => moveSessionDraftToDocument(sessionId, row)),
    releaseNativeHold: options?.hold
      ? () => run(() => releaseDeliveryHold(sessionId, options.hold!))
      : undefined,
  };
}
