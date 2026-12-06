import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Box, ButtonBase, GlobalStyles, useTheme } from "@mui/material";
import {
  AutoAwesomeOutlined,
  CallSplitOutlined,
  KeyboardOutlined,
  DataUsageOutlined,
  QuickreplyOutlined,
  CodeOutlined,
  DeleteOutlineOutlined,
  ArticleOutlined,
  ScheduleOutlined,
  CloudDoneOutlined,
  LocalOfferOutlined,
  FolderOutlined,
  DescriptionOutlined,
  EditNoteOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  HelpOutlineOutlined,
  LanguageOutlined,
  SearchOutlined,
  SettingsOutlined,
  StorageOutlined,
  SystemUpdateAltOutlined,
  TerminalOutlined,
  TuneOutlined,
  ViewSidebarOutlined,
  FrontHandOutlined,
} from "@mui/icons-material";
import { APPROVAL_ANSWER_EVENT, type ApprovalWaiting } from "./DesktopApprovalDockDraft";
import { APPROVAL_GROUP_EVENT } from "./desktopAttention";
import { DELEGATED_INPUTS, SESSION_CACHE, cacheFactsLine } from "./desktopPromptFixtures";
import { WebAssetOutlined } from "@mui/icons-material";
import preview from "../../../.storybook/preview";
import { type ConversationEmptyKind } from "@cowboy/web/components";
import {
  Action,
  ChromeBar,
  CommandMenu,
  DEFAULT_ACCENT_THEME_ID,
  ChoiceMenu,
  ChromeAction,
  FuzzyPicker,
  ModalLayer,
  PaneGroup,
  PaneSplitter,
  QuotaStrip,
  RunConfigStrip,
  StatusDot,
  StatusSegment,
  TabStrip,
  UI_RADIUS,
  buildUnifiedScrollbarStyles,
  useUiTokens,
  type DocAnnotation,
  type FuzzyPickerItem,
  type TabStripItem,
  uiSize,
  LeaderSpotlightProvider,
} from "@cowboy/web/ui";
import {
  INITIAL_PLAN_ANNOTATIONS,
  isWritableSurface,
  type AttachedChildSession,
  type DesktopSurfaceId,
  type PendingPromptItem,
  type PromptTarget,
  type TrashItemFixture,
  type WorkStageLayout,
  type WorkspaceGroup,
  type WorkspaceItem,
} from "./cockpitFixtures";
import { desktopPickerItems } from "./desktopPickerFixtures";
import { demoPreset, DEMO_PROVIDER_IDS, isDemoProvider } from "../../fixtures/providerFacts";
import {
  COCKPIT_IDS,
  COCKPIT_CASES,
  COCKPIT_SCENARIOS,
  type CockpitSeed,
  type CockpitTranscriptCase,
} from "../../runtime/cockpitWireFixtures";
import { DEMO_NOW, type LiveScenarioId } from "../../runtime/mockCowboyFixtures";
import {
  createDesktopMock,
  resetDesktopMock,
  runDesktopAction,
  seedFromDesktopSettings,
  useDesktopReviewRuntime,
  reduceDesktopSettings,
  DESKTOP_REVIEW_BAR,
  DESKTOP_LAYOUTS,
  DESKTOP_STAGES,
  type DesktopReviewSettings,
  type DesktopReviewAction,
} from "../../runtime/desktopReviewRuntime";
import {
  DESKTOP_AUTOMATIONS,
  DESKTOP_TARGET_IDS,
  targetSessionId,
  projectTargetMeta,
  projectWorkspaces,
  refreshWorkspaceReadings,
  projectTrash,
  projectPending,
  pendingToWire,
  projectPlan,
  projectApprovals,
  projectQuotas,
  contextPercent,
  runConfigFromWire,
  initialEditorDrafts,
  applyRunConfigToWire,
  latestAssistantReply,
} from "./desktopCockpitData";
import { DesktopCockpitDataContext } from "./DesktopCockpitDataContext";
import { DesktopBtwOverlay } from "./DesktopBtwOverlay";
import {
  DesktopConfirmModal,
  DesktopLeaderHud,
  DesktopWorkspaceModal,
  type ConfirmSpec,
  type DesktopModalKind,
} from "./DesktopKeyboardModals";
import {
  LEADER_DISARM_EVENT,
  dispatchSidebarLeader,
  dispatchStageLeader,
  exclusiveLayerOpen,
  imeOwnsKey,
  isBareKey,
  isBrowserChord,
  inOwnKeysRegion,
  isEditableTarget,
  physicalKey,
  regionClaimsKey,
  type SidebarLeaderChord,
} from "./desktopKeyOwnership";
import { isMac } from "@cowboy/web/platform";
import {
  DesktopPromptPane,
  type PromptRequestAction,
  type PromptTargetOption,
} from "./DesktopPromptPane";
import {
  DesktopRunConfigModal,
  toRunConfigSummary,
  type SessionRunConfigState,
} from "./DesktopRunConfigModal";
import {
  DesktopTilingWorkStage,
  visiblePaneCountForLayout,
  type WorkPaneSlot,
} from "./DesktopTilingWorkStage";
import { DesktopToolInspectorModal, type InspectorPayload } from "./DesktopToolInspectorModal";
import { REVIEW_LEADER_EVENT } from "./DesktopCodeReview";
import { CONVERSATION_FOCUS_EVENT } from "./DesktopConversationReader";
import { DesktopWorkspaceSidebar, type SidebarView } from "./DesktopWorkspaceSidebar";
import { useDesktopSidebarFlows } from "./useDesktopSidebarFlows";
import { useLeaderSpotlightState } from "./useLeaderSpotlightState";
import { CockpitThemeStage } from "./CockpitThemeStage";
import { QUEUE_TOGGLE_DRAIN_EVENT } from "./DesktopQueueList";
import { DesktopThemePicker } from "./DesktopThemePicker";
import { OpenDraftContext, type OpenDraftDoc } from "./draftDocContext";
import {
  PrototypeDevWidget,
  type QuotaPlacementMode,
  type SettingsNavLayout,
} from "./PrototypeDevWidget";
import { ShortcutTooltip } from "./ShortcutTooltip";
import type { TranscriptProviderId } from "./transcriptRichFixtures";

function InnerScrollbarSync(): React.JSX.Element {
  const tokens = useUiTokens();
  return <GlobalStyles styles={buildUnifiedScrollbarStyles(tokens)} />;
}

type FocusTargetId = "nav" | "prompt" | WorkPaneSlot["id"];
type CockpitSplitterId = "sidebar-prompt" | "prompt-work" | "work-col" | "work-row";

// V-03: 272 so the "Workspace" title never truncates beside Create + filter at 65%.
const DEFAULT_SIDEBAR_WIDTH = 272;
const DEFAULT_PROMPT_WIDTH = 360;
const SIDEBAR_MIN_WIDTH = 240;
const PROMPT_MIN_WIDTH = 340;
/** Reserved Work Stage floor in px (R2-11): Sidebar + Prompt never take more than the rest. */
const WORK_STAGE_MIN_WIDTH = 440;

/** Window width and the root font scale (10.4px = 1×), live (R2-11, S-02). */
function readViewportScale(): { viewportW: number; fontScale: number } {
  if (typeof window === "undefined") return { viewportW: 1440, fontScale: 1 };
  const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 10.4;
  // R3-12: no `>= 1` floor — at 50% (8px root) the panes scale down too.
  return { viewportW: window.innerWidth, fontScale: root / 10.4 };
}

function useViewportScale(): { viewportW: number; fontScale: number } {
  const [value, setValue] = useState(readViewportScale);
  useEffect(() => {
    const update = () =>
      setValue((prev) => {
        const next = readViewportScale();
        return prev.viewportW === next.viewportW && prev.fontScale === next.fontScale ? prev : next;
      });
    window.addEventListener("resize", update);
    // The global font scale is set on <html> (style / class / data-*).
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true });
    update();
    return () => {
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, []);
  return value;
}

/**
 * Fits the Sidebar and Prompt beside a reserved Work Stage (R2-11). Hidden
 * panes pass 0 and keep their fallback width for when they come back.
 */
function fitSidePanes(input: {
  viewportW: number;
  sidebarW: number;
  promptW: number;
  sidebarMin: number;
  promptMin: number;
  stageMin: number;
  fallbackSidebarW: number;
  fallbackPromptW: number;
}): { sidebarW: number; promptW: number } {
  const { viewportW, sidebarW, promptW, sidebarMin, promptMin, stageMin } = input;
  const budget = Math.max(0, viewportW - stageMin);
  const total = sidebarW + promptW;
  if (total <= budget || total === 0) {
    return { sidebarW: sidebarW || input.fallbackSidebarW, promptW: promptW || input.fallbackPromptW };
  }
  let floorS = sidebarW ? Math.min(sidebarW, sidebarMin) : 0;
  let floorP = promptW ? Math.min(promptW, promptMin) : 0;
  // R3-12: even the minimums do not fit (Sessions reopened with `␣ZS` in a
  // narrow window): Sidebar and Prompt shrink proportionally below them, the
  // Work Stage keeps its reserved minimum (L82).
  if (floorS + floorP > budget) {
    const squeeze = budget / (floorS + floorP);
    floorS = Math.floor(floorS * squeeze);
    floorP = Math.floor(floorP * squeeze);
  }
  const flex = Math.max(0, budget - floorS - floorP);
  const growS = sidebarW - floorS;
  const growP = promptW - floorP;
  const ratio = growS + growP > 0 ? Math.min(1, flex / (growS + growP)) : 0;
  return {
    sidebarW: sidebarW ? Math.round(floorS + growS * ratio) : input.fallbackSidebarW,
    promptW: promptW ? Math.round(floorP + growP * ratio) : input.fallbackPromptW,
  };
}
const DEFAULT_WORK_COL_RATIO = 0.52;
const DEFAULT_WORK_ROW_RATIO = 0.5;

const clampNum = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

const LAYOUT_CYCLE: readonly WorkStageLayout[] = ["1", "1x2", "1+2", "2x2"];

const LAYOUT_OPTIONS: readonly {
  id: WorkStageLayout;
  title: string;
  short: string;
  detail: string;
}[] = [
  { id: "1", title: "Single pane", short: "1", detail: "One full-width surface" },
  { id: "1x2", title: "Split left / right", short: "1×2", detail: "Two side-by-side panes" },
  { id: "2x1", title: "Split top / bottom", short: "2×1", detail: "Two stacked panes" },
  {
    id: "1+2",
    title: "Master + 2 stack",
    short: "1+2",
    detail: "Left master, two panes stacked right",
  },
  { id: "2x2", title: "Quad grid", short: "2×2", detail: "Four equal panes" },
];

/**
 * Bespoke 16×16 geometric SVG wireframe icon for each tiling layout mode.
 */
function LayoutWireframeIcon({
  kind,
  active,
}: {
  kind: WorkStageLayout;
  active: boolean;
}): React.JSX.Element {
  const fillOpacity = active ? 0.24 : 0.09;
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      style={{ display: "block", width: uiSize(15), height: uiSize(15) }}
    >
      {kind === "1" ? (
        <rect
          x="3"
          y="3.5"
          width="10"
          height="9"
          rx="1"
          fill="currentColor"
          fillOpacity={fillOpacity}
        />
      ) : kind === "1x2" ? (
        <>
          <rect
            x="2.3"
            y="2.8"
            width="5.2"
            height="10.4"
            rx="0.9"
            fill="currentColor"
            fillOpacity={fillOpacity}
          />
          <line x1="8" y1="2.2" x2="8" y2="13.8" stroke="currentColor" strokeWidth="1.25" />
        </>
      ) : kind === "2x1" ? (
        <>
          <rect
            x="2.3"
            y="2.8"
            width="11.4"
            height="4.8"
            rx="0.9"
            fill="currentColor"
            fillOpacity={fillOpacity}
          />
          <line x1="1.8" y1="8" x2="14.2" y2="8" stroke="currentColor" strokeWidth="1.25" />
        </>
      ) : kind === "1+2" ? (
        <>
          <rect
            x="2.3"
            y="2.8"
            width="4.8"
            height="10.4"
            rx="0.9"
            fill="currentColor"
            fillOpacity={fillOpacity}
          />
          <line x1="7.6" y1="2.2" x2="7.6" y2="13.8" stroke="currentColor" strokeWidth="1.25" />
          <line x1="7.6" y1="8" x2="14.2" y2="8" stroke="currentColor" strokeWidth="1.25" />
        </>
      ) : (
        <>
          <rect
            x="2.3"
            y="2.8"
            width="5.2"
            height="4.8"
            rx="0.9"
            fill="currentColor"
            fillOpacity={fillOpacity}
          />
          <line x1="8" y1="2.2" x2="8" y2="13.8" stroke="currentColor" strokeWidth="1.25" />
          <line x1="1.8" y1="8" x2="14.2" y2="8" stroke="currentColor" strokeWidth="1.25" />
        </>
      )}
      <rect
        x="1.6"
        y="2.1"
        width="12.8"
        height="11.8"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.3"
      />
    </svg>
  );
}

const WRITABLE_ORDER: readonly PromptTarget[] = ["conv", "worker-m1", "worker-m2a", "fork1"];

function resolveSpatialNext(
  current: FocusTargetId,
  dir: "h" | "j" | "k" | "l",
  layout: WorkStageLayout,
  hasSidebar: boolean,
  hasPrompt: boolean,
  zoomedSlotId: WorkPaneSlot["id"] | null,
): FocusTargetId {
  if (zoomedSlotId) return zoomedSlotId;
  const leftOfWork: FocusTargetId = hasPrompt ? "prompt" : hasSidebar ? "nav" : current;

  if (current === "nav") {
    if (dir === "l") return hasPrompt ? "prompt" : "pane-1";
    return current;
  }
  if (current === "prompt") {
    if (dir === "h") return hasSidebar ? "nav" : current;
    if (dir === "l") return "pane-1";
    return current;
  }

  if (layout === "1") {
    if (dir === "h") return leftOfWork;
    return "pane-1";
  }
  if (layout === "1x2") {
    if (current === "pane-1") {
      if (dir === "h") return leftOfWork;
      if (dir === "l") return "pane-2";
    }
    if (current === "pane-2") {
      if (dir === "h") return "pane-1";
    }
    return current;
  }
  if (layout === "2x1") {
    if (dir === "h") return leftOfWork;
    if (current === "pane-1" && dir === "j") return "pane-2";
    if (current === "pane-2" && dir === "k") return "pane-1";
    return current;
  }
  if (layout === "1+2") {
    if (current === "pane-1") {
      if (dir === "h") return leftOfWork;
      if (dir === "l") return "pane-2";
      return current;
    }
    if (current === "pane-2") {
      if (dir === "h") return "pane-1";
      if (dir === "j") return "pane-3";
      return current;
    }
    if (current === "pane-3") {
      if (dir === "h") return "pane-1";
      if (dir === "k") return "pane-2";
      return current;
    }
    return "pane-1";
  }

  // 2x2 quad grid: top (pane-1 | pane-2), bottom (pane-3 | pane-4)
  if (current === "pane-1") {
    if (dir === "h") return leftOfWork;
    if (dir === "l") return "pane-2";
    if (dir === "j") return "pane-3";
  } else if (current === "pane-2") {
    if (dir === "h") return "pane-1";
    if (dir === "j") return "pane-4";
  } else if (current === "pane-3") {
    if (dir === "h") return leftOfWork;
    if (dir === "l") return "pane-4";
    if (dir === "k") return "pane-1";
  } else if (current === "pane-4") {
    if (dir === "h") return "pane-3";
    if (dir === "k") return "pane-2";
  }
  return current;
}

interface DesktopCockpitProps {
  initialModal?: DesktopModalKind | undefined;
  initialFocusedPane?: FocusTargetId | undefined;
  initialFocusFork?: boolean | undefined;
  initialLayout?: WorkStageLayout | undefined;
  initialT2?: DesktopSurfaceId | undefined;
  initialTranscriptCase?: CockpitTranscriptCase | undefined;
  initialScenario?: LiveScenarioId | undefined;
  initialProvider?: TranscriptProviderId | undefined;
}

function DesktopCockpitPrototype(props: DesktopCockpitProps) {
  // The accent grid is gone (L60); the id is kept only for old props.
  const [accentThemeId, setAccentThemeId] = useState<string>(DEFAULT_ACCENT_THEME_ID);

  return (
    <CockpitThemeStage baseFontSize={13}>
      <InnerScrollbarSync />
      <DesktopCockpitInner
        // Ordinary Storybook args select the story seed; Canvas settings use the mounted runtime.
        key={[
          props.initialModal,
          props.initialLayout,
          props.initialProvider,
          props.initialTranscriptCase,
          props.initialScenario,
        ].join("|")}
        {...props}
        accentThemeId={accentThemeId}
        onChangeAccentTheme={setAccentThemeId}
      />
    </CockpitThemeStage>
  );
}

function DesktopCockpitInner({
  initialModal = "none",
  initialFocusedPane = "pane-1",
  initialFocusFork = false,
  initialLayout = "1",
  initialT2 = "conv",
  initialTranscriptCase = "full",
  initialProvider = "antigravity",
  initialScenario = "workspace",
  accentThemeId,
  onChangeAccentTheme,
}: DesktopCockpitProps & {
  accentThemeId: string;
  onChangeAccentTheme: (next: string) => void;
}) {
  const tokens = useUiTokens();

  const [reviewSeed, setReviewSeed] = useState<CockpitSeed>(() =>
    seedFromDesktopSettings(
      reduceDesktopSettings(
        {
          scenario: "workspace",
          provider: initialProvider,
          preset: demoPreset(initialProvider).id,
          transcript: "full",
          layout: initialLayout,
          stage: initialModal,
        },
        { scenario: initialScenario, transcript: initialTranscriptCase },
      ),
    ),
  );
  const [mock] = useState(() => createDesktopMock(reviewSeed));
  useEffect(() => () => mock.disposePreview(), [mock]);
  const revision = useSyncExternalStore(
    mock.subscribePreview,
    mock.previewVersion,
    mock.previewVersion,
  );
  const snapshot = useMemo(() => mock.snapshotPreview(), [mock, revision]);
  const [rootId, setRootId] = useState<string>(COCKPIT_IDS.main);
  const [selectedCallId, selectCall] = useState<string | null>(null);
  const transcriptCase = reviewSeed.transcriptCase;
  const providerId = reviewSeed.provider;
  const metas = useMemo(() => projectTargetMeta(snapshot, rootId), [snapshot, rootId]);
  const quotaAccounts = useMemo(() => projectQuotas(snapshot), [snapshot]);
  const [emptyKind, setEmptyKind] = useState<ConversationEmptyKind>("ready");
  const [quotaPlacement, setQuotaPlacement] = useState<QuotaPlacementMode>("bottom-compact");
  const [settingsNavLayout, setSettingsNavLayout] = useState<SettingsNavLayout>("tabs");

  const [showSidebar, setShowSidebarState] = useState(true);
  // R3-12: Sessions folded by a narrow window come back when it widens — but
  // only if the user has not toggled them since. Every explicit open / fold
  // goes through `setShowSidebar`, which forgets the automatic fold.
  const sidebarAutoFoldedRef = useRef(false);
  const setShowSidebar = useCallback((next: React.SetStateAction<boolean>) => {
    sidebarAutoFoldedRef.current = false;
    setShowSidebarState(next);
  }, []);
  const [showTopBar, setShowTopBar] = useState(true);
  const [showBottomBar, setShowBottomBar] = useState(true);
  const [zenMode, setZenMode] = useState(false);

  const [workLayout, setWorkLayout] = useState<WorkStageLayout>(initialLayout);
  const [panes, setPanes] = useState<WorkPaneSlot[]>([
    { id: "pane-1", slotNumber: 1, surface: initialT2 },
    { id: "pane-2", slotNumber: 2, surface: "worker-m1" },
    { id: "pane-3", slotNumber: 3, surface: "worker-m2a" },
    { id: "pane-4", slotNumber: 4, surface: "review" },
  ]);
  const [focusedPaneId, setFocusedPaneId] = useState<FocusTargetId>(initialFocusedPane);
  const [promptZoomed, setPromptZoomed] = useState(false);
  const [zoomedSlotId, setZoomedSlotId] = useState<WorkPaneSlot["id"] | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR_WIDTH);
  const [promptWidth, setPromptWidth] = useState(DEFAULT_PROMPT_WIDTH);
  const [workColRatio, setWorkColRatio] = useState(DEFAULT_WORK_COL_RATIO);
  const [workRowRatio, setWorkRowRatio] = useState(DEFAULT_WORK_ROW_RATIO);
  const [activeSplitter, setActiveSplitter] = useState<CockpitSplitterId | null>(null);
  const [detachedIds, setDetachedIds] = useState<PromptTarget[]>([]);
  const [btwOpen, setBtwOpen] = useState(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [targetMenuOpen, setTargetMenuOpen] = useState(false);
  const [sidebarView, setSidebarView] = useState<SidebarView>("workspaces");
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [draftEdits, setDraftEdits] = useState<Record<string, { title?: string; body?: string }>>(
    {},
  );
  const [companionRequest, setCompanionRequest] = useState<
    { tab: "plan" | "queue" | "drafts"; seq: number } | undefined
  >(undefined);
  // Prompt-canvas leader keys (␣/ ␣F ␣A ␣H ␣J ␣M ␣E) and the confirm-first Compact/Clear chords.
  const [promptRequest, setPromptRequest] = useState<
    { action: PromptRequestAction; seq: number } | undefined
  >(undefined);
  const requestPrompt = (action: PromptRequestAction) => {
    setLeaderOpen(false);
    setFocusedPaneId("prompt");
    setPromptRequest((prev) => ({ action, seq: (prev?.seq ?? 0) + 1 }));
  };

  const promptEditorRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingChordRef = useRef<"g" | "s" | "w" | "t" | "u" | "v" | "a" | "z" | null>(null);
  /** When the bare `g` sequence was armed (timeoutlen 1000ms, K-09). */
  const pendingGAtRef = useRef(0);

  const [workspaceLayout, setWorkspaces] = useState<WorkspaceGroup[]>(() =>
    projectWorkspaces(snapshot),
  );
  const workspaces = refreshWorkspaceReadings(workspaceLayout, snapshot);
  const [trashItems, setTrashItems] = useState<TrashItemFixture[]>(() => projectTrash(snapshot));
  const [navFilterOpen, setNavFilterOpen] = useState(false);
  const [navFilterQuery, setNavFilterQuery] = useState("");
  const [activeT1, setActiveT1] = useState<string>(COCKPIT_IDS.main);
  const [navCursorId, setNavCursorId] = useState<string>(COCKPIT_IDS.main);
  const [closedT1Ids, setClosedT1Ids] = useState<string[]>([]);
  const [replyDocOpen, setReplyDocOpen] = useState(false);
  // The message a reader opened as a Doc (null = latest reply).
  const [replyDocKey, setReplyDocKey] = useState<string | null>(null);
  // Pane Run Config opens on; `␣A` (no approval) targets the delegated questions.
  const [runConfigPane, setRunConfigPane] = useState<"context" | undefined>(undefined);

  const [promptTarget, setPromptTarget] = useState<PromptTarget>("conv");
  const [promptPinned, setPromptPinned] = useState(false);
  const [promptVimMode, setPromptVimMode] = useState<"INSERT" | "NORMAL">("NORMAL");
  const mainSession = snapshot.sessions.find((s) => s.id === COCKPIT_IDS.main);
  const providerUpdateAvailable = Boolean(mainSession?.provider_update_available);
  const [inspectorPayload, setInspectorPayload] = useState<InspectorPayload | null>(null);

  // ACP records are authoritative for context, plan, pending items and status.
  // The unsent editor buffer/citations remain local, scoped to each wire id.
  const sessionId = targetSessionId(promptTarget, rootId);
  const targetIds = Object.keys(DESKTOP_TARGET_IDS) as PromptTarget[];
  const runningByTarget = Object.fromEntries(
    targetIds.map((target) => [
      target,
      snapshot.sessions.find((session) => session.id === targetSessionId(target, rootId))
        ?.status === "busy",
    ]),
  ) as Record<PromptTarget, boolean>;
  const [runConfigEdits, setRunConfigEdits] = useState<Record<string, SessionRunConfigState>>({});
  const runConfigs = Object.fromEntries(
    targetIds.map((target) => {
      const id = targetSessionId(target, rootId);
      return [target, { ...runConfigFromWire(snapshot, id), ...runConfigEdits[id] }];
    }),
  ) as Record<PromptTarget, SessionRunConfigState>;
  const editorSeed = (seed: CockpitSeed): Record<string, string> =>
    Object.fromEntries(
      targetIds.map((target) => [DESKTOP_TARGET_IDS[target], initialEditorDrafts(seed)[target]]),
    );
  const [draftBuffers, setDraftBuffers] = useState<Record<string, string>>(() =>
    editorSeed(reviewSeed),
  );
  const drafts = Object.fromEntries(
    targetIds.map((target) => [target, draftBuffers[targetSessionId(target, rootId)] ?? ""]),
  ) as Record<PromptTarget, string>;
  const setDrafts = (
    updater: (prev: Record<PromptTarget, string>) => Record<PromptTarget, string>,
  ) => {
    setDraftBuffers((prev) => {
      const next = updater(
        Object.fromEntries(
          targetIds.map((target) => [target, prev[targetSessionId(target, rootId)] ?? ""]),
        ) as Record<PromptTarget, string>,
      );
      return {
        ...prev,
        ...Object.fromEntries(
          targetIds.map((target) => [targetSessionId(target, rootId), next[target]]),
        ),
      };
    });
  };
  const [stagedCitationByTarget, setStagedCitationByTarget] = useState<
    Record<string, string | null>
  >({});
  const contextPct = contextPercent(snapshot, sessionId);
  const setContextPct: React.Dispatch<React.SetStateAction<number>> = (updater) => {
    const session = mock.snapshotPreview().sessions.find((s) => s.id === sessionId);
    if (!session) return;
    const percent = typeof updater === "function" ? updater(contextPct) : updater;
    mock.setPreviewContext(sessionId, Math.round(((session.context_size ?? 0) * percent) / 100));
  };
  const queueItems = projectPending(snapshot.queues.get(sessionId)?.queue ?? [], "queued");
  const draftItems = projectPending(snapshot.queues.get(sessionId)?.drafts ?? [], "draft");
  const changePending = (
    kind: "queue" | "drafts",
    updater: React.SetStateAction<PendingPromptItem[]>,
  ) => {
    const itemKind = kind === "queue" ? "queued" : "draft";
    const prev = projectPending(
      mock.snapshotPreview().queues.get(sessionId)?.[kind] ?? [],
      itemKind,
    );
    const next = typeof updater === "function" ? updater(prev) : updater;
    mock.replacePreviewQueue(sessionId, kind, pendingToWire(next, itemKind));
  };
  const setQueueItems: React.Dispatch<React.SetStateAction<PendingPromptItem[]>> = (updater) =>
    changePending("queue", updater);
  const setDraftItems: React.Dispatch<React.SetStateAction<PendingPromptItem[]>> = (updater) =>
    changePending("drafts", updater);
  const stagedCitation = stagedCitationByTarget[sessionId] ?? null;
  const setStagedCitation = (next: string | null) =>
    setStagedCitationByTarget((prev) => ({ ...prev, [sessionId]: next }));
  const sentLog: readonly { target: PromptTarget; text: string }[] = []; // user chunks now arrive over the mock timeline

  const [annotations, setAnnotations] = useState<DocAnnotation[]>([...INITIAL_PLAN_ANNOTATIONS]);
  const [browserCaptured, setBrowserCaptured] = useState(false);
  const approval = projectApprovals(snapshot, rootId)[0] ?? null;
  const showApproval = approval !== null;
  const approvalSeq = approval?.seq ?? 0;
  const [activeModal, setActiveModal] = useState<DesktopModalKind>(initialModal);
  useEffect(() => {
    if (activeModal !== "runconfig") setRunConfigPane(undefined);
  }, [activeModal]);
  const [leaderOpen, setLeaderOpenState] = useState(false);
  // R2-02: `data-desktop-leader` flips in the same keydown that arms or closes
  // the leader, so a surface router later in this event (or the next key)
  // never sees a stale value from a not-yet-run effect.
  const leaderOpenRef = useRef(false);
  const setLeaderOpen = useCallback((next: React.SetStateAction<boolean>) => {
    const open = typeof next === "function" ? next(leaderOpenRef.current) : next;
    leaderOpenRef.current = open;
    if (typeof document !== "undefined") document.documentElement.dataset.desktopLeader = open ? "armed" : "idle";
    setLeaderOpenState(open);
  }, []);
  // L60 theme picker: `␣UT` (current appearance) or a Settings theme slot.
  const [themePicker, setThemePicker] = useState<{ slot: "dark" | "light" | undefined } | null>(null);
  // L67: reachable shortcuts light their whole control while the leader is armed.
  const leaderSpotlight = useLeaderSpotlightState(leaderOpen, pendingChordRef);
  // `␣A` answer group (L64): the stage reports what waits; which-key shows the layer.
  const [approvalWaiting, setApprovalWaiting] = useState<ApprovalWaiting | null>(null);
  const [approvalGroupOpen, setApprovalGroupOpen] = useState(false);
  /** Opens the `␣A` layer; the stage opens Peek when it lands in the banner (L78). */
  /**
   * Delegated child questions (L64) the Prompt target waits on. R2-10 rule:
   * `␣A` always belongs to approvals; delegated questions are answered in Run
   * Configuration's Context pane, so `␣TR` opens it there while any wait. The
   * Prompt chip and which-key show `␣TR`; nothing shares a slot.
   */
  const delegatedWaiting = promptTarget === "conv" ? DELEGATED_INPUTS.length : 0;
  const openDelegatedAnswers = () => {
    pendingChordRef.current = null;
    setLeaderOpen(false);
    setRunConfigPane("context");
    setActiveModal("runconfig");
  };
  const openApprovalGroup = () => {
    pendingChordRef.current = "a";
    setApprovalGroupOpen(true);
    window.dispatchEvent(new CustomEvent(APPROVAL_GROUP_EVENT));
  };
  useEffect(() => {
    if (!leaderOpen) setApprovalGroupOpen(false);
  }, [leaderOpen]);
  // Surfaces with their own keymap (Review, Conversation reader) read this to
  // leave the leader's keys alone (FOCUS.md "Leader").
  useEffect(() => {
    document.documentElement.dataset.desktopLeader = leaderOpen ? "armed" : "idle";
  }, [leaderOpen]);
  // R2-02: surfaces disarm the leader through LEADER_DISARM_EVENT (no
  // synthetic Escape); the attribute never outlives the hub (story switches).
  useEffect(() => {
    const onDisarm = () => {
      pendingChordRef.current = null;
      setLeaderOpen(false);
    };
    window.addEventListener(LEADER_DISARM_EVENT, onDisarm);
    return () => {
      window.removeEventListener(LEADER_DISARM_EVENT, onDisarm);
      delete document.documentElement.dataset.desktopLeader;
    };
  }, [setLeaderOpen]);
  const [toast, setToast] = useState<string | null>(null);
  const [undoHandler, setUndoHandler] = useState<(() => void) | null>(null);

  const notifyWithUndo = (msg: string, undo?: () => void) => {
    setToast(msg);
    setUndoHandler(() => undo ?? null);
  };

  // L65: one hub-level confirm for interrupting actions that have no Prompt
  // to own their confirm (zoomed `⌘.`, `␣TL` reload). Undo toasts follow, they
  // never replace it.
  const [hubConfirm, setHubConfirm] = useState<{
    spec: ConfirmSpec;
    run: () => void;
    alternative?: (() => void) | undefined;
  } | null>(null);
  const runConfigCloseRef = useRef<(() => void) | null>(null);
  const [closedWorkTabs, setClosedWorkTabs] = useState<string[]>([]);
  const askConfirm = (spec: ConfirmSpec, run: () => void, alternative?: () => void) => {
    pendingChordRef.current = null;
    setLeaderOpen(false);
    setHubConfirm({ spec, run, alternative });
    setActiveModal("confirm");
  };

  const handleMoveOrReorderItem = (
    sourceWorkspaceId: string,
    itemId: string,
    targetWorkspaceId: string,
    targetItemId: string | null,
    position: "before" | "after" | "append",
  ) => {
    const prevSnapshot = workspaces;
    let movedItem: WorkspaceItem | null = null;
    const stripped = workspaces.map((ws) => {
      if (ws.id !== sourceWorkspaceId) return ws;
      const found = ws.items.find((i) => i.id === itemId);
      if (found) movedItem = found;
      return { ...ws, items: ws.items.filter((i) => i.id !== itemId) };
    });
    if (!movedItem) return;
    const itemToPlace: WorkspaceItem = movedItem;
    const next = stripped.map((ws) => {
      if (ws.id !== targetWorkspaceId) return ws;
      const items = [...ws.items];
      if (!targetItemId || position === "append") {
        items.push(itemToPlace);
      } else {
        const idx = items.findIndex((i) => i.id === targetItemId);
        if (idx < 0) items.push(itemToPlace);
        else items.splice(position === "before" ? idx : idx + 1, 0, itemToPlace);
      }
      return { ...ws, items };
    });
    setWorkspaces(next);
    const targetWsName =
      workspaces.find((w) => w.id === targetWorkspaceId)?.name ?? targetWorkspaceId;
    notifyWithUndo(
      sourceWorkspaceId === targetWorkspaceId
        ? `Reordered "${itemToPlace.title}" in ${targetWsName}`
        : `Moved "${itemToPlace.title}" → ${targetWsName}`,
      () => {
        setWorkspaces(prevSnapshot);
        setToast("Undid workspace move");
        setUndoHandler(null);
      },
    );
  };

  const handleCopyDraftToSession = (
    sourceWorkspaceId: string,
    draftItem: WorkspaceItem,
    targetSession: WorkspaceItem,
    moveToTrash: boolean,
  ) => {
    const prevDrafts = draftItems;
    const prevWorkspaces = workspaces;
    const prevTrash = trashItems;
    const copiedId = mock.nextPreviewId("copied");
    const body = draftItem.draftBody ?? `Imported from ${draftItem.title}`;
    setDraftItems((prev) => [
      { id: copiedId, kind: "draft", text: body, meta: `Copied from ${draftItem.title} (unsent)` },
      ...prev,
    ]);
    if (moveToTrash) {
      const wsName = workspaces.find((w) => w.id === sourceWorkspaceId)?.name ?? "Workspace";
      setWorkspaces((prev) =>
        prev.map((ws) =>
          ws.id === sourceWorkspaceId
            ? { ...ws, items: ws.items.filter((i) => i.id !== draftItem.id) }
            : ws,
        ),
      );
      setTrashItems((prev) => [
        {
          id: mock.nextPreviewId("trash"),
          kind: "draft",
          originalWorkspaceId: sourceWorkspaceId,
          originalWorkspaceName: wsName,
          title: draftItem.title,
          meta: "Moved to Session · 30d left",
        },
        ...prev,
      ]);
    }
    notifyWithUndo(
      moveToTrash
        ? `Moved "${draftItem.title}" → ${targetSession.title} Drafts (not sent)`
        : `Copied "${draftItem.title}" → ${targetSession.title} Drafts (not sent)`,
      () => {
        setDraftItems(prevDrafts);
        setWorkspaces(prevWorkspaces);
        setTrashItems(prevTrash);
        setToast("Undid Draft copy to Session");
        setUndoHandler(null);
      },
    );
  };

  const handlePromoteSessionDraftToWorkspace = (
    draftId: string,
    text: string,
    workspaceId: string,
  ) => {
    const prevWorkspaces = workspaces;
    const wsName = workspaces.find((w) => w.id === workspaceId)?.name ?? "Workspace";
    const slug =
      text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 26) || "session-draft";
    const newDoc: WorkspaceItem = {
      id: mock.nextPreviewId(`doc-promoted-${draftId}`),
      kind: "draft",
      title: `${slug}.md`,
      subtitle: "Promoted from Session Draft · synced",
      badge: "Doc",
      tone: "accent",
      draftBody: text,
    };
    setWorkspaces((prev) =>
      prev.map((ws) => (ws.id === workspaceId ? { ...ws, items: [...ws.items, newDoc] } : ws)),
    );
    notifyWithUndo(`Promoted Session Draft → ${wsName}/${newDoc.title}`, () => {
      setWorkspaces(prevWorkspaces);
      setToast("Undid Draft promotion");
      setUndoHandler(null);
    });
  };

  const handleRestoreTrashItem = (item: TrashItemFixture) => {
    if (item.kind === "session") mock.restorePreviewSession(item.id);
    setTrashItems((prev) => prev.filter((x) => x.id !== item.id));
    setWorkspaces((prev) =>
      prev.map((ws) =>
        ws.id === item.originalWorkspaceId
          ? {
              ...ws,
              items: [
                ...ws.items,
                {
                  id: item.kind === "session" ? item.id : mock.nextPreviewId("restored"),
                  kind: item.kind,
                  title: item.title,
                  subtitle: `Restored to ${ws.name}`,
                  badge: "Restored",
                  tone: "success",
                },
              ],
            }
          : ws,
      ),
    );
    notifyWithUndo(`Restored "${item.title}" back to ${item.originalWorkspaceName}`);
  };

  const visibleCount = visiblePaneCountForLayout(workLayout);
  const visiblePanes = panes.slice(0, visibleCount);
  // Re-measured on window resize and on root font-scale changes (R2-11/S-02).
  const { viewportW, fontScale: sidebarFontScale } = useViewportScale();
  // R2-11: the Work Stage keeps a reserved minimum — 360 design px at the
  // current scale, never under 440px. When the scaled Sidebar and Prompt
  // minimums cannot fit beside it (1280×800 at 100%), Sessions fold
  // automatically (a narrow window, like `␣ZS`); `␣ZS` / the toggle still
  // reopen them, and widening the window restores them.
  const workStageMinW = Math.max(WORK_STAGE_MIN_WIDTH, Math.round(360 * sidebarFontScale));
  const narrowWindow =
    Math.round((SIDEBAR_MIN_WIDTH + PROMPT_MIN_WIDTH) * sidebarFontScale) + workStageMinW > viewportW;
  useEffect(() => {
    if (narrowWindow) {
      setShowSidebarState((open) => {
        if (open) sidebarAutoFoldedRef.current = true;
        return false;
      });
    } else if (sidebarAutoFoldedRef.current) {
      sidebarAutoFoldedRef.current = false;
      setShowSidebarState(true);
    }
  }, [narrowWindow]);
  const effectiveSidebar = showSidebar && !zenMode && !promptZoomed && zoomedSlotId === null;
  const effectiveTopBar = showTopBar && !zenMode;
  const effectiveBottomBar = showBottomBar && !zenMode;
  // Standalone mode (FOCUS.md "Standalone items"): a workspace item that is not
  // a session and not attached to one (a draft document, remote browser or
  // desktop, a database) has no agent to talk to — it takes the whole work
  // stage with no Prompt and no session tab strip. Attached to a session, the
  // same surface is just one of that session's work-pane tabs.
  const activeWorkspaceItem = workspaces.flatMap((ws) => ws.items).find((i) => i.id === activeT1);
  const standaloneSurface: DesktopSurfaceId | null =
    activeWorkspaceItem &&
    activeWorkspaceItem.kind !== "session" &&
    !activeWorkspaceItem.id.startsWith("detached-")
      ? activeWorkspaceItem.kind === "remote"
        ? "browser"
        : activeWorkspaceItem.kind === "db"
          ? "db-prod"
          : activeWorkspaceItem.kind === "draft"
            ? "draft"
            : "plan"
      : null;
  const hasPrompt = zoomedSlotId === null && standaloneSurface === null;
  const openDraft: OpenDraftDoc | null =
    standaloneSurface === "draft" && activeWorkspaceItem
      ? {
          id: activeWorkspaceItem.id,
          title:
            draftEdits[activeWorkspaceItem.id]?.title ??
            activeWorkspaceItem.title.replace(/\.md$/, ""),
          body: draftEdits[activeWorkspaceItem.id]?.body ?? activeWorkspaceItem.draftBody ?? "",
          status: "Saved",
          breadcrumb: [
            workspaces.find((w) => w.items.some((i) => i.id === activeWorkspaceItem.id))?.name ??
              "Inbox",
          ],
          properties: [
            {
              key: "folder",
              value:
                workspaces.find((w) => w.items.some((i) => i.id === activeWorkspaceItem.id))
                  ?.name ?? "Inbox",
              icon: <FolderOutlined />,
            },
            {
              key: "tags",
              value:
                activeWorkspaceItem.id === "doc-book-spec" ? "#garden  #design" : "#ovh  #network",
              icon: <LocalOfferOutlined />,
            },
            { key: "updated", value: "Today 14:20 · autosaved", icon: <ScheduleOutlined /> },
            {
              key: "sync",
              value: activeWorkspaceItem.subtitle.replace(/^Draft · /, ""),
              icon: <CloudDoneOutlined />,
            },
          ],
          onTitleChange: (title) =>
            setDraftEdits((prev) => ({
              ...prev,
              [activeWorkspaceItem.id]: { ...prev[activeWorkspaceItem.id], title },
            })),
          onBodyChange: (body) =>
            setDraftEdits((prev) => ({
              ...prev,
              [activeWorkspaceItem.id]: { ...prev[activeWorkspaceItem.id], body },
            })),
        }
      : null;
  // Minimum widths: below these the pane's bars would wrap or truncate row
  // metadata, so the work stage shrinks instead (FOCUS.md "Pane minimums").
  // The sidebar's width is authored at the default font scale and grows with
  // it (L50): at 100% its rows get the same room as at 65%, never stubs.
  const wantSidebarW = Math.max(
    Math.round(SIDEBAR_MIN_WIDTH * sidebarFontScale),
    Math.min(Math.round(sidebarWidth * sidebarFontScale), Math.round(viewportW * 0.34)),
  );
  // The Prompt is authored at the default scale too and grows with it (S-02):
  // at 100% its target selector, companion bar and queue header keep the
  // room they have at 65% instead of being crushed into a frozen 360px.
  const wantPromptW = Math.max(
    Math.round(PROMPT_MIN_WIDTH * sidebarFontScale),
    Math.min(Math.round(promptWidth * sidebarFontScale), Math.round(viewportW * 0.44)),
  );
  // R2-11: the Work Stage keeps a reserved minimum (a viewport limit, L50 — not
  // font-scaled past 1×). When Sidebar + Prompt would take more, both shrink
  // proportionally, never below their authored (unscaled) minimums.
  const { sidebarW: effectiveSidebarW, promptW: effectivePromptW } = fitSidePanes({
    viewportW,
    sidebarW: effectiveSidebar ? wantSidebarW : 0,
    promptW: hasPrompt && !promptZoomed ? wantPromptW : 0,
    sidebarMin: SIDEBAR_MIN_WIDTH,
    promptMin: PROMPT_MIN_WIDTH,
    stageMin: workStageMinW,
    fallbackSidebarW: wantSidebarW,
    fallbackPromptW: wantPromptW,
  });

  const visibleSplitters: CockpitSplitterId[] = [
    ...(effectiveSidebar && hasPrompt ? (["sidebar-prompt"] as const) : []),
    ...(hasPrompt && !promptZoomed ? (["prompt-work"] as const) : []),
    ...(!promptZoomed &&
    !zoomedSlotId &&
    (workLayout === "1x2" || workLayout === "1+2" || workLayout === "2x2")
      ? (["work-col"] as const)
      : []),
    ...(!promptZoomed &&
    !zoomedSlotId &&
    (workLayout === "2x1" || workLayout === "1+2" || workLayout === "2x2")
      ? (["work-row"] as const)
      : []),
  ];

  const resolvePreferredSplitter = (
    preferAxis?: "vertical" | "horizontal",
  ): CockpitSplitterId | null => {
    if (preferAxis === "horizontal") {
      return visibleSplitters.includes("work-row") ? "work-row" : null;
    }
    if (focusedPaneId === "nav" && visibleSplitters.includes("sidebar-prompt"))
      return "sidebar-prompt";
    if (focusedPaneId === "prompt" && visibleSplitters.includes("prompt-work"))
      return "prompt-work";
    if (isWorkPaneId(focusedPaneId)) {
      if (visibleSplitters.includes("work-col")) return "work-col";
      if (preferAxis !== "vertical" && visibleSplitters.includes("work-row")) return "work-row";
      if (visibleSplitters.includes("prompt-work")) return "prompt-work";
    }
    return visibleSplitters[0] ?? null;
  };

  const adjustSplitter = (id: CockpitSplitterId, dir: -1 | 1, fast = false) => {
    if (id === "sidebar-prompt") {
      setSidebarWidth((w) => clampNum(w + dir * (fast ? 64 : 24), SIDEBAR_MIN_WIDTH, 420));
    } else if (id === "prompt-work") {
      setPromptWidth((w) => clampNum(w + dir * (fast ? 64 : 24), PROMPT_MIN_WIDTH, 620));
    } else if (id === "work-col") {
      setWorkColRatio((r) =>
        clampNum(Number((r + dir * (fast ? 0.1 : 0.04)).toFixed(3)), 0.25, 0.75),
      );
    } else {
      setWorkRowRatio((r) =>
        clampNum(Number((r + dir * (fast ? 0.1 : 0.04)).toFixed(3)), 0.25, 0.75),
      );
    }
  };

  const resetSplitter = (id: CockpitSplitterId) => {
    if (id === "sidebar-prompt") {
      const prev = sidebarWidth;
      setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
      notifyWithUndo(`Reset Sidebar width → ${String(DEFAULT_SIDEBAR_WIDTH)}px`, () => {
        setSidebarWidth(prev);
        setToast("Restored Sidebar width");
        setUndoHandler(null);
      });
    } else if (id === "prompt-work") {
      const prev = promptWidth;
      setPromptWidth(DEFAULT_PROMPT_WIDTH);
      notifyWithUndo(`Reset Prompt width → ${String(DEFAULT_PROMPT_WIDTH)}px`, () => {
        setPromptWidth(prev);
        setToast("Restored Prompt width");
        setUndoHandler(null);
      });
    } else if (id === "work-col") {
      const prev = workColRatio;
      const target = workLayout === "1+2" ? DEFAULT_WORK_COL_RATIO : 0.5;
      setWorkColRatio(target);
      notifyWithUndo(`Reset Work columns → ${String(Math.round(target * 100))}%`, () => {
        setWorkColRatio(prev);
        setToast("Restored Work column split");
        setUndoHandler(null);
      });
    } else {
      const prev = workRowRatio;
      setWorkRowRatio(DEFAULT_WORK_ROW_RATIO);
      notifyWithUndo("Reset Work rows → 50% / 50%", () => {
        setWorkRowRatio(prev);
        setToast("Restored Work row split");
        setUndoHandler(null);
      });
    }
  };

  const isWorkPaneId = (id: FocusTargetId): id is WorkPaneSlot["id"] =>
    id === "pane-1" || id === "pane-2" || id === "pane-3" || id === "pane-4";

  const focusWorkPane = (paneId: WorkPaneSlot["id"], forceBind = false) => {
    setFocusedPaneId(paneId);
    const slot = panes.find((p) => p.id === paneId);
    if (slot && isWritableSurface(slot.surface) && (!promptPinned || forceBind)) {
      setPromptTarget(slot.surface);
    }
  };

  const applyLayout = (next: WorkStageLayout) => {
    setZoomedSlotId(null);
    setPromptZoomed(false);
    setWorkLayout(next);
    if (
      next === "2x2" &&
      typeof window !== "undefined" &&
      // R3-12: 1520 design px, scaled like every other width (L50).
      viewportW < Math.round(1520 * sidebarFontScale) &&
      showSidebar
    ) {
      setShowSidebar(false);
      notifyWithUndo("Switched to 2×2 Grid (Sidebar auto-folded for breathing room)", () => {
        setShowSidebar(true);
        setToast("Restored Sidebar");
        setUndoHandler(null);
      });
    }
    const nextCount = visiblePaneCountForLayout(next);
    if (isWorkPaneId(focusedPaneId)) {
      const idx = panes.findIndex((p) => p.id === focusedPaneId);
      if (idx >= nextCount) {
        setFocusedPaneId("pane-1");
      }
    }
  };

  const selectPaneSurface = (
    paneId: WorkPaneSlot["id"],
    surface: DesktopSurfaceId,
    preserveFocus = false,
  ) => {
    setClosedWorkTabs((prev) => (prev.includes(surface) ? prev.filter((id) => id !== surface) : prev));
    setPanes((prev) => prev.map((p) => (p.id === paneId ? { ...p, surface } : p)));
    if (!preserveFocus) setFocusedPaneId(paneId);
    if (isWritableSurface(surface) && !promptPinned) {
      setPromptTarget(surface);
    }
  };

  const openSurfaceSmart = (surface: DesktopSurfaceId, preserveFocus = false) => {
    setClosedWorkTabs((prev) => (prev.includes(surface) ? prev.filter((id) => id !== surface) : prev));
    const visibleMatch = panes
      .slice(0, visiblePaneCountForLayout(workLayout))
      .find((p) => p.surface === surface);
    if (visibleMatch) {
      if (preserveFocus) {
        if (isWritableSurface(visibleMatch.surface) && !promptPinned)
          setPromptTarget(visibleMatch.surface);
      } else {
        focusWorkPane(visibleMatch.id);
      }
      return;
    }
    const targetPaneId: WorkPaneSlot["id"] =
      isWorkPaneId(focusedPaneId) && panes.findIndex((p) => p.id === focusedPaneId) < visibleCount
        ? focusedPaneId
        : "pane-1";
    selectPaneSurface(targetPaneId, surface, preserveFocus);
  };

  const reviewSettings: DesktopReviewSettings = {
    scenario: reviewSeed.scenario,
    provider: providerId,
    preset: reviewSeed.preset ?? demoPreset(providerId).id,
    transcript: transcriptCase,
    layout: workLayout,
    stage: activeModal,
  };
  const reseed = (seed: CockpitSeed, discardEditor: boolean) => {
    resetDesktopMock(mock, seed);
    const fresh = mock.snapshotPreview();
    setReviewSeed(seed);
    setRootId(COCKPIT_IDS.main);
    setActiveT1(COCKPIT_IDS.main);
    setNavCursorId(COCKPIT_IDS.main);
    setWorkspaces(projectWorkspaces(fresh));
    setTrashItems(projectTrash(fresh));
    setRunConfigEdits({});
    setDetachedIds([]);
    setInspectorPayload(null);
    selectCall(null);
    setToast(null);
    setUndoHandler(null);
    if (discardEditor) {
      setDraftBuffers(editorSeed(seed));
      setStagedCitationByTarget({});
      setAnnotations([...INITIAL_PLAN_ANNOTATIONS]);
    }
  };
  const applyReviewSettings = (next: DesktopReviewSettings) => {
    const dataChanged =
      next.scenario !== reviewSettings.scenario ||
      next.provider !== providerId ||
      next.preset !== reviewSettings.preset ||
      next.transcript !== transcriptCase;
    if (dataChanged) {
      reseed(seedFromDesktopSettings(next), next.scenario !== reviewSeed.scenario);
      openSurfaceSmart("conv");
      setPromptTarget("conv");
    }
    if (next.layout !== workLayout) applyLayout(next.layout);
    if (next.stage !== activeModal) {
      setInspectorPayload(null);
      setActiveModal(next.stage);
    }
  };
  const applyReviewAction = (action: DesktopReviewAction) => {
    if (action === "reset") {
      reseed(reviewSeed, true);
      setToast("Restored selected mock fixture");
      setUndoHandler(null);
    } else {
      setRootId(COCKPIT_IDS.main);
      setActiveT1(COCKPIT_IDS.main);
      setActiveModal("none");
      setInspectorPayload(null);
      openSurfaceSmart("conv");
      runDesktopAction(mock, action);
    }
  };
  useDesktopReviewRuntime({
    current: reviewSettings,
    onSettings: applyReviewSettings,
    onAction: applyReviewAction,
  });

  const handleSelectAttachedChild = (child: AttachedChildSession) => {
    openSurfaceSmart(child.id);
  };

  const handleClosePane = (paneId: WorkPaneSlot["id"]) => {
    const currentCount = visiblePaneCountForLayout(workLayout);
    if (currentCount <= 1) return;
    const prevLayout = workLayout;
    const prevPanes = panes;
    const idx = panes.findIndex((p) => p.id === paneId);
    if (idx < 0 || idx >= currentCount) return;

    const visibleSurfaces = panes.slice(0, currentCount).map((p) => p.surface);
    const closedSurface = visibleSurfaces[idx] ?? "conv";
    const remaining = visibleSurfaces.filter((_, i) => i !== idx);
    const hiddenSurfaces = panes.slice(currentCount).map((p) => p.surface);
    const reordered = [...remaining, ...hiddenSurfaces, closedSurface];

    const nextLayout: WorkStageLayout =
      workLayout === "2x2" ? "1+2" : workLayout === "1+2" ? "1x2" : "1";

    setZoomedSlotId(null);
    setWorkLayout(nextLayout);
    setPanes((prev) => prev.map((p, i) => ({ ...p, surface: reordered[i] ?? p.surface })));
    setFocusedPaneId("pane-1");
    const nextLead = reordered[0];
    if (nextLead && isWritableSurface(nextLead) && !promptPinned) {
      setPromptTarget(nextLead);
    }
    notifyWithUndo(`Closed Pane [${String(idx + 1)}] (session stays alive in background)`, () => {
      setWorkLayout(prevLayout);
      setPanes(prevPanes);
      setFocusedPaneId(paneId);
      setToast("Restored closed tile");
      setUndoHandler(null);
    });
  };

  const handleSwapWithMaster = (paneId: WorkPaneSlot["id"]) => {
    if (paneId === "pane-1") return;
    const pane1 = panes.find((p) => p.id === "pane-1");
    const target = panes.find((p) => p.id === paneId);
    if (!pane1 || !target) return;
    setPanes((prev) =>
      prev.map((p) => {
        if (p.id === "pane-1") return { ...p, surface: target.surface };
        if (p.id === paneId) return { ...p, surface: pane1.surface };
        return p;
      }),
    );
    setFocusedPaneId("pane-1");
    if (isWritableSurface(target.surface) && !promptPinned) {
      setPromptTarget(target.surface);
    }
    notifyWithUndo(`Swapped Pane [${String(target.slotNumber)}] ↔ Master Pane [1]`);
  };

  const handleDropTabOnPane = (
    paneId: WorkPaneSlot["id"],
    tabId: DesktopSurfaceId,
    edge: "center" | "right" | "bottom",
  ) => {
    const prevLayout = workLayout;
    const prevPanes = panes;
    const label = metas[tabId as PromptTarget]?.shortLabel ?? tabId;
    if (edge === "right") {
      setZoomedSlotId(null);
      setWorkLayout("1x2");
      setPanes((prev) => prev.map((p) => (p.id === "pane-2" ? { ...p, surface: tabId } : p)));
      setFocusedPaneId("pane-2");
      if (isWritableSurface(tabId) && !promptPinned) setPromptTarget(tabId);
      notifyWithUndo(`Tiled ${label} into 1×2 Pane [2]`, () => {
        setWorkLayout(prevLayout);
        setPanes(prevPanes);
        setFocusedPaneId("pane-1");
        setToast("Undid 1×2 tile drop");
        setUndoHandler(null);
      });
      return;
    }
    if (edge === "bottom") {
      setZoomedSlotId(null);
      setWorkLayout("2x1");
      setPanes((prev) => prev.map((p) => (p.id === "pane-2" ? { ...p, surface: tabId } : p)));
      setFocusedPaneId("pane-2");
      if (isWritableSurface(tabId) && !promptPinned) setPromptTarget(tabId);
      notifyWithUndo(`Tiled ${label} into 2×1 Pane [2]`, () => {
        setWorkLayout(prevLayout);
        setPanes(prevPanes);
        setFocusedPaneId("pane-1");
        setToast("Undid 2×1 tile drop");
        setUndoHandler(null);
      });
      return;
    }
    selectPaneSurface(paneId, tabId);
    notifyWithUndo(`Placed ${label} into ${paneId.toUpperCase()}`, () => {
      setWorkLayout(prevLayout);
      setPanes(prevPanes);
      setToast("Undid tile swap");
      setUndoHandler(null);
    });
  };

  const handleDetachSession = (childId: PromptTarget, targetWorkspaceId = "ws-cardea") => {
    if (childId === "conv" || detachedIds.includes(childId)) return;
    const meta = metas[childId];
    const prevWorkspaces = workspaces;
    const prevDetachedIds = detachedIds;
    const targetWsName = workspaces.find((w) => w.id === targetWorkspaceId)?.name ?? "Workspace";

    const standaloneItem: WorkspaceItem = {
      id: `detached-${childId}`,
      kind: "session",
      title: meta.label,
      subtitle: meta.host,
      badge: meta.status,
      tone: meta.tone,
      running: meta.running,
      provenance: meta.provenance,
    };

    const nextWorkspaces = workspaces.map((ws) => {
      const updatedItems = ws.items.map((item) => {
        if (item.id !== COCKPIT_IDS.main || !item.attachedChildren) return item;
        const remaining = item.attachedChildren.filter((c) => c.id !== childId);
        const wCount = remaining.filter((c) => c.relation === "spawned").length;
        const fCount = remaining.filter((c) => c.relation === "forked").length;
        const nextBadge =
          [wCount > 0 ? `${String(wCount)}w` : "", fCount > 0 ? `${String(fCount)}f` : ""]
            .filter(Boolean)
            .join(" · ") || "Live";
        return {
          ...item,
          badge: nextBadge,
          attachedChildren: remaining,
        };
      });
      if (ws.id !== targetWorkspaceId) {
        return { ...ws, items: updatedItems };
      }
      const mainIdx = updatedItems.findIndex((i) => i.id === COCKPIT_IDS.main);
      const withStandalone = [...updatedItems];
      if (mainIdx >= 0) withStandalone.splice(mainIdx + 1, 0, standaloneItem);
      else withStandalone.push(standaloneItem);
      return { ...ws, items: withStandalone };
    });

    setWorkspaces(nextWorkspaces);
    setDetachedIds((prev) => [...prev, childId]);
    notifyWithUndo(`Detached "${meta.shortLabel}" → standalone Session in ${targetWsName}`, () => {
      setWorkspaces(prevWorkspaces);
      setDetachedIds(prevDetachedIds);
      setToast(`Re-attached "${meta.shortLabel}" under parent session`);
      setUndoHandler(null);
    });
  };

  const handlePromoteBtwToFork = (lastQuestion: string) => {
    setBtwOpen(false);
    if (lastQuestion.trim()) {
      setDrafts((prev) => ({ ...prev, fork1: lastQuestion.trim() }));
    }
    setZoomedSlotId(null);
    setPromptZoomed(false);
    const existingFork = panes
      .slice(0, visiblePaneCountForLayout(workLayout))
      .find((p) => p.surface === "fork1");
    if (existingFork) {
      setFocusedPaneId(existingFork.id);
      setPromptTarget("fork1");
    } else {
      if (workLayout === "1") setWorkLayout("1x2");
      setPanes((prev) => prev.map((p) => (p.id === "pane-2" ? { ...p, surface: "fork1" } : p)));
      setFocusedPaneId("pane-2");
      setPromptTarget("fork1");
    }
    notifyWithUndo("Promoted ephemeral BTW → Attached Fork #1 (Pane [2] · Prompt bound)");
  };

  const handleStopTurn = () => {
    if (!runningByTarget[promptTarget]) return;
    const meta = metas[promptTarget];
    mock.cancelPreviewTurn(sessionId);
    notifyWithUndo(`Stopped active turn on ${meta.shortLabel}`, () => {
      mock.focusPreviewSession(sessionId);
      mock.streamStep();
      setToast(`Resumed ${meta.shortLabel}`);
      setUndoHandler(null);
    });
  };

  const handleCompact = () => {
    const prevPct = contextPct;
    const nextPct = Math.max(12, Math.round(prevPct * 0.36));
    setContextPct(nextPct);
    notifyWithUndo(`Compacted context (${String(prevPct)}% → ${String(nextPct)}%)`, () => {
      setContextPct(prevPct);
      setToast("Restored pre-compaction context checkpoint");
      setUndoHandler(null);
    });
  };

  const handleClearConversation = () => {
    const prevPct = contextPct;
    const meta = metas[promptTarget];
    mock.clearPreviewContext(sessionId);
    notifyWithUndo(`Cleared conversation context for ${meta.shortLabel}`, () => {
      setContextPct(prevPct);
      setToast(`Restored context reading for ${meta.shortLabel}`);
      setUndoHandler(null);
    });
  };

  const handleSchedule = () => {
    const body =
      drafts[promptTarget].trim() || `Scheduled check for ${metas[promptTarget].shortLabel}`;
    const id = mock.nextPreviewId("scheduled");
    setDraftItems((prev) => [
      {
        id,
        kind: "draft",
        text: body,
        meta: "Scheduled · 09:00 UTC",
        wire: {
          id,
          text: body,
          content: [{ type: "text", text: body }],
          schedule: { fire_at_ms: DEMO_NOW + 3_900_000, delivery: "back" },
        },
      },
      ...prev,
    ]);
    if (drafts[promptTarget].trim()) {
      setDrafts((prev) => ({ ...prev, [promptTarget]: "" }));
    }
    notifyWithUndo("Scheduled prompt for 09:00 UTC (saved in Drafts)");
  };

  const handleReloadSession = () => {
    const meta = metas[promptTarget];
    notifyWithUndo(
      `Reloaded ${meta.provider} runtime for ${meta.shortLabel} (transcript preserved)`,
    );
  };
  /** `␣TL` (L65/L56): reloading a runtime always confirms, with its cache facts. */
  const confirmReloadSession = () => {
    const meta = metas[promptTarget];
    const running = Boolean(runningByTarget[promptTarget]);
    // L56: a cold cache has nothing to lose, so no warning fact (L-02).
    const cache = SESSION_CACHE[promptTarget];
    askConfirm(
      {
        title: `Reload the ${meta.provider} runtime?`,
        subtitle: meta.label,
        facts: [
          { label: "Stops", value: running ? "The running turn" : "Nothing is running" },
          cache.state === "cold"
            ? { label: "Prompt cache", value: "Already cold · nothing to rebuild" }
            : { label: "Prompt cache", value: `Rebuilt on the next turn · ${cacheFactsLine(cache)}`, tone: "warning" },
          { label: "Keeps", value: "Transcript, queue and drafts" },
        ],
        confirmLabel: "Reload",
        // L65/L56: the cache-keeping alternative, like every cache confirm.
        alternativeLabel: cache.state === "cold" ? undefined : "Fork instead",
      },
      handleReloadSession,
      () => notifyWithUndo(`Forked ${meta.shortLabel} → Fork #2 (cache kept, runtime untouched)`),
    );
  };
  /** `⌘.` with no Prompt on screen (zoomed or standalone): same L65 confirm. */
  const confirmStopTurn = () => {
    if (!runningByTarget[promptTarget]) return;
    const meta = metas[promptTarget];
    askConfirm(
      {
        title: "Stop the running turn?",
        subtitle: meta.label,
        facts: [
          { label: "Stops", value: "The current turn and its tool calls" },
          { label: "Keeps", value: "Transcript, queue and drafts" },
        ],
        confirmLabel: "Stop",
        againLabel: "⌘.",
        matchAgain: (e) => (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === ".",
      },
      handleStopTurn,
    );
  };

  const handleApplyProviderUpdate = () => {
    const pending = mainSession?.provider_update_available;
    if (!pending) return;
    mock.applyPreviewProviderUpdate(COCKPIT_IDS.main);
    notifyWithUndo(
      `Updated ${mainSession.provider} ${mainSession.provider_version} → ${pending.version} on ${mainSession.machine_id}`,
    );
  };

  const jumpToSlot = (slotNum: 1 | 2 | 3 | 4) => {
    const targetId = `pane-${String(slotNum)}` as WorkPaneSlot["id"];
    setZoomedSlotId(null);
    setPromptZoomed(false);
    if (slotNum > visiblePaneCountForLayout(workLayout)) {
      const expandLayout: WorkStageLayout = slotNum === 2 ? "1x2" : slotNum === 3 ? "1+2" : "2x2";
      applyLayout(expandLayout);
    }
    focusWorkPane(targetId);
  };

  const runLeaderAction = (action: string) => {
    pendingChordRef.current = null;
    setLeaderOpen(false);
    if (action === "btw") setBtwOpen((v) => !v);
    else if (action === "layout-menu") setLayoutMenuOpen(true);
    else if (action === "create") {
      setShowSidebar(true);
      setSidebarView("workspaces");
      setCreateMenuOpen(true);
    } else if (action === "new-tab") setActiveModal("picker");
    else if (action === "target-menu") setTargetMenuOpen(true);
    else if (action.startsWith("companion-")) {
      setFocusedPaneId("prompt");
      const tab = action.slice(10) as "plan" | "queue" | "drafts";
      setCompanionRequest((prev) => ({ tab, seq: (prev?.seq ?? 0) + 1 }));
    } else if (action.startsWith("view-")) {
      setShowSidebar(true);
      setSidebarView(action.slice(5) as SidebarView);
      setFocusedPaneId("nav");
    } else if (action === "layout-cycle") {
      const idx = LAYOUT_CYCLE.indexOf(workLayout);
      const next = LAYOUT_CYCLE[(idx + 1) % LAYOUT_CYCLE.length] ?? "1";
      applyLayout(next);
    } else if (action === "split-v") applyLayout(workLayout === "1x2" ? "1" : "1x2");
    else if (action === "split-h") applyLayout(workLayout === "2x1" ? "1" : "2x1");
    else if (action === "zoom") {
      if (focusedPaneId === "prompt") {
        setZoomedSlotId(null);
        setPromptZoomed((v) => !v);
      } else {
        const targetSlot: WorkPaneSlot["id"] = isWorkPaneId(focusedPaneId)
          ? focusedPaneId
          : "pane-1";
        setPromptZoomed(false);
        setZoomedSlotId((z) => (z === targetSlot ? null : targetSlot));
      }
    } else if (action === "resize") {
      setActiveSplitter((cur) => (cur ? null : resolvePreferredSplitter()));
    } else if (action === "close-pane") {
      if (isWorkPaneId(focusedPaneId)) handleClosePane(focusedPaneId);
    } else if (action === "swap-master") {
      if (isWorkPaneId(focusedPaneId)) handleSwapWithMaster(focusedPaneId);
    } else if (action === "sidebar") setShowSidebar((v) => !v);
    else if (action === "topbar") {
      // `␣TT` focuses the Top bar (FOCUS.md "Top bar"; a group doubles its key
      // to focus its surface). A hidden bar is shown first.
      setShowTopBar(true);
      setZenMode(false);
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("[data-ui-sidebar-toggle]")?.focus({ preventScroll: true }),
      );
    }
    else if (action === "statusbar") setShowBottomBar((v) => !v);
    else if (action === "zen") setZenMode((v) => !v);
    else if (action === "expand-all") {
      setShowSidebar(true);
      setZoomedSlotId(null);
      setPromptZoomed(false);
      setZenMode(false);
    } else if (action === "palette") setActiveModal("palette");
    else if (action === "fork") notifyWithUndo(`Forked session → Fork #2`);
    else if (action === "agents") dispatchStageLeader("g");
    else if (action === "work-overflow") dispatchStageLeader("wo");
    else if (action === "detach") dispatchStageLeader("wd");
    else if (action === "review") openSurfaceSmart("review");
    else if (action === "files") {
      if (hasPrompt) requestPrompt("reference");
    } else if (action === "queue-pause") window.dispatchEvent(new Event(QUEUE_TOGGLE_DRAIN_EVENT));
    else if (action === "tabs-group") sidebarFlows.openTabsGroup();
    else if (action === "tabs-overflow") sidebarFlows.openTabsOverflow();
    else if (action === "theme") setThemePicker({ slot: undefined });
    else if (action === "approval") {
      applyReviewAction("approval");
    } else if (action === "workspace") setActiveModal("workspace");
    else if (action === "usage") setActiveModal("usage");
    else if (action === "updates") setActiveModal("providers");
    else if (action === "reload") confirmReloadSession();
    else if (action === "schedule") handleSchedule();
    else if (action === "runconfig") {
      // R2-10: while delegated questions wait, `␣TR` lands on them (Context pane).
      if (delegatedWaiting > 0) setRunConfigPane("context");
      setActiveModal("runconfig");
    }
    else if (action === "pin") setPromptPinned((v) => !v);
    else if (action === "prompt") {
      setZoomedSlotId(null);
      setFocusedPaneId("prompt");
      requestAnimationFrame(() => promptEditorRef.current?.focus());
    } else if (action === "picker") setActiveModal("picker");
  };

  const allWorkspaceItems = workspaces.flatMap((ws) => ws.items);
  const filteredNavItems = navFilterQuery.trim()
    ? allWorkspaceItems.filter((item) => {
        const q = navFilterQuery.trim().toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          (item.badge?.toLowerCase().includes(q) ?? false)
        );
      })
    : allWorkspaceItems;

  // L-23: one stable `window` listener; it always runs the latest render's
  // handler (no re-subscribe per render, no stale closure).
  const hubKeyRef = useRef<((event: KeyboardEvent) => void) | null>(null);
  // Keyboard Resize mode is an exclusive layer for every other router (R2-04).
  const resizeLayerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => hubKeyRef.current?.(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  /** Exclusive Keyboard Resize Mode (`␣WR`): h/l/j/k/Arrows resize, Shift fast, 0/= reset, Tab cycles borders, Enter/Esc exits. */
  const handleResizeKey = (event: KeyboardEvent, current: CockpitSplitterId): void => {
      if (!visibleSplitters.includes(current)) {
        setActiveSplitter(null);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const lk = event.key.toLowerCase();
      if (event.key === "Escape" || event.key === "Enter") {
        setActiveSplitter(null);
        return;
      }
      if (event.key === "Tab") {
        const idx = visibleSplitters.indexOf(current);
        const nextIdx =
          (idx + (event.shiftKey ? -1 : 1) + visibleSplitters.length) % visibleSplitters.length;
        setActiveSplitter(visibleSplitters[nextIdx] ?? null);
        return;
      }
      if (event.key === "0" || event.key === "=") {
        resetSplitter(current);
        return;
      }
      if (lk === "h" || event.key === "ArrowLeft" || lk === "l" || event.key === "ArrowRight") {
        const dir: -1 | 1 = lk === "h" || event.key === "ArrowLeft" ? -1 : 1;
        const targetId: CockpitSplitterId =
          current === "work-row" && visibleSplitters.includes("work-col")
            ? "work-col"
            : current;
        if (targetId !== current) setActiveSplitter(targetId);
        adjustSplitter(targetId, dir, event.shiftKey);
        return;
      }
      if (lk === "k" || event.key === "ArrowUp" || lk === "j" || event.key === "ArrowDown") {
        const dir: -1 | 1 = lk === "k" || event.key === "ArrowUp" ? -1 : 1;
        if (visibleSplitters.includes("work-row")) {
          if (current !== "work-row") setActiveSplitter("work-row");
          adjustSplitter("work-row", dir, event.shiftKey);
        }
        return;
      }
    };
  const onHubKeyDown = (event: KeyboardEvent): void => {
      // C-02: one ownership rule for the hub, the one leader dispatcher.
      // IME composition, an inner owner that already used the key, and every
      // exclusive layer (any ModalLayer, MUI menu, the theme picker, BTW, the
      // inspector) win before any global chord runs (C-03: modal guard first).
      // `defaultPrevented`: an inner owner already used this key. Only owners
      // that consumed a key may call preventDefault (R2-01: the Prototype Lab
      // no longer listens for keys at all).
      if (event.isComposing || imeOwnsKey(event) || event.defaultPrevented) return;
      if (
        activeModal !== "none" ||
        btwOpen ||
        inspectorPayload !== null ||
        themePicker !== null ||
        // Keyboard Resize mode marks itself exclusive (R2-04) but is the hub's own layer.
        exclusiveLayerOpen(resizeLayerRef.current)
      )
        return;
      // Exclusive Keyboard Resize Mode (`␣WR`) comes before every global chord;
      // browser/OS chords still reach Chrome (C-03).
      if (activeSplitter !== null) {
        if (isBrowserChord(event)) return;
        handleResizeKey(event, activeSplitter);
        return;
      }
      const inText = isEditableTarget(event.target);
      // Workspace prefix (FOCUS.md collision policy): `⌘K` on macOS, `Alt+K`
      // elsewhere (Chrome owns Ctrl+K there). Works from fields too.
      if (
        event.code === "KeyK" &&
        !event.shiftKey &&
        !event.ctrlKey &&
        (isMac ? event.metaKey && !event.altKey : event.altKey && !event.metaKey)
      ) {
        event.preventDefault();
        pendingChordRef.current = null;
        setLeaderOpen((v) => !v);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.code === "KeyP") {
        event.preventDefault();
        setLeaderOpen(false);
        pendingChordRef.current = null;
        setActiveModal("palette");
        return;
      }
      // R3-06: `Mod+,` is the browser's own Settings (chromeShortcutPolicy /
      // macShortcutPolicy) and always passes through; Settings is `␣,`.
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key === ".") {
        // `Mod+.` stops from anywhere; L65: always through a confirm.
        event.preventDefault();
        if (event.repeat) return;
        if (hasPrompt) requestPrompt("stop");
        else confirmStopTurn();
        return;
      }
      // `Mod+Shift+.` Compact and `Mod+Shift+L` Clear belong to the Prompt
      // (FOCUS.md: only while it owns focus); with no Prompt they do nothing.
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        !event.altKey &&
        (event.key === "." || event.key === ">" || event.code === "KeyL")
      ) {
        if (!hasPrompt || focusedPaneId !== "prompt" || event.repeat) return;
        event.preventDefault();
        requestPrompt(event.code === "KeyL" ? "clear" : "compact");
        return;
      }
      // Quick-Resize (`Alt+Shift+H/L/J/K`) from Normal; a field keeps its
      // own Option/Alt characters.
      if (!inText && event.altKey && event.shiftKey && !event.metaKey && !event.ctrlKey) {
        const lk = physicalKey(event).toLowerCase();
        if (lk === "h" || lk === "l") {
          const targetId = resolvePreferredSplitter("vertical");
          if (targetId) {
            event.preventDefault();
            adjustSplitter(targetId, lk === "h" ? -1 : 1, false);
          }
          return;
        }
        if (lk === "k" || lk === "j") {
          const targetId = resolvePreferredSplitter("horizontal");
          if (targetId) {
            event.preventDefault();
            adjustSplitter(targetId, lk === "k" ? -1 : 1, false);
          }
          return;
        }
      }

      // Window motion `Ctrl-H/J/K/L` (INTENTIONAL_CHROME_VIM_OVERRIDES) from
      // Normal only: inside a field Ctrl-H/K keep their editing meaning.
      if (!inText && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        const lk = physicalKey(event).toLowerCase();
        if (lk === "h" || lk === "j" || lk === "k" || lk === "l") {
          event.preventDefault();
          const next = resolveSpatialNext(
            focusedPaneId,
            lk,
            workLayout,
            effectiveSidebar,
            hasPrompt,
            zoomedSlotId,
          );
          if (next !== "prompt") {
            (document.activeElement as HTMLElement | null)?.blur();
          }
          if (isWorkPaneId(next)) focusWorkPane(next);
          else setFocusedPaneId(next);
          return;
        }
      }

      // K-03: native fields AND contenteditable (CodeMirror Drafts) own their
      // keys — except the follow-up of a leader armed from the field with the
      // workspace prefix (`⌘K` / `Alt+K`): `⌘K` then `/` runs `␣/` (R3-14).
      if (inText && !leaderOpen) return;
      // C-03: past this point only bare keys (and Shift) are the hub's; every
      // ⌘/⌃/⌥ chord stays with Chrome/macOS unless claimed above.
      if (!isBareKey(event)) {
        if (
          toast &&
          undoHandler &&
          (event.metaKey || event.ctrlKey) &&
          !event.shiftKey &&
          event.code === "KeyZ"
        ) {
          event.preventDefault();
          undoHandler();
        }
        return;
      }
      // A focused region with its own keymap (FOCUS.md `data-desktop-keys="own"`:
      // doc review, lists) keeps its keys; only the leader passes through —
      // unless the region claims `Space` itself (`data-desktop-claims`, L82).
      if (
        !leaderOpen &&
        inOwnKeysRegion(event.target) &&
        (event.key !== " " || regionClaimsKey(event.target, "Space"))
      )
        return;

      // A bare modifier never completes or cancels a leader chord or a sequence
      // (K-09): `Shift` before `?` must not close the leader.
      if (event.key === "Shift" || event.key === "Control" || event.key === "Alt" || event.key === "Meta") return;
      if (event.key === "Escape") {
        // Esc unwinds the innermost layer: an armed leader first, then the toast.
        if (!leaderOpen && toast) {
          setToast(null);
          setUndoHandler(null);
        }
        pendingChordRef.current = null;
        setLeaderOpen(false);
        return;
      }
      if (leaderOpen) {
        event.preventDefault();
        if (event.repeat) return; // a held key never completes a chord
        // Physical letters/digits (non-Latin layouts keep the map, K-07).
        const k = physicalKey(event).toLowerCase();
        const group = pendingChordRef.current;
        if (group !== null && group !== "a" && event.key === "Backspace") {
          // `Backspace` returns from a group to the root layer.
          pendingChordRef.current = null;
          return;
        }
        if (group === "w") {
          pendingChordRef.current = null;
          setLeaderOpen(false);
          if (k === "l") setLayoutMenuOpen(true);
          else if (k === "n") setActiveModal("picker");
          else if (k === "t") setTargetMenuOpen(true);
          else if (k === "=") runLeaderAction("layout-cycle");
          else if (k === "v") runLeaderAction("split-v");
          else if (k === "s") runLeaderAction("split-h");
          else if (k === "z") runLeaderAction("zoom");
          else if (k === "x") runLeaderAction("close-pane");
          else if (k === "r") runLeaderAction("resize");
          else if (k === "m") runLeaderAction("swap-master");
          else if (k === "p") openSurfaceSmart("plan");
          else if (k === "b") openSurfaceSmart("fork1");
          else if (k === "o") dispatchStageLeader("wo");
          else if (k === "d") dispatchStageLeader("wd");
          else if (k >= "1" && k <= "4") jumpToSlot(Number(k) as 1 | 2 | 3 | 4);
          return;
        }
        if (group === "t") {
          pendingChordRef.current = null;
          setLeaderOpen(false);
          if (k === "r") runLeaderAction("runconfig");
          else if (k === "f") notifyWithUndo(`Forked session → Fork #2`);
          else if (k === "u") runLeaderAction("usage");
          else if (k === "l") runLeaderAction("reload");
          else if (k === "n") runLeaderAction("updates");
          else if (k === "t") runLeaderAction("topbar");
          else if (k === "p") window.dispatchEvent(new Event(QUEUE_TOGGLE_DRAIN_EVENT));
          return;
        }
        if (group === "z") {
          // Fold group (FOCUS.md `␣Z` + S/Z/A). `␣ZP`/`␣ZC` have no fold in
          // this prototype yet, so they are not listed and do nothing.
          pendingChordRef.current = null;
          setLeaderOpen(false);
          if (k === "s") setShowSidebar((v) => !v);
          else if (k === "z") runLeaderAction("zoom");
          else if (k === "a") runLeaderAction("expand-all");
          return;
        }
        if (group === "s") {
          pendingChordRef.current = null;
          setLeaderOpen(false);
          const views: Record<string, SidebarView> = {
            "1": "workspaces",
            "2": "automations",
            "3": "trash",
          };
          const view = views[k];
          if (view) {
            setShowSidebar(true);
            setSidebarView(view);
            setFocusedPaneId("nav");
          } else if (k === "s") {
            setShowSidebar(true);
            setFocusedPaneId("nav");
          } else if (k === "m") dispatchSidebarLeader({ kind: "move" });
          else if (k === "n") dispatchSidebarLeader({ kind: "new-folder" });
          else if (k === "z") dispatchSidebarLeader({ kind: "fold-all" });
          return;
        }
        if (group === "v") {
          // ␣V group while Review is shown: Review owns the second key.
          pendingChordRef.current = null;
          setLeaderOpen(false);
          if (k === "v") openSurfaceSmart("review");
          window.dispatchEvent(new CustomEvent(REVIEW_LEADER_EVENT, { detail: { key: event.key } }));
          return;
        }
        if (group === "a") {
          // ␣AY ␣AA ␣AN ␣AC ␣AX answer the oldest waiting approval by semantic letter
          // (L64, never digits); the letter comes from the physical key.
          if (event.key === "Backspace") {
            pendingChordRef.current = null;
            setApprovalGroupOpen(false);
            return;
          }
          pendingChordRef.current = null;
          setLeaderOpen(false);
          const letter = /^Key([A-Z])$/.exec(event.code)?.[1] ?? (/^[a-z]$/.test(k) ? k.toUpperCase() : null);
          if (letter)
            window.dispatchEvent(new CustomEvent(APPROVAL_ANSWER_EVENT, { detail: { letter } }));
          return;
        }
        if (group === "u") {
          pendingChordRef.current = null;
          setLeaderOpen(false);
          if (k === "z") runLeaderAction("zen");
          else if (k === "b") runLeaderAction("statusbar");
          else if (k === "t") runLeaderAction("theme");
          return;
        }
        if (k === "w" || k === "t" || k === "u" || k === "s" || k === "z") {
          pendingChordRef.current = k;
          return;
        }
        if (k === "a" && approvalWaiting) {
          // A group opens only while one of its commands can run (FOCUS.md "Leader").
          openApprovalGroup();
          return;
        }
        // R3-08: the hub is the one leader dispatcher. `␣␣` (switch session,
        // letter labels), `␣R` (rename), `␣O`, `␣⇥`, `␣[`/`␣]` and `␣B` run in
        // the sidebar flows (FOCUS.md "Leader"); the hub hands them over.
        const sidebarChord: SidebarLeaderChord | null =
          event.key === " "
            ? { kind: "jump" }
            : event.key === "Tab" && !event.shiftKey
              ? { kind: "previous" }
              : event.key === "[" || event.key === "]"
                ? { kind: "step-tab", dir: event.key === "[" ? -1 : 1 }
                : k === "o"
                  ? { kind: "recent" }
                  : k === "b"
                    ? { kind: "tabs-group" }
                    : k === "r"
                      ? { kind: "rename" }
                      : null;
        if (sidebarChord) {
          pendingChordRef.current = null;
          setLeaderOpen(false);
          dispatchSidebarLeader(sidebarChord);
          return;
        }
        // R2-10: `␣A` is approvals only; with none waiting it does nothing
        // (delegated child questions are `␣TR`, Run Config's Context pane).
        if (event.key === "?") runLeaderAction("btw");
        else if (k === "k") {
          // ␣K = Command Palette (FOCUS.md "Leader").
          setLeaderOpen(false);
          setActiveModal("palette");
        } else if (k === "g") {
          // ␣G = Agents flyout; the stage owns it (its `P` is `␣GP`).
          setLeaderOpen(false);
          dispatchStageLeader("g");
        } else if (k === "h") {
          if (hasPrompt) requestPrompt("schedule");
          else runLeaderAction("schedule");
        } else if (hasPrompt && (event.key === "/" || k === "f" || k === "j" || k === "m" || k === "e"))
          requestPrompt(
            event.key === "/" ? "slash" : k === "f" ? "reference" : k === "j" ? "run-next" : k === "m" ? "format" : "more",
          );
        else if (k === "p" || k === "i") runLeaderAction("prompt");
        else if (k === "n") {
          // ␣N = Create (FOCUS.md): opens the menu; S/D/F/B pick directly.
          setLeaderOpen(false);
          setShowSidebar(true);
          setSidebarView("workspaces");
          setCreateMenuOpen(true);
        } else if (/^[0-9]$/.test(k)) {
          // ␣1…␣9, ␣0 = tenth top tab — the sidebar flows own the tab list
          // (R3-08); the hub's own lookup is the standalone fallback.
          setLeaderOpen(false);
          const index = k === "0" ? 9 : Number(k) - 1;
          if (dispatchSidebarLeader({ kind: "nth-tab", index })) return;
          const tab = t1Items[index];
          const found = tab ? allWorkspaceItems.find((i) => i.id === tab.id) : undefined;
          if (found) handleSelectWorkspaceItem(found);
        } else if (k === "l" || k === "q" || k === "d") {
          setLeaderOpen(false);
          setFocusedPaneId("prompt");
          setCompanionRequest((prev) => ({
            tab: k === "l" ? "plan" : k === "q" ? "queue" : "drafts",
            seq: (prev?.seq ?? 0) + 1,
          }));
        } else if (k === "v") {
          // ␣V shows Review; while it is shown ␣V is the Review group.
          const reviewShown = panes.slice(0, visiblePaneCountForLayout(workLayout)).some((p) => p.surface === "review");
          if (reviewShown) {
            pendingChordRef.current = "v";
            return;
          }
          setLeaderOpen(false);
          openSurfaceSmart("review");
        } else if (k === "c") {
          setLeaderOpen(false);
          openSurfaceSmart("conv");
          // After the surface switch commits, so a newly mounted reader takes focus.
          requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(CONVERSATION_FOCUS_EVENT)));
        } else if (k === ",") runLeaderAction("workspace");
        else setLeaderOpen(false);
        return;
      }

      const key = physicalKey(event);
      if (pendingChordRef.current === "g" && Date.now() - pendingGAtRef.current > 1000) {
        // Vim's timeoutlen: a stale `g` no longer captures the next key (K-09).
        pendingChordRef.current = null;
      }
      if (pendingChordRef.current === "g") {
        // A sequence consumes any continuation (FOCUS.md "Sequential chords").
        pendingChordRef.current = null;
        event.preventDefault();
        if (focusedPaneId === "nav" && key === "g") {
          const first = filteredNavItems[0];
          if (first) setNavCursorId(first.id);
        } else if (key >= "1" && key <= "4") jumpToSlot(Number(key) as 1 | 2 | 3 | 4);
        return;
      }

      if (key === "g" && !event.repeat) {
        event.preventDefault();
        pendingChordRef.current = "g";
        pendingGAtRef.current = Date.now();
        return;
      }
      if (focusedPaneId === "nav" && (key === "G" || event.key === "End")) {
        event.preventDefault();
        const last = filteredNavItems[filteredNavItems.length - 1];
        if (last) setNavCursorId(last.id);
        return;
      }
      if (focusedPaneId === "nav" && event.key === "Home") {
        event.preventDefault();
        const first = filteredNavItems[0];
        if (first) setNavCursorId(first.id);
        return;
      }
      if (focusedPaneId === "nav" && event.key === "Enter") {
        event.preventDefault();
        const cursorItem = filteredNavItems.find((item) => item.id === navCursorId);
        if (cursorItem) {
          handleSelectWorkspaceItem(cursorItem, true);
        }
        return;
      }
      if (key === "i" && isWorkPaneId(focusedPaneId)) {
        // Region-scoped: `i` in a focused work pane writes to that pane.
        event.preventDefault();
        const slot = panes.find((p) => p.id === focusedPaneId);
        if (slot && isWritableSurface(slot.surface) && !promptPinned) {
          setPromptTarget(slot.surface);
        }
        setZoomedSlotId(null);
        setFocusedPaneId("prompt");
        promptEditorRef.current?.focus();
        requestAnimationFrame(() => promptEditorRef.current?.focus());
        return;
      }
      // Global bare product letters are forbidden (FOCUS.md; audit C-02): no
      // `s` Settings, `d` Trash, `:` palette, `/` picker or `[`/`]` resize —
      // those live under the leader (`␣,` `␣K` `␣WN` `␣WR`).
      if (event.key === " ") {
        if (event.repeat) return;
        event.preventDefault();
        pendingChordRef.current = null;
        setLeaderOpen(true);
      } else if (event.key === "/" && focusedPaneId === "nav") {
        event.preventDefault();
        setNavFilterOpen(true);
      } else if (
        focusedPaneId === "nav" &&
        (key === "j" ||
          key === "k" ||
          event.key === "ArrowDown" ||
          event.key === "ArrowUp")
      ) {
        event.preventDefault();
        if (filteredNavItems.length === 0) return;
        const idx = Math.max(
          0,
          filteredNavItems.findIndex((item) => item.id === navCursorId),
        );
        const down = key === "j" || event.key === "ArrowDown";
        const nextIdx = down
          ? Math.min(filteredNavItems.length - 1, idx + 1)
          : Math.max(0, idx - 1);
        const nextItem = filteredNavItems[nextIdx];
        if (nextItem) setNavCursorId(nextItem.id);
      }
      // No global bare `h`/`j`/`k`/`l` (C-02): panes move with `⌃H/J/K/L` (L81);
      // a bare letter belongs to the focused region only.
    };
  hubKeyRef.current = onHubKeyDown;

  const pendingCount = annotations.filter((a) => a.status === "draft").length;

  const targetOptions: PromptTargetOption[] = (() => {
    const ordered: PromptTargetOption[] = [];
    const seen = new Set<PromptTarget>();
    for (const pane of visiblePanes) {
      if (
        isWritableSurface(pane.surface) &&
        snapshot.sessions.some(
          (s) => s.id === targetSessionId(pane.surface as PromptTarget, rootId),
        ) &&
        !seen.has(pane.surface)
      ) {
        seen.add(pane.surface);
        ordered.push({ id: pane.surface, slotNumber: pane.slotNumber });
      }
    }
    for (const id of WRITABLE_ORDER) {
      if (!seen.has(id) && snapshot.sessions.some((s) => s.id === targetSessionId(id, rootId))) {
        seen.add(id);
        ordered.push({ id });
      }
    }
    return ordered;
  })();

  const activeCall =
    snapshot.managedCalls?.find((c) => c.call_id === selectedCallId) ?? snapshot.managedCalls?.[0];
  const t2ItemsAll: TabStripItem[] = [
    ...(standaloneSurface === "draft" && activeWorkspaceItem
      ? [
          {
            id: "draft",
            label: activeWorkspaceItem.title,
            icon: <EditNoteOutlined sx={{ fontSize: uiSize(13.5) }} />,
          },
        ]
      : []),
    {
      id: "conv",
      label: metas.conv.shortLabel,
      icon: <AutoAwesomeOutlined sx={{ fontSize: uiSize(13.5) }} />,
      shortcut: "␣C",
    },
    {
      id: "worker-m1",
      label: "Cardea M1",
      icon: <TerminalOutlined sx={{ fontSize: uiSize(13.5) }} />,
      running: runningByTarget["worker-m1"],
      badge: metas["worker-m1"].status,
      badgeTone: metas["worker-m1"].tone,
      closable: true,
    },
    {
      id: "worker-m2a",
      label: "Cardea M2a",
      icon: <TerminalOutlined sx={{ fontSize: uiSize(13.5) }} />,
      running: runningByTarget["worker-m2a"],
      badge: metas["worker-m2a"].status,
      badgeTone: metas["worker-m2a"].tone,
      closable: true,
    },
    {
      id: "fork1",
      label: "Fork #1",
      icon: <CallSplitOutlined sx={{ fontSize: uiSize(13.5) }} />,
      badge: "Fork",
      badgeTone: "warning",
      closable: true,
    },
    {
      id: "call-astra",
      label: activeCall?.preset === "opus-high" ? "Call · Opus" : "Call · Astra",
      icon: <TerminalOutlined sx={{ fontSize: uiSize(13.5) }} />,
      badge:
        activeCall?.state === "completed"
          ? "Done"
          : activeCall?.state === "failed"
            ? "Failed"
            : "—",
      badgeTone: activeCall?.state === "failed" ? "error" : "success",
      closable: true,
    },
    {
      id: "plan",
      label:
        standaloneSurface === "plan" && activeWorkspaceItem
          ? activeWorkspaceItem.title
          : "Plan · Lasso",
      icon: <DescriptionOutlined sx={{ fontSize: uiSize(13.5) }} />,
      badge: String(pendingCount),
      badgeTone: "accent",
      closable: true,
    },
    {
      id: "review",
      label: "Code Review",
      icon: <CodeOutlined sx={{ fontSize: uiSize(13.5) }} />,
      shortcut: "␣V",
      badge: String(snapshot.codeFiles.size),
      badgeTone: "info",
    },
    {
      id: "db-prod",
      label: "D1 · prod",
      icon: <StorageOutlined sx={{ fontSize: uiSize(13.5) }} />,
      statusTone: "error",
      closable: true,
    },
    {
      id: "db-stg",
      label: "D1 · stg",
      icon: <StorageOutlined sx={{ fontSize: uiSize(13.5) }} />,
      statusTone: "success",
      closable: true,
    },
    {
      id: "browser",
      label: "Browser",
      icon: <LanguageOutlined sx={{ fontSize: uiSize(13.5) }} />,
      statusTone: browserCaptured ? "warning" : "success",
      closable: true,
    },
    ...(replyDocOpen
      ? [
          {
            id: "reply-doc",
            label: `Doc · Reply #${replyDocKey ?? latestAssistantReply(snapshot, rootId)?.key ?? "—"}`,
            icon: <DescriptionOutlined sx={{ fontSize: uiSize(13.5) }} />,
            preview: true,
            closable: true,
          },
        ]
      : []),
  ];
  // Closed work-pane tabs leave the strip until reopened (L-15: `×` is never a no-op).
  const t2Items = t2ItemsAll.filter((t) => !closedWorkTabs.includes(t.id));

  const handlePickerSelect = (item: FuzzyPickerItem, openInSplit = false) => {
    setActiveModal("none");
    if (item.id === "cmd-runconfig") {
      setActiveModal("runconfig");
      return;
    }
    if (item.id === "cmd-usage") {
      setActiveModal("usage");
      return;
    }
    const surfaceIds: readonly DesktopSurfaceId[] = [
      "conv",
      "worker-m1",
      "worker-m2a",
      "fork1",
      "call-astra",
      "plan",
      "review",
      "db-prod",
      "db-stg",
      "browser",
    ];
    const matchedSurface = surfaceIds.includes(item.id as DesktopSurfaceId)
      ? (item.id as DesktopSurfaceId)
      : null;

    const selectedSession = snapshot.sessions.find((s) => s.id === item.id);
    if (selectedSession) {
      setRootId(selectedSession.id);
      setActiveT1(selectedSession.id);
      setNavCursorId(selectedSession.id);
      if (!openInSplit) {
        openSurfaceSmart("conv");
        setToast(`Jumped to ${item.title}`);
        return;
      }
    }
    if (openInSplit) {
      const targetSurface: DesktopSurfaceId =
        matchedSurface ?? (selectedSession ? "conv" : "review");
      if (workLayout === "1") setWorkLayout("1x2");
      setPanes((prev) =>
        prev.map((p) => (p.id === "pane-2" ? { ...p, surface: targetSurface } : p)),
      );
      setFocusedPaneId("pane-2");
      if (isWritableSurface(targetSurface) && !promptPinned) setPromptTarget(targetSurface);
      setToast(`Opened ${item.title} in Pane [2] (1×2)`);
      return;
    }
    if (matchedSurface) {
      if (matchedSurface === "call-astra") selectCall(snapshot.managedCalls?.[0]?.call_id ?? null);
      openSurfaceSmart(matchedSurface);
    } else {
      setActiveT1(item.id);
      focusWorkPane("pane-1");
    }
    setToast(`Jumped to ${item.title}`);
  };

  const handleSelectWorkspaceItem = (item: WorkspaceItem, preserveNavFocus = false) => {
    setActiveT1(item.id);
    setNavCursorId(item.id);
    setClosedT1Ids((prev) => prev.filter((id) => id !== item.id));
    if (item.id.startsWith("detached-")) {
      const detachedTarget = item.id.slice("detached-".length) as PromptTarget;
      if (isWritableSurface(detachedTarget)) {
        openSurfaceSmart(detachedTarget, preserveNavFocus);
        return;
      }
    }
    if (item.kind === "remote") openSurfaceSmart("browser", preserveNavFocus);
    else if (item.kind === "draft") openSurfaceSmart("draft", preserveNavFocus);
    else if (item.kind === "doc") openSurfaceSmart("plan", preserveNavFocus);
    else if (item.kind === "db") openSurfaceSmart("db-prod", preserveNavFocus);
    else {
      const selected = snapshot.sessions.find((s) => s.id === item.id);
      if (selected) setRootId(selected.id);
      openSurfaceSmart("conv", preserveNavFocus);
    }
  };

  // Sidebar, top tabs, Recent, Move pick and Create (useDesktopSidebarFlows.tsx).
  const sidebarFlows = useDesktopSidebarFlows({
    workspaces,
    setWorkspaces,
    trashItems,
    setTrashItems,
    activeItemId: activeT1,
    openItem: handleSelectWorkspaceItem,
    focusedPaneId,
    setFocusedPaneId,
    navCursorId,
    setNavCursorId,
    sidebarView,
    setSidebarView,
    showSidebar: effectiveSidebar,
    setShowSidebar,
    navFilterQuery,
    setNavFilterOpen,
    leaderOpen,
    setLeaderOpen,
    pendingChordRef,
    blocked:
      activeModal !== "none" ||
      btwOpen ||
      inspectorPayload !== null ||
      themePicker !== null ||
      activeSplitter !== null,
    createMenuOpen,
    notifyWithUndo,
    onRestoreTrashItem: handleRestoreTrashItem,
    automationsCount: DESKTOP_AUTOMATIONS.length,
    onOpenAutomation: (i) => {
      const rule = DESKTOP_AUTOMATIONS[i];
      if (rule) setToast(`Opened Automation "${rule.title}" (${rule.workspaceName})`);
    },
    onOpenPicker: () => {
      pendingChordRef.current = null;
      setLeaderOpen(false);
      setActiveModal("picker");
    },
  });

  const t1Items: TabStripItem[] = allWorkspaceItems
    .filter((item) => !closedT1Ids.includes(item.id))
    .map((item, idx) => ({
      id: item.id,
      label: item.title,
      running: item.running,
      statusTone: !item.running && item.tone && item.tone !== "accent" ? item.tone : undefined,
      icon:
        item.kind === "draft" ? (
          <EditNoteOutlined sx={{ fontSize: uiSize(12.5) }} />
        ) : item.kind === "doc" ? (
          <ArticleOutlined sx={{ fontSize: uiSize(12.5) }} />
        ) : item.kind === "remote" ? (
          <LanguageOutlined sx={{ fontSize: uiSize(12.5) }} />
        ) : item.kind === "db" ? (
          <StorageOutlined sx={{ fontSize: uiSize(12.5) }} />
        ) : undefined,
      // ␣1…␣9 then ␣0 for the tenth tab (FOCUS.md "Tabs").
      shortcut: idx < 9 ? `␣${String(idx + 1)}` : idx === 9 ? "␣0" : undefined,
      closable: item.id !== COCKPIT_IDS.main,
    }));

  const handleCloseT1Tab = (tabId: string) => {
    const item = allWorkspaceItems.find((i) => i.id === tabId);
    if (!item || tabId === COCKPIT_IDS.main) return;
    const prevClosed = closedT1Ids;
    const prevActive = activeT1;
    setClosedT1Ids((prev) => [...prev, tabId]);
    if (activeT1 === tabId) {
      const remaining = t1Items.filter((t) => t.id !== tabId);
      const next = remaining[0]?.id ?? COCKPIT_IDS.main;
      setActiveT1(next);
    }
    notifyWithUndo(`Closed tab "${item.title}"`, () => {
      setClosedT1Ids(prevClosed);
      setActiveT1(prevActive);
      setToast(`Reopened "${item.title}"`);
      setUndoHandler(null);
    });
  };

  return (
    <LeaderSpotlightProvider state={leaderSpotlight}>
    <DesktopCockpitDataContext.Provider
      value={{ snapshot, rootId, metas, mock, selectedCallId, selectCall }}
    >
      <Box
        sx={{
          // The shell is exactly the window at every font scale; panes scroll
          // inside it. A scaled min-height pushed the status bar off-screen.
          height: "100vh",
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          bgcolor: tokens.surface.canvas,
          color: tokens.text.primary,
          position: "relative",
          overflow: "hidden",
        }}
      >
        {effectiveTopBar ? (
          <ChromeBar
            edge="top"
            height={quotaPlacement === "top" ? 40 : 34}
            leading={
              <Box
                sx={{ display: "flex", alignItems: "center", gap: uiSize(6), flex: 1, minWidth: 0 }}
              >
                <ShortcutTooltip label="Fold Sessions" shortcut="␣ZS" placement="bottom">
                  <ButtonBase
                    data-ui-sidebar-toggle="true"
                    aria-label="Fold Sessions (␣ZS)"
                    aria-pressed={showSidebar}
                    onClick={() => setShowSidebar((v) => !v)}
                    sx={{
                      width: uiSize(24),
                      height: uiSize(24),
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      flexShrink: 0,
                      bgcolor: showSidebar ? tokens.accent.softBg : "transparent",
                      border: `1px solid ${showSidebar ? tokens.accent.softBorder : "transparent"}`,
                      color: showSidebar ? tokens.accent.main : tokens.text.secondary,
                      "&:hover": {
                        bgcolor: showSidebar ? tokens.accent.softBg : tokens.surface.hover,
                        color: tokens.text.primary,
                      },
                    }}
                  >
                    <ViewSidebarOutlined sx={{ fontSize: uiSize(13.5) }} />
                  </ButtonBase>
                </ShortcutTooltip>
                <Box
                  sx={{
                    width: "1px",
                    height: uiSize(14),
                    bgcolor: tokens.border.subtle,
                    flexShrink: 0,
                  }}
                />
                {sidebarFlows.tabStrip}
              </Box>
            }
            trailing={
              <>
                {quotaPlacement === "top" ? (
                  <QuotaStrip
                    accounts={quotaAccounts}
                    density="full"
                    adaptive
                    shortcut="␣TU"
                    onInspect={() => setActiveModal("usage")}
                  />
                ) : null}
                <ChoiceMenu
                  label="Layout"
                  chord="␣WL"
                  options={LAYOUT_OPTIONS.map((opt) => ({
                    ...opt,
                    icon: <LayoutWireframeIcon kind={opt.id} active={workLayout === opt.id} />,
                  }))}
                  value={workLayout}
                  onChange={(next) => applyLayout(next)}
                  open={layoutMenuOpen}
                  onOpenChange={setLayoutMenuOpen}
                  actions={[
                    {
                      id: "zen",
                      title: "Zen fullscreen",
                      key: "z",
                      chord: "␣UZ",
                      icon: <FullscreenOutlined sx={{ fontSize: uiSize(15) }} />,
                      active: zenMode,
                    },
                  ]}
                  onAction={(id) => {
                    if (id === "zen") setZenMode((v) => !v);
                  }}
                />
                {/* Provider runtime updates are not app updates: no pill — a dot on
                  Settings, and ␣TN opens Providers. App updates use the banner. */}
                <ChromeAction
                  label={
                    providerUpdateAvailable
                      ? `Settings · ${String(mainSession?.provider)} ${String(mainSession?.provider_update_available?.version)} ready on ${String(mainSession?.machine_id)} (␣TN)`
                      : "Settings & Control Center"
                  }
                  icon={<SettingsOutlined sx={{ fontSize: uiSize(13.5) }} />}
                  shortcut="␣,"
                  dot={providerUpdateAvailable ? "warning" : undefined}
                  active={activeModal === "workspace" || activeModal === "providers"}
                  onClick={() =>
                    setActiveModal(providerUpdateAvailable ? "providers" : "workspace")
                  }
                />
              </>
            }
          />
        ) : (
          <Box
            sx={{
              position: "absolute",
              top: uiSize(8),
              right: uiSize(10),
              zIndex: 20,
              display: "flex",
              gap: uiSize(6),
            }}
          >
            {zenMode ? (
              <ChromeAction
                label="Exit Stage Zen"
                icon={<FullscreenExitOutlined sx={{ fontSize: uiSize(13.5) }} />}
                shortcut="␣UZ"
                onClick={() => setZenMode(false)}
              />
            ) : (
              <ChromeAction
                label="Show top bar"
                icon={<WebAssetOutlined sx={{ fontSize: uiSize(13.5) }} />}
                shortcut="␣TT"
                onClick={() => setShowTopBar(true)}
              />
            )}
          </Box>
        )}

        <Box sx={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>
          {effectiveSidebar ? (
            <>
              <Box
                data-ui-sidebar-pane="true"
                sx={{ width: `${String(effectiveSidebarW)}px`, flexShrink: 0, height: "100%" }}
              >
                <DesktopWorkspaceSidebar
                  focused={focusedPaneId === "nav"}
                  view={sidebarView}
                  onViewChange={setSidebarView}
                  createMenuOpen={createMenuOpen}
                  onCreateMenuOpenChange={setCreateMenuOpen}
                  workspaces={workspaces}
                  automations={DESKTOP_AUTOMATIONS}
                  trashItems={trashItems}
                  activeItemId={activeT1}
                  filterOpen={navFilterOpen}
                  filterQuery={navFilterQuery}
                  onActivate={() => setFocusedPaneId("nav")}
                  onFilterOpenChange={setNavFilterOpen}
                  onFilterQueryChange={setNavFilterQuery}
                  onSelectAttachedChild={handleSelectAttachedChild}
                  onDetachChildToWorkspace={handleDetachSession}
                  onMoveOrReorderItem={handleMoveOrReorderItem}
                  onCopyDraftToSession={handleCopyDraftToSession}
                  onPromoteSessionDraftToWorkspace={handlePromoteSessionDraftToWorkspace}
                  onOpenGlobalPicker={() => setActiveModal("picker")}
                  onNotify={(msg) => notifyWithUndo(msg)}
                  {...sidebarFlows.sidebarProps}
                />
              </Box>
              {hasPrompt ? (
                <PaneSplitter
                  id="sidebar-prompt"
                  orientation="vertical"
                  label="Resize Sidebar"
                  active={activeSplitter === "sidebar-prompt"}
                  valueLabel={`${String(Math.round(effectiveSidebarW))}px`}
                  onDelta={(dx) =>
                    setSidebarWidth((w) => clampNum(w + dx / sidebarFontScale, SIDEBAR_MIN_WIDTH, 420))
                  }
                  onReset={() => resetSplitter("sidebar-prompt")}
                />
              ) : null}
            </>
          ) : null}

          <PaneGroup direction="row" dividers={false}>
            {hasPrompt ? (
              <Box
                data-ui-prompt-container="true"
                sx={{
                  width: promptZoomed ? "100%" : `${String(effectivePromptW)}px`,
                  flexShrink: 0,
                  display: "flex",
                }}
              >
                <DesktopPromptPane
                  focused={focusedPaneId === "prompt"}
                  btwOpen={btwOpen}
                  onToggleBtw={() => setBtwOpen((v) => !v)}
                  companionRequest={companionRequest}
                  promptRequest={promptRequest}
                  zoomed={promptZoomed}
                  promptTarget={promptTarget}
                  promptPinned={promptPinned}
                  targetOptions={targetOptions}
                  editorRef={promptEditorRef}
                  runConfigSummary={toRunConfigSummary(runConfigs[promptTarget])}
                  planSteps={projectPlan(snapshot, sessionId)}
                  queueItems={queueItems}
                  draftItems={draftItems}
                  onChangeQueueItems={setQueueItems}
                  onChangeDraftItems={setDraftItems}
                  draftText={drafts[promptTarget]}
                  stagedCitation={stagedCitation}
                  contextPct={contextPct}
                  isRunning={runningByTarget[promptTarget]}
                  onVimModeChange={setPromptVimMode}
                  onActivate={() => setFocusedPaneId("prompt")}
                  onTogglePinned={() => setPromptPinned((v) => !v)}
                  targetMenuOpen={targetMenuOpen}
                  onTargetMenuOpenChange={setTargetMenuOpen}
                  onToggleZoom={() => setPromptZoomed((v) => !v)}
                  onChangeTarget={setPromptTarget}
                  onChangeDraftText={(val) =>
                    setDrafts((prev) => ({ ...prev, [promptTarget]: val }))
                  }
                  onClearCitation={() => setStagedCitation(null)}
                  onStopTurn={handleStopTurn}
                  onCompact={handleCompact}
                  onClearConversation={handleClearConversation}
                  onSchedule={handleSchedule}
                  onReloadSession={handleReloadSession}
                  onOpenPlanSurface={() => openSurfaceSmart("plan")}
                  delegatedAnswerShortcut="␣TR"
                  onAnswerDelegated={openDelegatedAnswers}
                  onOpenRunConfig={() => setActiveModal("runconfig")}
                  onNotify={(msg) => notifyWithUndo(msg)}
                />
              </Box>
            ) : null}

            {hasPrompt && !promptZoomed ? (
              <PaneSplitter
                id="prompt-work"
                orientation="vertical"
                label="Resize Prompt"
                active={activeSplitter === "prompt-work"}
                valueLabel={`${String(Math.round(effectivePromptW))}px`}
                onDelta={(dx) =>
                  setPromptWidth((w) => clampNum(w + dx / sidebarFontScale, PROMPT_MIN_WIDTH, 620))
                }
                onReset={() => resetSplitter("prompt-work")}
              />
            ) : null}

            {!promptZoomed ? (
              <OpenDraftContext.Provider value={openDraft}>
                <DesktopTilingWorkStage
                  layout={standaloneSurface ? "1" : workLayout}
                  panes={
                    standaloneSurface
                      ? panes.map((p, i) => (i === 0 ? { ...p, surface: standaloneSurface } : p))
                      : panes
                  }
                  focusedPaneId={focusedPaneId}
                  zoomedSlotId={zoomedSlotId}
                  colRatio={workColRatio}
                  rowRatio={workRowRatio}
                  activeSplitter={activeSplitter}
                  onDeltaColRatio={(dr) =>
                    setWorkColRatio((r) => clampNum(Number((r + dr).toFixed(4)), 0.25, 0.75))
                  }
                  onDeltaRowRatio={(dr) =>
                    setWorkRowRatio((r) => clampNum(Number((r + dr).toFixed(4)), 0.25, 0.75))
                  }
                  onResetColRatio={() => resetSplitter("work-col")}
                  onResetRowRatio={() => resetSplitter("work-row")}
                  promptTarget={promptTarget}
                  promptPinned={promptPinned}
                  detachedIds={detachedIds}
                  t2Items={
                    standaloneSurface ? t2Items.filter((t) => t.id === standaloneSurface) : t2Items
                  }
                  transcriptCase={transcriptCase}
                  providerId={providerId}
                  emptyKind={emptyKind}
                  annotations={annotations}
                  sentLog={sentLog}
                  runningByTarget={runningByTarget}
                  browserCaptured={browserCaptured}
                  zenMode={zenMode}
                  showApproval={showApproval}
                  approvalSeq={approvalSeq}
                  toast={toast}
                  undoHandler={undoHandler}
                  onFocusPane={(paneId) => focusWorkPane(paneId)}
                  onSelectPaneSurface={selectPaneSurface}
                  onCloseTab={(id) => {
                    // Every closable work tab closes (L-15); panes showing it fall
                    // back to Main. Closing a tab never stops or deletes anything.
                    if (id === "conv") return;
                    if (id === "reply-doc") setReplyDocOpen(false);
                    else setClosedWorkTabs((prev) => (prev.includes(id) ? prev : [...prev, id]));
                    setPanes((prev) =>
                      prev.map((p) => (p.surface === id ? { ...p, surface: "conv" } : p)),
                    );
                  }}
                  onAddSurface={standaloneSurface ? undefined : () => setActiveModal("picker")}
                  onToggleZoomPane={(paneId) => {
                    setPromptZoomed(false);
                    setZoomedSlotId((z) => (z === paneId ? null : paneId));
                  }}
                  onClosePane={handleClosePane}
                  onSwapWithMaster={handleSwapWithMaster}
                  onDropTabOnPane={handleDropTabOnPane}
                  onDetachSession={(childId) => handleDetachSession(childId, "ws-cardea")}
                  onAddAnnotation={(ann) => setAnnotations((prev) => [ann, ...prev])}
                  onResolveAnnotation={(id) =>
                    setAnnotations((prev) =>
                      prev.map((a) => (a.id === id ? { ...a, status: "resolved" } : a)),
                    )
                  }
                  onRemoveAnnotation={(id) =>
                    setAnnotations((prev) => prev.filter((a) => a.id !== id))
                  }
                  onToggleCapture={() => setBrowserCaptured((v) => !v)}
                  onToggleZen={() => setZenMode((v) => !v)}
                  onInspect={(payload) => setInspectorPayload(payload)}
                  replyDocKey={replyDocKey}
                  onOpenReplyDoc={(key) => {
                    setReplyDocKey(key ?? null);
                    setReplyDocOpen(true);
                    openSurfaceSmart("reply-doc");
                  }}
                  onOpenRunConfig={() => setActiveModal("runconfig")}
                  onStageCitation={(c) => {
                    setStagedCitation(c);
                    // A standalone doc has no Prompt: staging switches to the target
                    // session so the compiled review lands in its Prompt for review.
                    if (standaloneSurface) {
                      const target = allWorkspaceItems.find((i) => i.id === COCKPIT_IDS.main);
                      if (target) handleSelectWorkspaceItem(target);
                    }
                    setFocusedPaneId("prompt");
                  }}
                  onDismissApproval={(optionId) => {
                    if (approval)
                      mock.resolvePreviewPermission(rootId, approval.requestId, optionId);
                    notifyWithUndo(
                      optionId === "allow_once"
                        ? "Allowed once (request bound)"
                        : "Approval denied",
                    );
                  }}
                  onDismissToast={() => {
                    setToast(null);
                    setUndoHandler(null);
                  }}
                  onNotify={(msg) => notifyWithUndo(msg)}
                  onNotifyWithUndo={notifyWithUndo}
                  onApprovalWaitingChange={setApprovalWaiting}
                  activeItemId={activeT1}
                  onOpenItem={(itemId) => {
                    const found = allWorkspaceItems.find((i) => i.id === itemId);
                    if (found) handleSelectWorkspaceItem(found);
                  }}
                  onOpenSession={(sessionId) => {
                    // Attention banner `␣AG` and the jumplist (L78): the session
                    // becomes the root; the stage restores the pane and scroll.
                    if (!snapshot.sessions.some((s) => s.id === sessionId)) return;
                    setRootId(sessionId);
                    setActiveT1(sessionId);
                    setNavCursorId(sessionId);
                    setClosedT1Ids((prev) => prev.filter((id) => id !== sessionId));
                  }}
                />
              </OpenDraftContext.Provider>
            ) : null}
          </PaneGroup>
        </Box>

        {effectiveBottomBar ? (
          <ChromeBar
            edge="bottom"
            yieldSide="trailing"
            height={quotaPlacement === "bottom-full" ? 36 : 28}
            leading={
              <>
                <StatusSegment
                  label={activeSplitter ? "RESIZE" : browserCaptured ? "CAPTURE" : promptVimMode}
                  tone={
                    activeSplitter || browserCaptured
                      ? "warning"
                      : promptVimMode === "INSERT"
                        ? "success"
                        : "accent"
                  }
                  solid
                />
                <StatusSegment
                  label={
                    activeSplitter ? activeSplitter.toUpperCase() : focusedPaneId.toUpperCase()
                  }
                />
                {standaloneSurface ? (
                  <StatusSegment label="STANDALONE" />
                ) : (
                  <StatusSegment
                    label={`PROMPT → ${metas[promptTarget].shortLabel.toUpperCase()}${promptPinned ? " (PIN)" : ""}`}
                    tone={promptPinned ? "warning" : "info"}
                  />
                )}
                <StatusSegment
                  label={
                    zoomedSlotId
                      ? `ZOOM:${zoomedSlotId.toUpperCase()}`
                      : promptZoomed
                        ? "ZOOM:PROMPT"
                        : `GRID:${workLayout.toUpperCase()}`
                  }
                  tone={zoomedSlotId || promptZoomed ? "warning" : "neutral"}
                />
                {zoomedSlotId ? (
                  <RunConfigStrip
                    items={toRunConfigSummary(runConfigs[promptTarget])}
                    density="compact"
                    icon={<TuneOutlined sx={{ fontSize: uiSize(12.5) }} />}
                    shortcut="␣TR"
                    onOpen={() => setActiveModal("runconfig")}
                  />
                ) : null}
              </>
            }
            trailing={
              <>
                {quotaPlacement === "bottom-compact" ||
                (quotaPlacement === "top" && !effectiveTopBar) ? (
                  <QuotaStrip
                    accounts={quotaAccounts}
                    density="compact"
                    shortcut="␣TU"
                    onInspect={() => setActiveModal("usage")}
                  />
                ) : quotaPlacement === "bottom-full" ? (
                  <QuotaStrip
                    accounts={quotaAccounts}
                    density="full"
                    frameless
                    shortcut="␣TU"
                    onInspect={() => setActiveModal("usage")}
                  />
                ) : null}
                {approvalWaiting ? (
                  <ChromeAction
                    label={`Answer: ${approvalWaiting.title}${approvalWaiting.count > 1 ? ` (${String(approvalWaiting.count)} waiting)` : ""}`}
                    icon={<FrontHandOutlined sx={{ fontSize: uiSize(12.5) }} />}
                    shortcut="␣A"
                    active={approvalGroupOpen}
                    onClick={() => {
                      setLeaderOpen(true);
                      openApprovalGroup();
                    }}
                  />
                ) : null}
                <StatusSegment
                  label="LIVE"
                  tone="success"
                  icon={<StatusDot tone="success" size={6} />}
                />
                <ChromeAction
                  label="Leader — every command, which-key style"
                  icon={<KeyboardOutlined sx={{ fontSize: uiSize(13.5) }} />}
                  shortcut="␣"
                  active={leaderOpen}
                  onClick={() => setLeaderOpen((v) => !v)}
                />
              </>
            }
          />
        ) : !zenMode ? (
          <Box sx={{ position: "absolute", bottom: uiSize(8), right: uiSize(10), zIndex: 20 }}>
            <Action variant="secondary" shortcut="␣UB" onClick={() => setShowBottomBar(true)}>
              Show Status Bar
            </Action>
          </Box>
        ) : null}

        {btwOpen ? (
          <DesktopBtwOverlay
            sourceLabel={metas[promptTarget].label}
            onPromoteToFork={handlePromoteBtwToFork}
            onClose={() => setBtwOpen(false)}
          />
        ) : null}

        {sidebarFlows.overlays}

        {activeSplitter !== null ? (
          // Sentinel: the stage and the sidebar stop acting while Resize mode owns the keys.
          <Box ref={resizeLayerRef} data-ui-exclusive-layer="resize" sx={{ display: "none" }} />
        ) : null}

        {leaderOpen && activeModal === "none" ? (
          <DesktopLeaderHud
            onSelect={runLeaderAction}
            onClose={() => setLeaderOpen(false)}
            approval={approvalWaiting}
            approvalGroupOpen={approvalGroupOpen}
            onOpenApprovalGroup={openApprovalGroup}
            onAnswer={(letter) => {
              pendingChordRef.current = null;
              setLeaderOpen(false);
              window.dispatchEvent(new CustomEvent(APPROVAL_ANSWER_EVENT, { detail: { letter } }));
            }}
            delegatedCount={delegatedWaiting}
            group={leaderSpotlight.armed ? leaderSpotlight.typed : ""}
          />
        ) : null}

        {activeModal !== "none" ? (
          <ModalLayer
            zIndex={40}
            onDismiss={() => {
              // Run Config owns its close path (unsaved edits warn first, L72).
              if (activeModal === "runconfig" && runConfigCloseRef.current) {
                runConfigCloseRef.current();
                return;
              }
              setHubConfirm(null);
              setActiveModal("none");
            }}
          >
            <Box
              sx={{
                display: "flex",
                justifyContent: "center",
                width: activeModal === "palette" ? "min(740px, 94vw)" : "auto",
              }}
            >
              {activeModal === "runconfig" ? (
                <DesktopRunConfigModal
                  key={`${sessionId}:${reviewSeed.provider}:${reviewSeed.preset}`}
                  targetLabel={metas[promptTarget].label}
                  sessionId={sessionId}
                  savedConfig={runConfigs[promptTarget]}
                  initialFocusFork={initialFocusFork}
                  initialPane={runConfigPane}
                  requestCloseRef={runConfigCloseRef}
                  onApply={(next) => {
                    mock.setPreviewConfig(
                      sessionId,
                      applyRunConfigToWire(snapshot.configOptions.get(sessionId) ?? [], next),
                    );
                    setRunConfigEdits((prev) => ({ ...prev, [sessionId]: next }));
                  }}
                  onFork={(summary) => {
                    if (workLayout === "1") setWorkLayout("1x2");
                    setPanes((prev) =>
                      prev.map((p) => (p.id === "pane-2" ? { ...p, surface: "fork1" } : p)),
                    );
                    setFocusedPaneId("pane-2");
                    setPromptTarget("fork1");
                    setToast(summary);
                  }}
                  onClose={() => setActiveModal("none")}
                  onNotify={setToast}
                />
              ) : activeModal === "picker" ? (
                <FuzzyPicker
                  items={desktopPickerItems(snapshot)}
                  now={DEMO_NOW}
                  onSelect={(item) => handlePickerSelect(item, false)}
                  onSelectSplit={(item) => handlePickerSelect(item, true)}
                  onInspectItem={() => setActiveModal("workspace")}
                  onClose={() => setActiveModal("none")}
                />
              ) : activeModal === "workspace" ||
                activeModal === "usage" ||
                activeModal === "providers" ? (
                <DesktopWorkspaceModal
                  key={`${activeModal}:${reviewSeed.provider}:${reviewSeed.preset}`}
                  initialSection={
                    activeModal === "usage"
                      ? "usage"
                      : activeModal === "providers"
                        ? "providers"
                        : "appearance"
                  }
                  navLayout={settingsNavLayout}
                  selectedThemeId={accentThemeId}
                  providerUpdateAvailable={providerUpdateAvailable}
                  onSelectTheme={(id) => onChangeAccentTheme(id)}
                  onOpenThemePicker={(slot) => setThemePicker({ slot })}
                  onApplyProviderUpdate={handleApplyProviderUpdate}
                  onReloadRuntime={handleReloadSession}
                  onClose={() => setActiveModal("none")}
                  onNotify={setToast}
                />
              ) : activeModal === "confirm" ? (
                <DesktopConfirmModal
                  spec={hubConfirm?.spec}
                  onCancel={() => {
                    setHubConfirm(null);
                    setActiveModal("none");
                  }}
                  onConfirm={() => {
                    const pending = hubConfirm;
                    setHubConfirm(null);
                    setActiveModal("none");
                    if (pending) pending.run();
                    else setToast("Moved session to Trash (30-day atomic retention)");
                  }}
                  onAlternative={
                    hubConfirm?.alternative
                      ? () => {
                          const pending = hubConfirm;
                          setHubConfirm(null);
                          setActiveModal("none");
                          pending.alternative?.();
                        }
                      : undefined
                  }
                />
              ) : (
                <CommandMenu
                  items={[
                    {
                      id: "btw",
                      group: "Side Questions",
                      title: "Toggle Ephemeral BTW Quick-Ask Overlay",
                      subtitle: "Read-only snapshot · no tools · Promote → Fork anytime",
                      icon: <QuickreplyOutlined sx={{ fontSize: uiSize(15) }} />,
                      shortcut: "␣?",
                    },
                    {
                      id: "layout-1+2",
                      group: "Tiling Stage",
                      title: "Switch Work Stage to 1+2 (Main + 2 Workers)",
                      subtitle: "Master left + Cardea M1 & M2a stacked right",
                      icon: <LayoutWireframeIcon kind="1+2" active={false} />,
                      shortcut: "␣WL4",
                    },
                    {
                      id: "layout-2x2",
                      group: "Tiling Stage",
                      title: "Switch Work Stage to 2×2 Quad Grid",
                      subtitle: "4 equal panes · auto-folds Sidebar in narrow windows",
                      icon: <LayoutWireframeIcon kind="2x2" active={false} />,
                      shortcut: "␣WL5",
                    },
                    {
                      id: "split-v",
                      group: "Tiling Stage",
                      title: "Toggle 1×2 Left/Right Tiling",
                      icon: <LayoutWireframeIcon kind="1x2" active={false} />,
                      shortcut: "␣WL2",
                    },
                    {
                      id: "split-h",
                      group: "Tiling Stage",
                      title: "Toggle 2×1 Top/Bottom Tiling",
                      icon: <LayoutWireframeIcon kind="2x1" active={false} />,
                      shortcut: "␣WL3",
                    },
                    {
                      id: "runconfig",
                      group: "Session",
                      title: "Session Run Configuration (Access · Model · Tools · Fork)",
                      subtitle: "Global 3-pane Vim modal · staged Apply + instant Tools",
                      icon: <TuneOutlined sx={{ fontSize: uiSize(15) }} />,
                      shortcut: "␣TR",
                    },
                    {
                      id: "picker",
                      group: "Navigation",
                      title: "Open Global Fuzzy Picker (Recent → Similarity)",
                      subtitle: "Neovim Telescope 2-pane jump modal",
                      icon: <SearchOutlined sx={{ fontSize: uiSize(15) }} />,
                      // R3-08/K-10: `␣␣` is Switch session (letter labels, FOCUS.md "Leader");
                      // the picker opens on `␣WN` (and on `␣␣` only when nothing can be labelled).
                      shortcut: "␣WN",
                    },
                    {
                      id: "usage",
                      group: "Telemetry",
                      title: "Inspect Account Quotas & Usage",
                      subtitle: "Husky · Lark · Pika · Finch 5h & Weekly windows",
                      icon: <DataUsageOutlined sx={{ fontSize: uiSize(15) }} />,
                      shortcut: "␣TU",
                    },
                    {
                      id: "workspace",
                      group: "Modals",
                      title: "Open Settings & Workspace Inspector",
                      subtitle: "Instant-apply Themes · Usage · Keys · Machines",
                      icon: <SettingsOutlined sx={{ fontSize: uiSize(15) }} />,
                      shortcut: "␣,",
                    },
                    {
                      id: "plan",
                      group: "Surfaces",
                      title: "Open Plan Review · Lasso decision.md",
                      icon: <DescriptionOutlined sx={{ fontSize: uiSize(15) }} />,
                      shortcut: "␣WP",
                    },
                    {
                      id: "fork1",
                      group: "Side Sessions",
                      title: "Open Attached Fork #1 (Writable)",
                      icon: <CallSplitOutlined sx={{ fontSize: uiSize(15) }} />,
                      shortcut: "␣WB",
                    },
                    {
                      id: "browser",
                      group: "Remote Runtimes",
                      title: "Open OVH Remote Browser (Husky)",
                      icon: <LanguageOutlined sx={{ fontSize: uiSize(15) }} />,
                    },
                    {
                      id: "zen",
                      group: "Window",
                      title: "Toggle Stage Zen Fullscreen",
                      icon: <FullscreenOutlined sx={{ fontSize: uiSize(15) }} />,
                      shortcut: "␣UZ",
                    },
                    {
                      id: "confirm",
                      group: "Modals",
                      title: "Open Keyboard Confirm Dialog (Trash)",
                      icon: <DeleteOutlineOutlined sx={{ fontSize: uiSize(15) }} />,
                    },
                  ]}
                  onClose={() => setActiveModal("none")}
                  onRun={(item) => {
                    if (item.id === "runconfig") {
                      setActiveModal("runconfig");
                      return;
                    }
                    if (item.id === "picker") {
                      setActiveModal("picker");
                      return;
                    }
                    if (item.id === "usage") {
                      setActiveModal("usage");
                      return;
                    }
                    if (item.id === "workspace") {
                      setActiveModal("workspace");
                      return;
                    }
                    if (item.id === "confirm") {
                      setHubConfirm(null);
                      setActiveModal("confirm");
                      return;
                    }
                    setActiveModal("none");
                    if (item.id === "btw") setBtwOpen((v) => !v);
                    else if (item.id === "layout-1+2") applyLayout("1+2");
                    else if (item.id === "layout-2x2") applyLayout("2x2");
                    else if (item.id === "split-v") runLeaderAction("split-v");
                    else if (item.id === "split-h") runLeaderAction("split-h");
                    else if (item.id === "plan") openSurfaceSmart("plan");
                    else if (item.id === "fork1") openSurfaceSmart("fork1");
                    else if (item.id === "browser") openSurfaceSmart("browser");
                    else if (item.id === "zen") setZenMode((v) => !v);
                  }}
                />
              )}
            </Box>
          </ModalLayer>
        ) : null}

        {inspectorPayload ? (
          <ModalLayer zIndex={45} onDismiss={() => setInspectorPayload(null)}>
            <DesktopToolInspectorModal
              payload={inspectorPayload}
              onQuoteToPrompt={(citation) => {
                setStagedCitation(citation);
                setFocusedPaneId("prompt");
                requestAnimationFrame(() => promptEditorRef.current?.focus());
              }}
              onClose={() => setInspectorPayload(null)}
              onNotify={(msg) => notifyWithUndo(msg)}
            />
          </ModalLayer>
        ) : null}

        <DesktopThemePicker
          open={themePicker !== null}
          initialSlot={themePicker?.slot}
          onClose={() => setThemePicker(null)}
        />

        {/* Storybook-only draggable translucent edge-snapping Lab controls (zero non-app chrome in App UI) */}
        <PrototypeDevWidget
          desktop
          transcriptCase={transcriptCase === "short" ? "full" : transcriptCase}
          onChangeTranscriptCase={(next) =>
            applyReviewSettings(reduceDesktopSettings(reviewSettings, { transcript: next }))
          }
          providerId={providerId}
          onChangeProviderId={(next) =>
            applyReviewSettings(reduceDesktopSettings(reviewSettings, { provider: next }))
          }
          emptyKind={emptyKind}
          onChangeEmptyKind={(next) => {
            setEmptyKind(next);
            applyReviewSettings(reduceDesktopSettings(reviewSettings, { transcript: "empty" }));
          }}
          showApproval={showApproval}
          onToggleApproval={() => {
            if (approval) mock.resolvePreviewPermission(rootId, approval.requestId, "reject_once");
            else applyReviewAction("approval");
          }}
          quotaPlacement={quotaPlacement}
          onChangeQuotaPlacement={setQuotaPlacement}
          settingsNavLayout={settingsNavLayout}
          onChangeSettingsNavLayout={setSettingsNavLayout}
          onOpenModal={(kind) => setActiveModal(kind)}
        />
      </Box>
    </DesktopCockpitDataContext.Provider>
    </LeaderSpotlightProvider>
  );
}

const meta = preview.meta({
  title: "Drafts/Desktop Cockpit v4 (Extensible Engine)",
  component: DesktopCockpitPrototype,
  parameters: {
    layout: "fullscreen",
    appleDevice: {
      defaults: { device: "desktop", appearance: "dark" },
    },
    review: {
      question: "Does the keyboard-first tiling cockpit work as Cowboy's desktop shell?",
      bar: DESKTOP_REVIEW_BAR,
    },
  },
  argTypes: {
    initialProvider: { control: "select", options: DEMO_PROVIDER_IDS },
    initialScenario: { control: "select", options: COCKPIT_SCENARIOS },
    initialTranscriptCase: { control: "select", options: COCKPIT_CASES },
    initialLayout: { control: "select", options: DESKTOP_LAYOUTS },
    initialModal: {
      control: "select",
      options: DESKTOP_STAGES,
    },
  },
});

export const InteractiveCockpit = meta.story({
  name: "Interactive Cockpit (Antigravity)",
  args: {
    initialModal: "none",
    initialLayout: "1",
    initialFocusedPane: "pane-1",
    initialT2: "conv",
    initialTranscriptCase: "full",
    initialProvider: "antigravity",
  },
});

export const MultiPaneOrchestration = meta.story({
  name: "Multi-Pane Orchestration (1+2 · Main + Workers)",
  args: {
    initialModal: "none",
    initialLayout: "1+2",
    initialFocusedPane: "pane-1",
    initialT2: "conv",
    initialTranscriptCase: "full",
    initialProvider: "antigravity",
  },
});

export const ClaudeCodeSession = meta.story({
  name: "Interactive Cockpit (Claude Code)",
  args: {
    initialModal: "none",
    initialLayout: "1",
    initialFocusedPane: "pane-1",
    initialT2: "conv",
    initialTranscriptCase: "full",
    initialProvider: "claude-code",
  },
});

export const GlobalFuzzyPicker = meta.story({
  name: "Neovim Fuzzy Picker (MRU → Similarity)",
  args: { initialModal: "picker", initialFocusedPane: "nav" },
});

export const KeyboardModalsWorkspace = meta.story({
  name: "Settings & Quotas (Instant Themes)",
  args: { initialModal: "workspace", initialFocusedPane: "pane-1" },
});

export const RunConfigWorkbench = meta.story({
  name: "Run Config Modal (␣TR · Max Space)",
  args: { initialModal: "runconfig", initialFocusedPane: "prompt" },
});
