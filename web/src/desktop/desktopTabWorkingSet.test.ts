import { desktopSessionParents } from "../sessionTree";
import { test } from "bun:test";
import { assert, assertEquals } from "../../../tools/test-assert.ts";
import {
  coldestDesktopTab,
  desktopActiveWorkRoots,
  desktopRootKey,
  DESKTOP_TAB_HALF_LIFE_MS,
  desktopTabFrecencyScore,
  type DesktopTabWorkingSet,
  partitionDesktopTabWorkingSet,
  recordDesktopTabVisit,
  sessionHasDesktopTabWork,
  type WorkingSetTabLike,
} from "./desktopTabWorkingSet.ts";

function tab(
  key: string,
  pinned = false,
  extra: Partial<WorkingSetTabLike> = {},
): WorkingSetTabLike {
  return { key, pinned, preview: false, ...extra };
}

const keys = (items: readonly WorkingSetTabLike[]) => items.map((item) => item.key);
const snapshot = (
  items: readonly WorkingSetTabLike[],
  set: DesktopTabWorkingSet<WorkingSetTabLike>,
) => ({ visibleKeys: keys(set.visible), itemKeys: keys(items) });
const NOW = 48 * 60 * 60 * 1000;

test("keeps all tabs visible when within the 9-tab working set", () => {
  const items = [tab("a", true), tab("b"), tab("c"), tab("d")];
  const res = partitionDesktopTabWorkingSet(items, "c", ["c", "b"]);
  assertEquals(
    res.visible.map((t) => t.key),
    ["a", "b", "c", "d"],
  );
  assertEquals(res.overflow, []);
});

test("keeps pinned tabs and active tab inside the 9 visible slots and orders overflow by MRU", () => {
  const items = Array.from({ length: 15 }, (_, i) => tab(`s${i + 1}`, i < 2));
  const res = partitionDesktopTabWorkingSet(items, "s14", [
    "s14",
    "s12",
    "s7",
    "s5",
    "s10",
    "s9",
    "s8",
    "s6",
    "s4",
  ]);
  assertEquals(res.visible.length, 9);
  assertEquals(
    res.visible.some((t) => t.key === "s1"),
    true,
  );
  assertEquals(
    res.visible.some((t) => t.key === "s2"),
    true,
  );
  assertEquals(
    res.visible.some((t) => t.key === "s14"),
    true,
  );
  assertEquals(
    res.visible.map((t) => t.key),
    ["s1", "s2", "s5", "s7", "s8", "s9", "s10", "s12", "s14"],
  );
  assertEquals(
    res.overflow.slice(0, 2).map((t) => t.key),
    ["s6", "s4"],
  );
  assertEquals(res.overflow.length, 6);
});

test("reserves a visible slot for an unpinned active tab even when 9 or more tabs are pinned", () => {
  const items = [
    ...Array.from({ length: 9 }, (_, i) => tab(`pin-${i + 1}`, true)),
    tab("active-unpinned", false),
    tab("other-unpinned", false),
  ];
  const res = partitionDesktopTabWorkingSet(items, "active-unpinned", ["active-unpinned"]);
  assertEquals(res.visible.length, 9);
  assertEquals(
    res.visible.some((t) => t.key === "active-unpinned"),
    true,
  );
  assertEquals(
    res.overflow.some((t) => t.key === "active-unpinned"),
    false,
  );
  // 9th pinned tab yields its visible slot to the active tab and sits safely in overflow (pinned, so never bulk-closed).
  assertEquals(
    res.overflow.some((t) => t.key === "pin-9" && t.pinned),
    true,
  );
  assertEquals(
    res.overflow.some((t) => t.key === "other-unpinned"),
    true,
  );
});

test("the current tab, pins and live work outrank even the hottest idle tabs", () => {
  const items = [
    tab("pin", true),
    ...Array.from({ length: 9 }, (_, index) =>
      tab(`hot-${index}`, false, { frecency: { score: 100, lastAt: NOW } }),
    ),
    ...["busy", "starting", "background", "delegation", "approval", "question"].map((key) =>
      tab(key, false, { activeWork: true }),
    ),
    tab("current"),
  ];
  const set = partitionDesktopTabWorkingSet(items, "current", [], 9, undefined, NOW);
  assertEquals(keys(set.visible), [
    "pin",
    "hot-8",
    "busy",
    "starting",
    "background",
    "delegation",
    "approval",
    "question",
    "current",
  ]);
  assertEquals(
    keys(set.overflow),
    Array.from({ length: 8 }, (_, index) => `hot-${index}`),
  );
});

test("live session metadata protects actual work and attention, not ready or failed sessions", () => {
  assert(sessionHasDesktopTabWork({ status: "busy" }));
  assert(sessionHasDesktopTabWork({ status: "starting" }));
  assert(sessionHasDesktopTabWork({ status: "running", background_tasks: 1 }));
  assert(
    sessionHasDesktopTabWork({
      status: "running",
      awaiting: { delegations: 1, oldest_started_at_ms: 0, needs_owner: false },
    }),
  );
  assert(
    sessionHasDesktopTabWork({ status: "running", attention: { approvals: 1, questions: 0 } }),
  );
  assert(
    sessionHasDesktopTabWork({ status: "running", attention: { approvals: 0, questions: 1 } }),
  );
  assertEquals(sessionHasDesktopTabWork({ status: "running" }), false);
  assertEquals(sessionHasDesktopTabWork({ status: "crashed" }), false);
  // The controller's attention counters describe live human requests,
  // independently of the worker's reported status.
  assert(
    sessionHasDesktopTabWork({ status: "crashed", attention: { approvals: 1, questions: 0 } }),
  );
  assertEquals(sessionHasDesktopTabWork({ status: "busy", closing: true }), false);
  assertEquals(sessionHasDesktopTabWork({ status: "busy", trashed_at_ms: 1 }), false);
  assertEquals(sessionHasDesktopTabWork(undefined), false);
});

test("repeated recent visits accumulate, while yesterday's high score decays below a new peek", () => {
  const half = DESKTOP_TAB_HALF_LIFE_MS;
  const first = recordDesktopTabVisit(undefined, NOW - half);
  const again = recordDesktopTabVisit(first, NOW);
  assertEquals(again, { score: 1.5, lastAt: NOW });
  const hot = recordDesktopTabVisit(again, NOW);
  assertEquals(desktopTabFrecencyScore(hot, NOW), 2.5);
  assertEquals(desktopTabFrecencyScore(hot, NOW + half), 1.25);
  const old = { score: 32, lastAt: NOW - 6 * half };
  assertEquals(desktopTabFrecencyScore(old, NOW), 0.5);
  const peek = recordDesktopTabVisit(undefined, NOW);
  const items = [
    tab("old", false, { frecency: old }),
    tab("peek", false, { frecency: peek }),
    tab("hot", false, { frecency: hot }),
    tab("current"),
  ];
  const set = partitionDesktopTabWorkingSet(
    items,
    "current",
    ["current", "peek", "hot", "old"],
    2,
    undefined,
    NOW,
  );
  assertEquals(keys(set.visible), ["hot", "current"]);
  assertEquals(keys(set.overflow), ["peek", "old"]);
  assertEquals(
    coldestDesktopTab(items, "current", ["current", "peek", "hot", "old"], NOW)?.key,
    "old",
  );
});

test("legacy or tied frecency falls back to the visit order", () => {
  const legacy = [tab("a"), tab("b"), tab("c")];
  const tied = legacy.map((item) => ({ ...item, frecency: { score: 2, lastAt: NOW } }));
  for (const items of [legacy, tied]) {
    const visits = ["b", "c", "a"];
    const set = partitionDesktopTabWorkingSet(items, null, visits, 2, undefined, NOW);
    assertEquals(keys(set.visible), ["b", "c"]);
    assertEquals(keys(set.overflow), ["a"]);
    assertEquals(coldestDesktopTab(items, null, visits, NOW)?.key, "a");
  }
});

function fullWorkingSet() {
  // Slot 5 is cold, but its raw (undecayed) score is much higher than the
  // steady tabs. Slot 3 is equally cold and doing work: it must be retained.
  return Array.from({ length: 12 }, (_, index) => {
    const cold = { score: 16, lastAt: NOW - 6 * DESKTOP_TAB_HALF_LIFE_MS };
    return tab(`s${index + 1}`, index < 2, {
      activeWork: index === 2,
      frecency:
        index === 2 || index === 4 ? cold : { score: index < 9 ? 4 + index : 0.125, lastAt: NOW },
    });
  });
}

test("promoting an overflow tab replaces exactly the coldest idle slot and leaves all other digits unchanged", () => {
  const items = fullWorkingSet();
  const before = partitionDesktopTabWorkingSet(items, "s9", ["s9"], 9, undefined, NOW);
  assertEquals(keys(before.visible), keys(items.slice(0, 9)));
  const after = partitionDesktopTabWorkingSet(
    items,
    "s12",
    ["s12", "s9"],
    9,
    snapshot(items, before),
    NOW,
  );
  assertEquals(keys(after.visible), ["s1", "s2", "s3", "s4", "s12", "s6", "s7", "s8", "s9"]);
  assertEquals(keys(after.overflow).sort(), ["s10", "s11", "s5"]);

  // A visit to a visible neighbour must not re-sort the strip even though
  // its frecency and most-recently-used rank have changed.
  const visited = items.map((item) =>
    item.key === "s6" ? { ...item, frecency: recordDesktopTabVisit(item.frecency, NOW) } : item,
  );
  const next = partitionDesktopTabWorkingSet(
    visited,
    "s6",
    ["s6", "s12"],
    9,
    snapshot(items, after),
    NOW,
  );
  assertEquals(keys(next.visible), keys(after.visible));
});

test("a newly kept background tab gets the cold slot even when inserted in the middle of the tab store", () => {
  const items = fullWorkingSet();
  const before = partitionDesktopTabWorkingSet(items, "s9", [], 9, undefined, NOW);
  const opened = [...items.slice(0, 3), tab("new-kept"), ...items.slice(3)];
  const after = partitionDesktopTabWorkingSet(opened, "s9", [], 9, snapshot(items, before), NOW);
  assertEquals(keys(after.visible), ["s1", "s2", "s3", "s4", "new-kept", "s6", "s7", "s8", "s9"]);
  assertEquals(keys(after.overflow).sort(), ["s10", "s11", "s12", "s5"]);
});

test("new work in overflow is promoted in place; less recent work never yields to idle peeks", () => {
  const items = fullWorkingSet();
  const before = partitionDesktopTabWorkingSet(items, "s9", [], 9, undefined, NOW);
  const started = items.map((item) => (item.key === "s10" ? { ...item, activeWork: true } : item));
  const after = partitionDesktopTabWorkingSet(started, "s9", [], 9, snapshot(items, before), NOW);
  assertEquals(keys(after.visible), ["s1", "s2", "s3", "s4", "s10", "s6", "s7", "s8", "s9"]);

  const allWorking = started.map((item) => ({ ...item, activeWork: true }));
  const full = partitionDesktopTabWorkingSet(
    allWorking,
    "s9",
    [],
    9,
    snapshot(started, after),
    NOW,
  );
  assertEquals(keys(full.visible), keys(after.visible));
  const opened = [...allWorking, tab("idle-peek")];
  const unchanged = partitionDesktopTabWorkingSet(
    opened,
    "s9",
    [],
    9,
    snapshot(allWorking, full),
    NOW,
  );
  assertEquals(keys(unchanged.visible), keys(full.visible));
  const promoted = partitionDesktopTabWorkingSet(
    opened,
    "idle-peek",
    [],
    9,
    snapshot(opened, unchanged),
    NOW,
  );
  assertEquals(keys(promoted.visible), [
    "s1",
    "s2",
    "s3",
    "s4",
    "idle-peek",
    "s6",
    "s7",
    "s8",
    "s9",
  ]);
});

test("closing or replacing a preview fills the old slot without renumbering surviving tabs", () => {
  const items = fullWorkingSet();
  const preview = items.map((item) => (item.key === "s8" ? { ...item, preview: true } : item));
  const before = partitionDesktopTabWorkingSet(preview, "s8", ["s8"], 9, undefined, NOW);
  const replacement = preview.map((item) =>
    item.key === "s8" ? tab("new-preview", false, { preview: true }) : item,
  );
  const after = partitionDesktopTabWorkingSet(
    replacement,
    "new-preview",
    [],
    9,
    snapshot(preview, before),
    NOW,
  );
  assertEquals(keys(after.visible), [
    "s1",
    "s2",
    "s3",
    "s4",
    "s5",
    "s6",
    "s7",
    "new-preview",
    "s9",
  ]);
  const closed = replacement.filter((item) => item.key !== "new-preview");
  const next = partitionDesktopTabWorkingSet(
    closed,
    "s9",
    ["s11"],
    9,
    snapshot(replacement, after),
    NOW,
  );
  assertEquals(keys(next.visible), ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s11", "s9"]);
});

test("pins stay anchored left and intentional moves and smaller working sets honor tab order", () => {
  const items = fullWorkingSet();
  const before = partitionDesktopTabWorkingSet(items, "s9", [], 9, undefined, NOW);
  const pinned = [...items.slice(0, 2), { ...items[11]!, pinned: true }, ...items.slice(2, 11)];
  const after = partitionDesktopTabWorkingSet(pinned, "s9", [], 9, snapshot(items, before), NOW);
  assertEquals(keys(after.visible).slice(0, 3), ["s1", "s2", "s12"]);
  assert(!keys(after.visible).includes("s5"));
  // An explicit move of an existing tab, unlike promotion, changes order.
  const moved = [pinned[0]!, pinned[1]!, pinned[2]!, pinned[4]!, pinned[3]!, ...pinned.slice(5)];
  const reordered = partitionDesktopTabWorkingSet(moved, "s9", [], 9, snapshot(pinned, after), NOW);
  assertEquals(keys(reordered.visible).slice(0, 5), ["s1", "s2", "s12", "s4", "s3"]);
  const small = partitionDesktopTabWorkingSet(moved, "s9", [], 5, snapshot(moved, reordered), NOW);
  assertEquals(keys(small.visible), ["s1", "s2", "s12", "s3", "s9"]);
  const within = moved.slice(0, 9);
  assertEquals(
    partitionDesktopTabWorkingSet(within, "s9", [], 9, snapshot(moved, reordered), NOW).visible,
    within,
  );
});

test("passive-only daemons do not keep an idle desktop tab working", () => {
  assert(!sessionHasDesktopTabWork({ status: "running", background_tasks: 2, passive_background_tasks: 2 }));
  assert(sessionHasDesktopTabWork({ status: "running", background_tasks: 2, passive_background_tasks: 1 }));
  assert(sessionHasDesktopTabWork({ status: "running", background_tasks: 2, passive_background_tasks: 0 }));
  assert(sessionHasDesktopTabWork({ status: "busy", background_tasks: 2, passive_background_tasks: 2 }));
});

test("active descendants protect their root rather than consume working-set slots", () => {
  const sessions = ["root", "child", "grandchild", "detached"].map((id) => ({
    id, title: id, cwd: "/", provider: "codex",
    status: id === "root" ? "running" as const : "busy" as const,
  }));
  assertEquals([...desktopActiveWorkRoots(sessions, new Map([["child", "root"], ["grandchild", "child"]]))], ["root", "detached"]);
});

test("a managed call conversation with a live owner shares the owner's top tab", () => {
  const root = { id: "root", title: "Root", cwd: "/", provider: "codex", status: "running" as const };
  const child = { ...root, id: "child", parent_session_id: "root" };
  const call = { ...root, id: "call", execution_binding: { schema: 1 as const, phase: "managed_child" as const, parent_session_id: "child" } };
  const parents = desktopSessionParents([root, child, call], { folders: [], placement: {} });
  assertEquals(desktopRootKey(call.id, parents), root.id);
  assertEquals(desktopRootKey(child.id, parents), root.id);
});
