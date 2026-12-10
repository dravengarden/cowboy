import { test } from "bun:test";
import assert from "node:assert/strict";
import type { SessionMeta } from "../../protocol";
import type { DraftMetadata } from "../../documents/model";
import { createPickerSearch } from "../../ui/workbench/fuzzyPickerSearch";
import { desktopPaletteItems } from "./desktopPaletteItems";
import { paletteEntries, paletteScopeAfter } from "./paletteResults";
import { desktopLeaderSequence } from "./workspaceShortcuts";
import type { DesktopCommand } from "./desktopCommandHelpers";

const session: SessionMeta = {
  id: "s",
  title: "AI 登录管理",
  provider: "codex",
  cwd: "/work/cowboy",
  status: "busy",
  attention: { approvals: 1, questions: 0 },
};
const doc: DraftMetadata = {
  id: "d",
  title: "Review run configuration",
  kind: "document",
  parent_id: null,
  revision: 1,
  body_revision: 1,
  metadata_revision: 1,
  updated_at_ms: 50,
  deleted: false,
};
const command: DesktopCommand = {
  id: "run",
  title: "Run configuration",
  group: "Top bar",
  sequence: desktopLeaderSequence("TR"),
  run: () => {},
};
const setting: DesktopCommand = { id: "theme", title: "Theme", group: "Settings", run: () => {} };

test("All puts recent items once at the top, then counted groups with shared ranking", () => {
  const items = desktopPaletteItems({
    sessions: [session, { ...session, id: "other", title: "Other" }],
    drafts: [doc],
    commands: [command, setting],
    visits: [{ key: session.id, at: 90 }],
  });
  const frecency = { "command:run": { count: 3, lastUsedAt: 100 } };
  const state = createPickerSearch(items, { now: 100, frecency })("", "all");
  const rows = paletteEntries(state.results, true, true, frecency);
  assert.deepEqual(
    rows.map((row) => row.result.item.id),
    ["command:run", "session:s", "session:other", "draft:d", "command:theme"],
  );
  assert.deepEqual(
    rows.flatMap((row) => (row.group ? [[row.group.id, row.group.count]] : [])),
    [
      ["recent", 2],
      ["sessions", 1],
      ["docs", 1],
      ["settings", 1],
    ],
  );
  assert.equal(new Set(rows.map((row) => row.result.item.id)).size, state.results.length);
});

test("active spec precedence survives grouping; searches lead with best shared result instead of fixed kind order", () => {
  const items = desktopPaletteItems({
    sessions: [session],
    drafts: [doc],
    commands: [command, setting],
    visits: [{ key: session.id, at: 90 }],
    activeSpec: { sessionId: "s", changeId: "active", title: "Active spec" },
  });
  const search = createPickerSearch(items, { now: 100 });
  assert.equal(
    paletteEntries(search("", "all").results, true, true, {})[0]?.result.item.id,
    "spec-review:s:active",
  );
  const ranked = paletteEntries(search("tr", "all").results, true, false, {});
  assert.equal(ranked[0]?.result.item.id, "command:run");
  assert.equal(ranked[0]?.group?.id, "commands");
  const pinyin = paletteEntries(search("denglu", "all").results, true, false, {});
  assert.equal(pinyin[0]?.result.item.id, "session:s");
  assert.ok(
    pinyin[0]?.result.matches.some((match) => match.field === "title" && match.indices.length),
  );
  assert.ok(
    paletteEntries(search("", "sessions").results, false, true, {}).every((row) => !row.group),
  );
  assert.equal(paletteScopeAfter("all", -1), "settings");
  assert.equal(paletteScopeAfter("settings", 1), "all");
});
