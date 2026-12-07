import { test, expect } from "bun:test";
import { attentionIndex } from "./SessionAttention";
import type { SessionMeta } from "./protocol";
import type { SessionFoldersValue } from "./sessionFolders";

test("attention index shares root and nested results and survives global inbox lookup", () => {
  const sessions: SessionMeta[] = [
    {
      id: "a",
      title: "A",
      provider: "codex",
      cwd: "/tmp",
      status: "busy",
      attention: { approvals: 1, questions: 0 },
    },
    {
      id: "b",
      title: "B",
      provider: "codex",
      cwd: "/tmp",
      status: "running",
      attention: { approvals: 0, questions: 1 },
    },
  ];
  const folders: SessionFoldersValue = {
    folders: [
      { id: "root", name: "Root", parent: null, project: null, position: 0 },
      { id: "nested", name: "Nested", parent: "root", project: null, position: 0 },
    ],
    placement: { a: "root", b: "nested" },
  };
  const index = attentionIndex(sessions, folders, "[]", true);
  expect(index.byFolder.get("root")).toEqual(index.all);
  expect(index.byFolder.get("nested")?.map((entry) => entry.session.id)).toEqual(["b"]);
  expect(attentionIndex(sessions, undefined, "[]", true).all).toEqual(index.all);
  expect(attentionIndex(sessions, folders, "[]", true)).toBe(index);
  expect(attentionIndex(sessions, folders, "[]", false)).not.toBe(index);
});
