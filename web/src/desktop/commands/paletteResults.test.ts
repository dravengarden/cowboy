import { test } from "bun:test";
import assert from "node:assert/strict";
import type { SessionMeta } from "../../protocol";
import type { DraftMetadata } from "../../documents/model";
import { createPickerSearch } from "../../ui/workbench/fuzzyPickerSearch";
import { withDesktopVisit, type DesktopVisit } from "../sessionVisits";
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

test("empty All promotes twelve ranked recents while keeping every other result searchable", () => {
  const sessions = Array.from({ length: 14 }, (_, index) => ({
    ...session,
    id: `session-${index}`,
    title: `Task ${index}`,
  }));
  const drafts = [doc, { ...doc, id: "other-doc" }];
  const keys = [...sessions.map(({ id }) => id), ...drafts.map(({ id }) => `draft:${id}`)];
  const now = 100_000;
  let visits: DesktopVisit[] = [];
  for (const [index, key] of keys.entries()) {
    visits = withDesktopVisit(visits, key, now - (keys.length - index) * 1000);
  }
  assert.equal(visits.length, 16);
  const frecency = {
    "command:run": { count: 2, lastUsedAt: now },
    "command:theme": { count: 10, lastUsedAt: now },
  };
  const items = desktopPaletteItems({
    sessions,
    drafts,
    commands: [command, { ...setting, when: () => false }],
    visits,
    activeSpec: { sessionId: sessions[0]!.id, changeId: "active", title: "Active spec" },
  });
  const search = createPickerSearch(items, { now, frecency });
  const results = search("", "all").results;
  const rows = paletteEntries(results, true, true, frecency);
  const recentIds = [
    "spec-review:session-0:active",
    "command:run",
    "draft:other-doc",
    "draft:d",
    ...sessions.slice(6).reverse().map(({ id }) => `session:${id}`),
  ];
  assert.deepEqual(rows[0]?.group, { id: "recent", label: "Recent", count: 12 });
  assert.deepEqual(rows.slice(0, 12).map((row) => row.result.item.id), recentIds);
  assert.ok(rows.slice(1, 12).every((row) => !row.group));
  assert.deepEqual(rows[12]?.group, { id: "sessions", label: "Sessions", count: 6 });
  assert.equal(rows.length, results.length);
  assert.equal(new Set(rows.map((row) => row.result.item.id)).size, results.length);
  assert.ok(
    paletteEntries(search("Task", "all").results, true, false, frecency).every(
      (row) => row.group?.id !== "recent",
    ),
  );
  assert.equal(
    paletteEntries(search("", "sessions").results, false, true, frecency).length,
    sessions.length,
  );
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
