import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import type { SessionMeta, Status } from "./protocol";
import { type SessionFoldersValue } from "./sessionFolders";
import {
  activeTreeChildId,
  buildSessionTree,
  displayedSessionOrder,
  dropTargetFolder,
  folderIdFromRowKey,
  foldersOffSessionPath,
  foldersRevealing,
  mostUrgentStatus,
  movedRowKey,
  projectSessionDrop,
  rowInsideFolder,
  sessionActivity,
  sidebarSessionParents,
  sessionFoldAction,
  sessionTreeRowKey,
  syncedKeyList,
} from "./sessionTree";
import { readAppSource } from "./appSource.test.ts";

function session(
  id: string,
  status: Status = "running",
  workspace_name?: string,
): SessionMeta {
  return {
    id,
    provider: "codex",
    cwd: `/tmp/${id}`,
    title: id,
    status,
    workspace_name,
  };
}

const value: SessionFoldersValue = {
  folders: [
    {
      id: "f-cowboy",
      name: "Matrix",
      parent: null,
      position: 0,
      project: "cowboy",
    },
    {
      id: "f-ime",
      name: "IME",
      parent: "f-cowboy",
      position: 0,
      project: null,
    },
    {
      id: "f-garden",
      name: "Garden",
      parent: null,
      position: 1,
      project: null,
    },
    {
      id: "f-orphan",
      name: "Orphan",
      parent: "f-gone",
      position: 0,
      project: null,
    },
  ],
  placement: { s4: "f-ime", s5: "f-garden" },
};

const sessions = [
  session("s1", "busy", "cowboy"),
  session("s2", "running"),
  session("s3", "exited", "cowboy"),
  session("s4", "interrupted"),
  session("s5", "running"),
];

function shape(rows: ReturnType<typeof buildSessionTree>["rows"]): string[] {
  return rows.map((row) =>
    row.kind === "folder"
      ? `${"  ".repeat(row.depth)}${row.folder.id}${
        row.expanded ? "" : "+"
      }(${row.sessionCount}${row.status ? `,${row.status}` : ""})`
      : row.kind === "empty"
      ? `${"  ".repeat(row.depth)}(empty)`
      : row.kind === "session-child-overflow" ? `overflow:${row.hiddenCount}`
      : row.kind === "draft" ? row.draft.id
      : `${"  ".repeat(row.depth)}${row.session.id}`
  );
}

test("folders precede sessions, keep display order, and aggregate status", () => {
  const tree = buildSessionTree(sessions, value, new Set());
  assertEquals(shape(tree.rows), [
    "f-cowboy(3,busy)",
    "  f-ime(1,interrupted)",
    "    s4",
    "  s1",
    "  s3",
    // A folder whose parent vanished shows at the root, in position order.
    "f-orphan(0)",
    "  (empty)",
    "f-garden(1,running)",
    "  s5",
    "s2",
  ]);
  assertEquals(tree.folderOf.get("s1"), "f-cowboy");
  assertEquals(tree.folderOf.get("s2"), null);
});

test("collapsed folders hide their rows but keep their counts", () => {
  const tree = buildSessionTree(sessions, value, new Set(["f-cowboy"]));
  assertEquals(shape(tree.rows), [
    "f-cowboy+(3,busy)",
    "f-orphan(0)",
    "  (empty)",
    "f-garden(1,running)",
    "  s5",
    "s2",
  ]);
  assertEquals(foldersRevealing(tree, value, "s4"), ["f-ime", "f-cowboy"]);
  assertEquals(foldersRevealing(tree, value, "s2"), []);
});

test("a parent cycle is cut at the root instead of looping", () => {
  const cyclic: SessionFoldersValue = {
    folders: [
      { id: "f-a", name: "A", parent: "f-b", position: 0, project: null },
      { id: "f-b", name: "B", parent: "f-a", position: 0, project: null },
    ],
    placement: {},
  };
  const tree = buildSessionTree([session("s1")], cyclic, new Set());
  assertEquals(shape(tree.rows), [
    "f-a(0)",
    "  (empty)",
    "f-b(0)",
    "  (empty)",
    "s1",
  ]);
});

test("a malformed synced order degrades to no explicit order", () => {
  const order = ["session:s2", "session:s1"];
  assertEquals(syncedKeyList(order) === order, true);
  assertEquals(syncedKeyList({ owner: ["session:s1"] }), []);
  assertEquals(syncedKeyList(null), []);
  assertEquals(syncedKeyList(["session:s1", 7, "draft:d1"]), [
    "session:s1",
    "draft:d1",
  ]);
  const tree = buildSessionTree(
    [session("s1"), session("s2")],
    { folders: [], placement: {} },
    new Set(),
    [],
    syncedKeyList({ owner: ["session:s2"] }),
  );
  assertEquals(shape(tree.rows), ["s1", "s2"]);
});

test("status priority prefers what needs attention", () => {
  assertEquals(mostUrgentStatus(["running", "exited"]), "running");
  assertEquals(mostUrgentStatus(["running", "crashed", "busy"]), "busy");
  assertEquals(mostUrgentStatus(["exited", "interrupted"]), "interrupted");
  assertEquals(mostUrgentStatus([]), null);
});

test("a drop lands in the container of the row above", () => {
  const rows = buildSessionTree(sessions, value, new Set(["f-garden"])).rows
    .filter((row) => row.kind !== "session" || row.session.id !== "s2");
  assertEquals(dropTargetFolder(rows, 0), null);
  assertEquals(dropTargetFolder(rows, 1), "f-cowboy");
  assertEquals(dropTargetFolder(rows, 2), "f-ime");
  assertEquals(dropTargetFolder(rows, 3), "f-ime");
  assertEquals(dropTargetFolder(rows, 4), "f-cowboy");
  // Dropping right below a collapsed folder header files into that folder.
  const garden = rows.findIndex((row) =>
    row.kind === "folder" && row.folder.id === "f-garden"
  );
  assertEquals(dropTargetFolder(rows, garden + 1), "f-garden");
  assertEquals(dropTargetFolder(rows, garden + 2), null);
});

test("row keys and the moved key are recovered from a reordered key list", () => {
  const rows = buildSessionTree(sessions, value, new Set()).rows;
  const keys = rows.map(sessionTreeRowKey);
  assertEquals(keys.slice(0, 3), ["folder:f-cowboy", "folder:f-ime", "s4"]);
  assertEquals(folderIdFromRowKey("folder:f-ime"), "f-ime");
  assertEquals(folderIdFromRowKey("s4"), null);
  assertEquals(movedRowKey(["a", "b", "c", "d"], ["b", "c", "a", "d"]), "a");
  assertEquals(movedRowKey(["a", "b", "c", "d"], ["c", "a", "b", "d"]), "c");
  assertEquals(movedRowKey(["a", "b", "c", "d"], ["a", "c", "b", "d"]), "c");
  assertEquals(movedRowKey(["a", "b"], ["a", "b"]), null);
});

test("Desktop and the Mobile drawer render one session direction", () => {
  const order = ["s1", "s2", "s3"];
  // Newest (last in the synced `"order"` array) reads first on both surfaces.
  assertEquals(displayedSessionOrder(order), ["s3", "s2", "s1"]);
  // A drag hands back displayed row ids; the same call maps them back to the
  // `reorderSessions` payload, so a no-op drag cannot rewrite the synced order.
  assertEquals(displayedSessionOrder(displayedSessionOrder(order)), order);
  // The input is never mutated — `sessions` is a store snapshot.
  assertEquals(order, ["s1", "s2", "s3"]);
});

test("the list component takes its direction from one shared helper", async () => {
  const source = await readAppSource();
  // A per-surface direction is what put the same session at opposite ends of
  // Desktop and Mobile; both call sites must stay on `displayedSessionOrder`.
  assertEquals(
    /mobileDrawer\s*\?\s*\[\.\.\.\w+\]\.reverse\(\)/.test(source),
    false,
  );
  assertEquals(source.includes("displayedSessionOrder(sessions)"), true);
  assertEquals(source.includes("reorderSessions(displayedSessionOrder("), true);
});

test("folders count working, attention and live agents separately", () => {
  const tree = buildSessionTree(sessions, value, new Set());
  const cowboy = tree.rows[0];
  assertEquals(cowboy?.kind === "folder" ? cowboy.activity : null, {
    working: 1,
    attention: 1,
    live: 0,
  });
  assertEquals(
    sessionActivity([
      { status: "running", background_tasks: 2 },
      { status: "running" },
      { status: "starting" },
      { status: "exited" },
      { status: "crashed" },
    ]),
    // Idle-but-waiting on background work is working, like the row spinner.
    { working: 1, attention: 1, live: 2 },
  );
});

test("an expanded empty folder owns one empty body row", () => {
  const rows = buildSessionTree(sessions, value, new Set()).rows;
  const index = rows.findIndex((row) => row.kind === "empty");
  assertEquals(sessionTreeRowKey(rows[index]!), "empty:f-orphan");
  // Dropping onto the empty body files into that folder.
  const without = rows.filter((row) =>
    row.kind !== "session" || row.session.id !== "s2"
  );
  assertEquals(dropTargetFolder(without, index + 1), "f-orphan");
});

test("a drag projects its container from slot bounds and horizontal intent", () => {
  // Rows with s2 (root, depth 0) picked up.
  const rows = buildSessionTree(sessions, value, new Set(["f-garden"])).rows
    .filter((row) => row.kind !== "session" || row.session.id !== "s2");
  // [0 f-cowboy, 1 f-ime, 2 s4, 3 s1, 4 s3, 5 f-orphan, 6 (empty), 7 f-garden+]
  assertEquals(projectSessionDrop(rows, 0, 0), { folder: null, depth: 0 });
  // Right below a header goes into that folder, collapsed or not.
  assertEquals(projectSessionDrop(rows, 1, 0), {
    folder: "f-cowboy",
    depth: 1,
  });
  assertEquals(projectSessionDrop(rows, 8, 0), {
    folder: "f-garden",
    depth: 1,
  });
  // Between children the slot bounds clamp the depth.
  assertEquals(projectSessionDrop(rows, 3, 0), {
    folder: "f-cowboy",
    depth: 1,
  });
  assertEquals(projectSessionDrop(rows, 3, 0, 2), {
    folder: "f-ime",
    depth: 2,
  });
  assertEquals(projectSessionDrop(rows, 3, 2), { folder: "f-ime", depth: 2 });
  // At the end of a folder block the drag keeps its own depth unless pushed.
  assertEquals(projectSessionDrop(rows, 5, 0), { folder: null, depth: 0 });
  assertEquals(projectSessionDrop(rows, 5, 0, 1), {
    folder: "f-cowboy",
    depth: 1,
  });
  assertEquals(projectSessionDrop(rows, 5, 1), {
    folder: "f-cowboy",
    depth: 1,
  });
  assertEquals(projectSessionDrop(rows, 5, 1, -3), { folder: null, depth: 0 });
  // Below the empty body: stay out unless pushed in.
  assertEquals(projectSessionDrop(rows, 7, 0), { folder: null, depth: 0 });
  assertEquals(projectSessionDrop(rows, 7, 0, 1), {
    folder: "f-orphan",
    depth: 1,
  });
  assertEquals(rowInsideFolder(rows[2]!, "f-cowboy", value), true);
  assertEquals(rowInsideFolder(rows[5]!, "f-cowboy", value), false);
});

test("explicit left drag can leave a branch without finding its last row", () => {
  const rows = buildSessionTree(sessions, value, new Set()).rows;
  const index = rows.findIndex((row) =>
    row.kind === "session" && row.session.id === "s4"
  );
  // Before the first nested child: the next row must not trap the drag inside.
  assertEquals(projectSessionDrop(rows, index, 2, -1), {
    folder: "f-cowboy",
    depth: 1,
  });
  assertEquals(projectSessionDrop(rows, index, 2, -2), {
    folder: null,
    depth: 0,
  });
  const between = rows.findIndex((row) =>
    row.kind === "session" && row.session.id === "s3"
  );
  assertEquals(projectSessionDrop(rows, between, 1, -1), {
    folder: null,
    depth: 0,
  });
  // An ordinary vertical drag still stays in the surrounding folder.
  assertEquals(projectSessionDrop(rows, between, 1, 0), {
    folder: "f-cowboy",
    depth: 1,
  });
});

test("Draft and Session share directories and explicit order without Machine activity", () => {
  const draft = {
    id: "note",
    kind: "document" as const,
    title: "Note",
    parent_id: "f-ime",
    revision: 1,
    body_revision: 1,
    metadata_revision: 1,
    updated_at_ms: 1,
    deleted: false,
  };
  const mixed = buildSessionTree(sessions, value, new Set(), [draft], [
    "session:s4",
    "draft:note",
  ]);
  const children = mixed.rows.filter((row) =>
    (row.kind === "draft" || row.kind === "session") && row.folder === "f-ime"
  );
  assertEquals(children.map(sessionTreeRowKey), ["s4", "draft:note"]);
  assertEquals(mixed.folderOf.get("draft:note"), "f-ime");
  const folder = mixed.rows.find((row) =>
    row.kind === "folder" && row.folder.id === "f-ime"
  );
  if (!folder || folder.kind !== "folder") throw new Error("missing folder");
  assertEquals(folder.sessionCount, 2);
  const typed = buildSessionTree(sessions, value, new Set(), [{
    ...draft,
    updated_at_ms: 999,
  }], ["session:s4", "draft:note"]);
  assertEquals(
    typed.rows.map(sessionTreeRowKey),
    mixed.rows.map(sessionTreeRowKey),
  );
  const orphan = buildSessionTree(
    [],
    { folders: [], placement: {} },
    new Set(),
    [draft],
  );
  assertEquals(orphan.folderOf.get("draft:note"), null);
  assertEquals(orphan.rows.map(sessionTreeRowKey), ["draft:note"]);
});

test("the fold button focuses the current session, then expands everything", () => {
  const all = new Set(value.folders.map((folder) => folder.id));
  const open = buildSessionTree(sessions, value, new Set());
  assertEquals(foldersOffSessionPath(open, value, "s4"), [
    "f-garden",
    "f-orphan",
  ]);
  assertEquals(sessionFoldAction(open, value, new Set(), "s4", true), "focus");

  const focused = new Set(["f-garden", "f-orphan"]);
  const tree = buildSessionTree(sessions, value, focused);
  assertEquals(sessionFoldAction(tree, value, focused, "s4", true), "expand");
  // Scrolled away from the focused session: bring it back before expanding.
  assertEquals(sessionFoldAction(tree, value, focused, "s4", false), "focus");
  // A manual fold leaves the focused view.
  const manual = new Set([...focused, "f-ime"]);
  assertEquals(sessionFoldAction(tree, value, manual, "s4", true), "focus");

  // Without a current session focus means collapse all.
  assertEquals(
    foldersOffSessionPath(open, value, null).length,
    value.folders.length,
  );
  assertEquals(sessionFoldAction(open, value, new Set(), null, false), "focus");
  assertEquals(sessionFoldAction(open, value, all, null, false), "expand");
});

test("the fold button only locates when nothing can fold away", () => {
  const flat: SessionFoldersValue = { folders: [], placement: {} };
  const tree = buildSessionTree(sessions, flat, new Set());
  assertEquals(sessionFoldAction(tree, flat, new Set(), "s2", true), "locate");
  assertEquals(sessionFoldAction(tree, flat, new Set(), null, false), null);
});

test("folding reveals active children and keeps their folder activity", () => {
  const parent = session("parent", "running", "cowboy");
  const children = Array.from({ length: 7 }, (_, i) => ({
    ...session(`child-${i}`, i === 0 ? "busy" : "running", "cowboy"),
    parent_session_id: parent.id,
  }));
  const collapsed = buildSessionTree([parent, ...children], value, new Set(), [], [], {});
  assertEquals(collapsed.rows.filter((row) => row.kind === "session-child").length, 0);
  const expanded = buildSessionTree([parent, ...children], value, new Set(), [], [], { activeId: "child-6" });
  assertEquals(expanded.rows.filter((row) => row.kind === "session-child").length, 6);
  assertEquals(expanded.rows.find((row) => row.kind === "session-child-overflow")?.hiddenCount, 1);
  assertEquals(expanded.rows.find((row) => row.kind === "folder")?.activity.working, 1);
});

test("[PERF-CI-01] ordinary session switches have the same tree memo key, folded children do not", () => {
  const parentOf = new Map([
    ["child", "parent"],
    ["another-child", "parent"],
  ]);
  assertEquals(activeTreeChildId(parentOf, "parent"), null);
  assertEquals(activeTreeChildId(parentOf, "unrelated"), null);
  assertEquals(activeTreeChildId(parentOf, null), null);
  assertEquals(activeTreeChildId(parentOf, "child"), "child");
  assertEquals(activeTreeChildId(parentOf, "another-child"), "another-child");
});

test("folder activity counts only waiting background tasks as working", () => {
  for (const [passive, working] of [[0, 1], [1, 1], [2, 0]] as const) {
    assertEquals(sessionActivity([
      { status: "running", background_tasks: 2, passive_background_tasks: passive },
    ]), { working, attention: 0, live: 1 - working });
  }
});

test("startup failures are dormant in folder summaries and reveal only when requested", () => {
  const parent = session("parent", "exited", "cowboy");
  const failed: SessionMeta = {
    ...session("failed", "crashed", "cowboy"),
    parent_session_id: parent.id,
    startup_failed: true,
    created_at_ms: 999,
    attention: { approvals: 1, questions: 1 },
  };
  const done = Array.from({ length: 5 }, (_, i) => ({
    ...session(`done-${i}`, "exited", "cowboy"),
    parent_session_id: parent.id,
  }));
  const rows = [parent, failed, ...done];
  const options = { expandedParents: new Set([parent.id]), callApprovalSessionIds: new Set([failed.id]) };
  const tree = buildSessionTree(rows, value, new Set(), [], [], options);
  const folder = tree.rows.find((row) => row.kind === "folder" && row.folder.id === "f-cowboy");
  assertEquals(folder?.activity, { working: 0, attention: 0, live: 0 });
  assertEquals(folder?.status, "exited");
  assertEquals(tree.childSummaries.get(parent.id), { tasks: 6, forks: 0, active: 0, attention: 0 });
  assertEquals(tree.rows.some((row) => row.kind === "session-child" && row.session.id === failed.id), false);
  assertEquals(tree.rows.find((row) => row.kind === "session-child-overflow")?.hiddenCount, 1);

  const revealed = buildSessionTree(rows, value, new Set(), [], [], { activeId: failed.id });
  const failure = revealed.rows.find((row) => row.kind === "session-child" && row.session.id === failed.id);
  assertEquals(failure?.kind === "session-child" && failure.needsAttention, false);
  assertEquals(sessionActivity([failed, ...done]), { working: 0, attention: 0, live: 0 });
  const realCrash = { ...failed, startup_failed: false, attention: { approvals: 0, questions: 0 } };
  const withCrash = buildSessionTree([parent, realCrash, ...done], value, new Set(), [], [], {
    expandedParents: new Set([parent.id]),
  });
  assertEquals(withCrash.childSummaries.get(parent.id)?.attention, 1);
  assertEquals(withCrash.rows.find((row) => row.kind === "folder" && row.folder.id === "f-cowboy")?.activity.attention, 1);
  const firstChild = withCrash.rows.find((row) => row.kind === "session-child");
  assertEquals(firstChild?.kind === "session-child" && firstChild.session.id, failed.id);
  assertEquals(firstChild?.kind === "session-child" && firstChild.needsAttention, true);
});

test("folder totals count root rows and fold activity once per root, with detached and explicitly filed children independent", () => {
  const root = session("root", "running", "cowboy");
  const child = { ...session("child", "busy"), parent_session_id: root.id };
  const grandchild = { ...session("grandchild", "busy"), parent_session_id: child.id };
  const detached = { ...session("detached", "running", "cowboy"), forked_from: root.id, sidebar_detached: true };
  const filed = { ...session("filed", "running", "cowboy"), parent_session_id: root.id };
  const folders = { ...value, placement: { ...value.placement, filed: "f-garden" } };
  const sessions = [root, child, grandchild, detached, filed];
  assertEquals([...sidebarSessionParents(sessions, folders)], [["child", "root"], ["grandchild", "root"]]);
  const tree = buildSessionTree(sessions, folders, new Set(), [], [], { expandedParents: new Set([root.id]) });
  const cowboy = tree.rows.find((row) => row.kind === "folder" && row.folder.id === "f-cowboy");
  assertEquals(cowboy?.sessionCount, 2);
  assertEquals(cowboy?.activity, { working: 1, attention: 0, live: 1 });
  assertEquals(tree.rows.find((row) => row.kind === "folder" && row.folder.id === "f-garden")?.sessionCount, 1);
  assertEquals(tree.childSummaries.get(root.id)?.tasks, 2);
});
