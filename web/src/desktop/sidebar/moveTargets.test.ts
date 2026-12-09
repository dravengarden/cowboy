import { test } from "bun:test";
import assert from "node:assert/strict";
import { desktopPickLabels } from "../commands/sessionJump";
import { computeMoveTargets, movePickKeyIntent } from "../../sessions/movePickTargets";
import { sidebarFixtureData } from "../../sessions/desktopSidebar.fixture";
import { buildSessionTree } from "../../sessionTree";

test("folder labels use home-row priority and remain prefix-free past 26 destinations", () => {
  assert.deepEqual(desktopPickLabels(3), ["a", "s", "d"]);
  assert.equal(
    desktopPickLabels(26).every((label) => label.length === 1),
    true,
  );
  const labels = desktopPickLabels(28);
  assert.equal(new Set(labels).size, 28);
  assert.deepEqual(labels.slice(0, 3), ["aa", "as", "ad"]);
  for (const label of labels)
    assert.equal(
      labels.some((other) => other !== label && other.startsWith(label)),
      false,
    );
});

test("Move pick labels root and folders only, omitting the current folder and cycles", () => {
  const { sessions, folders, draft } = sidebarFixtureData();
  const tree = buildSessionTree(sessions, folders, new Set(), [draft]);
  const base = {
    movePicking: true,
    sessionFolders: folders,
    drafts: [draft],
    tree,
    listRows: tree.rows,
  };
  assert.deepEqual(
    computeMoveTargets({
      ...base,
      movePick: { kind: "session", id: "sidebar-parent", key: "sidebar-parent", title: "Cardea" },
    }),
    [
      { folder: null, label: "a" },
      { folder: "sidebar-release", label: "s" },
    ],
  );
  assert.deepEqual(
    computeMoveTargets({
      ...base,
      movePick: {
        kind: "folder",
        id: "sidebar-cardea",
        key: "folder:sidebar-cardea",
        title: "Cardea",
      },
    }),
    [],
  );
  assert.deepEqual(
    computeMoveTargets({
      ...base,
      movePick: { kind: "draft", id: draft.id, key: `draft:${draft.id}`, title: draft.title },
    }),
    [
      { folder: null, label: "a" },
      { folder: "sidebar-release", label: "s" },
    ],
  );
});

test("a half-pair is cleared with Backspace and unrelated keys cannot file an item", () => {
  const targets = [
    { folder: null, label: "aa" },
    { folder: "release", label: "as" },
  ];
  assert.deepEqual(movePickKeyIntent(targets, "", "A"), { kind: "pending", prefix: "a" });
  assert.deepEqual(movePickKeyIntent(targets, "a", "q"), { kind: "pending", prefix: "a" });
  assert.deepEqual(movePickKeyIntent(targets, "a", "Backspace"), { kind: "pending", prefix: "" });
  assert.deepEqual(movePickKeyIntent(targets, "a", "s"), { kind: "choose", folder: "release" });
  assert.deepEqual(movePickKeyIntent(targets, "a", "a"), { kind: "choose", folder: null });
});
