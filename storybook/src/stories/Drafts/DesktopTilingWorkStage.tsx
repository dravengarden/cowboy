import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box } from "@mui/material";
import {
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
  ModalLayer,
  needsCacheConfirm,
  Notice,
  PaneHeader,
  PaneSplitter,
  Stack,
  StatusBadge,
  StatusGlyph,
  SurfaceHost,
  UI_FONT_FAMILY,
  UI_RADIUS,
  useUiTokens,
  type DocAnnotation,
  type TabStripItem,
  uiSize,
  UI_TYPE,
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
  type DockRequest,
} from "./DesktopApprovalDockDraft";
import { DEMO_PROVIDERS, isDemoProvider } from "../../fixtures/providerFacts";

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
  onOpenReplyDoc: () => void;
  onOpenRunConfig: () => void;
  onStageCitation: (c: string) => void;
  onDismissApproval: (optionId: "allow_once" | "reject_once") => void;
  onDismissToast: () => void;
  onNotify: (msg: string) => void;
  /** Toast with `⌘Z` undo (Agents `X` clear, approvals); falls back to `onNotify`. */
  onNotifyWithUndo?: ((msg: string, undo?: () => void) => void) | undefined;
  /** Reports the oldest waiting approval so the hub can label `␣A` (L64). */
  onApprovalWaitingChange?: ((waiting: ApprovalWaiting | null) => void) | undefined;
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
  onOpenRunConfig,
  onStageCitation,
  onDismissApproval,
  onDismissToast,
  onNotify,
  onNotifyWithUndo,
  onApprovalWaitingChange,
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

  const interruptChild = interrupt ? (children.find((c) => c.id === interrupt.childId) ?? null) : null;
  const interruptFacts =
    interrupt && interruptChild
      ? interrupt.kind === "cancel"
        ? cancelFacts(interruptChild)
        : rerunStopFacts(interruptChild, interruptChild.rerun?.target ?? "its new target")
      : null;
  const confirmInterrupt = () => {
    if (!interrupt) return;
    if (interrupt.kind === "cancel") cancelChild(interrupt.childId);
    else {
      setInterrupt(null);
      requestRerun(interrupt.childId, true);
    }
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

  // ── Approval dock (FOCUS.md "Approvals") ────────────────────────────────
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
    return id && isDemoProvider(id) ? <ProviderMark manifest={DEMO_PROVIDERS[id].manifest} size={14} /> : undefined;
  };
  const dockRequests: DockRequest[] = [
    ...approvals.map(
      (a): DockRequest => ({
        key: `perm:${a.requestId}`,
        kind: "permission",
        title: `${mainProviderName} wants to run a command`,
        agent: mainProviderName,
        where: "hawk · this worktree",
        mark: markFor(mainProvider),
        subject: a.title,
        choices: providerPermissionChoices(mainProvider),
      }),
    ),
    ...children
      .filter((c) => c.state === "approval" && c.approval)
      .map(
        (c): DockRequest => ({
          key: `call:${c.id}`,
          kind: "call",
          title: `Main wants to delegate: ${c.title} (${[c.provider, c.model].filter(Boolean).join(" · ")})`,
          summary: `Delegate: ${c.title}`,
          agent: [c.provider, c.model].filter(Boolean).join(" · "),
          mark: markFor(c.provider),
          subject: c.approval?.subject ?? c.title,
          choices: (c.approval?.choices ?? []).map((choice, i) => ({
            id: choice,
            label: APPROVAL_CHOICE_LABEL[choice],
            kind: DELEGATION_KIND[choice],
            primary: i === 0,
            reject: choice === "decline",
          })),
        }),
      ),
  ];
  const [dockFocusKey, setDockFocusKey] = useState<string | null>(null);
  const [dockFlash, setDockFlash] = useState(false);
  const [taken, setTaken] = useState<{ key: string; choiceId: string } | null>(null);
  const shownDock = dockRequests.find((r) => r.key === dockFocusKey) ?? dockRequests[0] ?? null;
  const dockPaneId: WorkPaneSlot["id"] | undefined =
    visiblePanes.find((p) => p.surface === "conv" && !viewedChildOf(p))?.id ?? visiblePanes[0]?.id;
  /** The dock is drawn (and `␣A` live) only while something waits for it. */
  const dockLive = shownDock !== null && (showApproval || shownDock.kind === "call");
  const waitingKey = dockLive
    ? `${String(dockRequests.length)}|${shownDock.title}|${shownDock.choices.map((c) => c.label).join("§")}`
    : "";
  useEffect(() => {
    if (!onApprovalWaitingChange) return;
    onApprovalWaitingChange(
      dockLive && shownDock
        ? {
            count: dockRequests.length,
            title: shownDock.title,
            choices: answerLetters(shownDock.choices).map((letter, i) => ({
              letter,
              label: shownDock.choices[i]?.label ?? "",
            })),
          }
        : null,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingKey]);
  useEffect(
    () => () => onApprovalWaitingChange?.(null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /** Change course (`␣AC`): the dock asks what to do instead before declining. */
  const [courseKey, setCourseKey] = useState<string | null>(null);
  const answerDock = (choiceId: string, course?: string) => {
    const request = shownDock;
    if (!request || taken) return;
    const choice = request.choices.find((c) => c.id === choiceId);
    if (!choice) return;
    if (choice.kind === "change_course" && course === undefined) {
      setCourseKey(request.key);
      return;
    }
    setCourseKey(null);
    setTaken({ key: request.key, choiceId });
    // The answer shows as taken until the session confirms it.
    window.setTimeout(() => {
      setTaken(null);
      setDockFocusKey(null);
      if (request.kind === "permission") {
        const requestId = request.key.slice("perm:".length);
        if (choiceId === "allow_once" || choiceId === "reject_once") onDismissApproval(choiceId);
        else {
          mock.resolvePreviewPermission(rootId, requestId, choiceId);
          onNotify(`${choice.label} · ${request.subject.split("\n")[0] ?? ""}`);
        }
        // Change course: the instruction is the news, not the bare denial.
        if (course) onNotify(`Declined · told the agent: “${course}”`);
      } else {
        const childId = request.key.slice("call:".length);
        const answer = choiceId as "once" | "session" | "decline";
        setAgentsUi((prev) => ({ ...prev, answers: { ...prev.answers, [childId]: answer } }));
        notifyUndo(`${choice.label} · delegation`, () =>
          setAgentsUi((prev) => {
            const answers = { ...prev.answers };
            delete answers[childId];
            return { ...prev, answers };
          }),
        );
      }
    }, 650);
  };

  const requestApproval = (childId: string) => {
    closeFlyout();
    setDockFocusKey(`call:${childId}`);
    const hasConvPane = visiblePanes.some((p) => p.surface === "conv" && !viewedChildOf(p));
    if (!hasConvPane && agentPaneId) selectStripTab(agentPaneId, STRIP_ID_MAIN);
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
  const latest = useRef<{
    flyoutOpen: boolean;
    overflowOpen: boolean;
    cacheConfirmOpen: boolean;
    cacheConfirmKey: (e: KeyboardEvent) => void;
    interruptOpen: boolean;
    interruptKey: (e: KeyboardEvent) => void;
    flyoutKey: (e: KeyboardEvent) => void;
    overflowKey: (e: KeyboardEvent) => void;
    openFlyoutKeyboard: () => void;
    openOverflowKeyboard: () => boolean;
    pinnedActiveChildId: string | null;
    focusedHasOverflow: boolean;
    unpin: (id: string) => void;
    step: (dir: -1 | 1) => void;
    hasChildren: boolean;
    answerLetter: (letter: string) => void;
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
      if ((e.metaKey || e.ctrlKey) && lk === "z") {
        lastUndoRef.current?.();
        lastUndoRef.current = null;
        onDismissToast();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = Math.max(0, ordered.findIndex((c) => c.id === cursorId));
      const cursor = ordered[idx];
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
    interruptOpen: interruptFacts !== null,
    interruptKey: (e) => {
      if (!interruptFacts) return;
      const mods = e.metaKey || e.ctrlKey || e.altKey;
      if (e.key === "Escape") setInterrupt(null);
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) confirmInterrupt();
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
      if (lk === "j" || k === "ArrowDown")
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
      const anchor = agentsAnchors.current.get(agentPaneId);
      if (anchor) openFlyout(agentPaneId, anchor);
    },
    openOverflowKeyboard: () => {
      if (!agentPaneId) return false;
      const anchor = overflowAnchors.current.get(agentPaneId);
      if (!anchor) return false;
      closeFlyout();
      setOverflow({ paneId: agentPaneId, anchor, cursor: 0 });
      return true;
    },
    pinnedActiveChildId:
      focusedViewed && agentsUi.pinned.includes(focusedViewed.id) ? focusedViewed.id : null,
    focusedHasOverflow: (overflowHidden.current.get(agentPaneId ?? "")?.length ?? 0) > 0,
    unpin: (id) => setAgentsUi((prev) => ({ ...prev, pinned: prev.pinned.filter((x) => x !== id) })),
    step: stepChild,
    hasChildren: ordered.length > 0,
    answerLetter: (letter) => {
      if (!dockLive || !shownDock) return;
      const index = answerLetters(shownDock.choices).indexOf(letter.toUpperCase());
      const choice = shownDock.choices[index];
      if (choice) answerDock(choice.id);
    },
  };

  useEffect(() => {
    const onAnswer = (e: Event) => {
      const letter = (e as CustomEvent<{ letter?: string }>).detail?.letter;
      if (typeof letter === "string") latest.current?.answerLetter(letter);
    };
    window.addEventListener(APPROVAL_ANSWER_EVENT, onAnswer);
    return () => window.removeEventListener(APPROVAL_ANSWER_EVENT, onAnswer);
  }, []);

  useEffect(() => {
    let leaderArmed = false;
    let pendingB = false;
    let pendingW = false;
    let pendingBracket: { key: string; timer: number; target: EventTarget | null } | null = null;
    let replaying = false;
    /** Re-dispatches a held key; a bracket goes back to the element it was aimed at. */
    const replay = (key: string, target?: EventTarget | null) => {
      replaying = true;
      try {
        const init = { key, bubbles: true, cancelable: true, composed: true };
        const el = target instanceof Element && target.isConnected ? target : null;
        if (el) el.dispatchEvent(new KeyboardEvent("keydown", init));
        else window.dispatchEvent(new KeyboardEvent("keydown", init));
      } finally {
        replaying = false;
      }
    };
    /** A region with its own keymap (Code Review, lists) keeps bare keys. */
    const inOwnKeys = (t: EventTarget | null) =>
      t instanceof Element && t.closest("[data-desktop-keys='own']") !== null;
    const swallow = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const inField = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable));
    };
    const exclusiveOpen = () => Boolean(document.querySelector(".MuiModal-root"));
    const onKey = (e: KeyboardEvent) => {
      if (replaying || e.isComposing) return;
      const L = latest.current;
      if (!L) return;
      const k = e.key;
      const lk = k.length === 1 ? k.toLowerCase() : k;
      const mods = e.metaKey || e.ctrlKey || e.altKey;
      if (L.interruptOpen) {
        swallow(e);
        L.interruptKey(e);
        return;
      }
      if (L.cacheConfirmOpen) {
        swallow(e);
        L.cacheConfirmKey(e);
        return;
      }
      if (L.flyoutOpen) {
        swallow(e);
        L.flyoutKey(e);
        return;
      }
      if (L.overflowOpen) {
        swallow(e);
        L.overflowKey(e);
        return;
      }
      if (inField(e.target)) {
        leaderArmed = false;
        return;
      }
      if (pendingB) {
        // Inside the Tabs group (`␣B`) on a pinned child: P returns it to Agents.
        pendingB = false;
        swallow(e);
        if (lk === "p" && L.pinnedActiveChildId) {
          L.unpin(L.pinnedActiveChildId);
          replay("Escape");
        } else if (k === "Escape") replay("Escape");
        else {
          // Hand `␣B` and this key back to the hub's own meaning.
          replay("b");
          replay(k);
        }
        return;
      }
      if (pendingW) {
        // `␣WO`: the hub's Window group leaves O unbound and closes its leader.
        pendingW = false;
        if (lk === "o" && !mods && L.focusedHasOverflow) L.openOverflowKeyboard();
        return;
      }
      if (leaderArmed) {
        leaderArmed = false;
        if (mods) return;
        if (lk === "g") {
          // The hub has no root `G`, so it closes its leader on this key.
          L.openFlyoutKeyboard();
          return;
        }
        if (lk === "b" && L.pinnedActiveChildId) {
          swallow(e);
          pendingB = true;
        } else if (lk === "w") pendingW = true;
        return;
      }
      if (k === " " && !mods && !e.repeat && !exclusiveOpen()) {
        leaderArmed = true;
        return;
      }
      if (pendingBracket) {
        const br = pendingBracket;
        pendingBracket = null;
        window.clearTimeout(br.timer);
        if (lk === "g" && !mods) {
          swallow(e);
          L.step(br.key === "[" ? -1 : 1);
          return;
        }
        // Not `[g`/`]g`: hand the bracket back to its target, then let this key run.
        replay(br.key, br.target);
        return;
      }
      if (
        (k === "[" || k === "]") &&
        !mods &&
        L.hasChildren &&
        !exclusiveOpen() &&
        !inOwnKeys(e.target) &&
        !inOwnKeys(document.activeElement)
      ) {
        swallow(e);
        const key = k;
        const target = e.target;
        pendingBracket = {
          key,
          target,
          timer: window.setTimeout(() => {
            if (pendingBracket?.key === key) {
              pendingBracket = null;
              replay(key, target);
            }
          }, 1000), // Vim's default timeoutlen
        };
      }
    };
    const onPointer = () => {
      leaderArmed = false;
      pendingB = false;
      pendingW = false;
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
      if (pendingBracket) window.clearTimeout(pendingBracket.timer);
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
    const isPromptTarget = pane.surface === promptTarget;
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
    const headerFold: "none" | "secondary" | "all" =
      stripRoom(actions.length) >= 380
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
          // Target accent hairline at top edge of the pane receiving Prompt output
          boxShadow: isPromptTarget && isMultiPane ? `inset 0 2px 0 ${tokens.accent.main}` : "none",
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
                        fontWeight: 740,
                        flexShrink: 0,
                      }}
                    >
                      {String(pane.slotNumber)}
                    </Box>
                  ) : null}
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
                        ? "Drop to Split 1×2 (␣WV)"
                        : paneDrop === "bottom"
                          ? "Drop to Split 2×1 (␣WS)"
                          : `Drop into Pane [${String(pane.slotNumber)}]`
                    }
                    tone="accent"
                  />
                </Box>
              ) : null}

              {idx === 0 && toast ? (
                <Box sx={{ px: uiSize(12), pt: uiSize(8) }}>
                  <Notice
                    tone="info"
                    compact
                    action={
                      <Stack direction="row" gap="xs">
                        {undoHandler ? (
                          <Action variant="subtle" shortcut="⌘Z" onClick={() => undoHandler()}>
                            Undo
                          </Action>
                        ) : null}
                        <Action variant="ghost" shortcut="Esc" onClick={onDismissToast}>
                          Dismiss
                        </Action>
                      </Stack>
                    }
                  >
                    {toast}
                  </Notice>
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
                  onOpenRunConfig={onOpenRunConfig}
                  onStageCitation={onStageCitation}
                  onNotify={onNotify}
                />
              )}
            </Box>

            {/* Approval dock: under the transcript, outside the scroller (FOCUS.md "Approvals"). */}
            {pane.id === dockPaneId && shownDock && dockLive ? (
              <ConversationApprovalDock
                key={`${shownDock.key}:${String(approvalSeq)}`}
                request={shownDock}
                position={dockRequests.indexOf(shownDock) + 1}
                total={dockRequests.length}
                takenId={taken?.key === shownDock.key ? taken.choiceId : null}
                focused={dockFlash}
                courseOpen={courseKey === shownDock.key}
                onAnswer={(id) => answerDock(id)}
                onSendCourse={(text) => {
                  const choice = shownDock.choices.find((c) => c.kind === "change_course");
                  if (choice) answerDock(choice.id, text);
                }}
                onCancelCourse={() => setCourseKey(null)}
              />
            ) : null}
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
          <InterruptConfirm facts={interruptFacts} onConfirm={confirmInterrupt} onCancel={() => setInterrupt(null)} />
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
