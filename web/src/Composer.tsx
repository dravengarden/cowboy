import { Box, useMediaQuery, useTheme } from "@mui/material";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApprovalDockOwns } from "./approvalDockStore";
import { useCallsDockLegacy } from "./backgroundTasks";
import { useCallApproval } from "./callApproval";
import { ComposerDesktopWorkbench } from "./composer/ComposerDesktopWorkbench";
import { ComposerMobileCard } from "./composer/ComposerMobileCard";
import { ComposerOverlays } from "./composer/ComposerOverlays";
import {
  AutoScrollAndStop,
  CompactIcon,
  SessionControls,
  StopConfirmDialog,
} from "./composer/ComposerSessionControls";
import { buildComposerWorkspaceSx, ComposerLeadingSlots } from "./composer/ComposerWorkspaceStack";
import { useComposerFileDrop } from "./composer/composerFileDrop";
import type { ComposerWorkspaceProps } from "./composer/contracts";
import {
  clearMobileKeyboardDismissed,
  dismissMobileSoftwareKeyboard,
  noteMobileKeyboardDismissed,
  releaseMobileComposerFocus,
  shouldPresentMobileKeyboardSurface,
} from "./composer/mobileComposerFocus";
import type {
  ComposerEditorHandle,
  ComposerEditorSelection,
} from "./composer/PlatformComposerEditor";
import { useComposerDraftController } from "./composer/useComposerDraftController";
import {
  useComposerContextActions,
  useComposerKeyboardAndDeliveryActions,
  useComposerResizeAndMobileLayout,
} from "./composer/useComposerSessionActions";
import { useInlineImageSelection } from "./composerImageSelection";
import { composerSessionSlice, sameComposerSessionSlice } from "./composerSessionSlice";
import { useComposerSurfaces } from "./composerSurfaces";
import { useTouchComposer } from "./ComposerTextarea";
import { composerTimelineSlice, sameComposerTimelineSlice } from "./composerTimelineSlice";
import { useComposerToolbar } from "./composerToolbarConfig";
import type { DeliveryTarget } from "./currentTurnDelivery";
import { prefetchDeliveryOptions } from "./deliveryPolicy";
import { deliverySourceMatches, guardDeliveryChoice } from "./deliverySource";
import { flushSync } from "react-dom";
import type { Attachment } from "./attachments";
import { useKeyboardOpen } from "./keyboardInset";
import { useNavbarAtBottom } from "./navbarSettings";
import { useNetworkActionState } from "./NetworkActionFeedback";
import { usePromptSuggestion } from "./promptSuggestions";
import { useReadingSettings } from "./readingSettings";
import { isCurrentContextReady, pendingAgentSwitch } from "./sessionContext";
import { useAnnouncedSessionContext } from "./SessionContextCue";
import { useHandedOff } from "./sessionHistory";
import { COMPOSER_FOCUS_EVENT, sessionSettingsEventMatches } from "./sessionSettingsOpen";
import { type QueuedMessage, useConnected, useStoreSelector } from "./store";
import { useReliableTouchTap, useRetargetedTouchClickGuard } from "./useReliableTouchTap";

export { SessionProviderSection } from "./ComposerSheet";
export { PendingPanel } from "./PendingPanel";
export { AutoScrollAndStop, CompactIcon, SessionControls, StopConfirmDialog };

const EMPTY_QUEUED_MESSAGES: QueuedMessage[] = [];

export function ComposerWorkspace({
  sessionId,
  status,
  variant = "overlay",
  surface = "mobile",
  autoFocus = false,
  onSubmitted,
}: ComposerWorkspaceProps): React.JSX.Element {
  /// "overlay" (default): the composer floats over the transcript at the bottom
  /// (single-column / mobile). "column": the desktop two-column layout — the
  /// composer is a full-height left column (queued + drafts scroll at the top,
  /// the editor card fills the rest), so it does NOT float and the
  /// compact↔expand toggle + drag-resize handle are dropped (the column height
  /// IS the editor size). See desktopLayout.ts.
  // `variant` is intentionally constrained by the product shell wrappers:
  // Mobile always requests overlay; only Desktop can request a column.
  // Two-column (desktop split) mode — gates every overlay-specific affordance
  // (floating-stack reservation lives in App, expand toggle, resize
  // handle) off and turns the root into a fill-height flex column instead.
  const column = variant === "column";
  const desktop = surface === "desktop";
  // Rollback switch for the Calls panel (docs/background-tasks.md §6.3).
  const callsDockLegacy = useCallsDockLegacy();
  const touchInput = useTouchComposer();
  const keyboardOpen = useKeyboardOpen();
  const [mobileInputResetBlocked, setMobileInputResetBlocked] = useState(false);
  const [mobileKeyboardDismissed, setMobileKeyboardDismissed] = useState(false);
  const mobileKeyboardPresentationOpen = shouldPresentMobileKeyboardSurface(
    keyboardOpen,
    mobileInputResetBlocked,
    mobileKeyboardDismissed,
  );
  const preparing = status === "starting";
  // The context cue strip hides while the mobile keyboard owns the screen, so
  // the placeholder repeats that the next message starts a new agent.
  const sessionContext = useAnnouncedSessionContext(sessionId);
  const nextAgentContext = pendingAgentSwitch(sessionContext),
    currentContextReady = isCurrentContextReady(sessionContext);
  const messagePlaceholder = nextAgentContext ? "Message the new agent…" : "Message the agent…";
  const queue = useStoreSelector(
    (snapshot) => snapshot.queues.get(sessionId) ?? EMPTY_QUEUED_MESSAGES,
  );
  const editorRef = useRef<ComposerEditorHandle>(null);
  useEffect(() => {
    const focus = (event: Event): void => {
      if (!sessionSettingsEventMatches(event, sessionId)) return;
      // Let the closing settings surface release focus first.
      globalThis.setTimeout(() => editorRef.current?.focusEnd(), 0);
    };
    document.addEventListener(COMPOSER_FOCUS_EVENT, focus);
    return () => document.removeEventListener(COMPOSER_FOCUS_EVENT, focus);
  }, [sessionId]);
  const {
    text,
    setText,
    attachments,
    setAttachments,
    initialText: initialDraftText,
    sendable,
    addFiles,
    pasteClipboardImages,
    removeAttachment,
    submit,
    submitTracked,
    currentTurnTracked,
    wrapUpTracked,
    jumpToFrontTracked: jumpCurrentPromptToFrontTracked,
    saveAsDraftTracked,
    scheduleNew,
  } = useComposerDraftController(sessionId, editorRef, {
    // Desktop CodeMirror owns its document. Keeping its hot path in refs avoids
    // rerendering the entire Prompt pane for every IME composition update;
    // touch-native editors still require the live React value.
    mirrorTextInReact: surface !== "desktop",
  });
  const fileDrop = useComposerFileDrop(!touchInput, (files): void =>
    addFiles(files, { preserveFocus: true }),
  );
  const surfaces = useComposerSurfaces();
  const deliveryAnchor = surfaces.modal.kind === "delivery" ? surfaces.modal.anchor : null;
  const deliverySource = useRef<{
    session: string;
    text: string;
    attachments: Attachment[];
    selection: ComposerEditorSelection | undefined;
  } | null>(null);
  const openDeliveryPicker = useCallback((): boolean => {
    if (!sendable) return false;
    const anchor = queueBtnRef.current ?? document.activeElement;
    if (!(anchor instanceof HTMLElement)) return false;
    deliverySource.current = {
      session: sessionId,
      text: editorRef.current?.getValue() ?? text,
      attachments,
      selection: editorRef.current?.getSelection(),
    };
    surfaces.open({ kind: "delivery", anchor });
    if (!desktop) dismissMobileSoftwareKeyboard();
    return true;
  }, [attachments, desktop, sendable, sessionId, surfaces.open, text]);
  const closeDeliveryPicker = (): void => {
    const source = deliverySource.current;
    flushSync(() => {
      surfaces.close("delivery");
    });
    if (source?.session !== sessionId) return;
    resumeMobileKeyboardSurface();
    if (source.selection) editorRef.current?.focusSelection(source.selection);
    else editorRef.current?.focus();
  };
  const deliverySourceCurrent = (): boolean =>
    deliverySourceMatches(deliverySource.current, {
      session: sessionId,
      attachments,
      text: editorRef.current?.getValue() ?? text,
    });
  const deliveryChoice = <A extends unknown[]>(run: (...args: A) => void) =>
    guardDeliveryChoice(
      {
        isCurrent: deliverySourceCurrent,
        closeStale: closeDeliveryPicker,
        dismiss: () => surfaces.close("delivery"),
      },
      run,
    );
  useEffect(() => {
    surfaces.close("delivery");
    deliverySource.current = null;
  }, [sessionId]);
  // Sending during startup is QUEUEING, not an error: the session is not
  // dispatchable while it boots, so store.submitPrompt routes the prompt to the
  // daemon queue and the daemon's own status-change drain fires it the instant
  // the agent reports Running. Blocking it here made the "you can start typing
  // while this session prepares…" placeholder a lie — ⌘↵ silently did nothing.
  const submitAndNotify = useCallback((): boolean => {
    if (status === "busy" || queue.length > 0) return openDeliveryPicker();
    const submitted = submit();
    if (submitted) {
      if (!desktop) dismissMobileSoftwareKeyboard();
      onSubmitted?.();
    }
    return submitted;
  }, [desktop, onSubmitted, openDeliveryPicker, queue.length, status, submit]);
  const submitFeedback = useNetworkActionState();
  // Mobile-only fullscreen compose: the ↗ opens a near-full-screen sheet (the
  // first-class long-form / future-markdown editor). Desktop keeps the Zed-style
  // inline expand instead (composeFs is never set true there).
  const composeFs = surfaces.fullscreen;
  const dismissAfterMobileDelivery = useCallback((): void => {
    if (desktop) return;

    // Delivery ends this keyboard interaction even when WKWebView reports its
    // resized viewport for a few more frames. Keep the composer collapsed until
    // the user explicitly touches the editor again; a lagging keyboardOpen must
    // not resurrect the large focused surface after the prompt has been sent.
    noteMobileKeyboardDismissed();
    setMobileKeyboardDismissed(true);
    // A touch click may have moved activeElement from the editor to its toolbar
    // button by the time the authoritative acknowledgement arrives. Clear both
    // possible owners. Modal/Popover teardown can restore the old Composer focus
    // on the following paint, so repeat once after that restoration opportunity.
    dismissMobileSoftwareKeyboard();
    releaseMobileComposerFocus();
    globalThis.requestAnimationFrame(() => {
      dismissMobileSoftwareKeyboard();
      releaseMobileComposerFocus();
    });
  }, [desktop]);
  // Queue/Draft row taps are a fresh writing gesture. Delivery and hide-keyboard
  // latch the compact surface so a lagging visualViewport cannot resurrect the
  // empty primary card; that latch must not also freeze the pending editor in
  // its compact "N Drafts Editing" card after iOS has already raised the keyboard.
  const resumeMobileKeyboardSurface = useCallback((): void => {
    clearMobileKeyboardDismissed();
    setMobileKeyboardDismissed(false);
  }, []);
  const submitWithFeedback = useCallback(
    (onSucceeded?: () => void): void => {
      void (async () => {
        let submitted = false;
        const succeeded = await submitFeedback.run(() => {
          const confirmation = submitTracked();
          if (confirmation === null) return Promise.resolve();
          submitted = true;
          return confirmation;
        });
        if (submitted && succeeded) {
          dismissAfterMobileDelivery();
          // Explore/Page conditionally mounts this Composer. Keep it mounted
          // through the authoritative acknowledgement so the first tap does not
          // combine delivery with a Page Dock layout teardown.
          onSubmitted?.();
          onSucceeded?.();
        }
      })();
    },
    [dismissAfterMobileDelivery, onSubmitted, submitFeedback, submitTracked],
  );
  const mobileActionClickGuard = useRetargetedTouchClickGuard<HTMLDivElement>();
  const sendTap = useReliableTouchTap<HTMLButtonElement>(
    () => requestDelivery(),
    mobileActionClickGuard.arm,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const draftList = useStoreSelector(
    (snapshot) => snapshot.drafts.get(sessionId) ?? EMPTY_QUEUED_MESSAGES,
  );
  const sessionState = useStoreSelector(
    (snapshot) => composerSessionSlice(snapshot.sessions, sessionId),
    sameComposerSessionSlice,
  );
  const supportsCurrentTurn = useStoreSelector(
    (snapshot) =>
      snapshot.sessions.find((session) => session.id === sessionId)?.supports_current_turn === true,
  );
  const runTrackedDelivery = (start: () => Promise<void> | null): void => {
    let submitted = false;
    void submitFeedback
      .run(() => {
        const confirmation = start();
        if (confirmation === null) return Promise.resolve();
        submitted = true;
        return confirmation;
      })
      .then((succeeded) => {
        if (submitted && succeeded) {
          dismissAfterMobileDelivery();
          surfaces.setFullscreen(false);
          onSubmitted?.();
        }
      });
  };
  const addToCurrentTurn = (target?: DeliveryTarget, nextCheckpoint = false): void =>
    runTrackedDelivery(() => currentTurnTracked(target, nextCheckpoint));
  const addWrapUpPrompt = (target?: DeliveryTarget): void =>
    runTrackedDelivery(() => wrapUpTracked(target));
  const timelineState = useStoreSelector(
    (snapshot) => composerTimelineSlice(snapshot.timelines.get(sessionId)),
    sameComposerTimelineSlice,
  );
  // `queues`/`drafts` already merge the server rows with this device's optimistic
  // (sending/failed) rows via the queue sync client (commitQueue) — server rows
  // first, optimistic rebased after, reconciled out the instant their cmid lands.
  // The agent's current plan, pinned above the queue as a collapsible dock so
  // task progress stays in view without scrolling the transcript. null = no plan.
  const plan = timelineState.plan;
  // The latest unresolved tool-permission request (cheap single pass). When set,
  // the sticky PermissionOverlay takes the floating slot INSTEAD of the
  // turn-status pill — the two share the slot + material but never show at once.
  const pendingPermission = timelineState.pendingPermission;
  // Agent calls the session's policy refused, waiting for this person's
  // answer. It ranks below a tool permission and above the turn status.
  const callApproval = useCallApproval(sessionId);
  // Desktop answers both in the Conversation pane's dock; this stack keeps
  // them only where no dock is on screen (Mobile, a folded Conversation).
  const approvalDocked = useApprovalDockOwns(sessionId);
  // Manual dismiss: keyed on the plan's step list so it stays gone as the agent
  // updates statuses, but a genuinely new plan (different steps) reappears.
  const [dismissedPlanKey, setDismissedPlanKey] = useState<string | null>(null);
  const planKey = plan?.key ?? null;
  const dismissPlan = useCallback((): void => {
    if (planKey !== null) setDismissedPlanKey(planKey);
  }, [planKey]);
  // Show the plan unless (a) the user dismissed this exact plan, or (b) it's
  // fully complete AND the user has already moved on to a new turn — ACP never
  // signals "plan done", so a finished plan would otherwise linger forever.
  const showPlan =
    plan !== null &&
    plan.key !== dismissedPlanKey &&
    !(plan.supersededByUserTurn && plan.entries.every((e) => e.status === "completed"));
  // The active session's metadata, surfaced read-only inside the options
  // sheet (mobile's "session settings" popup). Desktop shows the same facts
  // in the always-visible sidebar, so the sheet — and this lookup — only
  // matters on the compact tier.
  const theme = useTheme();
  // Touch tier collapses the agent config into a single Tune button — tapping
  // it opens a BottomSheet with the session info + every config option in one
  // place. Inspired by ChatGPT / DeepSeek / Gemini: chips wrap awkwardly on
  // iPad portrait (820px) and are completely unreadable on a 390px iPhone, so
  // the sheet pattern wins on every sub-desktop viewport. Desktop keeps the
  // inline chip row — there's room.
  const compact = useMediaQuery(theme.breakpoints.down("lg"));
  const mobileToolbarIds = useComposerToolbar();
  const mobileToolbarSettingsOpen = surfaces.modal.kind === "toolbarSettings";
  // A Queue/Draft edit is itself a complete composer. Mobile must expose one
  // writing focus at a time: leaving the new-message composer underneath the
  // active row editor creates two large, nearly identical cards above the
  // keyboard and makes the lower one look actionable even though focus belongs
  // to the row. Keep each panel's local edit ownership, but project it here so
  // the ordinary composer can yield its visual slot until editing completes.
  const [mobileQueuedEditing, setMobileQueuedEditing] = useState(false);
  const [mobileDraftEditing, setMobileDraftEditing] = useState(false);
  const mobilePendingEditing = mobileQueuedEditing || mobileDraftEditing;
  const handedOff = useHandedOff(sessionId);
  const onMobileQueuedEditingChange = useCallback((editing: boolean): void => {
    setMobileQueuedEditing(editing);
  }, []);
  const onMobileDraftEditingChange = useCallback((editing: boolean): void => {
    setMobileDraftEditing(editing);
  }, []);
  const { imgSel, setImgSel, closeImgSel, imagePreviewTap, imageDeleteTap } =
    useInlineImageSelection({
      attachments,
      setAttachments,
      editorRef,
      setMobileKeyboardDismissed,
    });
  // The expand tap transfers focus synchronously below. Never refocus from an
  // effect: a later programmatic focus replaces iOS's user-armed text
  // interaction and suppresses long-press Paste/Select.
  // Stopping a running turn is confirmed through a modal (Enter confirms, Esc
  // dismisses) — clicking Stop or pressing Esc in the editor opens it, rather
  // than cancelling on a single stray click/keypress.
  const cancelOpen = surfaces.modal.kind === "stop";
  // Long-press and ordinary busy Send share the same picker.
  // Send owns the picker anchor for pointer and keyboard activation alike.
  const queueBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobileActionsRef = useRef<HTMLDivElement | null>(null);
  // "Move draft to another session" (the parked-in-the-wrong-session fix). Owned
  // HERE, not in the drafts panel, so the undo snackbar survives the panel
  // unmounting when the LAST draft leaves this session. `moveSrcId` = the draft
  // whose destination picker is open; `moveUndo` backs the post-move snackbar so
  // a mis-tapped destination is one tap to reverse.
  const moveSrcId = surfaces.modal.kind === "move" ? surfaces.modal.sourceId : null;
  const otherSessions = sessionState.destinations;
  // When the navbar sits at the bottom it owns the home-indicator safe area and
  // renders BELOW the composer, so the composer must drop its own bottom inset
  // (otherwise a double gap opens above the bar).
  const navbarAtBottom = useNavbarAtBottom();
  // The composer's horizontal gutter follows the reading `padding` so it lines
  // up with the transcript content above it (which uses the same value). Floored
  // at the safe-area inset so a small padding can't tuck the action-row buttons
  // under the landscape notch / rounded corner.
  const { padding } = useReadingSettings();

  const busy = status === "busy";
  // The agent's predicted next prompt. Offered only while nothing runs and the
  // composer is empty; taking it fills the composer and never sends.
  const predictedPrompt = usePromptSuggestion(sessionId);
  const offeredPrompt =
    predictedPrompt !== null && !busy && !preparing && attachments.length === 0
      ? predictedPrompt
      : null;
  const mobilePromptSuggestion = !desktop && !composeFs && text === "" ? offeredPrompt : null;
  function requestDelivery(onSucceeded?: () => void): void {
    if (status === "busy" || queue.length > 0) openDeliveryPicker();
    else submitWithFeedback(onSucceeded);
  }
  const starting = status === "starting";
  // Without a live server a send is queued until Cowboy is reachable, so the
  // button names that outcome instead of promising an immediate send.
  const serverConnected = useConnected();
  const currentTurnAvailable = serverConnected && status === "busy" && supportsCurrentTurn;
  const wrapUpAvailable =
    serverConnected &&
    status === "busy" &&
    !supportsCurrentTurn &&
    sessionState.wrapUpSteering &&
    !sessionState.paused &&
    currentContextReady;
  useEffect(() => {
    if (currentTurnAvailable || wrapUpAvailable) prefetchDeliveryOptions(sessionId);
  }, [currentTurnAvailable, wrapUpAvailable, sessionId]);
  // A compaction is running right now: the turn is busy AND the live tail is
  // Claude Code's "Compacting..." notice (covers both a hand-fired /compact and
  // the agent's own auto-compaction). Drives the Compact button's disabled +
  // spinner state so a second /compact can't be fired mid-run.
  const compacting = busy && timelineState.compactingTail;
  // Pause controls automatic drain independently of this message's delivery.
  const paused = sessionState.paused;
  // Interrupted is a dead/resumable state too (a turn cut off by a daemon
  // restart) — the composer treats it like exited/crashed: "send to resume".
  const dead = status === "exited" || status === "crashed" || status === "interrupted";
  // Session startup is a SESSION-level state, so it is presented on session-level
  // surfaces (the navbar StatusDot, the composer's top-edge progress line, the
  // transcript empty state) — NOT by restructuring this toolbar. Every action
  // keeps its slot while the agent boots and only loses `enabled`, so the row
  // never reflows on the ready edge and the affordances stay discoverable.
  // Blocked here are exactly the actions that need a prepared workspace;
  // attaching, clearing the editor, saving a draft and sending (→ queue) are
  // local/daemon work and stay usable — the placeholder promises the user can
  // start writing. A stopped session is NOT blocked: Compact goes down the
  // prompt path, which wakes it, and Clear resets a hibernated session without
  // starting a worker, so neither needs a throwaway message first.
  const agentActionsDisabled = preparing;
  // Delivery choices require an active turn or a held queue. Startup queues
  // normally until the agent reports Running.
  const forceable = !preparing && (busy || starting || paused);
  // "Working" is EXACTLY the ACP turn being in flight (`busy` = a session/prompt
  // request that hasn't returned a stop_reason) — the same predicate Zed uses
  // (`ThreadStatus::Generating == running_turn.is_some()`). We deliberately do NOT
  // re-derive it from tool-call status in the transcript: claude-agent-acp emits no
  // `in_progress`, and its terminal `completed`/`failed` updates are unreliable
  // (measured: dangling tool calls survive 1–27 later turns — mostly lost
  // terminals, not live work), so a tool-in-flight heuristic showed false "working"
  // on long-finished sessions. A tool only ever runs while the prompt is in flight,
  // so `busy` already covers it; nothing reliable exists to add between turns.
  const turnWorking = busy;
  // A dead session is still sendable: sending resumes it (the daemon revives
  // the agent via session/load — see supervisor.rs). Matches Zed, where a
  // thread is never permanently unusable just because its agent process ended.
  // An attachment-only prompt (e.g. just a pasted screenshot) is also sendable.
  // Slash skills + `@` file references are handled inside the editor now, via
  // CodeMirror autocomplete (see ComposerEditor + composerCompletions): no more
  // Popper pickers or caret/regex bookkeeping here. The editor reads the
  // agent-advertised `/` commands through a thunk; `@` files come from the
  // daemon's `/api/sessions/{id}/files` search.
  const availableCommands = timelineState.availableCommands;

  // Session-lifecycle one-tap actions (Compact / Clear). Resolved per agent from
  // the agent's advertised command list + a provider default (see
  // agentCommands.ts); `null` when this agent offers no equivalent, so the button
  // hides rather than sending a command the agent can't parse. A tap opens a
  // confirm dialog first (Clear drops history — not undoable); confirming sends
  // the slash-command down the SAME prompt path as a typed message, so it queues
  // if the agent is mid-turn, exactly like sending "/compact" by hand.
  const {
    provider,
    providerVersion,
    providerDigest,
    compactAction,
    clearAction,
    cmdConfirm,
    compactContext,
    confirmSessionAction,
  } = useComposerContextActions({
    sessionId,
    status,
    touchInput,
    availableCommands,
    sessionState,
    timelineState,
    surfaces,
    setMobileInputResetBlocked,
    setImgSel,
  });

  const {
    vim,
    expanded,
    inlineExpanded,
    composerHeight,
    editorAreaRef,
    onResizeStart,
    mobileActionEdges,
  } = useComposerResizeAndMobileLayout({
    desktop,
    touchInput,
    mobileActionsRef,
  });

  const {
    holding,
    compactTrayAttachments,
    fullscreenTrayAttachments,
    clearLongPress,
    onForcePointerDown,
    onForcePointerMove,
    onQueueClick,
    jumpToFront,
    saveDraft,
    scheduleTarget,
    setScheduleTarget,
    commitSchedule,
  } = useComposerKeyboardAndDeliveryActions({
    sessionId,
    touchInput,
    keyboardOpen,
    sendable,
    forceable,
    text,
    attachments,
    queue,
    editorRef,
    surfaces,
    setMobileKeyboardDismissed,
    openDeliveryPicker,
    requestDelivery,
    dismissAfterMobileDelivery,
    jumpCurrentPromptToFrontTracked,
    saveAsDraftTracked,
    scheduleNew,
  });
  return (
    <Box
      data-mobile-composer-workspace={!desktop ? "true" : undefined}
      onPointerDownCapture={(event): void => {
        if (!touchInput || !mobileInputResetBlocked) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (
          target?.closest(
            "[data-mobile-editor-area], [data-pending-edit-target], [data-mobile-pending-editor]",
          )
        )
          setMobileInputResetBlocked(false);
      }}
      sx={buildComposerWorkspaceSx({ desktop, column, navbarAtBottom, padding })}
    >
      <ComposerLeadingSlots
        sessionId={sessionId}
        desktop={desktop}
        column={column}
        status={status}
        paused={paused}
        turnWorking={turnWorking}
        callsDockLegacy={callsDockLegacy}
        provider={provider}
        providerVersion={providerVersion}
        providerDigest={providerDigest}
        pendingPermission={pendingPermission}
        pendingPermissionCount={timelineState.pendingPermissionCount}
        callApproval={callApproval}
        approvalDocked={approvalDocked}
        showPlan={showPlan}
        plan={plan}
        dismissPlan={dismissPlan}
        scheduleTarget={scheduleTarget}
        setScheduleTarget={setScheduleTarget}
        commitSchedule={commitSchedule}
        queue={queue}
        draftList={draftList}
        mobileKeyboardPresentationOpen={mobileKeyboardPresentationOpen}
        nextAgentContext={nextAgentContext}
        availableCommands={availableCommands}
        onMobileQueuedEditingChange={onMobileQueuedEditingChange}
        onMobileDraftEditingChange={onMobileDraftEditingChange}
        resumeMobileKeyboardSurface={resumeMobileKeyboardSurface}
        otherSessions={otherSessions}
        surfaces={surfaces}
        editorRef={editorRef}
      />
      <ComposerDesktopWorkbench
        sessionId={sessionId}
        desktop={desktop}
        column={column}
        status={status}
        paused={paused}
        busy={busy}
        starting={starting}
        preparing={preparing}
        dead={dead}
        serverConnected={serverConnected}
        currentTurnAvailable={currentTurnAvailable}
        wrapUpAvailable={wrapUpAvailable}
        currentContextReady={currentContextReady}
        supportsCurrentTurn={supportsCurrentTurn}
        queue={queue}
        draftList={draftList}
        nextAgentContext={nextAgentContext}
        availableCommands={availableCommands}
        handedOff={handedOff}
        showPlan={showPlan}
        plan={plan}
        dismissPlan={dismissPlan}
        deliveryAnchor={deliveryAnchor}
        scheduleTarget={scheduleTarget}
        setScheduleTarget={setScheduleTarget}
        editorRef={editorRef}
        editorAreaRef={editorAreaRef}
        queueBtnRef={queueBtnRef}
        fileInputRef={fileInputRef}
        otherSessions={otherSessions}
        surfaces={surfaces}
        sendable={sendable}
        forceable={forceable}
        submitFeedback={submitFeedback}
        attachments={attachments}
        compactTrayAttachments={compactTrayAttachments}
        removeAttachment={removeAttachment}
        saveDraft={saveDraft}
        jumpToFront={jumpToFront}
        openDeliveryPicker={openDeliveryPicker}
        requestDelivery={requestDelivery}
        text={text}
        setText={setText}
        initialDraftText={initialDraftText}
        autoFocus={autoFocus}
        vim={vim}
        addFiles={addFiles}
        fileDrop={fileDrop}
        offeredPrompt={offeredPrompt}
        messagePlaceholder={messagePlaceholder}
      />
      <ComposerMobileCard
        sessionId={sessionId}
        desktop={desktop}
        column={column}
        compact={compact}
        touchInput={touchInput}
        keyboardOpen={keyboardOpen}
        callsDockLegacy={callsDockLegacy}
        mobileKeyboardDismissed={mobileKeyboardDismissed}
        mobileKeyboardPresentationOpen={mobileKeyboardPresentationOpen}
        setMobileKeyboardDismissed={setMobileKeyboardDismissed}
        mobilePendingEditing={mobilePendingEditing}
        handedOff={handedOff}
        composeFs={composeFs}
        inlineExpanded={inlineExpanded}
        expanded={expanded}
        composerHeight={composerHeight}
        vim={vim}
        preparing={preparing}
        busy={busy}
        starting={starting}
        dead={dead}
        compacting={compacting}
        agentActionsDisabled={agentActionsDisabled}
        sendable={sendable}
        holding={holding}
        text={text}
        setText={setText}
        initialDraftText={initialDraftText}
        autoFocus={autoFocus}
        messagePlaceholder={messagePlaceholder}
        mobilePromptSuggestion={mobilePromptSuggestion}
        availableCommands={availableCommands}
        queue={queue}
        compactTrayAttachments={compactTrayAttachments}
        removeAttachment={removeAttachment}
        addFiles={addFiles}
        pasteClipboardImages={pasteClipboardImages}
        fileDrop={fileDrop}
        fileInputRef={fileInputRef}
        editorRef={editorRef}
        editorAreaRef={editorAreaRef}
        queueBtnRef={queueBtnRef}
        mobileActionsRef={mobileActionsRef}
        mobileActionEdges={mobileActionEdges}
        mobileToolbarIds={mobileToolbarIds}
        mobileToolbarSettingsOpen={mobileToolbarSettingsOpen}
        mobileActionClickGuard={mobileActionClickGuard}
        sendTap={sendTap}
        submitFeedback={submitFeedback}
        surfaces={surfaces}
        deliveryAnchor={deliveryAnchor}
        compactAction={compactAction}
        clearAction={clearAction}
        compactContext={compactContext}
        contextRecordedAtMs={sessionState.contextRecordedAtMs}
        submitAndNotify={submitAndNotify}
        saveDraft={saveDraft}
        openDeliveryPicker={openDeliveryPicker}
        resumeMobileKeyboardSurface={resumeMobileKeyboardSurface}
        onResizeStart={onResizeStart}
        onQueueClick={onQueueClick}
        onForcePointerDown={onForcePointerDown}
        onForcePointerMove={onForcePointerMove}
        clearLongPress={clearLongPress}
        setScheduleTarget={setScheduleTarget}
      />
      <ComposerOverlays
        sessionId={sessionId}
        touchInput={touchInput}
        busy={busy}
        starting={starting}
        paused={paused}
        sendable={sendable}
        currentTurnAvailable={currentTurnAvailable}
        wrapUpAvailable={wrapUpAvailable}
        currentContextReady={currentContextReady}
        supportsCurrentTurn={supportsCurrentTurn}
        queue={queue}
        nextAgentContext={nextAgentContext}
        availableCommands={availableCommands}
        provider={provider}
        providerVersion={providerVersion}
        providerDigest={providerDigest}
        text={text}
        setText={setText}
        initialDraftText={initialDraftText}
        messagePlaceholder={messagePlaceholder}
        fullscreenTrayAttachments={fullscreenTrayAttachments}
        removeAttachment={removeAttachment}
        addFiles={addFiles}
        pasteClipboardImages={pasteClipboardImages}
        editorRef={editorRef}
        queueBtnRef={queueBtnRef}
        fileInputRef={fileInputRef}
        surfaces={surfaces}
        deliveryAnchor={deliveryAnchor}
        closeDeliveryPicker={closeDeliveryPicker}
        deliveryChoice={deliveryChoice}
        deliverySourceCurrent={deliverySourceCurrent}
        submitWithFeedback={submitWithFeedback}
        submitFeedback={submitFeedback}
        submitTracked={submitTracked}
        dismissAfterMobileDelivery={dismissAfterMobileDelivery}
        onSubmitted={onSubmitted}
        jumpToFront={jumpToFront}
        addToCurrentTurn={addToCurrentTurn}
        addWrapUpPrompt={addWrapUpPrompt}
        requestDelivery={requestDelivery}
        saveDraft={saveDraft}
        setScheduleTarget={setScheduleTarget}
        imgSel={imgSel}
        closeImgSel={closeImgSel}
        imagePreviewTap={imagePreviewTap}
        imageDeleteTap={imageDeleteTap}
        cmdConfirm={cmdConfirm}
        confirmSessionAction={confirmSessionAction}
        composeFs={composeFs}
        cancelOpen={cancelOpen}
        moveSrcId={moveSrcId}
      />
    </Box>
  );
}
