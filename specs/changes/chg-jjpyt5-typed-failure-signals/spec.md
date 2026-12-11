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
8. **Fields are dropped before storage.** `src/logs/capture.rs` `field_name()`
   is a hardcoded allow-list; unlisted tracing fields never reach the local
   store. `error_kind` on `cowboy.logs.write_failed` reaches journald only.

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
2. **Record** a registered signal code with the actual cause (`error.type`,
   and for I/O the OS error kind), phase, attempt and duration where
   applicable, through the typed emitter.
3. **Discard through the typed helper**: Rust
   `signals::discard(result, DiscardReason::X)` (consumes the value, satisfies
   `#[must_use]`, compiler-checked closed enum) or TS
   `discardSignal(reason, error)`. The closed reasons are `channel_closed`,
   `best_effort_cleanup`, `cancelled`, `shutdown`, `already_reported`,
   `infallible` (e.g. `fmt::Write` into `String`), `idempotent_init` (e.g.
   `OnceLock::set`) and `expected_absence` (e.g. `NotFound` on a probe or
   cleanup, an optional header, WebKit private-mode storage denial). Free-text
   comments do not count.

Updating UI state, showing a notification or incrementing a counter does not
end a failure branch; a user-visible failure is also recorded. The rule
applies to fallible values (`Result`, rejected promises, thrown errors);
`Option` absence and values that cannot fail are outside it.

### Signal code registry

- One source file, `observability/signal-codes.toml`, declares every code.
  Codes are lowercase dotted with two or more segments
  (`<domain>.<segment>[.<segment>...]`), stable, and never reused for a
  different condition. Legacy single-segment OTLP names
  (`client_reload_planned`, `runtime_incident`) are declared as
  `legacy_name` aliases of registered codes.
- Each entry has `level` (default), `fields` (typed schema; may only grow),
  `fingerprint` (declared low-cardinality discriminator fields), `owner`
  (module path or skill; `unassigned` is allowed only for imported legacy
  codes and is reported until assigned), `disposition` (`fix` = should not
  happen; `budget` = expected up to a declared rate; `info` = state
  transition, never triaged; `wontfix` with `wontfix_reason`), optional
  `budget`, optional `locked_by` (regression test identities) and a one-line
  description. `retired = true` with `retired_reason` keeps a code reserved
  against reuse, recognised at ingestion, and exempt from the
  declared-but-unused check.
- A generator writes a standalone leaf crate `components/signal-codes`
  (no dependency on `cowboy`, `cowboy-wire` or any release-pinned crate) and a
  TypeScript `as const` module. Every Rust crate that emits signals
  (`cowboy-store`, `cowboy`, `cowboy-machine`, `cowboy-server-*`) depends on
  the leaf crate; adding a code does not change Machine host release inputs
  beyond that crate. The gate checks generated files for freshness.
- Field projection is generated: `src/logs/capture.rs` maps registry fields
  to stored attributes from the generated table instead of a hand-maintained
  allow-list, so a declared field cannot be silently dropped before storage.
  `src/ui_logs.rs` (code validation, domain set, anomaly query domains),
  `src/otlp.rs` and `web/src/uiTelemetry.ts` take their domain and code sets
  from the registry.
- `event.name` carries the code; `error.type` carries the cause class.
  IDs, paths and messages are fields, never part of the code or fingerprint.
  Fields are allow-listed by the schema and sanitized at the emitter; never
  agent content, prompts, document text, credentials or raw remote error
  bodies.
- Ingestion validates codes against the registry. An unknown code is
  retained as `signals.unknown_code` with the bounded field `submitted_code`,
  not rewritten to a generic name and not dropped.
- Release order: a new client code ships in a Controller release before the
  Web release that emits it (independent release boundaries,
  `adr-4p2k7j`). A Web release ahead of its Controller produces
  `signals.unknown_code` records that still carry `submitted_code`.

### Enforcement

Two layers, because a single working tree cannot see what was removed:

1. **Tree check** — `tools/check-failure-signals.ts`, run by `just check` and
   the Nix structure check: registry schema validity, generated-file
   freshness, emitted-but-undeclared and declared-but-unused non-retired
   codes, unregistered code literals, `locked_by` test identities that
   exist, and a per-file baseline (`tools/failure-signals-baseline.json`,
   counts may only decrease; moved files follow the structure ratchet's move
   rule) of syntactically unambiguous discard patterns only: Rust `.ok();`,
   unit or empty `Err(_) =>` arms, `map_err(|_|`, error-arm `warn!`/`error!`
   without an error value; TS empty or comment-only `catch`,
   `.catch(() => {}|undefined)`. Type-dependent patterns (`let _ =` on a
   `Result`, unawaited promises) are left to the compiler and type-aware
   linters below.
2. **Diff check** — `tools/check-failure-signals.ts --base <rev>` compares
   against the merge base and lists signal reductions: removed emit sites,
   lowered levels, changed fingerprint keys (added or removed), removed
   fields, a disposition moved toward `info`/`wontfix`, a larger budget,
   `retired` additions, new `discard(...)` calls, new `#[expect]` or lint
   exemptions, any upward baseline edit, and any edit to the check script,
   the registry schema or the closed reason set. The managed review router
   treats a non-empty list as `risk: high` for that change, and changes to
   the check script, schema, closed reasons or digest rules require owner
   approval recorded in the commit (`Signal-Approval:` trailer naming the
   approved change).

Lints:

- Clippy `let_underscore_future = "deny"` workspace-wide now.
  `let_underscore_must_use`, `unused_result_ok` and `map_err_ignore` stay
  `allow` in crates whose baseline is non-zero (`just clippy` runs with
  `-D warnings`) and flip to `deny` per crate once its baseline reaches zero.
- TS empty-catch is ratcheted per file by the tree check until zero, then
  enabled in oxlint. Floating-promise enforcement waits for type-aware
  linting (`oxlint-tsgolint`) behind the same per-file baseline; adding it is
  a step of this change, not a precondition.

### Client failure coverage

- `apiFetch` is the product HTTP path. It takes typed options `routeClass`,
  `attempt` and `expectedStatuses`; a companion `apiFetchJson` owns parsing.
  Failures record `network.http_failed` with `route_class`, `status`, `kind`
  (`timeout|offline|abort|http|parse`), `duration_ms` and `attempt`.
  Statuses the caller declares expected (for example `401` on the signed-out
  `/api/auth/me` probe, `409` CAS conflicts, `428` step-up, `404` on optional
  probes) and intentional caller aborts are `info`, never triaged.
  Telemetry ingestion endpoints are exempt; their losses are accounted by the
  spool (`signals.client_dropped`).
- WebSocket `ws_error` and `ws_connect_timeout` carry attempt, elapsed time
  and phase; online/offline transitions carry the offline duration.
- User-action failures (send, queue, steer, clear, delete, rename, setup,
  automation, admin, documents, review), optimistic-send rollback, retry
  exhaustion, attachment processing/upload, clipboard image paste and
  service-worker registration/cache failures record registered codes.
- Native shell bridges forward their failures through the same codes when
  the native layer can observe them.

### Client signal spool

- Failure and anomaly signals go through `uiTelemetry.ts`. Records are
  sanitized before they are persisted, then kept in a spool inside the
  dataset-scoped client database (`req-6d3c5a`), bounded by count, bytes and
  age (age at most the server's accepted past skew, 7 days). Permanent
  sign-out seals and clears it before persistence is released
  (`req-z9prpc`); a principal change never uploads the previous principal's
  records.
- If IndexedDB is unavailable (private mode, quota, `pagehide` abort), the
  existing bounded in-memory ring is used and the loss on unload is counted.
- Overflow evicts `debug`/`info` before `warning`/`error`, then oldest first,
  and the next upload carries `signals.client_dropped{count, cause, channel}`.
- Upload outcomes: transient (`429`, `5xx`, network, offline) stays spooled
  and retries at idle priority with bounded exponential backoff and a
  reconnect wake; `401`/`403` pauses upload until the same principal is
  authenticated again; other `4xx` drops the batch and reports
  `signals.client_dropped` (no poison-pill retry). Uploads carry an immutable
  `batch_id`; one tab drains the spool at a time (Web Locks lease) and the
  server deduplicates by `batch_id` as for Browser OTLP (`req-v10005`).
- Hot-path recording stays O(1) with no DOM reads, serialization, timers or
  network calls; spool writes and uploads run at idle, low priority and
  never contend with interaction.
- `otelTransport.ts` keeps its short-lived in-memory retry queue for
  metrics and traces (delta histograms must not be replayed hours later,
  `req-v10005`/`req-v10009`); a dropped OTLP batch is reported as
  `signals.client_dropped{channel: "otlp", cause}`.

### Triage loop

- `diagnostics.signal_digest` (Matrix MCP read, `AdminOperator`; owner-scoped
  for UI records as in `req-v10008`) aggregates Controller diagnostic logs,
  UI logs and connected Machines' remote aggregates through the bounded
  source protocol (`req-v10004`), with per-source coverage flags.
- Counts come from compact daily per-code rollups retained 45 days
  (independent of 7-day raw log retention), so the 24 h window is compared
  with a full preceding 7-day baseline.
- Each code has a durable triage state: `open`, `acknowledged`,
  `fixed_pending_confirm` (with `fixed_at_build` and `deployed_at`) and
  `closed`. The digest lists new codes, unknown codes, `open` `fix` codes,
  over-budget `budget` codes, codes owned by `unassigned`, and reopened codes;
  acknowledged codes are not repeated until their rate changes.
- The digest runs as a durable Automation (`specs/domains/execution/automations.md`),
  so restarts neither skip nor duplicate a day (`req-4p2k7h`), and delivers
  one Matrix notice to the owner's configured triage session; when no
  session is configured it is retained as an unread digest. Digest settings
  live in the Service configuration (`req-4p2k7d`).
- A fix for a triaged code includes a regression test that fails with the
  fix reverted and passes with it; the fix commit adds it to `locked_by` and
  moves the code to `fixed_pending_confirm`. The fail-before/pass-after
  evidence is part of the review record, not of `just check`.
- Confirmation: `closed` only after 7 days from `deployed_at` with the code
  absent or within budget **and** complete coverage from its sources with
  traffic on the affected path; degraded, evicted or zero-traffic windows
  stay `fixed_pending_confirm` (unknown is not a pass, `req-v10010`).
  Records from builds older than `fixed_at_build` do not reopen it; a
  recurrence on a newer build reopens it.
- Lessons per defect class are proposed as small deltas to the owning skill
  or `AGENTS.md` and need owner approval when they change this rule.

### Boundaries

- Local-first: no new outbound destination; existing retention, privacy,
  owner scoping and bounded reads (`req-v10001`..`req-v10010`) still apply.
- Process-level loss accounting (`req-v10003`) is unchanged; this adds cause
  and code discipline on top of it.
- Columbus-wide convention text is a follow-up outside this change: after
  Matrix proves the rule, mirror it into Columbus `conventions/` through a
  Columbus change.

## Migration / Compatibility

1. **Stop current loss.** `observability.rs` write and maintenance failures
   carry their cause; `capture.rs` stores it (already in flight as a bug fix).
2. **Registry, leaf crate and generator.** Import existing Rust
   `event_name` codes, web anomaly codes and legacy OTLP names verbatim (no
   renames; `owner = "unassigned"` where unknown); generated identifiers
   reproduce identical strings. `capture.rs`, `ui_logs.rs`, `otlp.rs` and
   `uiTelemetry.ts` switch to generated tables; ingestion starts retaining
   unknown codes as `signals.unknown_code`.
3. **Tree check and baseline** committed at the current counts; new code is
   held to zero new discards from that commit. Typed discard helpers land in
   the same step.
4. **Diff check and review routing** for signal reductions.
5. **Client spool and transport outcomes** (Controller `batch_id` dedup for
   UI logs ships before the Web spool).
6. **Client coverage** (`apiFetch`/`apiFetchJson`, user actions,
   attachments, clipboard, service worker).
7. **High-risk discards first**: durable writes, account state records and
   cleanup paths listed in Context; then burn down by file and flip Clippy
   lints per crate at zero.
8. **Rollups, triage state and digest Automation**; `locked_by` becomes
   mandatory for codes triaged after this step.

Old clients sending unknown or string-built codes keep working: the server
retains them as `signals.unknown_code`. Rolling back any step leaves records
readable because code strings are unchanged.

## Delta

### ADDED req-fs1rpk: Every failure branch ends in propagation, a registered signal or a typed discard

Production failure branches on fallible values propagate, record a
registered code with the actual cause, or call the typed discard helper with
a closed reason (`channel_closed`, `best_effort_cleanup`, `cancelled`,
`shutdown`, `already_reported`, `infallible`, `idempotent_init`,
`expected_absence`). UI state, notifications and counter increments alone do
not end a failure branch. Per-file counts of unambiguous discard patterns may
only decrease.

- Verified-by: manual:planned check failure-signals-check (tools/check-failure-signals.ts in just check); becomes a check anchor before close

### ADDED req-fs2rgm: One registry declares every signal code

`observability/signal-codes.toml` declares each code (two or more lowercase
dotted segments, legacy aliases allowed) with level, typed fields that may
only grow, fingerprint keys, owner, disposition (`fix`, `budget`, `info`,
`wontfix`), optional budget, `locked_by` and retirement. Codes are never
reused. Generated Rust (leaf crate `components/signal-codes`) and TypeScript
identifiers are the only emit path; generated files are fresh; field
projection into storage is generated; emitted-but-undeclared and
declared-but-unused non-retired codes fail the gate.

- Verified-by: manual:planned check failure-signals-check; becomes a check anchor before close
- Verified-by: manual:planned test src/logs/tests.rs::declared_signal_fields_are_stored; becomes a test anchor before close

### ADDED req-fs3cas: Recorded failures carry their cause without content

A recorded failure carries `error.type` and, where applicable, the OS error
kind, phase, attempt and duration, through allow-listed sanitized fields;
never agent content, prompts, document text, credentials or raw remote
bodies. Fingerprints are the code plus declared low-cardinality fields.

- Verified-by: manual:planned test src/observability.rs::frontend_performance_write_failure_records_cause_and_last_error_code; becomes a test anchor before close

### ADDED req-fs4cxt: Client network and action failures are recorded

Product HTTP goes through `apiFetch`/`apiFetchJson`, recording
`network.http_failed` with route class, status, kind, duration and attempt;
caller-declared expected statuses and intentional aborts are `info`;
telemetry endpoints are exempt. WebSocket errors and timeouts carry attempt,
elapsed time and phase. User-action failures, optimistic-send rollback,
retry exhaustion, attachment, clipboard and service-worker failures record
registered codes.

- Verified-by: manual:planned test web/src/api/httpClient.test.ts::records_typed_http_failures_by_kind; becomes a test anchor before close
- Verified-by: manual:planned check failure-signals-check; becomes a check anchor before close

### ADDED req-fs5spn: Client signals survive offline periods within a bound

UI failure signals are sanitized, then spooled in the dataset-scoped client
database, capped by count, bytes and age (at most 7 days), sealed and
cleared on permanent sign-out and never uploaded under another principal;
without IndexedDB a bounded memory ring is used. Overflow evicts
`debug`/`info` before `warning`/`error` and reports `signals.client_dropped`.
Transient failures retry at idle with bounded backoff, `401`/`403` pauses
until the same principal re-authenticates, other `4xx` drop with
`signals.client_dropped`. One tab drains at a time and uploads carry an
immutable `batch_id` deduplicated by the server. OTLP metrics and traces keep
their short in-memory retry and report drops. Hot-path recording does no DOM
reads, serialization, timers or network calls.

- Verified-by: manual:planned test web/src/uiTelemetry.test.ts::offline_signals_are_spooled_and_flushed_after_reconnect; becomes a test anchor before close
- Verified-by: manual:planned test web/src/uiTelemetry.test.ts::sign_out_clears_spool_and_principal_change_never_uploads_previous_records; becomes a test anchor before close
- Verified-by: manual:planned test web/src/uiTelemetry.test.ts::overflow_evicts_low_levels_first_and_reports_client_dropped; becomes a test anchor before close

### ADDED req-fs6dgt: A durable daily digest routes signals to owners

`diagnostics.signal_digest` aggregates Controller, UI and Machine sources
with per-source coverage, from 45-day daily per-code rollups, and lists new,
unknown, open `fix`, over-budget, unassigned and reopened codes;
acknowledged codes repeat only on a rate change. A durable Automation runs
it once per day across restarts and sends one Matrix notice to the
configured triage session or retains it unread.

- Verified-by: manual:planned test components/server-runtime/src/server/observability_api.rs::signal_digest_reports_new_unknown_over_budget_and_unassigned_codes; becomes a test anchor before close

### ADDED req-fs7kck: Triaged fixes are locked and confirmed by recurrence

A fix for a triaged code adds a regression test that fails with the fix
reverted and passes with it, listed in `locked_by`, with the evidence in the
review record; the code moves to `fixed_pending_confirm` with
`fixed_at_build` and `deployed_at`. It closes only after 7 days with the code
absent or within budget and complete coverage with traffic on the path;
degraded or zero-traffic windows keep it pending; records from older builds
do not reopen it; recurrence on a newer build does.

- Verified-by: manual:planned test components/server-runtime/src/server/observability_api.rs::signal_triage_confirms_only_with_complete_coverage; becomes a test anchor before close

### ADDED req-fs8gmv: Signal reduction is reviewed, not assumed

A diff check against the merge base lists removed emit sites, lowered
levels, changed fingerprint keys, removed fields, dispositions moved toward
`info`/`wontfix`, larger budgets, new retirements, new typed discards or
lint exemptions, upward baseline edits and edits to the check script, schema
or closed reasons; a non-empty list routes the change to `risk: high`
review. Changes to the check script, schema, closed reasons or digest rules
require owner approval recorded in the commit.

- Verified-by: manual:planned check failure-signals-diff; becomes a check anchor before close

### MODIFIED req-v10008 @ sha256:950605e97d70: UI anomaly evidence and scoped reads

High-detail UI diagnostics are separate bounded records; backpressure must
not induce interaction-time retries, and loss is spooled within a bound or
reported (`req-fs5spn`), never silent. Ingestion validates codes against the
signal registry, retains unknown codes as `signals.unknown_code` with
`submitted_code`, and deduplicates uploads by `batch_id`. Normalize and
sanitize records. Analytical overview/anomaly reads return no-store
responses, with Product scope limited to the authenticated owner (all only
for auth-off or authorized admin reads). Anomaly cursors survive rotation;
incomplete scans must not issue a continuation cursor.

Source: `src/ui_logs.rs`,
`components/server-runtime/src/server/observability_api.rs`.

- Verified-by: `test:src/ui_logs.rs::writes_clio_record_v1_and_sanitizes_fields`
- Verified-by: `test:src/ui_logs.rs::ui_anomalies_require_exact_owner_and_report_degraded_retention`
- Verified-by: `test:src/ui_logs.rs::analytical_ui_anomalies_content_keyset_survives_rotation_and_byte_trimming`
- Verified-by: `test:src/ui_logs.rs::analytical_ui_anomalies_fixed_validation_and_no_cursor_on_incomplete_scan`
- Verified-by: manual:planned test src/ui_logs.rs::unknown_codes_are_retained_with_submitted_code_and_batches_dedupe; becomes a test anchor before close

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:after deploy, `diagnostics.signal_digest` and the frontend-performance overview show complete coverage, and no `signals.client_dropped` without a cause, over 7 days
