import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DesktopWorkspaceProvider } from "../DesktopWorkspaceController";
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
