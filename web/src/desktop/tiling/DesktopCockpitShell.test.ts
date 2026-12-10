import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DesktopWorkspaceProvider } from "../DesktopWorkspaceController";
import { AgentsGroupContext } from "./agentsContext";
import { WorkTabStripContent } from "./DesktopWorkTabStrip";
import { agentTab, initializeStage, showWorkTab } from "./stageModel";
import { createTilingState } from "../stage/tilingStore";
import { DesktopStageContext } from "./stageContext";
import { useDesktopStageController, type DesktopStageOptions } from "./useDesktopStageController";
import { sameAgentRoster, useAgentsGroupController } from "./useAgentsGroupController";
import { useStageResilience } from "./useStageResilience";

// Render-phase state updates exercise React's real memo cache without a fake
// hook dispatcher or DOM. The browser fixture covers committed effects.
test("[PERF-CI-05] cockpit controllers retain their context values across unrelated renders", () => {
  const root = {
    id: "stage-memo-test",
    title: "Stage memo test",
    cwd: "/workspace",
    provider: "codex",
    status: "running" as const,
  };
  const options: DesktopStageOptions = {
    root,
    rootKey: root.id,
    sessions: [root],
    drafts: [],
    pick: () => {},
    selectWorkspaceItem: () => {},
    draftBeforeLeave: { current: async () => {} },
    onReload: () => {},
  };
  let firstStage: ReturnType<typeof useDesktopStageController> | undefined;
  let firstAgents: ReturnType<typeof useAgentsGroupController> | undefined;
  let firstShell: ReturnType<typeof useStageResilience> | undefined;
  let retries = 0;
  const openSettings = () => {};
  function Consumers() {
    const [render, rerender] = useState(0);
    const agents = useAgentsGroupController(root.id);
    const shell = useStageResilience({ mode: "automatic", countdownSecs: 5 }, openSettings);
    if (render === 0) {
      firstAgents = agents;
      firstShell = shell;
      rerender(1);
    } else {
      assert.equal(agents, firstAgents);
      assert.equal(shell, firstShell);
      retries++;
    }
    return null;
  }
  function Stage() {
    const [render, rerender] = useState(0);
    const stage = useDesktopStageController({ ...options });
    if (render === 0) {
      firstStage = stage;
      rerender(1);
    } else {
      assert.equal(stage, firstStage);
      retries++;
    }
    return createElement(DesktopStageContext.Provider, { value: stage }, createElement(Consumers));
  }
  renderToStaticMarkup(createElement(DesktopWorkspaceProvider, null, createElement(Stage)));
  assert.equal(retries, 2);
});

test("unrelated session projections do not invalidate an unchanged agents roster", () => {
  const row = {
    key: "session:child",
    title: "Child",
    detail: "Delegation",
    section: "running" as const,
    state: "busy",
    sessionId: "child",
    surface: { kind: "session" as const, sessionId: "child" },
  };
  assert.equal(sameAgentRoster([row], [{ ...row, surface: { ...row.surface } }]), true);
  assert.equal(sameAgentRoster([row], [{ ...row, state: "idle" }]), false);
  assert.equal(sameAgentRoster([row], [{ ...row, finishedMarker: "finished" }]), false);
  assert.equal(sameAgentRoster([row], []), false);
});

test("Main stays first and outside the fold allocator in every strip width with a child selected", () => {
  const root = { id: "main-strip-test", title: "Root", cwd: "/", provider: "codex", status: "running" as const };
  const child = { ...root, id: "child-strip-test", title: "Child", status: "busy" as const, parent_session_id: root.id };
  const options: DesktopStageOptions = {
    root, rootKey: root.id, sessions: [root, child],
    parents: new Map([[child.id, root.id]]), drafts: [],
    pick: () => {}, selectWorkspaceItem: () => {},
    draftBeforeLeave: { current: async () => {} }, onReload: () => {},
  };
  const selected = initializeStage(createTilingState(), root.id);
  const state = showWorkTab(selected, 1, agentTab(selected, `session:${child.id}`, { kind: "session", sessionId: child.id }));
  function View({ width }: { width: number }) {
    const stage = useDesktopStageController(options);
    return createElement(DesktopStageContext.Provider, { value: { ...stage, state } }, createElement(Strip, { width }));
  }
  function Strip({ width }: { width: number }) {
    const agents = useAgentsGroupController(root.id);
    return createElement(AgentsGroupContext.Provider, { value: agents },
      createElement(WorkTabStripContent, { pane: state.slots[0]!, width }));
  }
  for (const width of [220, 520, 1000]) {
    const markup = renderToStaticMarkup(createElement(DesktopWorkspaceProvider, null, createElement(View, { width })));
    const main = markup.indexOf("data-main-work-tab");
    assert(main >= 0);
    assert(markup.includes("position:sticky"));
    assert(markup.includes("Main conversation"));
    const inline = markup.indexOf("data-inline-agent-tab");
    assert.equal(inline >= 0, width >= 520);
    if (inline >= 0) assert(main < inline);
    assert(main < markup.indexOf("New work tab"));
  }
});

test("[PERF-CI-05] fleet churn preserves Stage layout and actions; visible status still propagates", () => {
  const root = { id: "fleet-count-main", title: "Main", cwd: "/", provider: "codex", status: "running" as const };
  const child = { ...root, id: "fleet-count-child", title: "Visible" };
  const others = Array.from({ length: 998 }, (_, i) => ({ ...root, id: `fleet-count-${i}` }));
  const baseline = [root, child, ...others];
  const tickedRoot = { ...root, context_used: 25, updated_at_ms: 100 };
  const tickedChild = { ...child, context_used: 40, updated_at_ms: 100 };
  const churn = [tickedRoot, tickedChild, { ...others[0]!, status: "busy" as const }, ...others.slice(1)];
  const visible = { ...child, status: "busy" as const };
  const changed = [tickedRoot, visible, ...churn.slice(2)];
  const options: DesktopStageOptions = {
    root, rootKey: root.id, sessions: baseline, drafts: [],
    pick: () => {}, selectWorkspaceItem: () => {},
    draftBeforeLeave: { current: async () => {} }, onReload: () => {},
  };
  let first: ReturnType<typeof useDesktopStageController> | undefined;
  let unchanged = 0;
  function Stage() {
    const [phase, advance] = useState(0);
    const stage = useDesktopStageController({
      ...options,
      root: phase < 2 ? root : tickedRoot,
      sessions: phase < 2 ? baseline : phase === 2 ? churn : changed,
      // The App recomputes the parent map on fleet status updates.
      parents: new Map([[child.id, root.id]]),
      onReload: () => {},
    });
    if (phase === 0) {
      stage.tiling.update((state) => showWorkTab(state, 1, agentTab(state, `session:${child.id}`, { kind: "session", sessionId: child.id })));
    } else if (phase === 1) {
      first = stage;
      assert.equal(stage.sessions.get(child.id), child);
      assert.equal(stage.sessions.size, 2);
    } else if (phase === 2) {
      // Context consumers (pane, prompt and work tabs included) receive
      // exactly the same snapshot, not merely equivalent layout fields.
      assert.equal(stage, first);
      assert.equal(stage.state, first?.state);
      assert.equal(stage.reloadPane, first?.reloadPane);
      assert.equal(stage.showTab, first?.showTab);
      assert.equal(stage.fleet.get().get(others[0]!.id)?.status, "busy");
      unchanged++;
    } else {
      assert.notEqual(stage, first);
      assert.equal(stage.sessions.get(child.id), visible);
      assert.equal(stage.state, first?.state);
      assert.equal(stage.reloadPane, first?.reloadPane);
    }
    if (phase < 3) advance(phase + 1);
    return null;
  }
  renderToStaticMarkup(createElement(DesktopWorkspaceProvider, null, createElement(Stage)));
  assert.equal(unchanged, 1);
});
