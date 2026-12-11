# Typed failure signals: no swallowed errors, a code registry and a triage-to-regression loop

## Context

Owner direction (2026-12-11): an error is where a check ends. Every condition
that may be a bug, or that may guide an improvement, must end in a typed,
registered signal (or an explicit failing check), so AI agents can triage it,
fix it, lock it with a regression test and improve the rules themselves. This
explicitly includes client network problems and send failures.

Observed state (read-only audit of `origin/main` at `80e30835a`, Hawk
production 2026-12-07..11):

1. **Silent loss went undetected for days.** `src/observability.rs`
   `run_writer` reduced frontend-performance write and maintenance failures to
   a counter and `cowboy.logs.write_failed reason="local_storage"`, discarding
   the error value. The frontend-performance store retained 0 bytes for four
   daily reports while the pilot was on (scope `all`); 112 write failures were
   logged without a cause.
2. **Rust codes are ad hoc.** 735 production `warn!`/`error!` sites; 93 carry
   `event_name` (91 distinct codes); no enum or registry; 264 loose
   `"cowboy.*"` literals; only the browser lifecycle table is documented
   (`docs/local-observability.md`). 234 warn/error sites carry no error value.
3. **Discards are pervasive.** Production Rust: 1192 `let _ =` (including
   `background_commands` manifest writes/GC/purge, native login/logout account
   state records, `logout::persist`), 354 `Err(_) =>`, 40 `.ok();`.
   Production TS/TSX: 213 of 307 `try/catch` and 148 of 242 `.catch(` record
   nothing; 84 `.catch(() => {}/undefined)`.
4. **Lints do not cover it.** Clippy restriction lints
   (`let_underscore_must_use`, `unused_result_ok`, `map_err_ignore`) are off;
   `biome.json` has the linter disabled; oxlint runs defaults, so a
   comment-only `catch` passes.
5. **Client failure coverage is partial.** WebSocket lifecycle, bootstrap and
   delivery have codes, but `ws_error`/`ws_connect_timeout` carry empty fields;
   `apiFetch` and ~30 fetch call sites (admin, auth, documents, automations,
   setup) emit nothing; user-action failures (clear conversation, delete
   session, machine setup, draft editor, review commit) only notify the UI;
   attachment resize/paste and service-worker/cache failures are silent;
   optimistic-send rollback leaves no record.
6. **The telemetry channel drops its own evidence.** `web/src/uiTelemetry.ts`
   dequeues a batch, then resolves without sending while offline (so anomalies
   raised offline, e.g. `ws_close_abnormal`, are lost), treats 4xx/5xx as
   success and swallows send errors; its header states "upload errors drop
   silently". `otelTransport.ts` drops after 5 retries / 5 minutes with only a
   counter. Web codes are string-built (`` `network.${event}` ``) and the server
   (`src/ui_logs.rs`) checks only the prefix.
7. **No push consumer.** Signals are read only when an agent happens to run a
   skill; there is no detection of new codes, rate increases or unowned codes,
   and no binding from a code to the regression test that locked its fix. In
   the last 60 days ~58 fix commits cite telemetry/log evidence versus ~107
   citing user or device reports.

External practice (survey, December 2026): OpenTelemetry records exceptions as
log records with a stable `event.name` and open-enum `error.type`; Google
AIP-193 identifies errors by a stable `(reason, domain)` whose metadata may
only grow; Stripe/Honeycomb wide events emit one outcome record per unit of
work; Sentry fingerprints group by explicit stable keys; Google BugFixAgent
requires a regression test that fails with the fix reverted and passes with
it, plus human-approved lessons; ACE curates playbook deltas instead of
rewrites. Self-improving agent research (Darwin Gödel Machine) observed agents
forging logs and removing detection markers to look clean, so the evaluator
must sit outside the agent's write scope.

## Options & Trade-offs

1. **Convention text only.** Cheap, but nothing enforces it and existing
   discards stay. Rejected.
2. **Deny all discard patterns at once.** Thousands of existing sites would
   have to change in one step, with high risk of mechanical, wrong handling.
   Rejected.
3. **Registry + per-file ratchet + client coverage + pull/push triage loop
   (chosen).** Every new code is declared; existing discards are counted per
   file and may only decrease; new failure paths must be handled; signals
   reach an owner automatically; fixes are bound to their codes. Costs: one
   registry format and generator, one check script, client transport work, a
   digest read and a timer.
4. **External SaaS error tracker (Sentry-style).** Adds an outbound data path
   and account; conflicts with local-first observability
   (`req-v10001`). Rejected; the same ideas are implemented locally.

## Decision & Invariants

### Failure-branch rule

Every failure branch in production code ends in exactly one of:

1. **Propagate** to a caller that handles it under this rule.
2. **Record** a registered signal code, with the actual cause
   (`error.type`/kind, and for I/O the OS error), phase, attempt and duration
   where applicable, through the typed emitter.
3. **Discard with a closed reason**: an annotation
   `discard(<reason>)` whose reason is one of `channel_closed`,
   `best_effort_cleanup`, `cancelled`, `already_reported`,
   `shutdown`. Anything else must propagate or record.

Updating UI state or showing a notification does not end a failure branch; a
user-visible failure is also recorded. A counter increment alone does not end
it either.

### Signal code registry

- One source file, `observability/signal-codes.toml`, declares every code:
  `code` (`<domain>.<reason>`, lowercase dotted; stable; never reused for a
  different condition), `level` (default), `fields` (typed schema; may only
  grow), `owner` (module path or skill), `disposition`
  (`fix` = should not happen, triage when seen; `budget` = expected at a
  declared rate, triage when over budget; `info` = state transition, not
  triaged), optional `budget`, optional `locked_by` (regression test
  identities), and a one-line description.
- A generator emits a Rust enum with typed constructors and a TypeScript
  `as const` union; emit sites use the generated identifiers, never string
  literals. The generated files are checked for freshness by the gate.
- `event.name` carries the code; `error.type` carries the cause class.
  Fingerprints are the code plus declared low-cardinality discriminators;
  IDs, paths and messages are fields, never part of the code or fingerprint.
- Fields are allow-listed by the schema and sanitized at the emitter; never
  agent content, prompts, document text, credentials or raw remote error
  bodies.
- Ingestion (`src/ui_logs.rs`, Browser OTLP) validates codes against the
  registry; an unknown code is retained as `signals.unknown_code` with the
  submitted code as a bounded field, not silently admitted or dropped.

### Enforcement

- `tools/check-failure-signals.ts` (in `just check` beside the structure
  ratchet) counts, per production file, discard patterns (Rust `let _ =` on
  fallible calls, `.ok();`, `Err(_) =>` arms without record or propagation,
  `map_err(|_|`, warn/error without an error value in an error arm; TS empty or
  comment-only `catch`, `.catch(() => {}|undefined)`, `catch` that only sets UI
  state, unregistered code literals) and compares with
  `tools/failure-signals-baseline.json`. Counts may only decrease; a moved
  file follows the structure ratchet's move rule. `discard(<reason>)`
  annotations with a closed reason are excluded and counted separately.
- Clippy: `let_underscore_future` deny; `let_underscore_must_use`,
  `unused_result_ok`, `map_err_ignore` warn with exemptions through
  `#[expect(..., reason = "...")]`, tightened to deny per crate once its
  baseline reaches zero.
- TS: enable `no-empty` (comments do not count) and floating-promise checks
  for production web code, with the same baseline behaviour.

### Client failure coverage

- `apiFetch` becomes the only product HTTP path and records
  `network.http_failed` with `route_class`, `status`, `kind`
  (`timeout|offline|abort|http|parse`), `duration_ms`, `attempt`. An
  intentional caller abort is recorded as `info`, not triaged.
- WebSocket `ws_error` and `ws_connect_timeout` carry attempt, elapsed time
  and phase; online/offline transitions carry the offline duration.
- User-action failures (send, queue, steer, clear, delete, rename, setup,
  automation, admin, documents, review), optimistic-send rollback, retry
  exhaustion, attachment processing/upload, clipboard image paste and
  service-worker registration/cache failures record registered codes.
- **No silent telemetry loss.** UI signals raised while offline or during a
  failed upload are kept in a bounded IndexedDB spool (count and byte capped)
  and flushed after reconnect at idle priority; 4xx/5xx are failures. When the
  spool overflows, records are dropped oldest first and the next flush carries
  `signals.client_dropped{count, cause}`. Hot-path recording stays O(1) with
  no DOM reads, serialization, timers or network calls; upload stays at idle,
  low priority and never contends with interaction.
- Native shell bridges forward their failures through the same codes when the
  native layer can observe them.

### Triage loop

- `diagnostics.signal_digest` (Matrix MCP read) compares each code's 24 h
  count with its 7-day baseline and budget and lists: new codes, unknown
  codes, `fix` codes seen, `budget` codes over budget, and codes without an
  owner. A daily timer stores the digest and posts one Matrix notice to the
  owner session or skill when the list is non-empty.
- A fix for a triaged code must include a regression test that fails with
  the fix reverted and passes with it, and must add that test to the code's
  `locked_by`. A triaged code is closed only by such a commit or by an
  explicit `wontfix` entry with a reason in the registry.
- A fix is confirmed by recurrence: the digest after deploy shows the code
  absent or within budget for the next 7 days; recurrence reopens it.
- Lessons per defect class are proposed as small deltas to the owning skill or
  `AGENTS.md`; changes to this rule, the registry schema, the check script or
  the digest require owner approval.

### Anti-gaming guardrails

- The check script and digest flag, for mandatory review with a stated
  reason: removal of an emit site, a lowered level, a widened fingerprint or
  removed field, a new `discard(...)`, `#[expect]` or lint exemption, and a
  registry code changed to `info` or given a larger budget.
- A drop in signal volume is not evidence of improvement unless the digest
  shows the cause was fixed (a `locked_by` test) or the code was retired with
  a reason.
- Agents may add codes and fix sites; they may not edit the baseline upward,
  the closed discard reasons, the digest rules or this specification without
  owner approval.

### Boundaries

- Local-first: no new outbound destination; existing retention, privacy,
  owner scoping and bounded reads (`req-v10001`..`req-v10010`) still apply.
- Process-level loss accounting (`req-v10003`) is unchanged; this adds cause
  and code discipline on top of it.
- Columbus-wide convention text is a follow-up outside this change: after
  Matrix proves the rule, mirror it into Columbus `conventions/` through a
  Columbus change.

## Migration / Compatibility

1. **Registry and generator** with existing Rust `event_name` codes and web
   anomaly codes imported verbatim (no renames); string-built web codes are
   replaced by generated identifiers producing identical strings. Server
   validation starts in record-unknown mode.
2. **Fix the telemetry self-loss first**: `observability.rs` write and
   maintenance failures carry cause and a `last_error_code` health field;
   `uiTelemetry.ts`/`otelTransport.ts` gain the offline spool and failure
   accounting.
3. **Ratchet**: commit the current per-file baseline; new code is held to
   zero new discards from that commit on.
4. **Client coverage** (`apiFetch`, user actions, attachments, service worker).
5. **High-risk discards first**: durable writes, account state records and
   cleanup paths listed in Context; then burn down by file.
6. **Digest and notices**, then `locked_by` enforcement for newly triaged
   codes. Existing codes start without `locked_by`; it becomes mandatory only
   when a code is triaged and fixed.

Old clients sending unknown or string-built codes keep working: the server
records them as `signals.unknown_code` instead of rejecting the batch.
Rollback of any step leaves records readable because codes are unchanged
strings.

## Delta

### ADDED req-fs1rpk: Every failure branch ends in propagation, a registered signal or a closed discard

Production failure branches propagate, record a registered code with the
actual cause, or carry `discard(<reason>)` with a closed reason
(`channel_closed`, `best_effort_cleanup`, `cancelled`, `already_reported`,
`shutdown`). UI state, notifications and counter increments alone do not end
a failure branch. Per-file discard counts may only decrease.

- Verified-by: manual:planned check failure-signals-check (tools/check-failure-signals.ts in just check); becomes a check anchor before close

### ADDED req-fs2rgm: One registry declares every signal code

`observability/signal-codes.toml` declares each code with level, typed
fields that may only grow, owner, disposition (`fix`, `budget`, `info`),
optional budget and `locked_by`; codes are stable and never reused. Rust and
TypeScript emit through generated identifiers; generated files are fresh;
emitted-but-undeclared, declared-but-unused and undocumented codes fail the
gate.

- Verified-by: manual:planned check failure-signals-check (tools/check-failure-signals.ts in just check); becomes a check anchor before close

### ADDED req-fs3cas: Recorded failures carry their cause without content

A recorded failure carries `error.type` and, where applicable, the OS error,
phase, attempt and duration, through allow-listed sanitized fields; never
agent content, prompts, document text, credentials or raw remote bodies.
Fingerprints are the code plus declared low-cardinality discriminators.

- Verified-by: manual:planned test src/observability.rs::frontend_performance_write_failure_records_cause_and_last_error_code; becomes a test anchor before close

### ADDED req-fs4cxt: Client network and action failures are recorded

Product HTTP goes through `apiFetch`, which records `network.http_failed`
with route class, status, kind, duration and attempt; WebSocket errors and
timeouts carry attempt, elapsed time and phase; user-action failures,
optimistic-send rollback, retry exhaustion, attachment, clipboard and
service-worker failures record registered codes.

- Verified-by: manual:planned test web/src/api/httpClient.test.ts::records_typed_http_failures_by_kind; becomes a test anchor before close
- Verified-by: manual:planned check failure-signals-check (tools/check-failure-signals.ts in just check); becomes a check anchor before close

### ADDED req-fs5spn: Client signals survive offline periods within a bound

UI signals produced while offline or during a failed upload are kept in a
count- and byte-capped IndexedDB spool and flushed at idle priority after
reconnect; 4xx/5xx are failures; overflow drops oldest first and is reported
as `signals.client_dropped` with count and cause. Hot-path recording does no
DOM reads, serialization, timers or network calls.

- Verified-by: manual:planned test web/src/uiTelemetry.test.ts::offline_signals_are_spooled_and_flushed_after_reconnect; becomes a test anchor before close
- Verified-by: manual:planned test web/src/uiTelemetry.test.ts::spool_overflow_reports_client_dropped; becomes a test anchor before close

### ADDED req-fs6dgt: A daily digest routes signals to owners

`diagnostics.signal_digest` lists new, unknown, seen-`fix`, over-budget and
unowned codes against a 7-day baseline; a daily timer stores it and sends one
Matrix notice to the owner when non-empty. Unknown codes are retained as
`signals.unknown_code`, not dropped.

- Verified-by: manual:planned test components/server-runtime/src/server/observability_api.rs::signal_digest_reports_new_unknown_over_budget_and_unowned_codes; becomes a test anchor before close

### ADDED req-fs7kck: Triaged fixes are locked and confirmed by recurrence

A fix for a triaged code adds a regression test that fails with the fix
reverted and passes with it, listed in the code's `locked_by`; a triaged code
closes only with such a test or a registry `wontfix` reason; recurrence
within 7 days after deploy reopens it.

- Verified-by: manual:planned check failure-signals-check (tools/check-failure-signals.ts in just check); becomes a check anchor before close

### ADDED req-fs8gmv: Signal reduction is reviewed, not assumed

Removing an emit site, lowering a level, widening a fingerprint, removing a
field, adding a discard or lint exemption, or relaxing a code's disposition
or budget is flagged for review with a reason. Agents cannot raise the
baseline or change the closed discard reasons, digest rules or registry
schema without owner approval.

- Verified-by: manual:planned check failure-signals-check (tools/check-failure-signals.ts in just check); becomes a check anchor before close

### MODIFIED req-v10008 @ sha256:950605e97d70: UI anomaly evidence and scoped reads

High-detail UI diagnostics are separate bounded records; backpressure must
not induce interaction-time retries, and loss is spooled within a bound or
reported (`req-fs5spn`), never silent. Ingestion validates codes against the
signal registry and retains unknown codes as `signals.unknown_code`.
Normalize and sanitize records. Analytical overview/anomaly reads return
no-store responses, with Product scope limited to the authenticated owner
(all only for auth-off or authorized admin reads). Anomaly cursors survive
rotation; incomplete scans must not issue a continuation cursor.

Source: `src/ui_logs.rs`,
`components/server-runtime/src/server/observability_api.rs`.

- Verified-by: `test:src/ui_logs.rs::writes_clio_record_v1_and_sanitizes_fields`
- Verified-by: `test:src/ui_logs.rs::ui_anomalies_require_exact_owner_and_report_degraded_retention`
- Verified-by: `test:src/ui_logs.rs::analytical_ui_anomalies_content_keyset_survives_rotation_and_byte_trimming`
- Verified-by: `test:src/ui_logs.rs::analytical_ui_anomalies_fixed_validation_and_no_cursor_on_incomplete_scan`
- Verified-by: manual:planned test src/ui_logs.rs::unknown_codes_are_retained_as_signals_unknown_code; becomes a test anchor before close

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:after deploy, `diagnostics.signal_digest` and the frontend-performance overview show non-zero coverage and no `signals.client_dropped` without a cause over 7 days
