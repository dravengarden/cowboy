import { test } from "bun:test";
import { strict as assert } from "node:assert";
import {
  activePaneSurface,
  closePaneTab,
  closeStagePane,
  createTilingState,
  createTilingStore,
  decodeTilingState,
  fitSidePanes,
  focusStagePane,
  openPaneTab,
  PANE_SLOTS,
  resizeStage,
  setStageChrome,
  setTilingPreset,
  swapStagePanes,
  TILING_PRESETS,
  togglePaneZoom,
  toggleStageZen,
  visiblePaneSlots,
} from "./tilingStore";

const sessionTab = (sessionId: string) => ({
  id: sessionId,
  surface: { kind: "session" as const, sessionId },
});
const allPanes = () =>
  PANE_SLOTS.reduce(
    (state, id) => openPaneTab(state, id, sessionTab(`session-${id}`)),
    setTilingPreset(createTilingState(), "2x2"),
  );

test("all five presets expose the expected stable slots; shrinking does not drop other surfaces", () => {
  const all = allPanes();
  TILING_PRESETS.forEach((preset, index) => {
    const selected = setTilingPreset(all, preset);
    assert.equal(visiblePaneSlots(selected).length, [1, 2, 2, 3, 4][index]);
    assert.deepEqual(selected.slots, all.slots);
    assert.deepEqual(setTilingPreset(selected, "2x2").slots, all.slots);
  });
});

test("zoom focuses exactly one slot; Zen restores previous chrome independent of zoom", () => {
  const state = setStageChrome(focusStagePane(allPanes(), 3), "sidebar", false);
  const zoomed = togglePaneZoom(state);
  assert.deepEqual(
    visiblePaneSlots(zoomed).map((slot) => slot.id),
    [3],
  );
  assert.equal(focusStagePane(zoomed, 2), zoomed);
  const zen = toggleStageZen(zoomed);
  assert.deepEqual(zen.chrome, {
    sidebar: false,
    prompt: false,
    topTabs: false,
    statusLine: false,
  });
  const restored = toggleStageZen(zen);
  assert.deepEqual(restored, zoomed);
  assert.deepEqual(togglePaneZoom(restored), state);
  assert.equal(setTilingPreset(zoomed, "1").focusedPaneId, 1);
});

test("pane tabs and swap/close mutate local surfaces, not worker identities", () => {
  let state = allPanes();
  state = openPaneTab(state, 2, {
    id: "plan",
    surface: { kind: "plan", itemId: "plan1", sessionId: "session-2" },
  });
  assert.equal(activePaneSurface(state.slots[1]!)?.kind, "plan");
  state = closePaneTab(state, 2, "plan");
  assert.deepEqual(activePaneSurface(state.slots[1]!), sessionTab("session-2").surface);
  state = swapStagePanes(state, 1, 2);
  assert.deepEqual(
    state.slots.map((slot) => slot.tabs[0]?.id),
    ["session-2", "session-1", "session-3", "session-4"],
  );
  state = closeStagePane(state, 2);
  assert.equal(state.preset, "1+2");
  assert.deepEqual(
    state.slots.map((slot) => slot.tabs[0]?.id ?? null),
    ["session-2", "session-3", "session-4", null],
  );
});

test("narrow windows reserve 360 design px, auto-fold and allow explicit reopen", () => {
  const preferred = { sidebarW: 300, promptW: 440 };
  assert.deepEqual(fitSidePanes({ viewportW: 1300, ...preferred }), {
    sidebarW: 300,
    promptW: 440,
    stageW: 560,
    sidebarAutoFolded: false,
  });
  const squeezed = fitSidePanes({ viewportW: 1000, ...preferred });
  assert.ok(squeezed.sidebarW >= 240 && squeezed.promptW >= 340);
  assert.ok(squeezed.stageW >= 360);
  const folded = fitSidePanes({ viewportW: 900, ...preferred });
  assert.equal(folded.sidebarW, 0);
  assert.equal(folded.sidebarAutoFolded, true);
  const forced = fitSidePanes({ viewportW: 640, ...preferred, forceSidebarOpen: true });
  assert.ok(forced.sidebarW > 0 && forced.sidebarW < 240);
  assert.ok(forced.promptW > 0 && forced.promptW < 340);
  assert.ok(forced.stageW >= 360);
  // Every integer/fractional budget, even smaller than the stage itself.
  for (let viewportW = 0; viewportW < 1250; viewportW += 13.7) {
    for (const forceSidebarOpen of [true, false]) {
      const result = fitSidePanes({ viewportW, ...preferred, forceSidebarOpen });
      assert.ok(result.sidebarW >= 0 && result.promptW >= 0);
      assert.ok(result.stageW >= Math.min(360, viewportW) - 1e-8);
      assert.ok(Math.abs(result.sidebarW + result.promptW + result.stageW - viewportW) < 1e-8);
    }
  }
});

test("layout persistence is device/workspace local, versioned and validated", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const store = createTilingStore("workspace-a", storage);
  let events = 0;
  const off = store.subscribe(() => {
    events += 1;
  });
  store.update(() =>
    toggleStageZen(resizeStage(allPanes(), { sidebarWidth: 350, columnRatio: 0.9 })),
  );
  assert.equal(events, 1);
  assert.equal(store.get().columnRatio, 0.75);
  off();
  assert.deepEqual(createTilingStore("workspace-a", storage).get(), store.get());
  assert.equal(createTilingStore("workspace-b", storage).get().preset, "1");
  const bad = decodeTilingState({
    preset: "impossible",
    focusedPaneId: 4,
    zoomedPaneId: 4,
    slots: [{ id: 1, tabs: [{ id: "bad", surface: { kind: "session" } }] }],
  });
  assert.equal(bad.preset, "1");
  assert.equal(bad.focusedPaneId, 1);
  assert.equal(bad.zoomedPaneId, null);
  assert.deepEqual(bad.slots[0]?.tabs, []);
  const unavailable = createTilingStore("workspace-a", {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("full");
    },
  });
  unavailable.update((state) => setTilingPreset(state, "2x1"));
  assert.equal(unavailable.get().preset, "2x1");
});
