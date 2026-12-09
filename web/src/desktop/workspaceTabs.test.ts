import { test } from "bun:test";
import { assert, assertEquals, assertStrictEquals } from "../../../tools/test-assert.ts";
import { DESKTOP_TAB_HALF_LIFE_MS } from "./desktopTabWorkingSet";
import {
  type DesktopTab,
  type DesktopTabs,
  DESKTOP_TAB_LIMIT,
  desktopTabAfterClose,
  desktopRootKey,
  normalizeDesktopTabs,
  desktopTabStep,
  desktopTabsToClose,
  keepDesktopTab,
  moveDesktopTab,
  NO_DESKTOP_TABS,
  parseDesktopTabs,
  pruneDesktopTabs,
  reopenDesktopTab,
  toggleDesktopTabPin,
  withDesktopTab,
  withoutDesktopTabs,
} from "./workspaceTabs";

const keys = (state: DesktopTabs): string =>
  state.tabs.map((tab) => `${tab.pinned ? "^" : ""}${tab.key}${tab.preview ? "?" : ""}`).join(" ");

/** `a b c`: kept tabs opened one after another. */
function kept(...names: string[]): DesktopTabs {
  let state = NO_DESKTOP_TABS;
  let previous: string | null = null;
  for (const name of names) {
    state = keepDesktopTab(withDesktopTab(state, name, previous), name);
    previous = name;
  }
  return state;
}

test("browsing reuses one preview tab until it is kept", () => {
  let state = withDesktopTab(NO_DESKTOP_TABS, "a");
  assertEquals(keys(state), "a?");
  state = withDesktopTab(state, "b", "a");
  assertEquals(keys(state), "b?");
  state = keepDesktopTab(state, "b");
  state = withDesktopTab(state, "c", "b");
  assertEquals(keys(state), "b c?");
  // Visiting a kept tab does not disturb the preview or its own position.
  assertEquals(keys(withDesktopTab(state, "b", "c")), keys(state));
});

test("a new tab opens right of the current one, never among pinned tabs", () => {
  let state = kept("a", "b", "c");
  state = withDesktopTab(state, "d", "a");
  assertEquals(keys(state), "a d? b c");
  state = toggleDesktopTabPin(kept("a", "b"), "b");
  assertEquals(keys(state), "^b a");
  assertEquals(keys(withDesktopTab(state, "c", "b")), "^b c? a");
});

test("pinning keeps a preview tab and groups pinned tabs first", () => {
  let state = withDesktopTab(kept("a", "b"), "c", "b");
  state = toggleDesktopTabPin(state, "c");
  assertEquals(keys(state), "^c a b");
  state = toggleDesktopTabPin(state, "b");
  assertEquals(keys(state), "^c ^b a");
  state = toggleDesktopTabPin(state, "c");
  assertEquals(keys(state), "^b c a");
});

test("bulk closes spare pinned tabs; closing one tab does not", () => {
  const state = toggleDesktopTabPin(kept("a", "b", "c", "d", "e"), "a");
  const { tabs } = state;
  assertEquals(desktopTabsToClose(tabs, "c", "others"), ["b", "d", "e"]);
  assertEquals(desktopTabsToClose(tabs, "c", "left"), ["b"]);
  assertEquals(desktopTabsToClose(tabs, "c", "right"), ["d", "e"]);
  assertEquals(desktopTabsToClose(tabs, "c", "all"), ["b", "c", "d", "e"]);
  assertEquals(desktopTabsToClose(tabs, "a", "one"), ["a"]);
  assertEquals(keys(withoutDesktopTabs(state, ["b", "d"])), "^a c e");
});

test("closing the current tab returns to the last visited one, else a neighbour", () => {
  const { tabs } = kept("a", "b", "c", "d");
  assertEquals(desktopTabAfterClose(tabs, "c", ["c"], ["c", "a", "d"]), "a");
  assertEquals(desktopTabAfterClose(tabs, "c", ["c"], []), "d");
  assertEquals(desktopTabAfterClose(tabs, "d", ["d"], []), "c");
  assertEquals(desktopTabAfterClose(tabs, "c", ["a"], []), "c");
  assertEquals(desktopTabAfterClose(tabs, "a", ["a", "b", "c", "d"], []), null);
});

test("reopen restores the last closed item that still exists", () => {
  let state = withoutDesktopTabs(kept("a", "b", "c"), ["b"]);
  state = withoutDesktopTabs(state, ["c"]);
  let reopened = reopenDesktopTab(state, (key) => key !== "c", "a");
  assertEquals(reopened.key, "b");
  assertEquals(keys(reopened.state), "a b");
  reopened = reopenDesktopTab(reopened.state, () => true);
  assertEquals(reopened.key, null);
  // The preview tab is not replaced by a reopened one.
  state = withDesktopTab(withoutDesktopTabs(kept("a", "b"), ["b"]), "p", "a");
  assertEquals(keys(reopenDesktopTab(state, () => true, "p").state), "a p? b");
});

test("moving stays inside the tab's group and keeps a preview tab", () => {
  let state = toggleDesktopTabPin(kept("a", "b", "c"), "a");
  assertEquals(keys(moveDesktopTab(state, "c", 0)), "^a c b");
  assertEquals(keys(moveDesktopTab(state, "a", 2)), "^a b c");
  state = withDesktopTab(state, "d", "c");
  assertEquals(keys(moveDesktopTab(state, "d", 1)), "^a d b c");
});

test("stepping wraps and pruning drops deleted items", () => {
  const state = kept("a", "b", "c");
  assertEquals(desktopTabStep(state.tabs, "c", 1), "a");
  assertEquals(desktopTabStep(state.tabs, "a", -1), "c");
  assertEquals(desktopTabStep(state.tabs, null, 1), "a");
  assertEquals(desktopTabStep([], "a", 1), null);
  assertEquals(keys(pruneDesktopTabs(state, (key) => key !== "b")), "a c");
  assertEquals(
    pruneDesktopTabs(state, () => true),
    state,
  );
});

test("actual arrivals accrue visit score without reordering, pinning or keeping a preview", () => {
  const now = DESKTOP_TAB_HALF_LIFE_MS * 10;
  let state = withDesktopTab(NO_DESKTOP_TABS, "a", null, { now });
  const first = state.tabs[0]?.frecency;
  assertEquals(first, { score: 1, lastAt: now });
  state = keepDesktopTab(state, "a");
  state = withDesktopTab(state, "b", "a", { now });
  state = withDesktopTab(state, "a", "b", { now: now + DESKTOP_TAB_HALF_LIFE_MS });
  assertEquals(keys(state), "a b?");
  const visited = state.tabs[0]?.frecency;
  assertEquals(visited, { score: 1.5, lastAt: now + DESKTOP_TAB_HALF_LIFE_MS });
  assertStrictEquals(
    withDesktopTab(state, "a", "a", { now: now + 2 * DESKTOP_TAB_HALF_LIFE_MS }),
    state,
  );

  state = toggleDesktopTabPin(state, "a");
  assertStrictEquals(state.tabs[0]?.frecency, visited);
  state = toggleDesktopTabPin(state, "a");
  state = moveDesktopTab(state, "a", 1);
  assertStrictEquals(state.tabs[1]?.frecency, visited);
  assertEquals(keys(state), "b? a");
});

test("persisted visit scores survive reloads and legacy or malformed history is ignored", () => {
  const state = withDesktopTab(NO_DESKTOP_TABS, "a", null, { now: 10 });
  assertEquals(parseDesktopTabs(JSON.stringify(state)), state);
  const legacy = { tabs: [{ key: "legacy", pinned: true, preview: false }], closed: ["closed"] };
  assertEquals(parseDesktopTabs(JSON.stringify(legacy)), legacy);
  const invalid = {
    ...legacy,
    tabs: legacy.tabs.map((tab) => ({
      ...tab,
      frecency: { score: -1, lastAt: 10 },
      activeWork: true,
    })),
  };
  assertEquals(parseDesktopTabs(JSON.stringify(invalid)), legacy);
});

function fullTabStore(now: number): DesktopTabs {
  return {
    tabs: Array.from(
      { length: DESKTOP_TAB_LIMIT },
      (_, index): DesktopTab => ({
        key: `cap-${index}`,
        pinned: index === 0,
        preview: false,
        frecency: [0, 1, 2, 3].includes(index)
          ? { score: 1, lastAt: now - 6 * DESKTOP_TAB_HALF_LIFE_MS }
          : index === 25
            ? { score: 32, lastAt: now - 6 * DESKTOP_TAB_HALF_LIFE_MS }
            : { score: 4, lastAt: now },
      }),
    ),
    closed: [],
  };
}

test("at 40 open tabs a new tab evicts the coldest idle tab, not the leftmost unpinned one", () => {
  const now = 30 * DESKTOP_TAB_HALF_LIFE_MS;
  const state = fullTabStore(now);
  const opened = withDesktopTab(state, "incoming", "cap-3", {
    now,
    currentKey: "cap-3",
    activeWorkKeys: new Set(["cap-1", "cap-2"]),
  });
  assertEquals(opened.tabs.length, DESKTOP_TAB_LIMIT);
  assertEquals(
    opened.tabs.filter((tab) => tab.key !== "incoming"),
    state.tabs.filter((tab) => tab.key !== "cap-25"),
  );
  assertEquals(opened.tabs[4]?.key, "incoming");
  assertEquals(opened.tabs[4]?.frecency, { score: 1, lastAt: now });
});

test("reopen at the cap uses the same protection and MRU fallback for legacy tabs", () => {
  const state: DesktopTabs = {
    tabs: fullTabStore(0).tabs.map(({ key, pinned, preview }) => ({ key, pinned, preview })),
    closed: ["reopened"],
  };
  const visits = state.tabs.filter((tab) => tab.key !== "cap-25").map((tab) => tab.key);
  const reopened = reopenDesktopTab(state, () => true, "cap-3", {
    now: 0,
    currentKey: "cap-3",
    activeWorkKeys: new Set(["cap-1", "cap-2"]),
    visits,
  });
  assertEquals(reopened.key, "reopened");
  assertEquals(reopened.state.tabs.length, DESKTOP_TAB_LIMIT);
  assertEquals(
    reopened.state.tabs.filter((tab) => tab.key !== "reopened"),
    state.tabs.filter((tab) => tab.key !== "cap-25"),
  );
  assertEquals(reopened.state.tabs.find((tab) => tab.key === "reopened")?.preview, false);
  assertEquals(reopened.state.closed, []);
});

test("the cap does not discard pins or the current item when no idle victim is available", () => {
  const now = 30 * DESKTOP_TAB_HALF_LIFE_MS;
  const state = fullTabStore(now);
  const allWorking = new Set(state.tabs.map((tab) => tab.key));
  const opened = withDesktopTab(state, "incoming", "cap-1", {
    now,
    currentKey: "cap-1",
    activeWorkKeys: allWorking,
  });
  assertEquals(opened.tabs.length, DESKTOP_TAB_LIMIT);
  assert(opened.tabs.some((tab) => tab.key === "cap-0" && tab.pinned));
  assert(opened.tabs.some((tab) => tab.key === "cap-1"));
  assert(!opened.tabs.some((tab) => tab.key === "cap-3"));
});

test("root tab migration resolves chains and retains root slot, child's pin and closed roots", () => {
  const parents = new Map([["child", "root"], ["grandchild", "child"], ["orphan-child", "other-root"]]);
  const state = kept("before", "grandchild", "middle", "root", "after", "orphan-child");
  const migrated = normalizeDesktopTabs({ ...state, closed: ["grandchild", "child", "detached"] }, parents);
  assertEquals(keys(migrated), "before middle root after other-root");
  assertEquals(migrated.closed, ["root", "detached"]);
  assertStrictEquals(normalizeDesktopTabs(migrated, parents), migrated);
  const pinned = normalizeDesktopTabs(toggleDesktopTabPin(state, "grandchild"), parents);
  assertEquals(keys(pinned), "^root before middle after other-root");
  assertEquals(desktopRootKey("detached", parents), "detached");
  assertEquals(desktopRootKey("draft:child", parents), "draft:child");
  assertEquals(desktopRootKey("grandchild", parents), "root");
});
