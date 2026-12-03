import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applySubagentAuthority, useSessionAuthority } from "../backgroundTasks";
import {
  conversationClearEnterMs,
  conversationClearExitMs,
  prefersReducedConversationMotion,
  subscribeConversationClear,
} from "../conversationClearance";
import { hideLiveCrashDuplicate } from "../crashDetail";
import {
  derive,
  isCompactingTail,
  isCompactionCompletionTail,
  isCompactionRequestTail,
  type RenderItem,
} from "../derive";
import type { Envelope, Status } from "../protocol";
import { retainUnpresentedOptimistic } from "../sendImagePreviews";
import { canonicalTimeline, type QueuedMessage, useStoreSelector } from "../store";
import { useOutgoingTranscriptRows } from "../useOutgoingQueue";
import type { PendingTranscriptMessage } from "./pendingTranscriptMessage";
import { advanceTimelinePresentation, revealHistoryPrepend } from "../timelinePresentation";
import { toolRuns } from "../tools/runs";
import {
  liveTranscriptMountedRows,
  liveTranscriptWindow,
  needsLiveTranscriptRowMeasurements,
  observedTranscriptBlockSize,
  recycledTranscriptHeight,
  shouldWindowLiveTranscript,
  TRANSCRIPT_LIVE_MOUNTED_ROWS,
  typicalTranscriptRowHeight,
} from "../transcriptLiveWindow";
import { shouldShowClearedConversationEmptyState } from "../transcriptViewport";
import { completedTurnForkPointMap } from "../turnForkPoints";
import { hasUnresolvedPermission, isCurrentTurnStreamingItem } from "../turnWaiting";
import { useBackgroundTasks, useStopStates } from "../useBackgroundTasks";
import {
  EMPTY_OPTIMISTIC_MESSAGES,
  itemProgressSignature,
  latestCrash,
  useQuietMinutes,
} from "./TranscriptTailIndicators";
import type { TranscriptSharedRefs } from "./useTranscriptSharedRefs";

function useConversationClearAnimation(
  sessionId: string,
  liveItems: RenderItem[],
): {
  items: RenderItem[];
  clearPhase: "idle" | "exit" | "enter";
} {
  const liveItemsRef = useRef(liveItems);
  liveItemsRef.current = liveItems;
  const [exitItems, setExitItems] = useState<typeof liveItems | null>(null);
  const [clearPhase, setClearPhase] = useState<"idle" | "exit" | "enter">("idle");
  useEffect(() => {
    setExitItems(null);
    setClearPhase("idle");
    return subscribeConversationClear((clearedSessionId) => {
      if (clearedSessionId !== sessionId) return;
      const snapshot = liveItemsRef.current;
      if (snapshot.length === 0) return;
      if (
        prefersReducedConversationMotion() ||
        shouldShowClearedConversationEmptyState(snapshot.map((item) => item.kind))
      ) {
        setExitItems(null);
        setClearPhase("idle");
        return;
      }
      setExitItems(snapshot);
      setClearPhase("exit");
    });
  }, [sessionId]);
  useEffect(() => {
    if (clearPhase !== "exit") return undefined;
    const timer = globalThis.setTimeout(() => {
      setExitItems(null);
      setClearPhase("enter");
    }, conversationClearExitMs);
    return () => globalThis.clearTimeout(timer);
  }, [clearPhase]);
  useEffect(() => {
    if (clearPhase !== "enter") return undefined;
    const timer = globalThis.setTimeout(() => {
      setClearPhase("idle");
    }, conversationClearEnterMs);
    return () => globalThis.clearTimeout(timer);
  }, [clearPhase]);
  const items = exitItems ?? liveItems;
  return { items, clearPhase };
}

function useOptimisticTranscriptMessages(
  sessionId: string,
  timeline: Envelope[],
  presentedTimeline: Envelope[],
  visibleItemKeys: ReadonlySet<string> | undefined,
  liveTail: boolean,
) {
  // This device's optimistic chat sends awaiting the daemon echo — rendered as
  // user bubbles below the latest real item (newest at the very bottom). Image
  // prompts stay on this overlay until every content block has been echoed, so
  // the picture does not unmount for an artifact URL fetch.
  const pendingMessages = useStoreSelector(
    (snapshot) => snapshot.optimisticMessages.get(sessionId) ?? EMPTY_OPTIMISTIC_MESSAGES,
  );
  // Canonical echo can drop the store overlay while this renderer is still
  // presenting a frozen timeline. Keep the last local copy until the presented
  // envelopes can actually replace it, otherwise send clears the composer into
  // a hole and the bubble only returns after scroll/drawer catch-up.
  const lingeringOptimisticRef = useRef<{
    sessionId: string;
    messages: readonly QueuedMessage[];
  }>({
    sessionId,
    messages: EMPTY_OPTIMISTIC_MESSAGES,
  });
  if (lingeringOptimisticRef.current.sessionId !== sessionId) {
    lingeringOptimisticRef.current = {
      sessionId,
      messages: EMPTY_OPTIMISTIC_MESSAGES,
    };
  }
  // Local unconfirmed sends are not page keys yet. Filtering them through the
  // current Explore window hid a just-submitted prompt behind the restore
  // skeleton whenever that window was empty or still loading.
  const optimisticMsgs = useMemo(() => {
    // The outbox is a delivery obligation, independent of the page being
    // read. A matching newer prompt must never hide an older held send.
    const fromStore = pendingMessages;
    const merged = retainUnpresentedOptimistic(
      lingeringOptimisticRef.current.messages,
      fromStore,
      presentedTimeline,
      presentedTimeline !== timeline,
    );
    lingeringOptimisticRef.current = { sessionId, messages: merged };
    return merged;
  }, [pendingMessages, presentedTimeline, timeline, sessionId, visibleItemKeys, liveTail]);
  // Server-queued prompts the Hub sends next are mirrored here as outgoing
  // messages naming their wait; the Queue panel keeps them too
  // (docs/offline-first-sync.md).
  const outgoing = useOutgoingTranscriptRows(sessionId, presentedTimeline);
  const transcriptMsgs = useMemo((): readonly PendingTranscriptMessage[] => {
    if (outgoing.rows.length === 0) return optimisticMsgs;
    const local = new Set(optimisticMsgs.flatMap((message) => (message.cmid === undefined ? [] : [message.cmid])));
    const rows = outgoing.rows
      .filter(({ row }) => row.cmid === undefined || !local.has(row.cmid))
      .map(({ row, departed }): PendingTranscriptMessage => ({
        ...row,
        outgoing: departed ? { label: "Sending…", tone: "progress", departed } : { ...outgoing.wait, departed },
      }));
    return rows.length === 0 ? optimisticMsgs : [...rows, ...optimisticMsgs];
  }, [optimisticMsgs, outgoing]);
  const optimisticCmids = useMemo(() => {
    const ids = new Set<string>();
    for (const message of transcriptMsgs) {
      if (message.cmid !== undefined) ids.add(message.cmid);
    }
    return ids;
  }, [transcriptMsgs]);
  return { pendingMessages, optimisticMsgs: transcriptMsgs, optimisticCmids };
}

function useLiveTranscriptWindow(
  sessionId: string,
  items: RenderItem[],
  selectedToolKey: string | null,
  locatedToolKey: string | null,
  refs: TranscriptSharedRefs,
) {
  const { parentRef, followingLive, transcriptOverflowing, rowHeightsRef } = refs;
  const [liveMountedRows, setLiveMountedRows] = useState(TRANSCRIPT_LIVE_MOUNTED_ROWS);
  const windowLive =
    shouldWindowLiveTranscript({
      following: followingLive,
      rowCount: items.length,
      overflowing: transcriptOverflowing,
      mountedRows: liveMountedRows,
    }) &&
    selectedToolKey === null &&
    locatedToolKey === null;
  const typicalRowHeight = typicalTranscriptRowHeight(rowHeightsRef.current);
  const liveWindow = liveTranscriptWindow(items.length, liveMountedRows);
  const mountedItems = windowLive ? items.slice(-liveWindow.mounted) : items;
  const recycledItemKeys = windowLive
    ? items.slice(0, liveWindow.recycled).map((item) => item.key)
    : [];
  const recycledHeight = recycledTranscriptHeight(
    recycledItemKeys,
    rowHeightsRef.current,
    typicalRowHeight,
  );
  const mountedItemKeySignature = mountedItems.map((item) => item.key).join("\u001f");
  useEffect(() => {
    // Page View often has only a few semantic rows even when one answer is a
    // very large Markdown document. There is nothing to recycle in that case,
    // so do not observe or measure the giant row at all.
    if (!needsLiveTranscriptRowMeasurements(items.length)) return undefined;
    const root = parentRef.current;
    if (!root || typeof ResizeObserver === "undefined") return undefined;
    let viewportHeight = 0;
    let measurementFrame = 0;
    const publishMountedRows = (): void => {
      measurementFrame = 0;
      if (viewportHeight <= 0) return;
      const nextMounted = liveTranscriptMountedRows(
        viewportHeight,
        typicalTranscriptRowHeight(rowHeightsRef.current),
      );
      setLiveMountedRows((current) => (current === nextMounted ? current : nextMounted));
    };
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const height = observedTranscriptBlockSize(entry.borderBoxSize, entry.contentRect.height);
        if (entry.target === root) {
          viewportHeight = height;
          continue;
        }
        const key = (entry.target as HTMLElement).dataset["key"];
        if (key) rowHeightsRef.current.set(key, height);
      }
      // ResizeObserver can deliver while streamed Markdown is still settling.
      // Coalesce bookkeeping outside the observer callback so it cannot start
      // a resize loop or compete with the current paint.
      if (measurementFrame === 0) {
        measurementFrame = requestAnimationFrame(publishMountedRows);
      }
    });
    observer.observe(root, { box: "border-box" });
    for (const node of root.querySelectorAll<HTMLElement>("[data-key]")) {
      observer.observe(node, { box: "border-box" });
    }
    return () => {
      observer.disconnect();
      if (measurementFrame !== 0) cancelAnimationFrame(measurementFrame);
    };
    // Text streamed into an existing row keeps the same signature and is
    // handled asynchronously by ResizeObserver instead of re-binding here.
  }, [items.length, mountedItemKeySignature, sessionId]);
  return { windowLive, mountedItems, recycledHeight };
}

export interface UseTranscriptPresentationInput {
  sessionId: string;
  timeline: Envelope[];
  status: Status;
  connected: boolean;
  desktopNavigation: boolean;
  managesScrollHistory: boolean;
  visibleItemKeys: ReadonlySet<string> | undefined;
  liveTail: boolean;
  refs: TranscriptSharedRefs;
}

function usePresentedTimelineCatchup(
  sessionId: string,
  timeline: Envelope[],
  managesScrollHistory: boolean,
  refs: TranscriptSharedRefs,
): Envelope[] {
  const {
    renderPausedRef,
    presentedTimelineRef,
    latestTimelineRef,
    drawerCatchupActiveRef,
    drawerCatchupStep,
    setDrawerCatchupStep,
    startDrawerCatchupRef,
    setRenderPausedForScroll,
  } = refs;
  // A ref, not React state, freezes the presented timeline. setState on
  // touchstart / swipe-claim is a render on the same frames as the first
  // translate and is the intermittent drawer hitch.
  if (!renderPausedRef.current && !drawerCatchupActiveRef.current) {
    presentedTimelineRef.current = timeline;
  } else if (managesScrollHistory) {
    // Native momentum keeps live tail changes frozen, but an older history page
    // is safe to reveal immediately: column-reverse inserts it above the current
    // viewport and preserves every already-visible envelope by reference. Do
    // not make a 10ms page wait for a long trackpad/touch settle interval.
    presentedTimelineRef.current = revealHistoryPrepend(presentedTimelineRef.current, timeline);
  }
  const presentedTimeline = presentedTimelineRef.current;
  startDrawerCatchupRef.current = (): void => {
    drawerCatchupActiveRef.current = true;
    startTransition(() => setDrawerCatchupStep((step) => step + 1));
  };
  useEffect(() => {
    if (!drawerCatchupActiveRef.current) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!drawerCatchupActiveRef.current) return;
      const next = advanceTimelinePresentation(
        presentedTimelineRef.current,
        canonicalTimeline(sessionId) ?? latestTimelineRef.current,
        // Keep each Markdown/DOM reconciliation below one display frame while
        // still catching ordinary streamed prose faster than it arrives.
        640,
        2,
      );
      presentedTimelineRef.current = next.timeline;
      if (next.complete) {
        drawerCatchupActiveRef.current = false;
        renderPausedRef.current = false;
        startTransition(() => setRenderPausedForScroll(false));
        return;
      }
      startTransition(() => setDrawerCatchupStep((step) => step + 1));
    });
    return () => cancelAnimationFrame(frame);
  }, [drawerCatchupStep, sessionId]);
  return presentedTimeline;
}

export function useTranscriptPresentation(input: UseTranscriptPresentationInput) {
  const {
    sessionId,
    timeline,
    status,
    connected,
    desktopNavigation,
    managesScrollHistory,
    visibleItemKeys,
    liveTail,
    refs,
  } = input;
  const presentedTimeline = usePresentedTimelineCatchup(
    sessionId,
    timeline,
    managesScrollHistory,
    refs,
  );
  // Subagent rows show their reconciled snapshot: a terminal state the bounded
  // tail could not deliver still reaches the row (docs/background-tasks.md).
  const subagentAuthority = useSessionAuthority(sessionId);
  const allItems = useMemo(
    () => applySubagentAuthority(derive(presentedTimeline), subagentAuthority),
    [presentedTimeline, subagentAuthority],
  );
  const background = useBackgroundTasks(sessionId, allItems);
  const taskStops = useStopStates();
  const crash = useMemo(() => latestCrash(allItems), [allItems]);
  const crashDetail = crash?.detail ?? null;
  const liveItems = useMemo(() => {
    const visible = visibleItemKeys
      ? allItems.filter((item) => visibleItemKeys.has(item.key))
      : allItems;
    return hideLiveCrashDuplicate(visible, status, crashDetail);
  }, [allItems, visibleItemKeys, status, crashDetail]);
  const { items, clearPhase } = useConversationClearAnimation(sessionId, liveItems);
  const runs = useMemo(() => toolRuns(items), [items]);
  const tools = useMemo(() => runs.flatMap((run) => run.tools), [runs]);
  const [selectedToolKey, setSelectedToolKey] = useState<string | null>(null);
  const [locatedToolKey, setLocatedToolKey] = useState<string | null>(null);
  const locateTimerRef = useRef<number | null>(null);
  const openTool = useCallback((key: string): void => setSelectedToolKey(key), []);
  const closeTool = useCallback((): void => setSelectedToolKey(null), []);

  useEffect(() => {
    if (selectedToolKey !== null && !tools.some((tool) => tool.key === selectedToolKey)) {
      setSelectedToolKey(null);
    }
  }, [selectedToolKey, tools]);

  useEffect(
    () => () => {
      if (locateTimerRef.current !== null) {
        globalThis.clearTimeout(locateTimerRef.current);
      }
    },
    [],
  );
  const busy = status === "busy";
  const working = connected && busy && liveTail;
  refs.workingRef.current = working;
  const isLive = status === "starting" || status === "running" || status === "busy";
  const desktopForkPoints = desktopNavigation
    ? completedTurnForkPointMap(allItems, status === "busy" || status === "starting")
    : undefined;
  const lastIdx = items.length - 1;
  const lastItem = lastIdx >= 0 ? items[lastIdx] : undefined;
  const lastSig = itemProgressSignature(lastItem, items.length);
  const waitingOnHuman = hasUnresolvedPermission(items);
  const quietMin = useQuietMinutes(sessionId, lastSig, working, waitingOnHuman);
  const lastIsStreamingAssistant = isCurrentTurnStreamingItem(working, lastItem, timeline);
  const streamingRowKey = lastIsStreamingAssistant ? (lastItem?.key ?? null) : null;
  const compacting = working && isCompactingTail(timeline);
  const showLiveCompactionRequest = working && isCompactionRequestTail(timeline);
  const compactedAtTail = isCompactionCompletionTail(timeline);
  const showTrailingDots = working && !lastIsStreamingAssistant && !compacting && !compactedAtTail;
  const { pendingMessages, optimisticMsgs, optimisticCmids } = useOptimisticTranscriptMessages(
    sessionId,
    timeline,
    presentedTimeline,
    visibleItemKeys,
    liveTail,
  );
  const { windowLive, mountedItems, recycledHeight } = useLiveTranscriptWindow(
    sessionId,
    items,
    selectedToolKey,
    locatedToolKey,
    refs,
  );
  return {
    presentedTimeline,
    allItems,
    background,
    taskStops,
    crash,
    crashDetail,
    items,
    clearPhase,
    runs,
    tools,
    selectedToolKey,
    setSelectedToolKey,
    locatedToolKey,
    setLocatedToolKey,
    locateTimerRef,
    openTool,
    closeTool,
    working,
    isLive,
    desktopForkPoints,
    lastSig,
    waitingOnHuman,
    quietMin,
    streamingRowKey,
    compacting,
    showLiveCompactionRequest,
    showTrailingDots,
    pendingMessages,
    optimisticMsgs,
    optimisticCmids,
    windowLive,
    mountedItems,
    recycledHeight,
  };
}
