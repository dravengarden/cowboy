# SQLite lock observability (`sqlite-observe`)

Status: design, phase 1 (observe only). Owner: Matrix Controller store.

## Problem

On 2026-12-09 (11:16–13:20 UTC, Hawk) Desktop prompt confirmation
(`delivery_confirmed`, send → durable queue confirmation) reached p95 10.6 s
and max 27.2 s (n=27) while local persistence stayed under 300 ms. In the same
windows the Controller journal logged 55 sqlx `slow statement` warnings
(1–7 s) for trivial single-row statements, e.g.
`UPDATE machines SET status … WHERE status='reconnecting' …` (26×, often
`rows_affected=0`) and `UPDATE provider_account_registries SET revision=revision`
(16×, max 7.0 s). Elapsed values cluster at 1.03/1.23/1.43/2.03/3.03/7.03 s,
which matches SQLite's busy-handler sleep schedule. `matrix.service`,
`matrix-machine.service`, host fsync latency (p50 0.9 ms) and cgroup PSI were
all quiet at the time, so the stall is internal to the Controller. Machine
runtime frame writes then hit the 15 s `WEBSOCKET_FRAME_SEND_TIMEOUT`, both
Hawk and OVH Machine connections were torn down, and an in-flight prompt was
retained as a draft.

The existing evidence only shows **waiters**. Nothing records which
transaction **holds** the single SQLite write lock, for how long, or what
each waiter queued behind. This design adds that evidence with negligible
overhead. It deliberately changes no locking behaviour; remediation (narrower
transactions, a single-writer queue, decoupling the Machine connection from
runtime back-pressure) is a later phase chosen from the data.

## Goals

1. Attribute write-lock **hold** time to a transaction origin.
2. Measure write-lock **wait** time per waiter and name the holder it waited
   behind.
3. Per-statement execution time grouped by SQL template.
4. WAL growth, database/WAL size, free pages, pool size/idle.
5. Hot-path overhead < 1 µs per statement, < 2 % on a write micro-benchmark.
6. Retained log volume ≈ 1–2 MiB/day in steady state, hard-capped during
   incidents.
7. Standard OpenTelemetry output only, so Clio ingests and queries it without
   a proprietary SDK.

Non-goals: changing busy semantics, transaction scopes or pool size; logging
bound parameter values; per-statement log records.

## Mechanism

A reusable crate `components/sqlite-observe` (no Matrix types) installs native
SQLite hooks on each connection from `SqlitePoolOptions::after_connect` using
the connection's raw handle (`lock_handle().as_raw_handle()`). An adapter for
rusqlite connections uses the same core. Every pool that opens the main
database (`components/store/src/store/sqlite.rs::connect`) is instrumented;
other SQLite pools (plugin storage, logs store) may opt in later.

| Hook | Use |
|---|---|
| `sqlite3_trace_v2(SQLITE_TRACE_STMT \| SQLITE_TRACE_PROFILE \| SQLITE_TRACE_CLOSE)` | STMT: when `sqlite3_stmt_readonly()==0` and `sqlite3_get_autocommit()==0` and no hold is open on this connection, open a hold (start time, origin fingerprint). PROFILE: statement duration (ns) into the fingerprint's histogram; an autocommit write's PROFILE time is also a hold. CLOSE: free per-connection state. |
| `sqlite3_commit_hook` / `sqlite3_rollback_hook` | Close the open hold; record hold duration under the origin fingerprint. Commit hook always returns 0 (never vetoes). |
| `sqlite3_busy_handler` (replaces `busy_timeout(15s)`) | Count waits and wait time. Reproduces SQLite's built-in `sqliteDefaultBusyCallback` schedule exactly (delays 1,2,5,10,15,20,25,25,25,50,50,100 ms, then 100 ms, total limit 15 s) so lock behaviour is unchanged. |
| `sqlite3_wal_hook` | WAL frames per commit. Must return `SQLITE_OK` and must not checkpoint; if a WAL hook is already used (auto-checkpoint uses it), chain to `sqlite3_wal_autocheckpoint` semantics or skip this hook — see Open questions. |

### Holder attribution

A process-global "current writer" slot (`AtomicU64` connection id plus an
`AtomicU64` fingerprint and start time, written with a seqlock or packed
fields) is set when a hold opens and cleared when it closes. A waiter's busy
handler reads the slot on its first retry and keeps it for its wait record,
yielding "waited W ms behind fingerprint F held since T". Only the main
database file shares one slot; each database path gets its own slot.

### Fingerprints

`sqlite3_sql()` returns the template with `?N` placeholders and no bound
values. Fingerprint = 64-bit hash of the template; summary = first ~70
normalised characters (the same shape sqlx already prints). The hash is cached
per prepared-statement pointer (sqlx caches prepared statements), so hashing
happens once per statement, not per execution. An optional task-local origin
label (`sqlite_observe::origin("provider_accounts::renewals", fut)`) overrides
the first-write fingerprint as the hold origin when present; call sites adopt
it incrementally.

### Hot path

Callbacks run on sqlx's per-connection worker thread. They only read the
monotonic clock and update per-connection, single-writer counters
(fixed-bucket log₂ histograms in a pre-allocated table keyed by fingerprint,
capacity 256, overflow into "other"). No allocation, no locks, no I/O in a
callback. A Tokio task snapshots connection tables every 60 s (export every 5 min) via atomics or a
per-connection swap buffer and merges them.

## Output (standard OTel)

Names follow OpenTelemetry DB semantic conventions where they exist
(`db.system.name="sqlite"`, `db.namespace` = database file stem,
`db.query.summary` = summary). All histograms are delta temporality.

Every 5 min, global (no fingerprint attribute; empty histograms are skipped):

- `sqlite.lock.wait.duration` (histogram, s)
- `sqlite.lock.hold.duration` (histogram, s)
- `db.client.operation.duration` (histogram, s)
- `sqlite.wal.frames` (sum), `sqlite.busy.timeouts` (sum)
- gauges: `sqlite.db.size`, `sqlite.wal.size`, `sqlite.freelist.pages`,
  `db.client.connection.count{state=used|idle}`

Every 5 min, per fingerprint, **only** for fingerprints that in the interval
had a wait > 50 ms or a hold > 100 ms, top 20 by total hold+wait time:
the same three histograms with `db.query.summary` and `sqlite.fingerprint`.

Outlier log records (`event = sqlite.lock.outlier`), emitted when a hold
exceeds 500 ms or a wait exceeds 1 s, with holder and waiter fingerprints,
summaries, durations, connection ids and origin labels. Token bucket: 30 per
minute, 500 per day; drops are counted in `sqlite.outlier.dropped`.

sqlx's own slow-statement WARN (full SQL text, waiter only) is disabled for the
instrumented pool (`log_slow_statements(LevelFilter::Off, …)`), replaced by the
outlier records.

Size budget (Matrix local log store rows ≈ 0.5–0.7 KiB per point): global
≈ 9 points × 288 intervals/day ≈ 1.3–1.8 MiB/day; per-fingerprint points are
emitted only during contention; outliers ≤ 500/day (≈ 0.5 MiB). Target steady
state ≤ 2 MiB/day, incident ceiling ≈ 3 MiB/day. The Controller store keeps
7 days / 128 MiB. In-process aggregation still runs every 60 s so a 5 min
export loses no samples.

## Clio and Matrix integration

- Records flow through the Controller's existing OTel pipeline into the local
  log store and, when configured, to `clio serve` via OTLP. No Clio code
  changes are required to ingest them.
- Clio repository: document the `sqlite.*` names in `docs/otel-mapping.md` and
  add a "SQLite contention" recipe to `docs/runbook.md`
  (`clio query … --contains sqlite.lock.outlier`, `clio agg` by
  `db.query.summary`). Clio still ships no client SDK.
- Matrix: add a `sqlite` section to `diagnostics.observability_overview`
  (top holders/waiters for the window, outlier count, dropped count) and a
  step to the built-in `perf` skill: check SQLite lock contention before
  attributing slow confirmations or Machine disconnects to the network.

## Verification

- Unit tests: hold opens on first write inside a transaction and closes on
  commit and rollback; read-only transactions never open a hold; autocommit
  writes record a hold; busy handler delay schedule and 15 s limit equal
  SQLite's default (deterministic, fake clock); holder slot names the holder
  for a waiter on a second connection; no bound values appear in output;
  fingerprint table overflow goes to "other"; token bucket caps outliers.
- Integration test: two connections, one holds `BEGIN IMMEDIATE` for 300 ms,
  the other waits; assert one wait record naming the holder fingerprint.
- Overhead: a 100 000-statement insert/update benchmark with and without hooks;
  require < 2 % difference (record numbers in the PR).
- Volume: a simulated 24 h of steady traffic stays ≤ 2 MiB in the local store.
- Full gate: `nix develop -c just check-compact`.

## Rollout

Ship as a Controller release. Behaviour is unchanged by construction; the
busy-handler replacement is the one semantic risk and is covered by the
schedule test. Observe one day of production traffic, then choose phase 2.

## Open questions

- Whether `sqlite3_wal_hook` can be installed without displacing WAL
  auto-checkpointing (SQLite implements auto-checkpoint through the WAL hook).
  If it cannot be chained safely, skip the WAL hook and sample WAL file size
  instead.
- Whether sqlx exposes a stable way to install `trace_v2` and the busy handler
  on its connections, or whether raw FFI through `libsqlite3-sys` is required
  (it is already linked via bundled SQLite).
