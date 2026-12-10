import { test } from "bun:test";
import { strict as assert } from "node:assert";
import type { DraftMetadata } from "../../documents/model";
import type { SessionMeta } from "../../protocol";
import { createPickerSearch } from "../../ui/workbench/fuzzyPickerSearch";
import { desktopPaletteItems } from "./desktopPaletteItems";
import type { DesktopCommand } from "./desktopCommandHelpers";
import { desktopLeaderSequence } from "./workspaceShortcuts";

const session = (id: string, title: string): SessionMeta => ({
  id,
  title,
  cwd: "/work/cowboy",
  provider: "codex",
  status: "idle",
});
const draft: DraftMetadata = {
  id: "draft-1",
  title: "Release guide",
  kind: "document",
  parent_id: null,
  revision: 1,
  body_revision: 1,
  metadata_revision: 1,
  updated_at_ms: 50,
  deleted: false,
};
const theme: DesktopCommand = {
  id: "stage.ut",
  group: "Settings",
  title: "Theme picker",
  sequence: desktopLeaderSequence("UT"),
  run: () => {},
};
const command: DesktopCommand = {
  id: "session.rename",
  group: "Session",
  title: "Rename Session",
  sequence: desktopLeaderSequence("R"),
  run: () => {},
};

test("global palette projects real sessions, live docs, commands and settings with scoped fuzzy queries", () => {
  const items = desktopPaletteItems({
    commands: [theme, command],
    sessions: [
      session("one", "Matrix desktop"),
      { ...session("gone", "Trashed"), trashed_at_ms: 40 },
    ],
    drafts: [draft, { ...draft, id: "deleted", deleted: true }],
    visits: [{ key: "one", at: 75 }],
  });
  assert.deepEqual(
    items.map((item) => item.id),
    ["session:one", "draft:draft-1", "command:stage.ut", "command:session.rename"],
  );
  const search = createPickerSearch(items, { now: 100 });
  const ids = (query: string, scope = "all") =>
    search(query, scope).results.map((result) => result.item.payload.id);
  assert.deepEqual(ids("@cowboy"), ["session:one"]);
  assert.deepEqual(ids("#release"), ["draft:draft-1"]);
  assert.deepEqual(ids(":theme"), ["command:stage.ut"]);
  assert.deepEqual(ids(">rename"), ["command:session.rename"]);
  assert.deepEqual(ids("", "sessions"), ["session:one"]);
  assert.equal(items.find((item) => item.id === "session:one")?.lastUsedAt, 75);
});

test("a disabled palette row retains its command identity but cannot run", () => {
  const disabled = { ...command, when: () => false };
  const [item] = desktopPaletteItems({
    commands: [disabled],
    sessions: [],
    drafts: [],
    visits: [],
  });
  assert.ok(item && item.kind === "command");
  assert.equal(item.command, disabled);
  assert.equal(item.available, false);
});

test("workspace palette only exposes sidebar roots, not folded or managed conversations", () => {
  const items = desktopPaletteItems({
    commands: [], drafts: [], visits: [],
    sessions: [
      session("root", "Root"),
      { ...session("child", "Folded worker"), parent_session_id: "root" },
      { ...session("detached", "Detached worker"), parent_session_id: "root", sidebar_detached: true },
      { ...session("managed", "Managed call"), execution_binding: { schema: 1, phase: "managed_child", parent_session_id: "root" } },
    ],
    parents: new Map([["child", "root"]]),
  });
  assert.deepEqual(items.map((item) => item.id), ["session:root", "session:detached"]);
  assert.deepEqual(createPickerSearch(items, { now: 100 })("folded", "sessions").results, []);
});
