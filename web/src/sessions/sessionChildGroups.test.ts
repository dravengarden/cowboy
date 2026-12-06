import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import type { SessionMeta } from "../protocol";
import { groupSessionChildren, visibleSessionChildren } from "./sessionChildGroups";

function session(id: string, fields: Partial<SessionMeta> = {}): SessionMeta {
  return { id, provider: "codex", cwd: "/tmp", title: id, status: "running", ...fields };
}

test("surviving roots flatten descendants, hoist orphans and cycles, and respect detach and folders", () => {
  const sessions = [
    session("root"), session("a", { parent_session_id: "root" }),
    session("b", { forked_from: "a" }),
    session("orphan", { parent_session_id: "missing" }),
    session("x", { forked_from: "y" }), session("y", { forked_from: "x" }),
    session("detached", { forked_from: "root", sidebar_detached: true }),
    session("elsewhere", { parent_session_id: "root" }),
  ];
  const folders = new Map(sessions.map((s) => [s.id, s.id === "elsewhere" ? "folder" : null]));
  assertEquals([...groupSessionChildren(sessions, folders).parentOf], [["a", "root"], ["b", "root"]]);
});

test("stable buckets retain urgent and active children and reveal the selected idle child", () => {
  const root = session("root");
  const children = [
    session("idle"), session("busy", { status: "busy" }),
    session("question", { attention: { approvals: 0, questions: 1 } }),
    session("call"), session("starting", { status: "starting" }),
    session("idle2"), session("idle3"), session("idle4"),
  ].map((child) => ({ ...child, parent_session_id: root.id }));
  const calls = new Set(["call"]);
  const grouped = groupSessionChildren([root, ...children], new Map(), calls).childrenByParent.get(root.id)!;
  assertEquals(grouped.map((child) => child.id), ["question", "call", "busy", "starting", "idle", "idle2", "idle3", "idle4"]);
  const visible = visibleSessionChildren(grouped, calls, false, "idle4");
  assertEquals(visible.visible.map((child) => child.id), ["question", "call", "busy", "starting", "idle", "idle4"]);
  assertEquals(visible.hiddenCount, 2);
});
