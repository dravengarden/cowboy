import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { standaloneStageKey } from "../desktop/tiling/stageModel";
import {
  desktopTabAfterClose,
  NO_DESKTOP_TABS,
  normalizeDesktopTabs,
  parseDesktopTabs,
  pruneDesktopTabs,
  withDesktopTab,
} from "../desktop/workspaceTabs";
import { EVALS_TAB_KEY, isEvalsHash, isEvalsTabKey } from "./route";

const sessions = new Set(["sess-a", "sess-b"]);
// Mirrors useAppDesktopTabs' existence check: the singleton always exists.
const exists = (key: string) => isEvalsTabKey(key) || sessions.has(key);

test("the Evals tab is a singleton that survives pruning and restores selection", () => {
  let state = withDesktopTab(NO_DESKTOP_TABS, "sess-a", null, { now: 1, currentKey: "sess-a" });
  state = { ...state, tabs: state.tabs.map((tab) => ({ ...tab, preview: false })) };
  state = withDesktopTab(state, EVALS_TAB_KEY, "sess-a", { now: 2, currentKey: EVALS_TAB_KEY });
  state = { ...state, tabs: state.tabs.map((tab) => ({ ...tab, preview: false })) };
  state = withDesktopTab(state, "sess-b", EVALS_TAB_KEY, { now: 3, currentKey: "sess-b" });
  // Selecting it again revisits the same tab, never a second one.
  state = withDesktopTab(state, EVALS_TAB_KEY, "sess-b", { now: 4, currentKey: EVALS_TAB_KEY });
  assertEquals(
    state.tabs.map((tab) => tab.key),
    ["sess-a", EVALS_TAB_KEY, "sess-b"],
  );
  // A complete picture that no longer has sess-b drops only that tab.
  sessions.delete("sess-b");
  const pruned = pruneDesktopTabs(state, exists);
  assertEquals(
    pruned.tabs.map((tab) => tab.key),
    ["sess-a", EVALS_TAB_KEY],
  );
  sessions.add("sess-b");
  // Persisted across reloads, with no session parents to merge into.
  const restored = parseDesktopTabs(JSON.stringify(pruned));
  assertEquals(
    normalizeDesktopTabs(restored, new Map([["sess-a", "sess-root"]])).tabs.some(
      (tab) => tab.key === EVALS_TAB_KEY,
    ),
    true,
  );
  // Closing a neighbour returns to Evals when it was the last visit.
  assertEquals(
    desktopTabAfterClose(pruned.tabs, "sess-a", ["sess-a"], ["sess-a", EVALS_TAB_KEY]),
    EVALS_TAB_KEY,
  );
});

test("Evals is a standalone stage key with its own hash route", () => {
  assertEquals(standaloneStageKey(EVALS_TAB_KEY), true);
  assertEquals(standaloneStageKey("sess-a"), false);
  assertEquals(isEvalsHash("#evals"), true);
  assertEquals(isEvalsHash("#evals/x"), false);
  assertEquals(isEvalsTabKey("draft:evals"), false);
});
