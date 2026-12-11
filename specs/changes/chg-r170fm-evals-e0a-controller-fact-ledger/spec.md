# Matrix Evals E0a: Controller fact ledger

## Context

Phase E0 of the approved umbrella `chg-1sq9ck` (`specs/changes/chg-1sq9ck-matrix-evals/spec.md`,
sections "Optionality and extension boundary", "L0 — Fact ledger",
"Migration / Compatibility") is split in two because its Machine lane needs a
full Machine release and maintenance acceptance (`AGENTS.md` deploy section):

- **E0a (this change)** — Controller only, shipped by a Controller release:
  mode switch, ledger storage in both backends, non-blocking Controller
  capture, durable-source projectors, rollups, retention, release markers,
  account windows, Controller-visible prompt footprint, `evals.health`.
- **E0b (later change)** — protocol 75 Machine telemetry frame, per-Provider
  request observers (Codex, Antigravity, Matrix Pi stderr `model_request`
  lines), worker outbox loss counting, worker-side memory-injection footprint.

Facts established at `639d4c524` (paths relative to repo root):

- Durable MCP fact writes are awaited on the response path and only for
  experiment-assigned sessions: `actions.rs:765-781` (execute),
  `experiments_runtime.rs:73,154-169` via `agent_api.rs:155` (read),
  `memory_relay.rs:145,203,319-322` (relay). Store insert:
  `components/store/src/store/experiments/queries_store.rs:612`.
- `normalize_inner_op` (`components/store/src/store/experiments/telemetry_types.rs:198-285`)
  lacks `skills.load`; `skills.load` reaches `record_cowboy_read_telemetry`
  through `observed_ops` (`skills_reads.rs:82`).
- The Clio capture choke point (`src/logs/capture.rs:95`) drops undeclared
  fields and has no per-session id on the Controller, so eval capture uses
  typed hooks at emitter sites instead.
- Templates: bounded channel `components/store/src/store/cache_events/collector.rs:11-61`
  (no drop counter) and loss accounting `src/logs/capture.rs:80-133,614`;
  projector `run_turn_cache_backfill` (`components/server-runtime/src/server.rs:515`,
  store side `turn_cache_facts/queries.rs:893-1058`); pruning
  `run_purge_sweeper` (`components/server-runtime/src/server.rs:412-436`);
  second SQLite file `components/store/src/plugin_storage.rs:296-345` and
  `store/core_security.rs:298-345`.
- `store::copy` requires the PostgreSQL base-table set and the main SQLite
  set to equal `TABLES` (`components/store/src/store/copy.rs:18-169,321-457,577`).
- `Store::retained_session_ids()` is one UNION on the main pool
  (`store/session_metadata.rs:112`; caller `startup_restore.rs:40`).
- Latest migrations: PostgreSQL `0126_session_agents.sql`, SQLite
  `0101_session_agents.sql`; checksums registered in `src/migration_policy.rs`
  (`PUBLISHED_POSTGRES_MIGRATIONS` :12, `PUBLISHED_SQLITE_MIGRATIONS` ~:386).
- Config fields: `src/config/schema.rs` (`Key` consts + `SERVICE_FIELDS`),
  example regenerated with `cowboy config init --print`, tests
  `src/config/tests.rs:60-90,510`; operator-only predicate
  `src/config/experiments_spec.rs:17`.
- Request evidence already durable on the Controller: Claude Code
  `session_cache_events(kind='request_observed')` (`src/remote_runtime/cache_events.rs:39`);
  DeepSeek-gateway Providers `provider_usage_events`. Codex, Antigravity and
  Matrix Pi request evidence is E0b.

## Options & Trade-offs

| Decision | Chosen | Rejected and why |
| --- | --- | --- |
| Ledger storage | PostgreSQL: tables in the operational DB. SQLite: separate `evals.sqlite` beside the durable DB with its own migration ledger | SQLite main file: writer-lock contention (`req-v8rdhq`) |
| `store::copy` | Add `EVAL_LEDGER_TABLES`; PG set must equal `TABLES ∪ EVAL_LEDGER_TABLES`, main SQLite must equal `TABLES`, `evals.sqlite` must equal `EVAL_LEDGER_TABLES`; copy writes ledger tables into `evals.sqlite` | Skipping ledger copy: live-lane facts are not re-derivable |
| JSON columns | `TEXT` in both backends | `JSONB` breaks paired-migration textual equality (`req-6d2w4a`) |
| Capture tap | Typed `evals::capture::emit` at emitter sites that hold session/call ids | Tapping `Capture::submit`: no session ids, undeclared fields dropped |
| Mode reload | `Reload::Restart` | Live: runtimes spawn at boot; restart is cheap and simpler |
| Fact identity | Deterministic `fact_id` = hex(sha256(family ‖ source key))[0..32]; inserts `ON CONFLICT DO NOTHING` | Random ids: projector replays would duplicate |
| Repeat detection key | HMAC-SHA256 of normalized user text with a per-installation random key stored in `eval_meta`, truncated to 16 hex | Plain hash: short texts are guessable |
| Rollup quantiles | Fixed log2-bucket histograms for measures declared `histogram` | Sketches: unnecessary at this volume |

## Decision

### Mode

`[evals] mode = "off" | "monitor" | "full"` (`Kind::Choice`, default `off`,
`Reload::Restart`, operator-host-only like `experiments.*`). Also
`evals.raw_retention_days` (Integer, default 90, 7..=365) and
`evals.hourly_retention_days` (Integer, default 365, 30..=1825). Daily
rollups are not pruned. In E0a `full` behaves as `monitor`.

- `off`: ledger databases are created and migrated but receive no rows; no
  projector, rollup or release-marker job runs; existing experiment facts
  are still written (non-blocking, below); `evals.health` reports
  `mode: off`.
- `monitor`/`full`: all E0a lanes run.

### Storage (`components/store/src/store/eval_facts/`)

Tables (identical DDL in PG migration `0127_eval_ledger.sql` and in the
`evals.sqlite` migration set `migrations/evals_sqlite/0001_eval_ledger.sql`,
`BIGINT`→`INTEGER` mapping only):

- `eval_facts(fact_id TEXT PRIMARY KEY, family TEXT NOT NULL, schema_version
  INTEGER NOT NULL, observed_at_ms BIGINT NOT NULL, ingested_at_ms BIGINT NOT
  NULL, lane TEXT NOT NULL, owner_user_id TEXT, session_id TEXT,
  session_created_at_ms BIGINT, agent_no INTEGER, session_origin TEXT,
  eval_trial_id TEXT, task_episode_id TEXT, turn_seq BIGINT, provider TEXT,
  provider_version TEXT, model TEXT, effort TEXT, account_id TEXT, machine_id
  TEXT, execution_mode TEXT, workspace_key TEXT, release_set_digest TEXT,
  config_digest TEXT, dims TEXT NOT NULL, measures TEXT NOT NULL)`; indexes
  `(family, observed_at_ms)`, `(session_id, session_created_at_ms)`,
  `(ingested_at_ms)`. No foreign keys, no cascade.
- `eval_digests(digest TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT
  NULL, first_seen_ms BIGINT NOT NULL)` — dictionary for
  `release_set_digest`/`config_digest` bodies (canonical JSON).
- `eval_projector_state(family TEXT PRIMARY KEY, cursor TEXT NOT NULL,
  rows_projected BIGINT NOT NULL, last_error TEXT, updated_at_ms BIGINT NOT
  NULL)` — cursor is a family-specific canonical JSON keyset.
- `eval_rollups_hourly` and `eval_rollups_daily(family TEXT, bucket_start_ms
  BIGINT, dims_key TEXT, dims TEXT, n BIGINT, stats TEXT, PRIMARY KEY(family,
  bucket_start_ms, dims_key))`; `stats` holds per-measure `count, sum, sumsq,
  min, max` and, for histogram measures, log2 bucket counts.
- `eval_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)` — holds the HMAC key
  (`user_text_hmac_key`, 32 random bytes hex) and ledger schema version.

In the **main** store (both backends, PG `0127` and SQLite `0102`):
`usage_account_window_snapshots(provider TEXT, account_id TEXT, window TEXT,
observed_at_ms BIGINT, used_ppm BIGINT, resets_at_ms BIGINT, raw TEXT NOT
NULL, PRIMARY KEY(provider, account_id, window,
observed_at_ms))`.

`Store` gains an `EvalLedger` handle (PG: main pool; SQLite: own pool on
`<durable db dir>/evals.sqlite`, WAL, `synchronous=NORMAL`, 4 connections,
busy timeout 5 s, sidecar checks as in `core_security.rs`, own migration
ledger as in `plugin_storage.rs`). API: `insert_facts(&[EvalFact])`,
`projector_cursor(family)`, `advance_projector(family, cursor, facts)` (one
transaction), `upsert_rollups(...)`, `prune_facts_before(ms)`,
`prune_hourly_before(ms)`, `intern_digest(kind, body) -> digest`,
`retained_session_ids()` (merged in Rust into `Store::retained_session_ids()`),
`health_counts(since_ms)`.

### Families and closed vocabularies (`eval_facts/families.rs`)

One `enum Family` with `schema_version` 1 each; each family declares allowed
`dims` keys with closed value sets (`&'static [&'static str]`) or typed
integer/bool, and allowed `measures` keys (i64/f64). `EvalFact::validate`
rejects unknown keys or values (unknown vocab values must be mapped to
`"other"` by producers, never passed through). Families in E0a:

| Family | Dims (closed) | Measures |
| --- | --- | --- |
| `turn` | `stop_reason`, `prompt_origin`, `renewed`, `compacted`, `resume_cause` | `input`, `uncached_input`, `cache_read`, `cache_write`, `output`, `reasoning`, `tool_calls`, `idle_gap_ms`, `duration_ms` |
| `tool_call` | `tool_origin` (`native`,`matrix_mcp`,`zion_mcp`,`other_mcp`), `tool_kind` (ACP `ToolKind` values + `other`), `tool_name` (allowlist: Matrix and Zion MCP tool names, else `other`), `status` (`completed`,`failed`,`cancelled`,`unknown`), `retry_of_same_tool` | `duration_ms`, `response_bytes` |
| `user_turn` | `after_cancel`, `length_bucket` (`0-31`,`32-255`,`256-2047`,`2048+`), `repeat_of_prior` | `latency_since_turn_end_ms` |
| `mcp_call` | existing `ExperimentMcpCallFact` closed fields | `bytes`, `duration_ms` |
| `skill_load` | `skill_id` (built-in catalog ids + `other`), `op` (`load`,`get`,`read`,`list`) | `bytes` |
| `delegation` | `purpose`, `provider`, `preset` (known presets else `other`), `risk`, `state`, `error_code` (closed list from managed calls, else `other`), `verdict` (`approve`,`needs-attention`,`incomplete`,`other`,`none`), `event` (`started`,`refused`,`routed`,`finished`,`preflight`) | `total_tokens`, `uncached_input`, `output`, `wall_ms`, `findings` |
| `review_finding` | `severity`, `has_location`, `path_key` (HMAC of the cited path, 16 hex) | `line_start`, `line_end` |
| `cache_event` | `kind` (session cache event kinds + `rollover_decision`,`rollover_hibernate`,`rollover_history_read`,`cache_opt_decision`), `outcome` (closed per source, else `other`) | `tokens`, `idle_ms` |
| `execution_event` | `kind` (runtime incident kinds, else `other`), `source` (`incident`) | `count` |
| `capability` | `capability`, `outcome` (`refused`) | `count` |
| `post_edit` | `stage` (`push`,`observation`,`followup`,`inspect`), `outcome` (closed, else `other`) | `delay_ms`, `diagnostics` |
| `llm_request` | `provider`-level only; `semantics` (`inclusive`,`exclusive`), `retention` (`5m`,`1h`,`unknown`), `source` (`claude_otlp`,`deepseek_gateway`) | `input`, `uncached_input`, `cache_read`, `cache_write`, `cache_write_5m`, `cache_write_1h`, `output`, `reasoning`, `duration_ms`, `request_bytes` |
| `cost` | `grain` (`turn`,`request`), `price_status` (`priced`,`unknown_model`,`unknown_provider`) | `usd_micros` |
| `account_window` | `window` (plugin window names normalized: `five_hour`,`seven_day`,`daily`,`monthly`,`other`) | `used_ppm`, `expired_unused_ppm` (on reset) |
| `prompt_footprint` | `component` (`matrix_mcp_tools`,`matrix_mcp_instructions`,`session_preamble`,`renewal_preamble`,`memory_relay_recall`) | `bytes` |
| `release_marker` | `component` (`controller`,`machine`,`web`,`skill`,`experiment`), `change` (`version`,`digest`,`transition`) | `count` |
| `lane_health` | `lane` (`capture`, `projector`), `family` (for `projector`) | `emitted`, `dropped`, `lag_ms` |

Envelope rules: `session_origin` = `system` for system sessions;
`managed_child` for managed-call children, delegated executors, subagent,
swarm and workflow children; `automation` for automation-run sessions;
`eval_trial` reserved (unused in E0a); else `interactive`. `agent_no` from
`session_agent_segments` (event seq → agent) or the active agent at capture
time. `execution_mode` from the session execution binding (`native`,
`remote`, `split`). `workspace_key` = HMAC of workspace id (16 hex).
`release_set_digest` = interned canonical JSON of
`{controller: CARGO_PKG_VERSION, machine: <session machine component versions>,
provider_version, provider_generation_digest}`. `config_digest` = interned
canonical JSON of `{mcp_profile, mcp_surface, skills_catalog_digest,
capability_policy_digest}` where available, else omitted keys.

### Capture lane (Controller, `components/server-runtime/src/server/evals/capture.rs`)

- `static CAPTURE: OnceLock<Sender>`; tokio `mpsc` capacity 8192;
  `emit(fact)` never awaits: `try_send`, on full increments `DROPPED:
  AtomicU64`; collector batches up to 256 facts or 1 s, writes via
  `insert_facts`, retries a failed batch twice with 1 s backoff then drops
  and counts; every 60 s emits a `lane_health` fact (`lane=capture`,
  `emitted`, `dropped`) and a registered signal `cowboy.evals.capture_loss`
  when `dropped` grew.
- Experiment MCP facts move off the response path: the three call sites
  enqueue `ExperimentMcpCallFact` into the same collector (separate variant
  writing `insert_experiment_mcp_call_facts_batch`), and
  `mark_session_assignment_exposed` is moved into a `tokio::spawn` with up
  to 3 retries. In mode `off` only these experiment writes happen.
- In `monitor`/`full`, the same sites also emit `mcp_call` facts for every
  session (assigned or not), and `record_cowboy_read_telemetry` emits
  `skill_load` facts; add `skills.load` (and `skills.config`,
  `skills.prompt` if present in `skills_reads.rs`) to `normalize_inner_op`.
- Typed `emit` hooks at: `sol_delegation/gate/slots.rs:130`,
  `sol_delegation/gate.rs:62`, `gate/refusals.rs:153`,
  `peer_notices.rs:1335`, `managed_calls/selection.rs:300,443,500`,
  `coordinator/astra_gate.rs:107,121`, `coordinator/fable_gate.rs:92`,
  `managed_calls/runner/outcome.rs:180,218`, `coordinator/preflight.rs:34`,
  `capability_exposure.rs:241`, `session_context/rollover.rs:155,205,339,550,1015,1073`,
  `agent_api/event_reads.rs:145,167`, `code_reads/codex_push.rs:395,414,466,476`,
  `code_reads/effectiveness.rs:155,167`, `code_reads/post_edit_inspect.rs:74,601`.
  Existing `tracing` emission is unchanged.
- `prompt_footprint`: emit at session launch for Matrix MCP catalog bytes
  (`src/agent_mcp/discovery.rs:88-99` computed sizes, per `actions` variant)
  and `INSTRUCTIONS` bytes; at `hub.record_generated_preambles`
  (`hub_dispatch_origin.rs:286`) for session/renewal preamble bytes; in
  `memory_relay::handle` for recall response body bytes (all paths, not only
  MCP).

### Projector lane (`components/server-runtime/src/server/evals/projectors.rs` + `projectors/`)

Runtime copied from `run_turn_cache_backfill`: per family, load cursor,
read a keyset batch (≤1000 source rows), map to facts, `advance_projector`
in one transaction, yield 50 ms, exponential backoff 2 s→60 s on error with
`last_error` recorded, 10 s idle sleep when caught up; one task per family;
stop on shutdown. Families and sources:

| Family | Source and cursor |
| --- | --- |
| `turn`, `tool_call`, `user_turn` | `events` keyset `(session_id, seq)` over sessions ordered by id; `turn` joins `turn_cache_facts` by `(session_id, turn_end_seq)`; `tool_call` pairs `tool_call` with its last `tool_call_update` by `toolCallId` within the turn; `user_turn` aggregates `user_message_chunk` runs. Notice echoes (`cmid` prefixes `call-notice:`, `subagent-notice:` …) are not user turns |
| `llm_request` (Claude) | `session_cache_events` where `kind='request_observed'`, cursor `(at_ms, session_id, event_id, kind)` |
| `llm_request` (DeepSeek) | `provider_usage_events`, cursor per `(machine_id, producer_id)` → `sequence` |
| `cost` | derived inside the `turn` and `llm_request` projectors from `models/prices.toml` |
| `delegation` (terminal), `review_finding` | `managed_agent_calls` in terminal states, cursor `(updated/finished_at_ms, call_id, revision)`; findings parsed from the structured review result |
| `cache_event` (durable kinds) | `session_cache_events` other kinds, same cursor as above |
| `execution_event` | `runtime_incidents`, cursor `(updated_at, id)` |
| `release_marker` | 5-minute poll diffing a stored last-known set (in its cursor JSON): Controller version, `machines.inventory` component versions, built-in skill digests, web root target (`AppState.web_roots`), experiment transitions from `experiment_audit_log` |

`clear_conversation` (`store.rs:5950`) gets a pre-delete hook that runs the
`turn`/`tool_call`/`user_turn` mapping for the session's unprojected events
before deletion (same approach as the existing `turn_cache_facts` pre-delete
projection). Late `turn_cache_facts` rows are joined with a 10-minute lag on
the `turn` cursor.

`models/prices.toml`: `[[price]] provider, model (exact or glob), input,
cache_read, cache_write_5m, cache_write_1h, output, reasoning` in USD per
million tokens, `effective_from` date. Seed with current Claude Opus/Sonnet,
GPT-6.2 Sol/Luna/Astra and DeepSeek list prices from the respective public
pricing pages as of the change date; unknown → `price_status=unknown_model`.

### Maintenance (`components/server-runtime/src/server/evals/maintenance.rs`)

- Rollups every 5 minutes for closed hours and days (idempotent upserts);
  rollup dims per family = envelope `provider, model, account_id,
  machine_id, execution_mode, session_origin` + the family's dims;
  histogram measures: all `*_ms`, `bytes`, `response_bytes`.
- Retention inside `run_purge_sweeper`: raw facts older than
  `raw_retention_days`, hourly rollups older than `hourly_retention_days`.
- `account_window`: `UsageService::collect_and_store` (`src/usage.rs:631`,
  after `reconcile_provider_attempt` ~L686) spawns an append to
  `usage_account_window_snapshots` (never awaited under the snapshot lock); a
  projector maps rows to `account_window` facts and, when `resets_at_ms`
  passes, emits `expired_unused_ppm` from the last snapshot before reset.

### `evals.health` (read action)

Registered with the diagnostics read actions
(`components/server-runtime/src/agent_api/control.rs`,
`components/server-agent-api/src/server/agent_api/control.rs`) and
`GET /api/evals/health`: mode, per-lane emitted/dropped (since start and
last 24 h), per-family projector cursor age, `rows_projected`,
`last_error` code, fact counts per family over the last 24 h, ledger backend
and size. Available in every mode. Follows the Analytical MCP Query
Contract envelope (`resolved_query`) with no window parameter.

## Tasks (delegation plan)

Executors work in their own worktrees from the stated base, run the
verification, commit, and report. They do not deploy or prepare releases.
All new tests use the shared-contract pattern (`*_contract(store)` with a
`sqlite_*` test and an ignored `postgres_*` twin, `req-6d2w4e`).

```text
id: t1
goal: Ledger storage, mode config and store API exist in both backends and pass copy, migration and contract tests.
owns: migrations/0127_eval_ledger.sql, migrations/sqlite/0102_usage_account_windows.sql,
  migrations/evals_sqlite/**, components/store/src/store/eval_facts/**,
  components/store/src/store.rs (EvalLedger handle wiring only),
  components/store/src/store/copy.rs, components/store/src/store/session_metadata.rs,
  src/migration_policy.rs, src/config/schema.rs, src/config/tests.rs,
  src/config/experiments_spec.rs, config/*.example.toml,
  components/server-runtime/src/server/evals/mod.rs (module skeleton: capture.rs,
  projectors.rs, maintenance.rs, health.rs as empty start fns spawned from
  startup_restore.rs), components/server-runtime/src/server/startup_restore.rs (spawn line only)
depends_on: []
context: this spec "Mode", "Storage", "Families"; umbrella L0; copy.rs; plugin_storage.rs; core_security.rs
decided: everything in "Mode", "Storage", "Families and closed vocabularies"; the PG migration also creates usage_account_window_snapshots (one PG file 0127 for both); SQLite main gets 0102 for usage_account_window_snapshots only
verify: nix develop -c just check (exit 0)
tests: components/store/src/store/eval_facts/tests.rs::every_family_rejects_unknown_dimension_values;
  eval ledger insert/idempotency/cursor-advance/prune contract tests; copy contract updated; retained ids include ledger sessions
stop_only_if: the copy contract cannot be satisfied without changing TABLES semantics for existing tables
executor: codex/sol-6-2-max — two backends, migration immutability rules and the copy contract are subtle
```

```text
id: t2
goal: Non-blocking Controller capture lane with loss accounting; experiment MCP facts leave the response path; mcp_call, skill_load, delegation, cache_event (Controller kinds), capability, post_edit and prompt_footprint facts are emitted.
owns: components/server-runtime/src/server/evals/capture.rs (+ capture/),
  components/server-agent-api/src/server/agent_api/{actions.rs,experiments_runtime.rs,memory_relay.rs,skills_reads.rs},
  components/server-agent-api/src/server/agent_api.rs (call site only),
  components/store/src/store/experiments/telemetry_types.rs (normalize_inner_op),
  every emitter file listed under "Capture lane", src/agent_mcp/discovery.rs (size export only),
  hub_dispatch_origin.rs (footprint emit only),
  observability/signal-codes.toml + generated files (cowboy.evals.capture_loss)
depends_on: [t1]
context: this spec "Capture lane", "Families"; src/logs/capture.rs:80-133,614; cache_events/collector.rs
decided: as in "Capture lane"; facts carry the envelope fields available at the site; missing fields stay NULL
verify: nix develop -c just check (exit 0)
tests: capture.rs::mcp_call_facts_persist_for_unassigned_sessions_without_blocking;
  capture.rs::full_capture_channel_drops_and_counts_without_blocking;
  capture.rs::mode_off_captures_only_experiment_required_facts;
  existing experiment telemetry tests updated for async writes (await collector flush in tests)
stop_only_if: an emitter site lacks any session or call id and cannot obtain one without changing its caller's signature in a file owned by another task
executor: codex/sol-6-2-max — response-path concurrency and many call sites
```

```text
id: t3
goal: Projector runtime and durable-source projectors for turn, tool_call, user_turn, llm_request (Claude, DeepSeek), cost, delegation, review_finding, cache_event, execution_event, release_marker.
owns: components/server-runtime/src/server/evals/projectors.rs, components/server-runtime/src/server/evals/projectors/**,
  components/store/src/store/eval_sources/** (new keyset read queries),
  components/store/src/store.rs (clear_conversation pre-delete hook only),
  models/prices.toml (+ loader in projectors/)
depends_on: [t1]
context: this spec "Projector lane", "Families"; run_turn_cache_backfill and turn_cache_facts/queries.rs:893-1058; agent_model.rs:57-101; turn_usage.rs
decided: as in "Projector lane"; prices seeded from public list prices, documented with source URL and date in the TOML header
verify: nix develop -c just check (exit 0)
tests: projectors.rs::projector_resumes_from_watermark_without_duplicates;
  per-family mapping tests from fixture events (tool_call pairing, notice echoes excluded, after_cancel, repeat_of_prior);
  clear_conversation keeps facts; price lookup glob/unknown
stop_only_if: a structured review result lacks findings in a parseable form for any current review purpose
executor: codex/sol-6-2-max — largest task, many source schemas and keyset cursors
```

```text
id: t4
goal: Rollups, retention, account_window history and projector, and the evals.health read action.
owns: components/server-runtime/src/server/evals/maintenance.rs, components/server-runtime/src/server/evals/health.rs,
  components/server-runtime/src/server.rs (run_purge_sweeper retention call only),
  src/usage.rs (append hook only), components/server-runtime/src/agent_api/control.rs,
  components/server-agent-api/src/server/agent_api/control.rs (evals.health registration),
  HTTP route for GET /api/evals/health, docs/evals.md (operator doc: modes, health, retention)
depends_on: [t1]
context: this spec "Maintenance", "evals.health"; run_guardrail_watcher (experiments_api.rs:1220); run_purge_sweeper; analytical query contract
decided: as in "Maintenance" and "evals.health"
verify: nix develop -c just check (exit 0); just docs-index-check
tests: rollups idempotent across reruns; retention prunes only past cutoff; account window reset emits expired_unused_ppm; evals.health shape test
stop_only_if: usage plugin window payloads have no reset time for a Provider (then emit used_ppm only and report)
executor: codex/sol-6-2-high — moderate, mostly patterned code
```

Waves: **W1** t1 → planner integrates into `main` → **W2** t2, t3, t4 in
parallel, each based on the integrated t1 commit → planner merges in order
t2, t3, t4, runs `nix develop -c just check` once, then deploys a Controller
release (`.#cowboy-controller-release`) with `mode = "monitor"` on Hawk when
no delegated executors or managed reviews are active.

## Migration / Compatibility

- Additive migrations; predecessor binaries ignore the new tables
  (`req-6d2w4b`). `evals.sqlite` is unknown to predecessors and harmless.
- Default `off` keeps behaviour identical except that experiment MCP fact
  writes become asynchronous (bounded, counted).
- Rollback to the predecessor release leaves ledger tables in place; a
  later roll-forward resumes from cursors.

## Delta

### ADDED req-e0amde: Evals mode gates every Evals lane and defaults to off

`[evals] mode` (`off`, `monitor`, `full`; default `off`; operator-host-only;
restart to apply) controls Evals capture, projection, rollups and release
markers. In `off`, no ledger rows are written and only experiment MCP facts
for assigned sessions are captured; `evals.health` is available in every
mode and reports the mode, lane loss and projector progress.

- Verified-by: test:components/server-runtime/src/server/evals/capture.rs::mode_off_captures_only_experiment_required_facts
- Verified-by: test:src/config/tests.rs::checked_in_examples_match_the_schema

### ADDED req-e0asqt: The SQLite evals ledger is a separate database included in store copy

On SQLite, Evals ledger tables live in a separate `evals.sqlite` with its
own migration ledger and connection pool; on PostgreSQL they live in the
operational database. Store copy transfers ledger tables into
`evals.sqlite`, and retained session ids include sessions referenced only by
ledger facts.

- Verified-by: test:components/store/src/store/copy.rs::copy_contract_covers_the_complete_migrated_schema
- Verified-by: test:components/store/src/store/eval_facts/tests.rs::every_family_rejects_unknown_dimension_values

## Verification

- Verified-by: manual:After Controller deploy with mode monitor on Hawk, evals.health shows all E0a lanes with dropped = 0 and projector lag under 5 minutes after backfill; recorded in the close commit.
