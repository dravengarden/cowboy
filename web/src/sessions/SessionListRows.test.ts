import { test } from "bun:test";
import { strict as assert } from "node:assert";
import type { Sortable } from "../useSortable";
import type { FolderRow } from "../sessionTree";
import {
  folderRowDependencies,
  sessionDragDependencies,
  sessionRowDependencies,
  type SessionListRowsContext,
} from "./SessionListRows";
import { buildSessionListRowStyles, sameRowDependencies } from "./sessionListRowStyles";

function sortable(draggingId: string | null, shifted: string[] = []): Sortable {
  return {
    draggingId,
    drag: draggingId
      ? { id: draggingId, originIndex: 0, targetIndex: shifted.length, depthSteps: 0 }
      : null,
    itemStyle: (id) =>
      draggingId
        ? { transform: shifted.includes(id) ? "translateY(-32px)" : "translateY(0px)" }
        : {},
  } as Sortable;
}

test("[PERF-CI-02] [PERF-CI-03] unrelated sessions, callbacks and Order mode do not invalidate folder chrome", () => {
  const row: FolderRow = {
    kind: "folder",
    folder: { id: "f", name: "Folder", project: null, parent: null, position: 0 },
    depth: 0,
    expanded: true,
    sessionCount: 1,
    status: null,
    activity: { working: 0, live: 1, attention: 0 },
  };
  const ctx = {
    desktop: true,
    styles: buildSessionListRowStyles(true, false),
    sortable: sortable(null),
    moveLabelOf: () => undefined,
    dropHighlight: () => null,
    sessions: [],
    pinned: false,
    onPick: () => {},
  } as unknown as SessionListRowsContext;
  const first = folderRowDependencies(row, "folder:f", ctx);
  assert(
    sameRowDependencies(
      first,
      folderRowDependencies({ ...row, activity: { ...row.activity } }, "folder:f", {
        ...ctx,
        sessions: [...ctx.sessions],
        onPick: () => {},
        pinned: true,
        sortable: sortable("other"),
      }),
    ),
  );
  assert(
    !sameRowDependencies(
      first,
      folderRowDependencies({ ...row, sessionCount: 2 }, "folder:f", ctx),
    ),
  );
});

test("[PERF-CI-02] only the lifted row and changed gap offsets invalidate Desktop session drag deps", () => {
  const base = { desktop: true, sortable: sortable(null), dropFolderName: null };
  const drag = { ...base, sortable: sortable("lifted", ["crossed"]), dropFolderName: "Folder" };
  const further = { ...drag, sortable: sortable("lifted", ["crossed", "next"]) };
  for (const id of ["resting", "another"]) {
    assert(
      sameRowDependencies(sessionDragDependencies(base, id), sessionDragDependencies(drag, id)),
    );
    assert(
      sameRowDependencies(sessionDragDependencies(drag, id), sessionDragDependencies(further, id)),
    );
  }
  assert(
    !sameRowDependencies(
      sessionDragDependencies(base, "lifted"),
      sessionDragDependencies(drag, "lifted"),
    ),
  );
  assert(
    !sameRowDependencies(
      sessionDragDependencies(drag, "next"),
      sessionDragDependencies(further, "next"),
    ),
  );
  assert(
    sameRowDependencies(
      sessionDragDependencies(drag, "crossed"),
      sessionDragDependencies(further, "crossed"),
    ),
  );
});

test("[PERF-CI-01] [PERF-CI-02] ordinary switches and Order mode only invalidate the two selected rows in a 524-row list", () => {
  const ctx = {
    desktop: true,
    activeId: "s0",
    pinned: false,
    sortable: sortable(null),
    handedOff: new Set(),
    dropHighlight: () => null,
  } as unknown as SessionListRowsContext;
  const facts = {
    deleting: false,
    jumpLabel: undefined,
    pulse: undefined,
    childSummary: undefined,
    childrenExpanded: false,
    childAttentionSig: "",
  };
  const rows = Array.from({ length: 524 }, (_, index) => ({
    kind: "session" as const,
    depth: 0,
    folder: null,
    session: {
      id: `s${index}`,
      title: `Session ${index}`,
      provider: "codex",
      cwd: "/",
      status: "running" as const,
    },
  }));
  const switched = { ...ctx, activeId: "s523", pinned: true };
  const changed = rows.filter(
    (row) =>
      !sameRowDependencies(
        sessionRowDependencies(row, ctx, facts),
        sessionRowDependencies(row, switched, facts),
      ),
  );
  assert.deepEqual(
    changed.map((row) => row.session.id),
    ["s0", "s523"],
  );
});
