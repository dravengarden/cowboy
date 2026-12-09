import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import type { SessionMeta } from "../protocol";
import {
  childBucket,
  groupSessionChildren,
  summarizeSessionChildren,
  visibleSessionChildren,
} from "./sessionChildGroups";

function session(id: string, fields: Partial<SessionMeta> = {}): SessionMeta {
  return { id, provider: "codex", cwd: "/tmp", title: id, status: "running", ...fields };
}

test("surviving roots flatten descendants, hoist orphans and cycles, and respect detach and folders", () => {
  const sessions = [
    session("root"),
    session("a", { parent_session_id: "root" }),
    session("b", { forked_from: "a" }),
    session("orphan", { parent_session_id: "missing" }),
    session("x", { forked_from: "y" }),
    session("y", { forked_from: "x" }),
    session("detached", { forked_from: "root", sidebar_detached: true }),
    session("elsewhere", { parent_session_id: "root" }),
  ];
  const folders = new Map(sessions.map((s) => [s.id, s.id === "elsewhere" ? "folder" : null]));
  assertEquals(
    [...groupSessionChildren(sessions, folders).parentOf],
    [
      ["a", "root"],
      ["b", "root"],
    ],
  );
  // With explicit placements known, unplaced children stay folded even if their
  // auto-derived project folder differs from the parent; only an explicit child
  // placement splits the child out.
  assertEquals(
    [...groupSessionChildren(sessions, folders, new Set(), {}).parentOf],
    [
      ["a", "root"],
      ["b", "root"],
      ["elsewhere", "root"],
    ],
  );
  assertEquals(
    [...groupSessionChildren(sessions, folders, new Set(), { elsewhere: "folder" }).parentOf],
    [
      ["a", "root"],
      ["b", "root"],
    ],
  );
});

test("stable buckets retain urgent and active children and reveal the selected idle child", () => {
  const root = session("root");
  const children = [
    session("idle"),
    session("busy", { status: "busy" }),
    session("question", { attention: { approvals: 0, questions: 1 } }),
    session("call"),
    session("starting", { status: "starting" }),
    session("idle2"),
    session("idle3"),
    session("idle4"),
  ].map((child) => ({ ...child, parent_session_id: root.id }));
  const calls = new Set(["call"]);
  const grouped = groupSessionChildren([root, ...children], new Map(), calls).childrenByParent.get(
    root.id,
  )!;
  assertEquals(
    grouped.map((child) => child.id),
    ["busy", "question", "starting", "call", "idle", "idle2", "idle3", "idle4"],
  );
  const visible = visibleSessionChildren(grouped, calls, false, "idle4");
  assertEquals(
    visible.visible.map((child) => child.id),
    ["busy", "question", "starting", "call", "idle", "idle4"],
  );
  assertEquals(visible.hiddenCount, 2);
});

test("working children outrank newer errors, with stable recency ordering and distinct summary counts", () => {
  const children = [
    session("error", { status: "crashed", created_at_ms: 100 }),
    session("idle", { created_at_ms: 200 }),
    session("busy", { status: "busy", created_at_ms: 1 }),
    session("background", { background_tasks: 1, created_at_ms: 3 }),
    session("approval", { attention: { approvals: 1, questions: 0 }, created_at_ms: 3 }),
    session("interrupted", { status: "interrupted", created_at_ms: 90 }),
    session("other", { attention: { approvals: 0, questions: 0, other: 1 } }),
    session("starting", { status: "starting", created_at_ms: 4 }),
    session("busy-call", { status: "busy", created_at_ms: 5 }),
  ].map((child) => ({ ...child, parent_session_id: "root" }));
  const calls = new Set(["busy-call"]);
  const expected = [
    "busy-call",
    "starting",
    "background",
    "approval",
    "busy",
    "error",
    "interrupted",
    "other",
    "idle",
  ];
  const grouped = groupSessionChildren(
    [session("root"), ...children],
    new Map(),
    calls,
  ).childrenByParent.get("root")!;
  assertEquals(
    grouped.map((child) => child.id),
    expected,
  );
  assertEquals(summarizeSessionChildren(grouped, calls), {
    tasks: 9,
    forks: 0,
    active: 5,
    attention: 3,
  });
  assertEquals(
    visibleSessionChildren(children, calls, false).visible.map((child) => child.id),
    expected.slice(0, 8),
  );
});

test("passive-only children belong to the idle bucket", () => {
  for (const [passive, bucket] of [[0, 0], [1, 0], [2, 2]] as const) {
    assertEquals(childBucket(session("child", {
      background_tasks: 2, passive_background_tasks: passive,
    }), new Set()), bucket);
  }
});

test("failed first launches follow completed tasks and never consume urgent slots", () => {
  const children = [
    session("failed", {
      status: "crashed",
      startup_failed: true,
      created_at_ms: 100,
      attention: { approvals: 1, questions: 1, other: 1 },
    }),
    session("crashed", { status: "crashed", created_at_ms: 1 }),
    ...Array.from({ length: 5 }, (_, i) =>
      session(`done-${i}`, { status: "exited", created_at_ms: i + 2 }),
    ),
  ].map((child) => ({ ...child, parent_session_id: "root" }));
  const calls = new Set(["failed"]);
  const ordered = groupSessionChildren([session("root"), ...children], new Map(), calls)
    .childrenByParent.get("root")!;
  assertEquals(ordered.map((child) => child.id), [
    "crashed", "done-4", "done-3", "done-2", "done-1", "done-0", "failed",
  ]);
  assertEquals(childBucket(children[0]!, calls), 3);
  assertEquals(childBucket(children[1]!, calls), 1);
  assertEquals(summarizeSessionChildren(ordered, calls), { tasks: 7, forks: 0, active: 0, attention: 1 });
  assertEquals(visibleSessionChildren(children, calls, false).visible.map((child) => child.id),
    ordered.slice(0, 5).map((child) => child.id));
  const selected = visibleSessionChildren(children, calls, false, "failed");
  assertEquals(selected.hiddenCount, 1);
  assertEquals(selected.visible.at(-1)?.id, "failed");
  assertEquals(visibleSessionChildren(children, calls, true).visible.at(-1)?.id, "failed");

  // Once the Controller clears the projection, real crashes retain their
  // normal place and attention semantics.
  assertEquals(childBucket(session("retried", { status: "crashed" }), new Set()), 1);
});
