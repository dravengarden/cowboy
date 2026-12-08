// Offline Codex storage maintenance. Run only with provider workers stopped.
// Dry-run is the default; retired generations are always advisory.
import { Database } from "bun:sqlite";
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";

export interface CodexHome {
  path: string;
  retired: boolean;
}
export interface LiveThreads {
  active: string[];
  trashed?: string[];
}
export interface Options {
  live?: LiveThreads;
  nowSec: number;
  minAgeDays: number;
  logRetentionDays: number;
  includeTrashed: boolean;
  vacuum: boolean;
}
type Classification = "active" | "trashed" | "orphaned_too_new" | "orphaned_eligible" | "unknown";
const historyTables = [
  "thread_items",
  "thread_turns",
  "thread_history_projection_state",
  "thread_realtime_items",
];

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function directories(path: string): string[] {
  return readdirSync(path, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
}

export function discoverProviderAuthCodexHomes(root: string): CodexHome[] {
  const homes: CodexHome[] = [];
  for (const account of directories(join(root, "accounts"))) {
    const generations = join(root, "accounts", account, "providers/codex/runtime/generations");
    let names: string[];
    try {
      names = directories(generations).filter((n) => /^\d+$/.test(n));
    } catch (error) {
      if (missing(error)) continue;
      throw error;
    }
    let currentGen: string | undefined;
    try {
      const target = realpathSync(
        join(root, "accounts", account, "providers/codex/runtime/current"),
      );
      const genPrefix = realpathSync(generations) + sep;
      if (target.startsWith(genPrefix)) {
        const candidate = target.slice(genPrefix.length).split(sep)[0];
        if (/^\d+$/.test(candidate)) currentGen = candidate;
      }
    } catch (error) {
      if (!missing(error)) throw error;
    }
    const highest = names.reduce((max, n) => (BigInt(n) > max ? BigInt(n) : max), -1n);
    for (const name of names) {
      const path = join(generations, name, "home/.codex");
      const active = name === currentGen || BigInt(name) === highest;
      try {
        if (lstatSync(path).isDirectory()) homes.push({ path, retired: !active });
      } catch (error) {
        if (!missing(error)) throw error;
      }
    }
  }
  return homes;
}

function ignoredProcError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ESRCH" || code === "EACCES" || code === "EPERM";
}

export function findLiveProcessesUsingPath(
  home: string,
  procRoot = "/proc",
  ownPid = process.pid,
): number[] {
  const canonical = realpathSync(home);
  const holders: number[] = [];
  for (const pid of directories(procRoot).filter((n) => /^\d+$/.test(n) && Number(n) !== ownPid)) {
    const fdDir = join(procRoot, pid, "fd");
    try {
      for (const fd of readdirSync(fdDir)) {
        try {
          const target = readlinkSync(join(fdDir, fd)).replace(/ \(deleted\)$/, "");
          if (target === canonical || target.startsWith(canonical + sep)) {
            holders.push(Number(pid));
            break;
          }
        } catch (error) {
          if (!ignoredProcError(error)) throw error;
        }
      }
    } catch (error) {
      if (!ignoredProcError(error)) throw error;
    }
  }
  return holders.sort((a, b) => a - b);
}

function bytes(path: string): number {
  const stat = lstatSync(path);
  if (stat.isDirectory())
    return readdirSync(path).reduce((n, name) => n + bytes(join(path, name)), 0);
  return stat.isFile() ? stat.size : 0;
}

function open(home: string, name: string, readonly: boolean): Database | undefined {
  const path = join(home, name);
  try {
    if (!lstatSync(path).isFile()) throw new Error(`Not a regular database: ${path}`);
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
  return new Database(path, readonly ? { readonly: true } : { readwrite: true });
}

function has(db: Database, table: string, ...required: string[]): boolean {
  const columns = db.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();
  return required.every((name) => columns.some((c) => c.name === name));
}

interface Thread {
  id: string;
  created_at: number;
  updated_at: number;
}
function classify(home: string, options: Options) {
  const db = open(home, "state_5.sqlite", true);
  const counts: Record<Classification, number> = {
    active: 0,
    trashed: 0,
    orphaned_too_new: 0,
    orphaned_eligible: 0,
    unknown: 0,
  };
  const eligible: string[] = [];
  if (!db) return { counts, eligible };
  try {
    if (!has(db, "threads", "id", "created_at", "updated_at"))
      throw new Error("Unsupported threads schema");
    const active = new Set(options.live?.active);
    const trashed = new Set(options.live?.trashed);
    for (const row of db
      .query<Thread, []>("SELECT id, created_at, updated_at FROM threads")
      .all()) {
      const old =
        Number.isFinite(row.created_at) &&
        Number.isFinite(row.updated_at) &&
        Math.max(row.updated_at, row.created_at) <= options.nowSec - options.minAgeDays * 86400;
      const category: Classification = !options.live
        ? "unknown"
        : active.has(row.id)
          ? "active"
          : trashed.has(row.id)
            ? "trashed"
            : old
              ? "orphaned_eligible"
              : "orphaned_too_new";
      counts[category]++;
      if (
        old &&
        (category === "orphaned_eligible" || (category === "trashed" && options.includeTrashed))
      )
        eligible.push(row.id);
    }
    return { counts, eligible };
  } finally {
    db.close();
  }
}

interface HomeReport extends CodexHome {
  bytes: number;
  counts: Record<Classification, number>;
  eligible: string[];
  archived?: number;
  historyDeleted?: number;
  logsDeleted?: number;
  bytesAfter?: number;
}

export function analyzeCodexHome(home: CodexHome, options: Options): HomeReport {
  const path = realpathSync(home.path);
  return { ...home, path, bytes: bytes(path), ...classify(path, options) };
}

function edit(
  home: string,
  name: string,
  vacuum: boolean,
  mutate: (db: Database) => number,
): number {
  const db = open(home, name, false);
  if (!db) return 0;
  try {
    db.exec("PRAGMA busy_timeout = 0");
    const changes = db.transaction(() => mutate(db)).immediate();
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    if (vacuum) db.exec("VACUUM");
    return changes;
  } finally {
    db.close();
  }
}

export function pruneCodexHome(
  home: CodexHome,
  options: Options,
  probe = findLiveProcessesUsingPath,
): HomeReport {
  if (!options.live) throw new Error("--apply requires a live thread source");
  if (home.retired)
    return { ...analyzeCodexHome(home, options), archived: 0, historyDeleted: 0, logsDeleted: 0 };
  const path = realpathSync(home.path);
  const pids = probe(path);
  if (pids.length)
    throw new Error(
      `Refusing to mutate ${path}: open file descriptors held by PIDs ${pids.join(", ")}`,
    );
  const report = analyzeCodexHome(home, options);
  const archived = edit(path, "state_5.sqlite", false, (db) => {
    if (!has(db, "threads", "id", "archived", "archived_at")) return 0;
    const stmt = db.query(
      "UPDATE threads SET archived = 1, archived_at = COALESCE(archived_at, ?) WHERE id = ? AND (archived IS NOT 1 OR archived_at IS NULL)",
    );
    return report.eligible.reduce((n, id) => n + stmt.run(options.nowSec, id).changes, 0);
  });
  const historyDeleted = edit(path, "thread_history_1.sqlite", options.vacuum, (db) => {
    let count = 0;
    for (const table of historyTables) {
      if (!has(db, table, "thread_id")) continue;
      const stmt = db.query(`DELETE FROM ${table} WHERE thread_id = ?`);
      for (const id of report.eligible) count += stmt.run(id).changes;
    }
    return count;
  });
  const logsDeleted = edit(path, "logs_2.sqlite", options.vacuum, (db) =>
    has(db, "logs", "ts")
      ? db
          .query("DELETE FROM logs WHERE ts < ?")
          .run(options.nowSec - options.logRetentionDays * 86400).changes
      : 0,
  );
  return { ...report, archived, historyDeleted, logsDeleted, bytesAfter: bytes(path) };
}

function readLive(matrixDb?: string, json?: string): LiveThreads | undefined {
  if (json) {
    const value = JSON.parse(readFileSync(json, "utf8"));
    const strings = (v: unknown): v is string[] =>
      Array.isArray(v) && v.every((s) => typeof s === "string" && s.length > 0);
    if (
      !value ||
      !strings(value.active) ||
      (value.trashed !== undefined && !strings(value.trashed))
    )
      throw new Error("Invalid live thread JSON");
    return value;
  }
  if (!matrixDb) return undefined;
  const db = new Database(matrixDb, { readonly: true });
  try {
    if (!has(db, "sessions", "provider", "agent_session_id", "trashed_at_ms"))
      throw new Error("Unsupported Matrix sessions schema");
    const live: Required<LiveThreads> = { active: [], trashed: [] };
    for (const row of db
      .query<{ agent_session_id: string; trashed_at_ms: number | null }, []>(
        "SELECT agent_session_id, trashed_at_ms FROM sessions WHERE provider = 'codex' AND agent_session_id IS NOT NULL",
      )
      .all()) {
      (row.trashed_at_ms === null ? live.active : live.trashed).push(row.agent_session_id);
    }
    return live;
  } finally {
    db.close();
  }
}

export function runCli(
  args: string[],
  probe = findLiveProcessesUsingPath,
  nowSec = Math.floor(Date.now() / 1000),
) {
  const options: Options = {
    nowSec,
    minAgeDays: 7,
    logRetentionDays: 14,
    includeTrashed: false,
    vacuum: false,
  };
  const homes: CodexHome[] = [];
  let root: string | undefined;
  let matrixDb: string | undefined;
  let liveJson: string | undefined;
  let apply = false;
  let dryRun = false;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    const absolute = () => {
      const value = args[++i];
      if (!value || !isAbsolute(value)) throw new Error(`${flag} requires an absolute path`);
      return value;
    };
    const days = () => {
      const value = Number(args[++i]);
      if (!Number.isSafeInteger(value) || value <= 0)
        throw new Error(`${flag} requires a positive integer`);
      return value;
    };
    switch (flag) {
      case "--codex-home":
        homes.push({ path: absolute(), retired: false });
        break;
      case "--provider-auth-root":
        root = absolute();
        break;
      case "--matrix-db":
        matrixDb = absolute();
        break;
      case "--live-threads-json":
        liveJson = absolute();
        break;
      case "--apply":
        apply = true;
        break;
      case "--dry-run":
        dryRun = true;
        break;
      case "--min-age-days":
        options.minAgeDays = days();
        break;
      case "--log-retention-days":
        options.logRetentionDays = days();
        break;
      case "--include-trashed":
        options.includeTrashed = true;
        break;
      case "--vacuum":
        options.vacuum = true;
        break;
      case "--json":
        json = true;
        break;
      default:
        throw new Error(`Unknown flag: ${flag}`);
    }
  }
  if (apply && dryRun) throw new Error("Choose --apply or --dry-run");
  if (Boolean(root) === Boolean(homes.length))
    throw new Error("Choose --codex-home or --provider-auth-root");
  if (matrixDb && liveJson) throw new Error("Choose --matrix-db or --live-threads-json");
  options.live = readLive(matrixDb, liveJson);
  if (apply && !options.live)
    throw new Error("--apply requires --matrix-db or --live-threads-json");
  const reports = (root ? discoverProviderAuthCodexHomes(root) : homes).map((home) =>
    apply ? pruneCodexHome(home, options, probe) : analyzeCodexHome(home, options),
  );
  const totals = {
    bytes: reports.reduce((n, r) => n + r.bytes, 0),
    eligible: reports.reduce((n, r) => n + (r.retired ? 0 : r.eligible.length), 0),
    archived: reports.reduce((n, r) => n + (r.archived ?? 0), 0),
    historyDeleted: reports.reduce((n, r) => n + (r.historyDeleted ?? 0), 0),
    logsDeleted: reports.reduce((n, r) => n + (r.logsDeleted ?? 0), 0),
    bytesAfter: reports.reduce((n, r) => n + (r.bytesAfter ?? r.bytes), 0),
  };
  return { json, apply, reports, totals };
}

if (import.meta.main) {
  try {
    const result = runCli(process.argv.slice(2));
    if (result.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.table(
        result.reports.map(({ path, retired, bytes, counts, eligible }) => ({
          path,
          advisoryOnly: retired,
          bytes,
          ...counts,
          eligible: eligible.length,
        })),
      );
      console.log(result.apply ? "Applied" : "Dry run", result.totals);
    }
  } catch (error) {
    console.error(String(error));
    process.exitCode = 1;
  }
}
