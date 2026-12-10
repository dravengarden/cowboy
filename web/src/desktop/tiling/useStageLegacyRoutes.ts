import { OPEN_BACKGROUND_LINE_AGENTS } from "../../backgroundWorkNavigation";
import { useEffect, useLayoutEffect, useRef } from "react";
import {
  OPEN_BACKGROUND_TASKS_EVENT,
  openBackgroundTask,
  useInspectorState,
} from "../../backgroundTaskInspectorState";
import { useReviewOpenRequest } from "../../useReviewOpenRequest";
import {
  DESKTOP_WORK_VIEW_EVENT,
  desktopWorkViewFromEvent,
  publishDesktopWorkView,
  requestDesktopReviewReveal,
} from "../review/desktopWorkView";
import { MOBILE_OPEN_PRODUCT_EVENT, mobileProductFromEvent } from "../../mobile/appPagerMotion";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { useOptionalAgentsGroup } from "./agentsContext";
import { useDesktopStage } from "./stageContext";
import { stageSessionTab } from "./stageModel";
import { useDesktopAttention } from "../attention";
import { LOCATE_TASK_EVENT, OPEN_TASK_ORIGIN_TOOL_EVENT } from "../../tasks/taskEvents";
import { toggleTranscriptProjection } from "./useStageSurfaces";

export function useStageLegacyRoutes() {
  const stage = useDesktopStage();
  const attention = useDesktopAttention();
  const workspace = useDesktopWorkspace();
  const inspector = useInspectorState();
  const root = stage.root?.id;
  const agents = useOptionalAgentsGroup();
  const stageRef = useRef({ stage, attention, workspace, agents });
  stageRef.current = { stage, attention, workspace, agents };

  const showReview = () => {
    const { stage, attention } = stageRef.current;
    if (!stage.root || stage.root.system) return;
    attention?.cancelAutoReturn();
    stage.showTab(stage.state.focusedPaneId, {
      id: "review",
      surface: { kind: "review", itemId: "code", sessionId: stage.root.id },
    });
  };
  const showConversation = (id?: string) => {
    const { stage, attention } = stageRef.current;
    if (!stage.root) return;
    attention?.cancelAutoReturn();
    const sessionId = id ?? stage.focusedTab?.surface.sessionId ?? stage.root.id;
    const session = stage.fleet.get().get(sessionId);
    if (session) stage.showTab(stage.state.focusedPaneId, stageSessionTab(stage.state, session, stage.root.id, stage.parents));
  };
  const showTasks = (parent: string, key: string | null) => {
    const { stage, attention, agents } = stageRef.current;
    if (!stage.root || !stage.fleet.get().has(parent)) return;
    attention?.cancelAutoReturn();
    // The inspector is the single home for tool-only work. A task selection
    // is retained in inspectorState, not represented by a second stage tab.
    const conversation = key && agents?.parentId === parent &&
      agents.all.some(agent => agent.task?.key === key);
    stage.showTab(stage.state.focusedPaneId, {
      id: conversation ? `agents:task:${parent}:${key}` : `tasks:${parent}:all`,
      surface: { kind: "tasks", itemId: conversation ? key : "all", sessionId: parent },
    });
  };
  useReviewOpenRequest(root, () => {
    requestDesktopReviewReveal();
    showReview();
  });
  const revision = useRef(inspector.revision);
  useEffect(() => {
    if (inspector.revision === revision.current) return;
    revision.current = inspector.revision;
    if (!inspector.sessionId || !root) return;
    const boundParent = stageRef.current.stage.prompt.bound?.sessionId;
    const visible = stageRef.current.stage.visibleAttentionPanes.some(
      (pane) => pane.sessionId === inspector.sessionId,
    );
    if (inspector.sessionId === root || inspector.sessionId === boundParent || visible)
      showTasks(inspector.sessionId, inspector.key);
  }, [inspector.revision, inspector.sessionId, inspector.key, root]);
  const kind = stage.focusedTab?.surface.kind;
  useLayoutEffect(() => {
    publishDesktopWorkView(
      kind === "review" ? "review" : kind === "tasks" || kind === "call" ? "tasks" : "conversation",
    );
  }, [kind]);
  useEffect(() => {
    function viewRequest(event: Event) {
      const next = desktopWorkViewFromEvent(event);
      const { stage } = stageRef.current;
      if (next === "review") showReview();
      else if (next === "conversation") showConversation();
      else if (next === "tasks" && stage.root)
        showTasks(stage.prompt.bound?.sessionId ?? stage.root.id, null);
    }
    function taskRequest(event: Event) {
      const { stage } = stageRef.current;
      const detail = (event as CustomEvent<{ sessionId?: string }>).detail;
      const parent = detail?.sessionId ?? stage.prompt.bound?.sessionId ?? stage.root?.id;
      if (parent) openBackgroundTask(parent, null, "command");
    }
    function openLineAgents(event: Event) {
      const { stage, attention } = stageRef.current;
      const id = (event as CustomEvent<{sessionId: string}>).detail?.sessionId;
      if (id !== stage.root?.id) return;
      event.preventDefault();
      attention?.cancelAutoReturn();
      stage.setAgentsPane(stage.state.focusedPaneId);
    }
    function revealHistory(event: Event) {
      const id = (event as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (id) toggleTranscriptProjection(id, "history");
    }
    function focusPrompt(event: Event) {
      if (mobileProductFromEvent(event) !== "agent") return;
      stageRef.current.stage.revealPrompt();
      requestAnimationFrame(() => stageRef.current.workspace.focusRegion("prompt.composer"));
    }
    globalThis.addEventListener(OPEN_BACKGROUND_LINE_AGENTS, openLineAgents);
    globalThis.addEventListener(DESKTOP_WORK_VIEW_EVENT, viewRequest);
    globalThis.addEventListener(OPEN_BACKGROUND_TASKS_EVENT, taskRequest);
    globalThis.addEventListener(MOBILE_OPEN_PRODUCT_EVENT, focusPrompt);
    globalThis.addEventListener(LOCATE_TASK_EVENT, revealHistory);
    globalThis.addEventListener(OPEN_TASK_ORIGIN_TOOL_EVENT, revealHistory);
    return () => {
      globalThis.removeEventListener(OPEN_BACKGROUND_LINE_AGENTS, openLineAgents);
      globalThis.removeEventListener(DESKTOP_WORK_VIEW_EVENT, viewRequest);
      globalThis.removeEventListener(OPEN_BACKGROUND_TASKS_EVENT, taskRequest);
      globalThis.removeEventListener(MOBILE_OPEN_PRODUCT_EVENT, focusPrompt);
      globalThis.removeEventListener(LOCATE_TASK_EVENT, revealHistory);
      globalThis.removeEventListener(OPEN_TASK_ORIGIN_TOOL_EVENT, revealHistory);
    };
  }, []);
  return { showReview, showConversation, showTasks };
}
