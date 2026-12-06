import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  STAGE_LEADER_EVENT,
  imeOwnsKey,
  isBrowserChord,
  isEditableTarget,
  isKeyOwnedElsewhere,
  jumplistDirection,
  physicalKey,
  type StageLeaderChord,
} from "./desktopKeyOwnership";
import { Box } from "@mui/material";
import {
  AddOutlined,
  CloseOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  OpenInNewOutlined,
  SwapHorizOutlined,
} from "@mui/icons-material";
import { ProviderMark, type ConversationEmptyKind } from "@cowboy/web/components";
import {
  Action,
  CacheImpactConfirm,
  ChromeAction,
  CloseAction,
  ModalLayer,
  needsCacheConfirm,
  Notice,
  PaneHeader,
  PaneSplitter,
  Stack,
  StatusBadge,
  StatusGlyph,
  SurfaceHost,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  useUiTokens,
  type DocAnnotation,
  type TabStripItem,
  uiSize,
  UI_TYPE,
  UI_WEIGHT,
} from "@cowboy/web/ui";
import {
  isWritableSurface,
  type DesktopSurfaceId,
  type PromptTarget,
  type WorkStageLayout,
} from "./cockpitFixtures";
import { DesktopSurfaceContent } from "./DesktopSurfaceContent";
import type { InspectorPayload } from "./DesktopToolInspectorModal";
import { DND_T2_TAB } from "./DesktopWorkspaceSidebar";
import type { TranscriptProviderId } from "./transcriptRichFixtures";
import type { CockpitTranscriptCase } from "../../runtime/cockpitWireFixtures";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import { projectApprovals } from "./desktopCockpitData";
import {
  AGENT_SURFACES,
  APPROVAL_CHOICE_LABEL,
  AgentChildDetail,
  AgentsFlyout,
  INITIAL_AGENTS_UI,
  InterruptConfirm,
  cancelFacts,
  rerunStopFacts,
  agentLabelFor,
  applyAgentsUi,
  orderAgentChildren,
  projectAgentChildren,
  type AgentChild,
  type AgentsUiState,
} from "./DesktopAgentsGroup";
import {
  PaneHeaderActions,
  STRIP_ID_AGENTS,
  STRIP_ID_MAIN,
  WorkTabStrip,
  pinStripId,
  type PaneActionSpec,
} from "./DesktopWorkTabStrip";
import {
  APPROVAL_ANSWER_EVENT,
  ConversationApprovalDock,
  answerLetters,
  type AnswerKind,
  providerPermissionChoices,
  type ApprovalWaiting,
} from "./DesktopApprovalDockDraft";
import { DEMO_PROVIDERS, isDemoProvider } from "../../fixtures/providerFacts";
import { COCKPIT_IDS } from "../../runtime/cockpitWireFixtures";
import { DEMO_NOW } from "../../runtime/mockCowboyFixtures";
import { DesktopAttentionBanner } from "./DesktopAttentionBanner";
import {
  APPROVAL_GROUP_EVENT,
  ATTENTION_NAV_LETTERS,
  OTHER_SESSION_REQUESTS,
  getAttentionState,
  isSnoozed,
  jumpBack,
  jumpForward,
  pushJump,
  snooze,
  updateAttention,
  useAttentionState,
  type AttentionRequest,
  type JumpLocation,
} from "./desktopAttention";
import { getAttentionReturn } from "./attentionReturn";

export interface WorkPaneSlot {
  readonly id: "pane-1" | "pane-2" | "pane-3" | "pane-4";
  readonly slotNumber: 1 | 2 | 3 | 4;
  readonly surface: DesktopSurfaceId;
}

export function visiblePaneCountForLayout(layout: WorkStageLayout): 1 | 2 | 3 | 4 {
  if (layout === "1") return 1;
  if (layout === "1x2" || layout === "2x1") return 2;
  if (layout === "1+2") return 3;
  return 4;
}

export interface DesktopTilingWorkStageProps {
  layout: WorkStageLayout;
  panes: readonly WorkPaneSlot[];
  focusedPaneId: string;
  zoomedSlotId: WorkPaneSlot["id"] | null;
  colRatio: number;
  rowRatio: number;
  activeSplitter: string | null;
  onDeltaColRatio: (deltaRatio: number) => void;
  onDeltaRowRatio: (deltaRatio: number) => void;
  onResetColRatio: () => void;
  onResetRowRatio: () => void;
  promptTarget: PromptTarget;
  promptPinned: boolean;
  detachedIds: readonly PromptTarget[];
  t2Items: readonly TabStripItem[];
  transcriptCase: CockpitTranscriptCase;
  providerId: TranscriptProviderId;
  emptyKind: ConversationEmptyKind;
  annotations: readonly DocAnnotation[];
  sentLog: readonly { target: PromptTarget; text: string }[];
  runningByTarget?: Readonly<Record<PromptTarget, boolean>> | undefined;
  browserCaptured: boolean;
  zenMode: boolean;
  showApproval: boolean;
  approvalSeq: number;
  toast: string | null;
  undoHandler: (() => void) | null;
  onFocusPane: (paneId: WorkPaneSlot["id"]) => void;
  onSelectPaneSurface: (paneId: WorkPaneSlot["id"], surface: DesktopSurfaceId) => void;
  onCloseTab: (id: string) => void;
  onAddSurface?: (() => void) | undefined;
  onToggleZoomPane: (paneId: WorkPaneSlot["id"]) => void;
  onClosePane: (paneId: WorkPaneSlot["id"]) => void;
  onSwapWithMaster: (paneId: WorkPaneSlot["id"]) => void;
  onDropTabOnPane: (
    paneId: WorkPaneSlot["id"],
    tabId: DesktopSurfaceId,
    edge: "center" | "right" | "bottom",
  ) => void;
  onDetachSession: (id: PromptTarget) => void;
  onAddAnnotation: (ann: DocAnnotation) => void;
  onResolveAnnotation: (id: string) => void;
  onRemoveAnnotation: (id: string) => void;
  onToggleCapture: () => void;
  onToggleZen: () => void;
  onInspect?: ((payload: InspectorPayload) => void) | undefined;
  /** `key`: the selected message (reader), else the latest reply. */
  onOpenReplyDoc: (key?: string) => void;
  replyDocKey?: string | null | undefined;
  onOpenRunConfig: () => void;
  onStageCitation: (c: string) => void;
  onDismissApproval: (optionId: "allow_once" | "reject_once") => void;
  onDismissToast: () => void;
  onNotify: (msg: string) => void;
  /** Toast with `⌘Z` undo (Agents `X` clear, approvals); falls back to `onNotify`. */
  onNotifyWithUndo?: ((msg: string, undo?: () => void) => void) | undefined;
  /** Reports the oldest waiting approval so the hub can label `␣A` (L64). */
  onApprovalWaitingChange?: ((waiting: ApprovalWaiting | null) => void) | undefined;
  /** Opens another session as the root (attention banner `␣AG`, jumplist, L78). */
  onOpenSession?: ((sessionId: string) => void) | undefined;
  /** The open top-tab item, so the jumplist returns to a standalone Draft/Doc (L-09). */
  activeItemId?: string | undefined;
  /** Reopens a non-session top-tab item from the jumplist. */
  onOpenItem?: ((itemId: string) => void) | undefined;
}

/**
 * Native Tiling Work Stage (`1` / `1×2` / `2×1` / `1+2` / `2×2`):
 * - Retires the narrow bolted-on Split drawer; every pane `[1]..[4]` is an equal
 *   first-class `SurfaceHost` with slot badge, `FocusFrame`, `← TARGET` indicator,
 *   per-pane surface switching, `Detach` for Attached Forks/Workers, and `␣WZ` Zoom.
 */
export function DesktopTilingWorkStage({
  layout,
  panes,
  focusedPaneId,
  zoomedSlotId,
  colRatio,
  rowRatio,
  activeSplitter,
  onDeltaColRatio,
  onDeltaRowRatio,
  onResetColRatio,
  onResetRowRatio,
  promptTarget,
  promptPinned,
  detachedIds,
  t2Items,
  transcriptCase,
  providerId,
  emptyKind,
  annotations,
  sentLog,
  runningByTarget,
  browserCaptured,
  zenMode,
  showApproval,
  approvalSeq,
  toast,
  undoHandler,
  onFocusPane,
  onSelectPaneSurface,
  onCloseTab,
  onAddSurface,
  onToggleZoomPane,
  onClosePane,
  onSwapWithMaster,
  onDropTabOnPane,
  onDetachSession,
  onAddAnnotation,
  onResolveAnnotation,
  onRemoveAnnotation,
  onToggleCapture,
  onToggleZen,
  onInspect,
  onOpenReplyDoc,
  replyDocKey,
  onOpenRunConfig,
  onStageCitation,
  onDismissApproval,
  onDismissToast,
  onNotify,
  onNotifyWithUndo,
  onApprovalWaitingChange,
  onOpenSession,
  activeItemId,
  onOpenItem,
}: DesktopTilingWorkStageProps): React.JSX.Element {
  const tokens = useUiTokens();
  const { metas, snapshot, rootId, mock, selectedCallId, selectCall } = useDesktopCockpitData();
  const approvals = projectApprovals(snapshot, rootId);
  const mainProvider = snapshot.sessions.find((s) => s.id === rootId)?.provider ?? "";
  const mainProviderName = isDemoProvider(mainProvider)
    ? DEMO_PROVIDERS[mainProvider].manifest.display.name
    : mainProvider;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [dropState, setDropState] = useState<{
    paneId: string;
    edge: "center" | "right" | "bottom";
  } | null>(null);

  const activeCount = visiblePaneCountForLayout(layout);
  const visiblePanes = zoomedSlotId
    ? panes.filter((p) => p.id === zoomedSlotId)
    : panes.slice(0, activeCount);
  const isMultiPane = visiblePanes.length > 1;
  const colPct = Math.round(colRatio * 100);
  const rowPct = Math.round(rowRatio * 100);

  const handleColDeltaPx = (deltaPx: number) => {
    const w = stageRef.current?.clientWidth ?? 800;
    onDeltaColRatio(deltaPx / Math.max(240, w));
  };

  const handleRowDeltaPx = (deltaPx: number) => {
    const h = stageRef.current?.clientHeight ?? 600;
    onDeltaRowRatio(deltaPx / Math.max(240, h));
  };

  const notifyUndo = (msg: string, undo?: () => void) =>
    onNotifyWithUndo ? onNotifyWithUndo(msg, undo) : onNotify(msg);

  // ── Agents group (L53) ───────────────────────────────────────────────────
  const [agentsUi, setAgentsUi] = useState<AgentsUiState>(INITIAL_AGENTS_UI);
  const baseChildren = useMemo(
    () => projectAgentChildren(snapshot, rootId, metas, runningByTarget),
    [snapshot, rootId, metas, runningByTarget],
  );
  const children = applyAgentsUi(baseChildren, agentsUi);
  const ordered = orderAgentChildren(children);
  const pinnedChildren = agentsUi.pinned
    .map((id) => children.find((c) => c.id === id))
    .filter((c): c is AgentChild => Boolean(c));
  /** A child without its own surface (delegation, draft-local call) shown in a pane. */
  const [paneOverride, setPaneOverride] = useState<
    Partial<Record<WorkPaneSlot["id"], { childId: string; host: DesktopSurfaceId }>>
  >({});
  const [flyout, setFlyout] = useState<{ paneId: WorkPaneSlot["id"]; anchor: HTMLElement } | null>(
    null,
  );
  const [cursorId, setCursorId] = useState<string | null>(null);
  const [labelsArmed, setLabelsArmed] = useState(false);
  /** L65: an interrupting Agents action waiting for its confirm modal. */
  const [interrupt, setInterrupt] = useState<{ kind: "cancel" | "rerun"; childId: string } | null>(null);
  const lastUndoRef = useRef<(() => void) | null>(null);
  const agentsAnchors = useRef(new Map<string, HTMLElement>());
  const overflowAnchors = useRef(new Map<string, HTMLElement>());
  const overflowHidden = useRef(new Map<string, readonly string[]>());
  const [overflow, setOverflow] = useState<{
    paneId: WorkPaneSlot["id"];
    anchor: HTMLElement;
    cursor: number;
  } | null>(null);

  const agentPaneId: WorkPaneSlot["id"] | undefined = visiblePanes.some(
    (p) => p.id === focusedPaneId,
  )
    ? (focusedPaneId as WorkPaneSlot["id"])
    : visiblePanes[0]?.id;

  const viewedChildOf = (pane: WorkPaneSlot): AgentChild | null => {
    const ov = paneOverride[pane.id];
    if (ov && ov.host === pane.surface) {
      const c = children.find((x) => x.id === ov.childId);
      if (c) return c;
    }
    if (!AGENT_SURFACES.includes(pane.surface)) return null;
    if (pane.surface === "call-astra") {
      const callId = selectedCallId ?? snapshot.managedCalls?.[0]?.call_id;
      return children.find((c) => c.callId !== undefined && c.callId === callId) ?? null;
    }
    return children.find((c) => c.surface === pane.surface) ?? null;
  };
  const stripActiveIdOf = (pane: WorkPaneSlot, viewed: AgentChild | null): string =>
    viewed
      ? agentsUi.pinned.includes(viewed.id)
        ? pinStripId(viewed.id)
        : STRIP_ID_AGENTS
      : AGENT_SURFACES.includes(pane.surface)
        ? STRIP_ID_AGENTS
        : pane.surface;

  const clearOverride = (paneId: WorkPaneSlot["id"]) =>
    setPaneOverride((prev) => {
      if (!prev[paneId]) return prev;
      const next = { ...prev };
      delete next[paneId];
      return next;
    });

  const openChild = (paneId: WorkPaneSlot["id"], child: AgentChild) => {
    const pane = panes.find((p) => p.id === paneId);
    if (!pane) return;
    if (!child.surface) {
      setPaneOverride((prev) => ({ ...prev, [paneId]: { childId: child.id, host: pane.surface } }));
    } else {
      clearOverride(paneId);
      if (child.callId) selectCall(child.callId);
      onSelectPaneSurface(paneId, child.surface);
    }
    onFocusPane(paneId);
  };

  const selectStripTab = (paneId: WorkPaneSlot["id"], id: string) => {
    clearOverride(paneId);
    if (id.startsWith("pin:")) {
      const child = children.find((c) => c.id === id.slice(4));
      if (child) openChild(paneId, child);
      return;
    }
    onSelectPaneSurface(paneId, (id === STRIP_ID_MAIN ? "conv" : id) as DesktopSurfaceId);
  };

  const openFlyout = (paneId: WorkPaneSlot["id"], anchor: HTMLElement) => {
    const pane = panes.find((p) => p.id === paneId);
    const viewed = pane ? viewedChildOf(pane) : null;
    setCursorId(viewed?.id ?? ordered[0]?.id ?? null);
    setLabelsArmed(false);
    setOverflow(null);
    setFlyout({ paneId, anchor });
  };
  const closeFlyout = () => {
    setFlyout(null);
    setLabelsArmed(false);
  };

  const togglePin = (childId: string) =>
    setAgentsUi((prev) => ({
      ...prev,
      pinned: prev.pinned.includes(childId)
        ? prev.pinned.filter((id) => id !== childId)
        : [...prev.pinned, childId],
    }));

  const clearFinished = () => {
    const ids = children
      .filter((c) => c.state === "done" && !agentsUi.pinned.includes(c.id))
      .map((c) => c.id);
    if (ids.length === 0) {
      onNotify("Nothing finished to clear");
      return;
    }
    const before = agentsUi;
    setAgentsUi((prev) => ({ ...prev, cleared: [...prev.cleared, ...ids] }));
    for (const pane of visiblePanes) {
      const viewed = viewedChildOf(pane);
      if (viewed && ids.includes(viewed.id)) {
        clearOverride(pane.id);
        onSelectPaneSurface(pane.id, "conv");
      }
    }
    const undo = () => setAgentsUi(before);
    lastUndoRef.current = undo;
    notifyUndo(`Cleared ${String(ids.length)} finished agent${ids.length > 1 ? "s" : ""}`, undo);
  };

  const cancelChild = (childId: string) => {
    const child = children.find((c) => c.id === childId);
    setInterrupt(null);
    if (!child?.cancellable) return;
    setAgentsUi((prev) => ({ ...prev, cancelled: [...prev.cancelled, childId] }));
    onNotify(`Cancelled ${child.shortTitle}`);
  };

  const [cacheConfirmId, setCacheConfirmId] = useState<string | null>(null);
  const applyRerun = (childId: string, mode: "apply" | "fork") => {
    const child = children.find((c) => c.id === childId);
    setCacheConfirmId(null);
    if (!child?.rerun) return;
    // Panes showing the call keep showing it (now a running re-run without a surface).
    if (mode === "apply")
      for (const pane of visiblePanes)
        if (viewedChildOf(pane)?.id === childId)
          setPaneOverride((prev) => ({ ...prev, [pane.id]: { childId, host: pane.surface } }));
    setAgentsUi((prev) => ({ ...prev, reruns: { ...prev.reruns, [childId]: mode } }));
    onNotify(
      mode === "fork"
        ? `Re-running ${child.shortTitle} on ${child.rerun.target} in a fork · cache kept`
        : `Re-running ${child.shortTitle} on ${child.rerun.target}`,
    );
  };
  const requestRerun = (childId: string, stopConfirmed = false) => {
    const child = children.find((c) => c.id === childId);
    if (!child?.rerun) return;
    // A re-run that would stop the run in progress is confirmed first (L65).
    if (child.state === "running" && !stopConfirmed) {
      closeFlyout();
      setInterrupt({ kind: "rerun", childId });
      return;
    }
    if (needsCacheConfirm(child.rerun.changes, child.rerun.cache)) {
      closeFlyout();
      setCacheConfirmId(childId);
    } else applyRerun(childId, "apply");
  };
  const cacheConfirmChild = children.find((c) => c.id === cacheConfirmId) ?? null;
  /** The cache a re-run throws away, folded into the stop confirm (L56 + L65). */
  const rerunCacheNote = (child: AgentChild): string | undefined => {
    const rerun = child.rerun;
    if (!rerun || !needsCacheConfirm(rerun.changes, rerun.cache)) return undefined;
    const what = rerun.changes.map((c) => `${c.label} ${c.from} → ${c.to}`).join(", ");
    const size = rerun.cache.cachedTokens ? `${String(Math.round(rerun.cache.cachedTokens / 1000))}k tokens` : "the cached prefix";
    const cost = rerun.cache.rewriteCost ? ` · re-write ${rerun.cache.rewriteCost}` : "";
    return `${what} discards ${size}${cost}`;
  };

  const interruptChild = interrupt ? (children.find((c) => c.id === interrupt.childId) ?? null) : null;
  const interruptFacts =
    interrupt && interruptChild
      ? interrupt.kind === "cancel"
        ? cancelFacts(interruptChild)
        : {
            ...rerunStopFacts(interruptChild, interruptChild.rerun?.target ?? "its new target"),
            cacheNote: rerunCacheNote(interruptChild),
          }
      : null;
  const confirmInterrupt = () => {
    if (!interrupt) return;
    if (interrupt.kind === "cancel") cancelChild(interrupt.childId);
    else {
      // One confirm carried both the stop and the cache facts (L-23): apply.
      setInterrupt(null);
      applyRerun(interrupt.childId, "apply");
    }
  };
  const forkInterrupt = () => {
    if (interrupt?.kind !== "rerun") return;
    setInterrupt(null);
    applyRerun(interrupt.childId, "fork");
  };

  const stepChild = (dir: -1 | 1) => {
    const pane = visiblePanes.find((p) => p.id === agentPaneId);
    if (!pane || ordered.length === 0) return;
    const viewed = viewedChildOf(pane);
    const idx = viewed ? ordered.findIndex((c) => c.id === viewed.id) : -1;
    const next =
      idx < 0
        ? dir > 0
          ? ordered[0]
          : ordered[ordered.length - 1]
        : ordered[(idx + dir + ordered.length) % ordered.length];
    if (next) openChild(pane.id, next);
  };

  // ── Approval dock + attention banner (FOCUS.md "Approvals", L71, L78) ───
  // A request is drawn once: in the dock of the pane that shows its session
  // (or child), otherwise in the one attention banner under the first pane's
  // tab strip. `␣A` answers the oldest waiting request wherever it is.
  const DELEGATION_KIND: Record<"once" | "session" | "decline", AnswerKind> = {
    once: "allow_once",
    session: "allow_always",
    decline: "reject_once",
  };
  const markFor = (providerIdOrName: string): React.ReactNode => {
    const id = isDemoProvider(providerIdOrName)
      ? providerIdOrName
      : Object.entries(DEMO_PROVIDERS).find(
          ([, p]) => p.manifest.display.name.toLowerCase() === providerIdOrName.toLowerCase(),
        )?.[0];
    return id && isDemoProvider(id) ? <ProviderMark manifest={DEMO_PROVIDERS[id].manifest} size={14} scaleWithFont="ui" /> : undefined;
  };
  const attention = useAttentionState();
  // The clock the banner filters snoozes with: state, not `Date.now()` in
  // render (L-23). It advances when a snooze ends or the snooze set changes.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    // Snoozed requests come back to the banner when their snooze ends.
    const now = Date.now();
    setNowMs(now);
    const ends = Object.values(attention.snoozed).filter((t) => t > now);
    if (ends.length === 0) return undefined;
    const timer = window.setTimeout(() => setNowMs(Date.now()), Math.min(...ends) - now + 50);
    return () => window.clearTimeout(timer);
  }, [attention.snoozed]);

  const sessionTitle = (id: string): string => snapshot.sessions.find((s) => s.id === id)?.title ?? id;
  const providerDisplay = (id: string): string =>
    isDemoProvider(id) ? DEMO_PROVIDERS[id].manifest.display.name : id;
  const permRequestsOf = (sessionId: string): AttentionRequest[] => {
    const session = snapshot.sessions.find((s) => s.id === sessionId);
    const provider = session?.provider ?? "";
    const name = providerDisplay(provider);
    const title = session?.title ?? sessionId;
    return projectApprovals(snapshot, sessionId).map(
      (a, i): AttentionRequest => ({
        key: `perm:${sessionId}:${a.requestId}`,
        kind: "permission",
        title: `${name} wants to run a command`,
        agent: name,
        where: `${session?.machine_id ?? "hawk"} · ${sessionId === rootId ? "this worktree" : title}`,
        mark: markFor(provider),
        subject: a.title,
        choices: providerPermissionChoices(provider),
        owner: { kind: "session", sessionId },
        source: { type: "perm", sessionId, requestId: a.requestId },
        who: `${name} · ${title}`,
        sessionLabel: title,
        sinceMs: DEMO_NOW - 30_000 + i,
      }),
    );
  };
  /** Main's children stay reachable (in the banner) while another session is the root. */
  const mainChildren = useMemo(
    () =>
      rootId === COCKPIT_IDS.main
        ? []
        : projectAgentChildren(snapshot, COCKPIT_IDS.main, metas, runningByTarget),
    [snapshot, rootId, metas, runningByTarget],
  );
  const childRequest = (c: AgentChild, parentId: string): AttentionRequest => {
    const parentTitle = sessionTitle(parentId);
    return {
      key: `call:${c.id}`,
      kind: "call",
      title: `Delegate: ${c.title}`,
      summary: `Delegate: ${c.title}`,
      agent: [c.provider, c.model].filter(Boolean).join(" · "),
      where: `child of ${parentTitle}`,
      mark: markFor(c.provider),
      subject: c.approval?.subject ?? c.title,
      choices: (c.approval?.choices ?? []).map((choice, i) => ({
        id: choice,
        label: APPROVAL_CHOICE_LABEL[choice],
        kind: DELEGATION_KIND[choice],
        primary: i === 0,
        reject: choice === "decline",
      })),
      owner: { kind: "child", childId: c.id, parentId },
      source: { type: "child", childId: c.id },
      who: `${[c.provider, c.model].filter(Boolean).join(" ")} · child of ${parentTitle}`,
      sessionLabel: c.shortTitle,
      sinceMs: c.startedAtMs,
    };
  };
  const allRequests: AttentionRequest[] = [
    ...(showApproval ? permRequestsOf(rootId) : []),
    ...(rootId === COCKPIT_IDS.main ? [] : permRequestsOf(COCKPIT_IDS.main)),
    ...children.filter((c) => c.state === "approval" && c.approval).map((c) => childRequest(c, rootId)),
    ...applyAgentsUi(mainChildren, agentsUi)
      .filter((c) => c.state === "approval" && c.approval)
      .map((c) => childRequest(c, COCKPIT_IDS.main)),
    ...OTHER_SESSION_REQUESTS.filter(
      (r) =>
        !attention.answered.includes(r.key) &&
        r.owner.kind === "session" &&
        snapshot.sessions.some((s) => s.id === (r.owner as { sessionId: string }).sessionId),
    ).map(
      ({ provider, ...r }): AttentionRequest => ({
        ...r,
        mark: markFor(provider),
        choices: providerPermissionChoices(provider),
      }),
    ),
  ].sort((a, b) => a.sinceMs - b.sinceMs);

  /** Ownership (L78): a pane's dock holds only the requests of what it shows. */
  const requestVisibleIn = (pane: WorkPaneSlot, r: AttentionRequest): boolean => {
    const viewed = viewedChildOf(pane);
    if (r.owner.kind === "child") return r.owner.parentId === rootId && viewed?.id === r.owner.childId;
    return r.owner.sessionId === rootId && !viewed && pane.surface === "conv";
  };
  const dockOf = (pane: WorkPaneSlot): AttentionRequest[] =>
    allRequests.filter((r) => requestVisibleIn(pane, r));
  const onScreen = new Set(visiblePanes.flatMap((p) => dockOf(p).map((r) => r.key)));
  const elsewhereAll = allRequests.filter((r) => !onScreen.has(r.key));
  const bannerQueue = elsewhereAll.filter((r) => !isSnoozed(attention, r.key, nowMs));
  const [bannerKey, setBannerKey] = useState<string | null>(null);
  const [peekOpen, setPeekOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const bannerRequest = bannerQueue.find((r) => r.key === bannerKey) ?? bannerQueue[0] ?? null;
  const bannerPaneId = visiblePanes[0]?.id;
  const peek = peekOpen && bannerRequest !== null;

  const [dockFocusKey, setDockFocusKey] = useState<string | null>(null);
  const [dockFlash, setDockFlash] = useState(false);
  const [taken, setTaken] = useState<{ key: string; choiceId: string } | null>(null);
  const shownDockOf = (pane: WorkPaneSlot): AttentionRequest | null => {
    const list = dockOf(pane);
    return list.find((r) => r.key === dockFocusKey) ?? list[0] ?? null;
  };
  const dockPane =
    visiblePanes.find((p) => p.id === agentPaneId && dockOf(p).length > 0) ??
    visiblePanes.find((p) => dockOf(p).length > 0);
  const dockTarget = dockPane ? shownDockOf(dockPane) : null;
  const oldestSnoozed = elsewhereAll.find((r) => isSnoozed(attention, r.key, nowMs)) ?? null;
  /** `␣A` lands here: an open Peek, else the oldest of dock and banner. */
  // L78: after `␣AJ`/`␣AK` (bannerKey set by cycling) `␣A` answers the
  // banner's current item — what you see is what answers — Peek open or not.
  const bannerCycled = bannerKey !== null && bannerRequest?.key === bannerKey;
  const answerTarget: { where: "dock" | "banner"; request: AttentionRequest } | null =
    (peek || bannerCycled) && bannerRequest
      ? { where: "banner", request: bannerRequest }
      : dockTarget && (!bannerRequest || dockTarget.sinceMs <= bannerRequest.sinceMs)
        ? { where: "dock", request: dockTarget }
        : bannerRequest
          ? { where: "banner", request: bannerRequest }
          : oldestSnoozed
            ? { where: "banner", request: oldestSnoozed }
            : null;
  const waitingKey = answerTarget
    ? [
        allRequests.length,
        answerTarget.where,
        answerTarget.request.key,
        elsewhereAll.length,
        bannerRequest?.key ?? "",
        answerTarget.request.choices.map((c) => c.label).join("§"),
      ].join("|")
    : `none|${String(allRequests.length)}`;
  useEffect(() => {
    if (!onApprovalWaitingChange) return;
    if (!answerTarget) {
      onApprovalWaitingChange(null);
      return;
    }
    const r = answerTarget.request;
    onApprovalWaitingChange({
      count: allRequests.length,
      title: answerTarget.where === "banner" ? `${r.who} — ${r.summary ?? r.title}` : r.title,
      choices: answerLetters(r.choices).map((letter, i) => ({
        letter,
        label: r.choices[i]?.label ?? "",
      })),
      target: answerTarget.where,
      elsewhere: elsewhereAll.length,
      elsewhereLabel: (bannerRequest ?? oldestSnoozed)?.sessionLabel,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingKey]);
  useEffect(
    () => () => onApprovalWaitingChange?.(null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // ── Jumplist (`␣AG`, `⌃-` / `⌃⇧-`) ──────────────────────────────────────
  const scrollersIn = (paneId: string): HTMLElement[] => {
    const root = stageRef.current?.querySelector(`[data-ui-work-pane="${paneId}"]`);
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>("*")).filter(
      (el) => el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY),
    );
  };
  const here = (): JumpLocation => {
    const pane = visiblePanes.find((p) => p.id === agentPaneId) ?? visiblePanes[0] ?? panes[0];
    const paneId = pane?.id ?? "pane-1";
    const viewed = pane ? viewedChildOf(pane) : null;
    return {
      rootId,
      paneId,
      surface: pane?.surface ?? "conv",
      childId: viewed?.id ?? null,
      scroll: scrollersIn(paneId).map((el) => el.scrollTop),
      label: viewed ? viewed.shortTitle : sessionTitle(rootId),
      itemId: activeItemId,
    };
  };
  const restoreScroll = (paneId: string, scroll: readonly number[]) => {
    const apply = () =>
      scrollersIn(paneId).forEach((el, i) => {
        const top = scroll[i];
        if (top !== undefined) el.scrollTop = top;
      });
    requestAnimationFrame(() => requestAnimationFrame(apply));
    window.setTimeout(apply, 320);
  };
  const applyNav = (loc: JumpLocation) => {
    const paneId = visiblePanes.some((p) => p.id === loc.paneId) ? loc.paneId : (agentPaneId ?? loc.paneId);
    const pane = panes.find((p) => p.id === paneId);
    const child = loc.childId ? children.find((c) => c.id === loc.childId) : null;
    if (child) openChild(paneId, child);
    else {
      clearOverride(paneId);
      if (pane?.surface !== loc.surface) onSelectPaneSurface(paneId, loc.surface);
      onFocusPane(paneId);
    }
    if (loc.scroll.length > 0) restoreScroll(paneId, loc.scroll);
  };
  /** Another session first switches the root; the pane follows on the next render. */
  const [pendingNav, setPendingNav] = useState<JumpLocation | null>(null);
  const navigateTo = (loc: JumpLocation) => {
    // A standalone item (Draft/Doc/Browser) is its own top tab, not a root.
    if (loc.itemId && loc.itemId !== loc.rootId && loc.itemId !== activeItemId && onOpenItem) {
      onOpenItem(loc.itemId);
      return;
    }
    if (loc.rootId !== rootId) {
      if (!onOpenSession) return;
      onOpenSession(loc.rootId);
      setPendingNav(loc);
    } else applyNav(loc);
  };
  // L-23: runs once the requested session is on screen.
  useEffect(() => {
    if (pendingNav && pendingNav.rootId === rootId) {
      setPendingNav(null);
      applyNav(pendingNav);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingNav, rootId]);
  const [jumpToast, setJumpToast] = useState<string | null>(null);
  const navRef = useRef<{ here: () => JumpLocation; navigateTo: (loc: JumpLocation) => void } | null>(null);
  navRef.current = { here, navigateTo };
  const jump = (dir: -1 | 1) => {
    updateAttention((s) => (s.pendingReturn ? { ...s, pendingReturn: null } : s));
    const loc = dir < 0 ? jumpBack(here()) : jumpForward();
    if (loc) navigateTo(loc);
    else onNotify(dir < 0 ? "Jumplist: nothing earlier (⌃-)" : "Jumplist: nothing later (⌃⇧-)");
  };

  /** `␣AG`: remember where you are, open the request's session, focus its dock. */
  const goTo = (request: AttentionRequest) => {
    const paneId = agentPaneId ?? "pane-1";
    pushJump(here());
    updateAttention((s) => ({ ...s, pendingReturn: { key: request.key, seen: false } }));
    setPeekOpen(false);
    setMoreOpen(false);
    setCourseKey(null);
    setDockFocusKey(request.key);
    navigateTo(
      request.owner.kind === "child"
        ? {
            rootId: request.owner.parentId,
            paneId,
            surface: panes.find((p) => p.id === paneId)?.surface ?? "conv",
            childId: request.owner.childId,
            scroll: [],
            label: request.sessionLabel,
          }
        : { rootId: request.owner.sessionId, paneId, surface: "conv", childId: null, scroll: [], label: request.sessionLabel },
    );
  };
  // Leaving the request's session before answering cancels the automatic return.
  const requestKeys = allRequests.map((r) => r.key).join("|");
  const onScreenKeys = [...onScreen].join("|");
  useEffect(() => {
    const pr = attention.pendingReturn;
    if (!pr || pendingNav) return;
    if (!allRequests.some((r) => r.key === pr.key)) return; // answered or gone
    const visible = onScreen.has(pr.key);
    if (visible && !pr.seen)
      updateAttention((s) => (s.pendingReturn ? { ...s, pendingReturn: { ...s.pendingReturn, seen: true } } : s));
    else if (!visible && pr.seen && taken?.key !== pr.key)
      updateAttention((s) => ({ ...s, pendingReturn: null }));
    // L-23: only when the return target, the on-screen set or the taken request changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attention.pendingReturn, pendingNav, requestKeys, onScreenKeys, taken?.key]);
  /** After the answer is confirmed where `␣AG` went: return (setting) with a snackbar. */
  const finishReturn = (request: AttentionRequest, undo?: () => void) => {
    if (getAttentionState().pendingReturn?.key !== request.key) return;
    updateAttention((s) => ({ ...s, pendingReturn: null }));
    if (getAttentionReturn() === "stay") return;
    const nav = navRef.current;
    if (!nav) return;
    const back = jumpBack(nav.here());
    if (!back) return;
    nav.navigateTo(back);
    const msg = `Answered · back in ${back.label} · ⌃⇧- to go forward again`;
    setJumpToast(msg);
    // Keep the answer's Undo (L-09): the return snackbar must not wipe it.
    notifyUndo(msg, undo);
  };

  const snoozeRequest = (request: AttentionRequest) => {
    snooze(request.key, Date.now());
    setPeekOpen(false);
    setMoreOpen(false);
    onNotify(`Snoozed 10 min · ${request.sessionLabel} (still counted under Answer)`);
  };
  const cycleBanner = (dir: -1 | 1) => {
    if (bannerQueue.length === 0) return;
    const idx = bannerRequest ? bannerQueue.indexOf(bannerRequest) : 0;
    const next = bannerQueue[(idx + dir + bannerQueue.length) % bannerQueue.length];
    if (next) setBannerKey(next.key);
    setCourseKey(null);
  };
  /** `⋯` → Open in new pane: a child of this root opens beside the conversation. */
  const openInNewPane = (request: AttentionRequest): (() => void) | undefined => {
    if (request.owner.kind !== "child" || request.owner.parentId !== rootId) return undefined;
    const childId = request.owner.childId;
    return () => {
      const child = children.find((c) => c.id === childId);
      if (!child) return;
      setMoreOpen(false);
      setPeekOpen(false);
      setDockFocusKey(request.key);
      const other = visiblePanes.find((p) => p.id !== agentPaneId);
      if (other) {
        openChild(other.id, child);
        return;
      }
      const from = agentPaneId ?? "pane-1";
      if (child.surface) onDropTabOnPane(from, child.surface, "right");
      else {
        onDropTabOnPane(from, "conv", "right");
        setPaneOverride((prev) => ({ ...prev, "pane-2": { childId, host: "conv" } }));
      }
    };
  };

  /** Change course (`␣AC`): the dock asks what to do instead before declining. */
  const [courseKey, setCourseKey] = useState<string | null>(null);
  const answerRequest = (request: AttentionRequest, choiceId: string, course?: string) => {
    if (taken) return;
    const choice = request.choices.find((c) => c.id === choiceId);
    if (!choice) return;
    if (choice.kind === "change_course" && course === undefined) {
      setCourseKey(request.key);
      return;
    }
    const fromBanner = !onScreen.has(request.key);
    setCourseKey(null);
    setTaken({ key: request.key, choiceId });
    // The answer shows as taken until the session confirms it.
    window.setTimeout(() => {
      setTaken(null);
      setDockFocusKey(null);
      const src = request.source;
      let undo: (() => void) | undefined;
      if (src.type === "perm") {
        if (src.sessionId === rootId && (choiceId === "allow_once" || choiceId === "reject_once"))
          onDismissApproval(choiceId);
        else {
          mock.resolvePreviewPermission(src.sessionId, src.requestId, choiceId);
          onNotify(`${choice.label} · ${request.subject.split("\n")[0] ?? ""}`);
        }
        // Change course: the instruction is the news, not the bare denial.
        if (course) onNotify(`Declined · told the agent: “${course}”`);
      } else if (src.type === "child") {
        const childId = src.childId;
        const answer = choiceId as "once" | "session" | "decline";
        setAgentsUi((prev) => ({ ...prev, answers: { ...prev.answers, [childId]: answer } }));
        undo = () =>
          setAgentsUi((prev) => {
            const answers = { ...prev.answers };
            delete answers[childId];
            return { ...prev, answers };
          });
        notifyUndo(`${choice.label} · delegation`, undo);
      } else {
        updateAttention((s) => ({ ...s, answered: [...s.answered, request.key] }));
        onNotify(course ? `Declined · told the agent: “${course}”` : `${choice.label} · ${request.sessionLabel}`);
      }
      if (fromBanner) setPeekOpen(false);
      finishReturn(request, undo);
    }, 650);
  };

  const requestApproval = (childId: string) => {
    // The request belongs to the child (L78): open it, its dock is at the foot.
    closeFlyout();
    const child = children.find((c) => c.id === childId);
    const paneId = agentPaneId;
    if (child && paneId) openChild(paneId, child);
    setDockFocusKey(`call:${childId}`);
    setDockFlash(true);
    window.setTimeout(() => setDockFlash(false), 1600);
  };

  // ── Pane widths (design px) for tight headers ───────────────────────────
  const [paneDesignWidth, setPaneDesignWidth] = useState<Record<string, number>>({});
  const visibleKey = visiblePanes.map((p) => p.id).join();
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10.4;
      const next: Record<string, number> = {};
      stage.querySelectorAll<HTMLElement>("[data-ui-work-pane]").forEach((el) => {
        next[el.dataset.uiWorkPane ?? ""] = Math.round((el.clientWidth * 10.4) / rootPx);
      });
      setPaneDesignWidth((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    stage.querySelectorAll("[data-ui-work-pane]").forEach((el) => ro.observe(el));
    ro.observe(document.documentElement);
    return () => ro.disconnect();
  }, [visibleKey]);

  // ── Key layer: ␣G, [g ]g, ␣BP, ␣WO, flyout and +N menu ─────────────────
  // `␣AY` `␣AA` `␣AN` `␣AC` `␣AX` (answers) arrive from the hub's leader as APPROVAL_ANSWER_EVENT.
  const listG = useRef(0);
  const latest = useRef<{
    flyoutOpen: boolean;
    overflowOpen: boolean;
    cacheConfirmOpen: boolean;
    cacheConfirmKey: (e: KeyboardEvent) => void;
    interruptOpen: boolean;
    interruptKey: (e: KeyboardEvent) => void;
    flyoutKey: (e: KeyboardEvent) => void;
    /** `⌘Z` in the flyout undoes its last toast action (else it is Chrome's). */
    flyoutCanUndo: () => boolean;
    overflowKey: (e: KeyboardEvent) => void;
    openFlyoutKeyboard: () => void;
    openOverflowKeyboard: () => boolean;
    detachFocused: () => void;
    step: (dir: -1 | 1) => void;
    hasChildren: boolean;
    answerLetter: (letter: string) => void;
    openAnswerGroup: () => void;
    peekOpen: boolean;
    closePeek: () => void;
    jump: (dir: -1 | 1) => void;
  } | null>(null);

  const focusedPane = visiblePanes.find((p) => p.id === agentPaneId);
  const focusedViewed = focusedPane ? viewedChildOf(focusedPane) : null;
  latest.current = {
    flyoutOpen: flyout !== null,
    overflowOpen: overflow !== null,
    flyoutKey: (e) => {
      const k = e.key;
      const lk = k.length === 1 ? k.toLowerCase() : k;
      if (labelsArmed) {
        setLabelsArmed(false);
        const idx = ordered.findIndex((_, i) => agentLabelFor(i) === lk);
        const target = ordered[idx];
        if (target) setCursorId(target.id);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && lk === "z") {
        lastUndoRef.current?.();
        lastUndoRef.current = null;
        onDismissToast();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = Math.max(0, ordered.findIndex((c) => c.id === cursorId));
      const cursor = ordered[idx];
      // `gg` (K-09): a pending `g` consumes its continuation.
      const gArmed = listG.current > 0 && Date.now() - listG.current < 1000;
      listG.current = 0;
      if (gArmed) {
        if (k === "g") setCursorId(ordered[0]?.id ?? null);
        return;
      }
      if (k === "g") {
        if (!e.repeat) listG.current = Date.now();
        return;
      }
      if (lk === "j" || k === "ArrowDown") setCursorId(ordered[Math.min(ordered.length - 1, idx + 1)]?.id ?? null);
      else if (lk === "k" || k === "ArrowUp") setCursorId(ordered[Math.max(0, idx - 1)]?.id ?? null);
      else if (k === "G" || k === "End") setCursorId(ordered[ordered.length - 1]?.id ?? null);
      else if (k === "Home") setCursorId(ordered[0]?.id ?? null);
      else if (k === "Enter" || lk === "l" || k === "ArrowRight") {
        if (cursor && flyout) openChild(flyout.paneId, cursor);
        closeFlyout();
      } else if (k === "Escape" || lk === "h" || k === "ArrowLeft") closeFlyout();
      else if (k === "'") setLabelsArmed(true);
      else if (lk === "p" && cursor) togglePin(cursor.id);
      else if (lk === "x") clearFinished();
      else if (lk === "c" && cursor?.cancellable) {
        closeFlyout();
        setInterrupt({ kind: "cancel", childId: cursor.id });
      }
      else if (lk === "a" && cursor?.approval) requestApproval(cursor.id);
      else if (lk === "r" && cursor?.rerun) requestRerun(cursor.id);
    },
    flyoutCanUndo: () => lastUndoRef.current !== null,
    interruptOpen: interruptFacts !== null,
    interruptKey: (e) => {
      if (!interruptFacts) return;
      const mods = e.metaKey || e.ctrlKey || e.altKey;
      if (e.repeat) return;
      if (e.key === "Escape") setInterrupt(null);
      else if (e.key === "Enter" && e.shiftKey && !e.metaKey && !e.ctrlKey && interruptFacts.cacheNote) forkInterrupt();
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey) confirmInterrupt();
      else if (!mods && !e.repeat && e.key.toLowerCase() === interruptFacts.triggerKey.toLowerCase())
        confirmInterrupt();
    },
    cacheConfirmOpen: cacheConfirmId !== null,
    cacheConfirmKey: (e) => {
      if (!cacheConfirmId) return;
      if (e.key === "Escape") setCacheConfirmId(null);
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) applyRerun(cacheConfirmId, "apply");
      else if (e.key === "Enter" && e.shiftKey) applyRerun(cacheConfirmId, "fork");
    },
    overflowKey: (e) => {
      if (!overflow) return;
      const hidden = overflowHidden.current.get(overflow.paneId) ?? [];
      const k = e.key;
      const lk = k.length === 1 ? k.toLowerCase() : k;
      const gArmed = listG.current > 0 && Date.now() - listG.current < 1000;
      listG.current = 0;
      if (gArmed) {
        if (k === "g") setOverflow({ ...overflow, cursor: 0 });
        return;
      }
      if (k === "g") {
        if (!e.repeat) listG.current = Date.now();
        return;
      }
      if (k === "G" || k === "End") setOverflow({ ...overflow, cursor: Math.max(0, hidden.length - 1) });
      else if (lk === "j" || k === "ArrowDown")
        setOverflow({ ...overflow, cursor: Math.min(hidden.length - 1, overflow.cursor + 1) });
      else if (lk === "k" || k === "ArrowUp")
        setOverflow({ ...overflow, cursor: Math.max(0, overflow.cursor - 1) });
      else if (k === "Enter" || lk === "l") {
        const id = hidden[overflow.cursor];
        setOverflow(null);
        if (id === STRIP_ID_AGENTS) openFlyout(overflow.paneId, overflow.anchor);
        else if (id) selectStripTab(overflow.paneId, id);
      } else if (k === "Escape" || lk === "h") setOverflow(null);
    },
    openFlyoutKeyboard: () => {
      if (!agentPaneId) return;
      // A narrow pane folds Agents into `+N`: anchor on the overflow instead,
      // so `␣G` never fails silently (L-15).
      const anchor =
        agentsAnchors.current.get(agentPaneId) ?? overflowAnchors.current.get(agentPaneId);
      if (anchor) openFlyout(agentPaneId, anchor);
    },
    detachFocused: () => {
      const pane = visiblePanes.find((p) => p.id === focusedPaneId);
      if (!pane || paneOverride[pane.id] || !isWritableSurface(pane.surface)) return;
      const meta = metas[pane.surface];
      if (meta.relation !== "root" && !detachedIds.includes(meta.id)) onDetachSession(meta.id);
    },
    openOverflowKeyboard: () => {
      if (!agentPaneId) return false;
      const anchor = overflowAnchors.current.get(agentPaneId);
      if (!anchor) return false;
      closeFlyout();
      setOverflow({ paneId: agentPaneId, anchor, cursor: 0 });
      return true;
    },
    step: stepChild,
    // A standalone Draft/Doc/Browser has no Agents: `[g`/`]g` never replace it (L-15).
    hasChildren: ordered.length > 0 && t2Items.some((t) => t.id === "conv"),
    answerLetter: (letter) => {
      const upper = letter.toUpperCase();
      // Banner navigation inside the `␣A` layer (L78).
      if (upper === ATTENTION_NAV_LETTERS.go) {
        if (bannerRequest) goTo(bannerRequest);
        return;
      }
      if (upper === ATTENTION_NAV_LETTERS.next || upper === ATTENTION_NAV_LETTERS.previous) {
        cycleBanner(upper === ATTENTION_NAV_LETTERS.next ? 1 : -1);
        return;
      }
      if (upper === ATTENTION_NAV_LETTERS.snooze) {
        if (bannerRequest) snoozeRequest(bannerRequest);
        return;
      }
      if (upper === ATTENTION_NAV_LETTERS.more) {
        if (bannerRequest) setMoreOpen(true);
        return;
      }
      if (!answerTarget) return;
      const request = answerTarget.request;
      const index = answerLetters(request.choices).indexOf(upper);
      const choice = request.choices[index];
      if (!choice) return;
      if (answerTarget.where === "banner") {
        // Answered in place: show the card being answered.
        setBannerKey(request.key);
        setPeekOpen(true);
      }
      answerRequest(request, choice.id);
    },
    openAnswerGroup: () => {
      if (answerTarget?.where !== "banner") return;
      const key = answerTarget.request.key;
      if (isSnoozed(getAttentionState(), key, Date.now()))
        updateAttention((s) => {
          const snoozed = { ...s.snoozed };
          delete snoozed[key];
          return { ...s, snoozed };
        });
      setBannerKey(key);
      setPeekOpen(true);
    },
    peekOpen: peek,
    closePeek: () => {
      setPeekOpen(false);
      setMoreOpen(false);
      setCourseKey(null);
    },
    jump,
  };

  useEffect(() => {
    const onAnswer = (e: Event) => {
      const letter = (e as CustomEvent<{ letter?: string }>).detail?.letter;
      if (typeof letter === "string") latest.current?.answerLetter(letter);
    };
    const onGroup = () => latest.current?.openAnswerGroup();
    window.addEventListener(APPROVAL_ANSWER_EVENT, onAnswer);
    window.addEventListener(APPROVAL_GROUP_EVENT, onGroup);
    return () => {
      window.removeEventListener(APPROVAL_ANSWER_EVENT, onAnswer);
      window.removeEventListener(APPROVAL_GROUP_EVENT, onGroup);
    };
  }, []);

  useEffect(() => {
    // The hub is the one leader dispatcher (C-02): leader continuations the
    // stage runs arrive as STAGE_LEADER_EVENT; the stage never shadows `Space`.
    const onLeader = (e: Event) => {
      const chord = (e as CustomEvent<{ chord?: StageLeaderChord }>).detail?.chord;
      const L = latest.current;
      if (!L || !chord) return;
      if (chord === "g") L.openFlyoutKeyboard();
      else if (chord === "wo") L.openOverflowKeyboard();
      else if (chord === "wd") L.detachFocused();
    };
    let pendingBracket: { key: string; timer: number; target: EventTarget | null } | null = null;
    let replaying = false;
    /** Hands a held bracket back to the element it was aimed at (never to `window`). */
    const replay = (key: string, target: EventTarget | null) => {
      if (!(target instanceof Element) || !target.isConnected) return;
      replaying = true;
      try {
        target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true }));
      } finally {
        replaying = false;
      }
    };
    const swallow = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const clearBracket = () => {
      if (pendingBracket) window.clearTimeout(pendingBracket.timer);
      pendingBracket = null;
    };
    const onKey = (e: KeyboardEvent) => {
      if (replaying) return;
      const L = latest.current;
      if (!L) return;
      // The stage's own confirms and menus are exclusive and come first.
      // Browser/OS chords (`⌘R`, `⌘W`, `⌘C`, …) still reach Chrome (C-03).
      if (L.interruptOpen) {
        if (isBrowserChord(e)) return;
        swallow(e);
        L.interruptKey(e);
        return;
      }
      if (L.cacheConfirmOpen) {
        if (isBrowserChord(e)) return;
        swallow(e);
        L.cacheConfirmKey(e);
        return;
      }
      if (L.flyoutOpen) {
        if (e.isComposing || imeOwnsKey(e)) return;
        // R3-06: every modified chord passes through (browser/OS chords,
        // `⌥…` characters, `⌘⇧Z`) except `⌘Z` while the flyout has an undo.
        const undo =
          (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && physicalKey(e).toLowerCase() === "z";
        if (undo ? !L.flyoutCanUndo() : e.metaKey || e.ctrlKey || e.altKey || isBrowserChord(e)) return;
        swallow(e);
        L.flyoutKey(e);
        return;
      }
      if (L.overflowOpen) {
        if (e.isComposing || imeOwnsKey(e) || e.metaKey || e.ctrlKey || e.altKey || isBrowserChord(e)) return;
        swallow(e);
        L.overflowKey(e);
        return;
      }
      // C-02: one ownership rule — IME, any other exclusive layer, a focused
      // field (bare keys) — before anything below. Own-keys regions (the
      // Conversation reader, Plan, Code Review) keep their own bare keys but
      // not the stage's app-level keys (R2-03): Peek `Esc` and `[g`/`]g` pass
      // through unless the focused region claims them (`data-desktop-claims`).
      const mods = e.metaKey || e.ctrlKey || e.altKey;
      const k = e.key;
      const appKey =
        pendingBracket !== null
          ? pendingBracket.key
          : k === "Escape" || k === "[" || k === "]"
            ? k
            : undefined;
      if (isKeyOwnedElsewhere(e, { appLevelKey: appKey })) {
        clearBracket();
        return;
      }
      // Jumplist (L78/L81): `⌃-` back, `⌃⇧-` forward, from any non-field focus.
      const dir = jumplistDirection(e);
      if (dir !== null) {
        if (isEditableTarget(e.target)) return;
        swallow(e);
        L.jump(dir);
        return;
      }
      // An open Peek owns Esc (KeyClaim, L74) once the leader is closed.
      if (
        k === "Escape" &&
        L.peekOpen &&
        !mods &&
        document.documentElement.dataset.desktopLeader !== "armed"
      ) {
        swallow(e);
        L.closePeek();
        return;
      }
      if (document.documentElement.dataset.desktopLeader === "armed") return;
      if (pendingBracket) {
        const br = pendingBracket;
        clearBracket();
        if (physicalKey(e) === "g" && !mods) {
          swallow(e);
          L.step(br.key === "[" ? -1 : 1);
          return;
        }
        // Bare modifiers wait for the real continuation.
        if (e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") {
          pendingBracket = br;
          pendingBracket.timer = window.setTimeout(() => {
            if (pendingBracket === br) {
              pendingBracket = null;
              replay(br.key, br.target);
            }
          }, 1000);
          return;
        }
        // R3-06: a modified chord (`⌘R`, `⌘W`, `⌃-`, …) cancels the pending
        // `[`/`]` and passes through untouched.
        if (mods || isBrowserChord(e)) return;
        // Not `[g`/`]g`: the sequence is consumed (FOCUS.md "Sequential chords").
        swallow(e);
        return;
      }
      if ((k === "[" || k === "]") && !mods && !e.repeat && L.hasChildren) {
        swallow(e);
        const key = k;
        const target = e.target;
        pendingBracket = {
          key,
          target,
          timer: window.setTimeout(() => {
            if (pendingBracket?.key === key) {
              pendingBracket = null;
              // Timed out: the bracket goes back to the focused element only.
              replay(key, target);
            }
          }, 1000), // Vim's default timeoutlen
        };
      }
    };
    window.addEventListener(STAGE_LEADER_EVENT, onLeader);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener(STAGE_LEADER_EVENT, onLeader);
      window.removeEventListener("keydown", onKey, true);
      clearBracket();
    };
  }, []);

  const mainItem = t2Items.find((t) => t.id === "conv");
  const artifactItems = t2Items.filter(
    (t) => t.id !== "conv" && !AGENT_SURFACES.includes(t.id as DesktopSurfaceId),
  );

  const renderPane = (
    pane: WorkPaneSlot | undefined,
    idx: number,
    flexWeight: number,
  ): React.JSX.Element | null => {
    if (!pane) return null;
    const isFocused = focusedPaneId === pane.id;
    // A child override shows another session; the target mark stays off it (L-15).
    const isPromptTarget = pane.surface === promptTarget && !paneOverride[pane.id];
    const viewed = viewedChildOf(pane);
    const writableMeta = isWritableSurface(pane.surface) && !paneOverride[pane.id] ? metas[pane.surface] : null;
    const canDetach =
      writableMeta && writableMeta.relation !== "root" && !detachedIds.includes(writableMeta.id);
    const paneDrop = dropState?.paneId === pane.id ? dropState.edge : null;
    const designW = paneDesignWidth[pane.id] ?? 1000;
    const showAgents = Boolean(mainItem);

    const actions: PaneActionSpec[] = [
      ...(canDetach
        ? [
            {
              id: "detach",
              label: `Detach ${writableMeta.shortLabel} to a standalone Session`,
              icon: <OpenInNewOutlined sx={{ fontSize: uiSize(13.5) }} />,
              shortcut: "␣WD",
              secondary: true,
              onClick: () => onDetachSession(writableMeta.id),
            },
          ]
        : []),
      ...(isMultiPane && idx > 0
        ? [
            {
              id: "swap",
              label: `Swap Pane ${String(pane.slotNumber)} with Pane 1`,
              icon: <SwapHorizOutlined sx={{ fontSize: uiSize(13.5) }} />,
              shortcut: "␣WM",
              secondary: true,
              onClick: () => onSwapWithMaster(pane.id),
            },
          ]
        : []),
      {
        id: "zoom",
        // Narrow split panes fold Zoom into `⋯` too (its slot stays `␣WZ`), so the
        // strip keeps `Main │ Agents › child │ +N` readable at the ~420px floor.
        secondary: isMultiPane && designW < 460,
        label: zoomedSlotId === pane.id ? "Unzoom pane" : "Zoom pane",
        icon:
          zoomedSlotId === pane.id ? (
            <FullscreenExitOutlined sx={{ fontSize: uiSize(13.5) }} />
          ) : (
            <FullscreenOutlined sx={{ fontSize: uiSize(13.5) }} />
          ),
        shortcut: "␣WZ",
        active: zoomedSlotId === pane.id,
        onClick: () => onToggleZoomPane(pane.id),
      },
      ...(isMultiPane
        ? [
            {
              id: "close",
              label: `Close Pane ${String(pane.slotNumber)} (session keeps running)`,
              icon: <CloseOutlined sx={{ fontSize: uiSize(13.5) }} />,
              shortcut: "␣WX",
              onClick: () => onClosePane(pane.id),
            },
          ]
        : []),
    ];
    // Space first (L63): full chips cost ~62 design px each and the strip keeps
    // at least ~380 (Main, Agents › child, +N). Short of that, secondary actions
    // fold into `⋯ ␣W`; shorter still, every action does. No corner badges.
    const stripRoom = (inlineChips: number) => designW - inlineChips * 62 - (isMultiPane ? 30 : 0);
    const primaryCount = actions.filter((a) => !a.secondary).length;
    const hasSecondary = primaryCount < actions.length;
    // V-06: a lone action never folds into a 1-item `⋯` menu (same slot cost).
    const headerFold: "none" | "secondary" | "all" =
      actions.length <= 1 || stripRoom(actions.length) >= 380
        ? "none"
        : stripRoom(primaryCount + (hasSecondary ? 1 : 0)) >= 380
          ? "secondary"
          : "all";

    return (
      <Box
        key={pane.id}
        data-ui-work-pane={pane.id}
        data-ui-pane-slot={String(pane.slotNumber)}
        data-ui-pane-surface={pane.surface}
        data-ui-pane-target={isPromptTarget ? "true" : undefined}
        data-ui-pane-child={viewed?.id}
        sx={{
          flex: `${String(flexWeight)} 1 0px`,
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          // D-04: no edge stripe — the filled slot badge marks the Prompt target.
        }}
      >
        <SurfaceHost
          instanceId={pane.id}
          focused={isFocused}
          onActivate={() => onFocusPane(pane.id)}
          header={
            <PaneHeader
              focused={isFocused}
              sx={{ pl: uiSize(6), pr: uiSize(6), gap: uiSize(6) }}
              title={
                <Stack
                  direction="row"
                  gap="xs"
                  align="center"
                  sx={{ minWidth: 0, flex: 1, overflow: "hidden" }}
                >
                  {isMultiPane ? (
                    <Box
                      component="span"
                      data-ui-slot-badge={String(pane.slotNumber)}
                      sx={{
                        height: uiSize(18),
                        minWidth: uiSize(18),
                        px: uiSize(4),
                        borderRadius: `${String(UI_RADIUS.tail)}px`,
                        bgcolor: isPromptTarget ? tokens.accent.main : tokens.surface.elevated,
                        color: isPromptTarget ? tokens.accent.contrastText : tokens.text.secondary,
                        border: `1px solid ${isPromptTarget ? tokens.accent.main : tokens.border.subtle}`,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontFamily: UI_FONT_FAMILY.mono,
                        fontSize: UI_TYPE.xs,
                        fontWeight: UI_WEIGHT.heading,
                        flexShrink: 0,
                      }}
                    >
                      {String(pane.slotNumber)}
                    </Box>
                  ) : null}
                  {!mainItem ? (
                    // Standalone item (L38/L44): its own header names it; no work-tab strip.
                    <Text role="caption" weight={UI_WEIGHT.strong} truncate sx={{ minWidth: 0 }}>
                      {artifactItems[0]?.label ?? ""}
                    </Text>
                  ) : (
                  <WorkTabStrip
                    paneId={pane.id}
                    main={mainItem}
                    mainMark={markFor(mainProvider)}
                    mainTitle={metas.conv.label}
                    agents={
                      showAgents
                        ? {
                            children: ordered,
                            viewed: viewed && !agentsUi.pinned.includes(viewed.id) ? viewed : null,
                            open: flyout?.paneId === pane.id,
                          }
                        : undefined
                    }
                    pinnedChildren={showAgents ? pinnedChildren : []}
                    artifacts={artifactItems}
                    activeId={stripActiveIdOf(pane, viewed)}
                    inScope={isFocused}
                    onSelect={(id) => {
                      onFocusPane(pane.id);
                      selectStripTab(pane.id, id);
                    }}
                    onToggleAgents={(anchor) => {
                      onFocusPane(pane.id);
                      if (flyout?.paneId === pane.id) closeFlyout();
                      else openFlyout(pane.id, anchor);
                    }}
                    onOpenChild={(childId) => {
                      const child = children.find((c) => c.id === childId);
                      if (!child) return;
                      closeFlyout();
                      openChild(pane.id, child);
                    }}
                    onAgentsAnchor={(id, el) => {
                      if (el) agentsAnchors.current.set(id, el);
                      else agentsAnchors.current.delete(id);
                    }}
                    onClose={onCloseTab}
                    onUnpin={(childId) =>
                      setAgentsUi((prev) => ({
                        ...prev,
                        pinned: prev.pinned.filter((x) => x !== childId),
                      }))
                    }
                    onTabDragStart={(id, e) => {
                      e.dataTransfer.setData(DND_T2_TAB, id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onOverflowChange={(id, hidden) => {
                      overflowHidden.current.set(id, hidden);
                    }}
                    overflowOpen={overflow?.paneId === pane.id}
                    overflowCursor={overflow?.paneId === pane.id ? overflow.cursor : -1}
                    onToggleOverflow={(anchor) => {
                      onFocusPane(pane.id);
                      closeFlyout();
                      setOverflow((prev) =>
                        prev?.paneId === pane.id ? null : { paneId: pane.id, anchor, cursor: 0 },
                      );
                    }}
                    onOverflowAnchor={(id, el) => {
                      if (el) overflowAnchors.current.set(id, el);
                      else overflowAnchors.current.delete(id);
                    }}
                    onCloseOverflow={() => setOverflow(null)}
                  />
                  )}
                  {mainItem && onAddSurface ? (
                    // L33: the new work-pane tab control `[+ ␣WN]`.
                    <ChromeAction
                      label="New work-pane tab"
                      icon={<AddOutlined sx={{ fontSize: uiSize(13.5) }} />}
                      shortcut="␣WN"
                      onClick={onAddSurface}
                    />
                  ) : null}
                  {isPromptTarget && isMultiPane ? (
                    <StatusGlyph
                      status={promptPinned ? "target-pinned" : "target"}
                      label={promptPinned ? "Prompt target · pinned (␣WT)" : "Prompt target (␣WT)"}
                    />
                  ) : null}
                </Stack>
              }
              actions={<PaneHeaderActions actions={actions} fold={headerFold} inScope={isFocused} />}
            />
          }
        >
          <Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            {/* Attention banner (L78): under the tab strip, pushes content, never overlaps. */}
            {pane.id === bannerPaneId && bannerRequest ? (
              <DesktopAttentionBanner
                request={bannerRequest}
                position={bannerQueue.indexOf(bannerRequest) + 1}
                total={bannerQueue.length}
                peek={peek}
                takenId={taken?.key === bannerRequest.key ? taken.choiceId : null}
                courseOpen={courseKey === bannerRequest.key}
                moreOpen={moreOpen}
                onMoreOpenChange={setMoreOpen}
                onTogglePeek={() => {
                  setCourseKey(null);
                  setPeekOpen((v) => !v);
                }}
                onGo={() => goTo(bannerRequest)}
                onSnooze={() => snoozeRequest(bannerRequest)}
                onOpenInPane={openInNewPane(bannerRequest)}
                onAnswer={(id) => answerRequest(bannerRequest, id)}
                onSendCourse={(text) => {
                  const choice = bannerRequest.choices.find((c) => c.kind === "change_course");
                  if (choice) answerRequest(bannerRequest, choice.id, text);
                }}
                onCancelCourse={() => setCourseKey(null)}
              />
            ) : null}
            <Box
              data-ui-work-stage-drop={pane.id}
              onDragOver={(e) => {
                if (!Array.from(e.dataTransfer.types).includes(DND_T2_TAB)) return;
                e.preventDefault();
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
                const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
                const edge: "center" | "right" | "bottom" =
                  !isMultiPane && rx > 0.65
                    ? "right"
                    : !isMultiPane && ry > 0.72
                      ? "bottom"
                      : "center";
                setDropState({ paneId: pane.id, edge });
              }}
              onDragLeave={(e) => {
                if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) {
                  setDropState((prev) => (prev?.paneId === pane.id ? null : prev));
                }
              }}
              onDrop={(e) => {
                const tabId = e.dataTransfer.getData(DND_T2_TAB) as DesktopSurfaceId;
                const edge =
                  dropState?.paneId === pane.id ? dropState.edge : !isMultiPane ? "right" : "center";
                setDropState(null);
                if (!tabId) return;
                e.preventDefault();
                onDropTabOnPane(pane.id, tabId, edge);
              }}
              sx={{
                position: "relative",
                flex: 1,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                overflowY: "auto",
              }}
            >
              {paneDrop ? (
                <Box
                  data-ui-split-dropzone={paneDrop}
                  sx={{
                    position: "absolute",
                    top: paneDrop === "bottom" ? "54%" : uiSize(8),
                    bottom: uiSize(8),
                    left: paneDrop === "right" ? "58%" : uiSize(8),
                    right: uiSize(8),
                    zIndex: 25,
                    borderRadius: `${String(UI_RADIUS.panel)}px`,
                    bgcolor: tokens.accent.focusFill,
                    border: `2px dashed ${tokens.accent.main}`,
                    display: "grid",
                    placeItems: "center",
                    pointerEvents: "none",
                  }}
                >
                  <StatusBadge
                    label={
                      paneDrop === "right"
                        ? "Drop to split left / right"
                        : paneDrop === "bottom"
                          ? "Drop to split top / bottom"
                          : `Drop into Pane [${String(pane.slotNumber)}]`
                    }
                    tone="accent"
                  />
                </Box>
              ) : null}

              {viewed && !viewed.surface ? (
                <AgentChildDetail
                  child={viewed}
                  onCancel={() => setInterrupt({ kind: "cancel", childId: viewed.id })}
                  onBackToMain={() => selectStripTab(pane.id, STRIP_ID_MAIN)}
                />
              ) : (
                <DesktopSurfaceContent
                  activeT2={pane.surface}
                  promptTarget={promptTarget}
                  transcriptCase={transcriptCase}
                  providerId={providerId}
                  emptyKind={emptyKind}
                  annotations={annotations}
                  onAddAnnotation={onAddAnnotation}
                  onResolveAnnotation={onResolveAnnotation}
                  onRemoveAnnotation={onRemoveAnnotation}
                  sentLog={sentLog}
                  runningByTarget={runningByTarget}
                  browserCaptured={browserCaptured}
                  onToggleCapture={onToggleCapture}
                  zenMode={zenMode}
                  onToggleZen={onToggleZen}
                  onSelectT2={(next) => onSelectPaneSurface(pane.id, next)}
                  onInspect={onInspect}
                  onOpenReplyDoc={onOpenReplyDoc}
                  replyDocKey={replyDocKey}
                  onOpenRunConfig={onOpenRunConfig}
                  onStageCitation={onStageCitation}
                  onNotify={onNotify}
                />
              )}
            </Box>

            {/* Snackbar (L78 §2): bottom right of the first pane, above its dock,
                outside the scroller so it is seen whatever the scroll. */}
            {idx === 0 && toast ? (
              <Box sx={{ position: "relative", height: 0, flexShrink: 0, zIndex: 6 }}>
                <Box
                  data-desktop-snackbar=""
                  sx={{
                    position: "absolute",
                    right: uiSize(12),
                    bottom: uiSize(8),
                    maxWidth: `calc(100% - ${uiSize(24)})`,
                    boxShadow: tokens.shadow.overlay,
                    borderRadius: `${String(UI_RADIUS.panel)}px`,
                  }}
                >
                  <Notice
                    tone="info"
                    compact
                    action={
                      <Stack direction="row" gap="xs">
                        {jumpToast !== null && jumpToast === toast ? (
                          <Action variant="subtle" shortcut="⌃⇧-" onClick={() => jump(1)}>
                            Forward again
                          </Action>
                        ) : null}
                        {undoHandler ? (
                          <Action variant="subtle" shortcut="⌘Z" onClick={() => undoHandler()}>
                            Undo
                          </Action>
                        ) : null}
                        <CloseAction subject="notice" onClick={onDismissToast} />
                      </Stack>
                    }
                  >
                    {toast}
                  </Notice>
                </Box>
              </Box>
            ) : null}
            {/* Approval dock: under the transcript, outside the scroller (FOCUS.md "Approvals").
                Only the requests of what this pane shows (L78). */}
            {(() => {
              const shown = shownDockOf(pane);
              if (!shown) return null;
              const list = dockOf(pane);
              return (
                <ConversationApprovalDock
                  key={`${shown.key}:${String(approvalSeq)}`}
                  request={shown}
                  position={list.indexOf(shown) + 1}
                  total={list.length}
                  takenId={taken?.key === shown.key ? taken.choiceId : null}
                  focused={dockFlash || attention.pendingReturn?.key === shown.key}
                  courseOpen={courseKey === shown.key}
                  onAnswer={(id) => answerRequest(shown, id)}
                  onSendCourse={(text) => {
                    const choice = shown.choices.find((c) => c.kind === "change_course");
                    if (choice) answerRequest(shown, choice.id, text);
                  }}
                  onCancelCourse={() => setCourseKey(null)}
                />
              );
            })()}
          </Box>
        </SurfaceHost>
      </Box>
    );
  };

  const renderWorkColSplitter = (id: string) => (
    <PaneSplitter
      id={id}
      orientation="vertical"
      label="Resize Work Columns"
      active={activeSplitter === "work-col" && id === "work-col"}
      valueLabel={`${String(colPct)}% / ${String(100 - colPct)}%`}
      onDelta={handleColDeltaPx}
      onReset={onResetColRatio}
    />
  );

  const renderWorkRowSplitter = () => (
    <PaneSplitter
      id="work-row"
      orientation="horizontal"
      label="Resize Work Rows"
      active={activeSplitter === "work-row"}
      valueLabel={`${String(rowPct)}% / ${String(100 - rowPct)}%`}
      onDelta={handleRowDeltaPx}
      onReset={onResetRowRatio}
    />
  );

  return (
    <Box
      ref={stageRef}
      data-ui-tiling-stage={zoomedSlotId ? "zoomed" : layout}
      data-ui-pane-count={String(visiblePanes.length)}
      sx={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: !zoomedSlotId && (layout === "2x1" || layout === "2x2") ? "column" : "row",
        bgcolor: tokens.surface.canvas,
        overflow: "hidden",
      }}
    >
      {zoomedSlotId || layout === "1" ? (
        renderPane(visiblePanes[0], 0, 1)
      ) : layout === "1x2" ? (
        <>
          {renderPane(visiblePanes[0], 0, colRatio)}
          {renderWorkColSplitter("work-col")}
          {renderPane(visiblePanes[1], 1, 1 - colRatio)}
        </>
      ) : layout === "2x1" ? (
        <>
          {renderPane(visiblePanes[0], 0, rowRatio)}
          {renderWorkRowSplitter()}
          {renderPane(visiblePanes[1], 1, 1 - rowRatio)}
        </>
      ) : layout === "1+2" ? (
        <>
          {renderPane(visiblePanes[0], 0, colRatio)}
          {renderWorkColSplitter("work-col")}
          <Box
            sx={{
              flex: `${String(1 - colRatio)} 1 0px`,
              minWidth: 0,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
            }}
          >
            {renderPane(visiblePanes[1], 1, rowRatio)}
            {renderWorkRowSplitter()}
            {renderPane(visiblePanes[2], 2, 1 - rowRatio)}
          </Box>
        </>
      ) : (
        <>
          <Box
            sx={{
              flex: `${String(rowRatio)} 1 0px`,
              minWidth: 0,
              minHeight: 0,
              display: "flex",
              flexDirection: "row",
            }}
          >
            {renderPane(visiblePanes[0], 0, colRatio)}
            {renderWorkColSplitter("work-col")}
            {renderPane(visiblePanes[1], 1, 1 - colRatio)}
          </Box>
          {renderWorkRowSplitter()}
          <Box
            sx={{
              flex: `${String(1 - rowRatio)} 1 0px`,
              minWidth: 0,
              minHeight: 0,
              display: "flex",
              flexDirection: "row",
            }}
          >
            {renderPane(visiblePanes[2], 2, colRatio)}
            {renderWorkColSplitter("work-col-bottom")}
            {renderPane(visiblePanes[3], 3, 1 - colRatio)}
          </Box>
        </>
      )}

      <AgentsFlyout
        anchorEl={flyout?.anchor ?? null}
        items={ordered}
        cursorId={cursorId}
        viewedId={(() => {
          const pane = visiblePanes.find((p) => p.id === flyout?.paneId);
          return pane ? (viewedChildOf(pane)?.id ?? null) : null;
        })()}
        labelsArmed={labelsArmed}
        pinned={agentsUi.pinned}
        onHoverRow={setCursorId}
        onOpenRow={(id) => {
          const child = children.find((c) => c.id === id);
          if (child && flyout) openChild(flyout.paneId, child);
          closeFlyout();
        }}
        onClose={closeFlyout}
      />
      {interruptFacts ? (
        <ModalLayer zIndex={45} onDismiss={() => setInterrupt(null)}>
          <InterruptConfirm
            facts={interruptFacts}
            onConfirm={confirmInterrupt}
            onFork={forkInterrupt}
            onCancel={() => setInterrupt(null)}
          />
        </ModalLayer>
      ) : null}
      {cacheConfirmChild?.rerun ? (
        <ModalLayer zIndex={45} onDismiss={() => setCacheConfirmId(null)}>
        <CacheImpactConfirm
          changes={cacheConfirmChild.rerun.changes}
          cache={cacheConfirmChild.rerun.cache}
          sessionLabel={`${cacheConfirmChild.title} · re-run on ${cacheConfirmChild.rerun.target}`}
          onApply={() => applyRerun(cacheConfirmChild.id, "apply")}
          onFork={() => applyRerun(cacheConfirmChild.id, "fork")}
          onCancel={() => setCacheConfirmId(null)}
        />
        </ModalLayer>
      ) : null}
    </Box>
  );
}
