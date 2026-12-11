---
description: Read before changing failure recording, the signal registry, discard ratchets, client failure transport or the diagnostic triage loop.
---

# Typed failure signals

### req-fs1rpk: Every failure branch ends in propagation, a registered signal or a typed discard

Production failure branches on fallible values propagate, record a
registered code with the actual cause, or call the typed discard helper with
a closed reason (`channel_closed`, `best_effort_cleanup`, `cancelled`,
`shutdown`, `already_reported`, `infallible`, `idempotent_init`,
`expected_absence`). UI state, notifications and counter increments alone do
not end a failure branch. Per-file counts of unambiguous discard patterns may
only decrease.

- Verified-by: check:failure-signals-check

### req-fs2rgm: One registry declares every signal code

`observability/signal-codes.toml` declares each code (two or more lowercase
dotted segments, legacy aliases allowed) with level, typed fields that may
only grow, fingerprint keys, owner, disposition (`fix`, `budget`, `info`,
`wontfix`), optional budget, `locked_by` and retirement. Codes are never
reused. Generated Rust (leaf crate `components/signal-codes`) and TypeScript
identifiers are the only emit path; generated files are fresh; field
projection into storage is generated; emitted-but-undeclared and
declared-but-unused non-retired codes fail the gate.

- Verified-by: check:failure-signals-check
- Verified-by: test:src/logs/tests.rs::declared_signal_fields_are_stored

### req-fs3cas: Recorded failures carry their cause without content

A recorded failure carries `error.type` and, where applicable, the OS error
kind, phase, attempt and duration, through allow-listed sanitized fields;
never agent content, prompts, document text, credentials or raw remote
bodies. Fingerprints are the code plus declared low-cardinality fields.

- Verified-by: test:src/observability.rs::frontend_performance_write_failure_records_cause_and_last_error_code

### req-fs4cxt: Client network and action failures are recorded

Product HTTP goes through `apiFetch`/`apiFetchJson`, recording
`network.http_failed` with route class, status, kind, duration and attempt;
caller-declared expected statuses and intentional aborts are `info`;
telemetry endpoints are exempt. WebSocket errors and timeouts carry attempt,
elapsed time and phase. User-action failures, optimistic-send rollback,
retry exhaustion, attachment, clipboard and service-worker failures record
registered codes.

- Verified-by: test:web/src/api/httpClient.test.ts::records_typed_http_failures_by_kind
- Verified-by: check:failure-signals-check

### req-fs5spn: Client signals survive offline periods within a bound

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

- Verified-by: test:web/src/uiTelemetry.test.ts::offline_signals_are_spooled_and_flushed_after_reconnect
- Verified-by: test:web/src/uiTelemetry.test.ts::sign_out_clears_spool_and_principal_change_never_uploads_previous_records
- Verified-by: test:web/src/uiTelemetry.test.ts::overflow_evicts_low_levels_first_and_reports_client_dropped

### req-fs6dgt: A durable daily digest routes signals to owners

`diagnostics.signal_digest` aggregates Controller, UI and Machine sources
with per-source coverage, from 45-day daily per-code rollups, and lists new,
unknown, open `fix`, over-budget, unassigned and reopened codes;
acknowledged codes repeat only on a rate change. A durable Automation runs
it once per day across restarts and sends one Matrix notice to the
configured triage session or retains it unread.

- Verified-by: test:components/server-runtime/src/server/signal_digest/tests.rs::signal_digest_reports_new_unknown_over_budget_and_unassigned_codes

### req-fs7kck: Triaged fixes are locked and confirmed by recurrence

A fix for a triaged code adds a regression test that fails with the fix
reverted and passes with it, listed in `locked_by`, with the evidence in the
review record; the code moves to `fixed_pending_confirm` with
`fixed_at_build` and `deployed_at`. It closes only after 7 days with the code
absent or within budget and complete coverage with traffic on the path;
degraded or zero-traffic windows keep it pending; records from older builds
do not reopen it; recurrence on a newer build does.

- Verified-by: test:components/server-runtime/src/server/signal_digest/tests.rs::signal_triage_confirms_only_with_complete_coverage

### req-fs8gmv: Signal reduction is reviewed, not assumed

A diff check against the merge base lists removed emit sites, lowered
levels, changed fingerprint keys, removed fields, dispositions moved toward
`info`/`wontfix`, larger budgets, new retirements, new typed discards or
lint exemptions, upward baseline edits and edits to the check script, schema
or closed reasons; a non-empty list routes the change to `risk: high`
review. Changes to the check script, schema, closed reasons or digest rules
require owner approval recorded in the commit.

- Verified-by: check:failure-signals-diff
