import { Database } from "bun:sqlite";
import { test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findLiveProcessesUsingPath, runCli } from "./codex-storage-hygiene";
import { assert, assertEquals, assertThrows } from "./test-assert";

const now = 2_000_000_000;
const old = now - 30 * 86400;
const tables = [
  "thread_items",
  "thread_turns",
  "thread_history_projection_state",
  "thread_realtime_items",
];
function sql(path: string, statement: string) {
  const db = new Database(path);
  try {
    db.exec(statement);
  } finally {
    db.close();
  }
}
function rows(path: string, query: string) {
  const db = new Database(path, { readonly: true });
  try {
    return db.query(query).all();
  } finally {
    db.close();
  }
}
function fixture(fn: (root: string, home: string, args: string[]) => void) {
  const root = mkdtempSync(join(tmpdir(), "codex-hygiene-"));
  try {
    const home = join(root, "home");
    mkdirSync(home);
    const live = join(root, "live.json");
    writeFileSync(live, JSON.stringify({ active: ["active"], trashed: ["trashed"] }));
    sql(
      join(home, "state_5.sqlite"),
      `CREATE TABLE threads(id TEXT PRIMARY KEY, created_at INTEGER, updated_at INTEGER, archived INTEGER, archived_at INTEGER);
      INSERT INTO threads VALUES ('active',${old},${old},0,NULL), ('trashed',${old},${old},0,NULL), ('new',${old},${now},0,NULL), ('orphan',${old},${old},0,NULL);`,
    );
    for (const table of tables) {
      sql(
        join(home, "thread_history_1.sqlite"),
        `CREATE TABLE ${table}(thread_id TEXT, item_json TEXT);
        INSERT INTO ${table} VALUES ('active','a'),('trashed','t'),('new','n'),('orphan',hex(zeroblob(100000)));`,
      );
    }
    sql(
      join(home, "logs_2.sqlite"),
      `CREATE TABLE logs(ts INTEGER); INSERT INTO logs VALUES (${old}),(${now});`,
    );
    fn(root, home, ["--codex-home", home, "--live-threads-json", live]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const run = (args: string[]) => runCli(args, () => [], now);
test("default dry run classifies all threads and counts bytes", () =>
  fixture((_root, home, args) => {
    const r = run(args).reports[0];
    assertEquals(r.counts, {
      active: 1,
      trashed: 1,
      orphaned_too_new: 1,
      orphaned_eligible: 1,
      unknown: 0,
    });
    assertEquals(r.eligible, ["orphan"]);
    assertEquals(
      r.bytes,
      ["state_5.sqlite", "thread_history_1.sqlite", "logs_2.sqlite"].reduce(
        (n, name) => n + statSync(join(home, name)).size,
        0,
      ),
    );
    assertEquals(rows(join(home, "state_5.sqlite"), "SELECT id FROM threads WHERE archived=1"), []);
  }));
test("retired generations advisory only, numeric order", () =>
  fixture((root, _home, args) => {
    const gen = join(root, "accounts/a/providers/codex/runtime/generations");
    const retired = join(gen, "2/home/.codex");
    mkdirSync(retired, { recursive: true });
    mkdirSync(join(gen, "10/home/.codex"), { recursive: true });
    writeFileSync(join(retired, "rollout.jsonl"), "keep");
    const r = run(["--provider-auth-root", root, ...args.slice(2), "--apply"]).reports.find(
      (r) => r.retired,
    );
    assert(r);
    assertEquals(r.bytes, 4);
    assertEquals(statSync(join(retired, "rollout.jsonl")).size, 4);
  }));
test("apply refuses holders and missing live source", () =>
  fixture((_root, home, args) => {
    assertThrows(() => runCli([...args, "--apply"], () => [123], now), Error, "PIDs 123");
    assertThrows(() => run(["--codex-home", home, "--apply"]), Error, "requires");
    assertEquals(rows(join(home, "state_5.sqlite"), "SELECT id FROM threads WHERE archived=1"), []);
    assertEquals(rows(join(home, "logs_2.sqlite"), "SELECT ts FROM logs").length, 2);
  }));
test("apply archives and prunes only eligible threads; vacuum and idempotency", () =>
  fixture((_root, home, args) => {
    const r = run([...args, "--apply", "--vacuum"]).reports[0];
    assert(r.archived !== undefined && r.bytesAfter !== undefined);
    assertEquals(r.archived, 1);
    assertEquals(r.historyDeleted, 4);
    assertEquals(r.logsDeleted, 1);
    assert(r.bytesAfter < r.bytes);
    assertEquals(
      rows(join(home, "state_5.sqlite"), "SELECT id, archived_at FROM threads WHERE archived=1"),
      [{ id: "orphan", archived_at: now }],
    );
    for (const table of tables) {
      assertEquals(
        rows(
          join(home, "thread_history_1.sqlite"),
          `SELECT thread_id FROM ${table} ORDER BY thread_id`,
        ),
        ["active", "new", "trashed"].map((thread_id) => ({ thread_id })),
      );
    }
    assertEquals(rows(join(home, "logs_2.sqlite"), "SELECT ts FROM logs"), [{ ts: now }]);
    const second = run([...args, "--apply"]).reports[0];
    assert("archived" in second);
    assertEquals([second.archived, second.historyDeleted, second.logsDeleted], [0, 0, 0]);
  }));
test("include trashed, missing optional files and tables", () =>
  fixture((_root, home, args) => {
    rmSync(join(home, "logs_2.sqlite"));
    sql(join(home, "thread_history_1.sqlite"), "DROP TABLE thread_realtime_items");
    const r = run([...args, "--apply", "--include-trashed"]).reports[0];
    assert("archived" in r);
    assertEquals([r.archived, r.historyDeleted, r.logsDeleted], [2, 6, 0]);
    assertEquals(
      rows(join(home, "state_5.sqlite"), "SELECT id FROM threads WHERE archived=0 ORDER BY id"),
      [{ id: "active" }, { id: "new" }],
    );
  }));
test("proc probe uses canonical home boundary and skips self", () =>
  fixture((root, home) => {
    const proc = join(root, "proc");
    for (const pid of [1, 2, 3]) mkdirSync(join(proc, String(pid), "fd"), { recursive: true });
    symlinkSync(join(home, "state_5.sqlite"), join(proc, "1/fd/4"));
    symlinkSync(join(home, "state_5.sqlite"), join(proc, "2/fd/4"));
    symlinkSync(home + "-other/file", join(proc, "3/fd/4"));
    assertEquals(findLiveProcessesUsingPath(home, proc, 1), [2]);
  }));
test("Matrix SQLite source preserves active and trashed Codex sessions", () =>
  fixture((root, home) => {
    const matrix = join(root, "matrix.sqlite");
    sql(
      matrix,
      "CREATE TABLE sessions(provider TEXT, agent_session_id TEXT, trashed_at_ms INTEGER); INSERT INTO sessions VALUES ('codex','active',NULL),('codex','trashed',1),('claude','orphan',NULL);",
    );
    const r = run(["--codex-home", home, "--matrix-db", matrix]).reports[0];
    assertEquals(r.eligible, ["orphan"]);
    assertEquals(r.counts.active, 1);
    assertEquals(r.counts.trashed, 1);
  }));
