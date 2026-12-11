# Reserve committed SQLite reads under writer contention

## Symptom & Reproduction

Hawk, 2026-12-11 04:35–05:36 UTC, after the completed anchor-backfill
fast path was deployed: 9 `network.anomaly.bootstrap_slow` observations.
The bounded Clio overview reports 301 saturated pool seconds (incomplete
coverage; three missing intervals and 563 discarded details). The
Controller journal shows 139 attributed slow acquisitions (threshold 2 s);
the worst retained warning was 10.979 s. This is a shared connection
admission problem, not just a slow SQL statement.

Examples from the deployed Controller source `8b672a343` and its
five-minute histograms:

- In 05:27:47–05:32:47, one
  `provider_accounts::native_admission` hold occupied the
  (8.590, 17.180] s histogram bucket. Two bootstrap anomalies and one
  delivery-options failure occurred at 05:30:38–39. The independent
  per-origin portable-account hold total over the hour was 442.78 s;
  native admission 140.70 s; event batch 137.96 s. These are sums and
  bounds, not verified exact timestamps/durations for individual holds.
- Slow **standalone SELECT acquisition** sites included
  `sqlite.rs:4144` (passkey freshness, 14 waits in this window),
  `sqlite.rs:2360` (user lookup, 5), `sqlite.rs:2696`
  (session cookie lookup), `sqlite.rs:1810` (Machine inventory, 5)
  and `sqlite.rs:1843` (Machine connection verification, 10).
  Some waits exceeded 7–9 s. The HTTP freshness checks run before
  focused bootstrap or delivery-options; a WAL read cannot help when
  no connection is available.
- The old detail budget had already exhausted all 500 records at
  03:46 UTC. Prior detail confirms long idle-in-transaction intervals
  across unrelated origins (e.g. 10.187 s portable hold, only 4.2 ms
  SQL and ~100 ms instrumented action). It does not prove the precise
  sub-operation or the cause of the idle interval in the later hour.
  Independent peak-holder retention is a prerequisite for further
  writer-side attribution. Do not weaken the account lock based on
  cumulative holder sums or remove the transaction's revocation fences.
- The wider 04:15–05:50 reconnect incident contains 209 slow pool
  acquisitions (maximum 10.979 s), including six
  `browser_devices.rs:30` waits (maximum 8.165 s), and twelve
  Machine runtime tunnel frame write timeouts. The browser's upgrade
  watchdog is 8 s. `secure_transport.rs::enforce` performs this
  committed cookie/device binding SELECT before the WebSocket upgrade
  and protected HTTP dispatch. It is distinct from Product device
  enrollment or refresh. The live Controller after the peak-holder
  release still had recurrent waits and reconnect anomalies; its
  largest observed holds included event-batch and purge-claim writes
  whose elapsed times were almost entirely outside SQL execution.

Reproduce on a real temporary WAL Store: hold one `BEGIN IMMEDIATE`
transaction, occupy all remaining shared-pool handles with writers
contending on that same WAL lock, and keep the holder open. The existing
completed-marker/committed bootstrap and authentication SELECTs cannot
acquire a connection, even though the last committed snapshot is readable.
Do not rely on precise wall-clock latency in CI; require the reads to
complete **before the holder is released**, with a bounded watchdog.

## Root Cause

`components/store/src/store/sqlite.rs::SqliteStorage::connect` supplies
one FIFO SQLx pool (12 connections for file databases); both writers that
wait on the single SQLite WAL write lock and independent short read
queries occupy it. The comment promising read headroom is not an
admission guarantee. A long hold plus enough pending writers fills every
slot. `backfill_subagent_anchors`'s completed-marker fast path avoids a
needless write transaction but still acquires from this pool. Focused
bootstrap first resolves Product credential/user/freshness and then
reads a cold tail if needed, the anchor marker and pages, and the owner
task acknowledgements. WebSocket inventory and connection checks share
the same pool. Timeout increases or adding more unconstrained connections
only postpone the same failure. SQLx also runs configured PRAGMAs on
physical connection creation/recycling; the existing writer-only
`auto_vacuum=INCREMENTAL` may itself need the WAL write lock. A reserved
connection that inherits those options can either refuse to open in
read-only mode or reproduce a write-lock wait during acquisition. Distinguish
connection setup and saturated admission from actual SQLite execution.

## Fix & Regression Guard

Reserve two of the existing 12 file-backed SQLite handle slots: the main
pool has ten; separate single-connection **control** and **content**
read-only pools have one each. A cold-tail/page read can never occupy the
credential/freshness handle. These are connections to the same committed
WAL database, not a replica, cache or immutable file copy. Open after the
main Store has opened the real database and established WAL; never create
or migrate from a reader. Build reader options from the main database
filename with `read_only(true)`, `create_if_missing(false)`, no
journal-mode setter, auto-vacuum or synchronous writer PRAGMAs,
`PRAGMA query_only=ON`, 15-second busy and acquisition bounds, one handle
per pool. Verify both open, including on physical connection recreation
under a held writer. No immutable/read-uncommitted setting. Do not fall
back to a write-capable/contended pool if an admitted reserved lane fails.
Keep ordinary one-connection in-memory and explicit read-only Stores and
PostgreSQL behavior. No user configuration or schema change.

**Selection is caller-specific, not method-wide.** Provide two explicit
read-only Store ports (or equivalently named reserved entry points), with
only the finite SELECTs below. Keep the existing Store methods on the main
pool. Factor SQL/decoding to avoid divergent predicates; no raw pool,
automatic SQL-text routing, or transaction executor change. Audit the
actual call sites and preserve current SQL, owner/scope predicates,
ordering, errors and rechecks:

- Control lane, Product HTTP request validation in
  `product_auth_api.rs::resolve_product_api_request_principal` and its
  cookie/bearer/device paths; WebSocket
  `principal_still_valid_for`; request-local
  `product_continuation.rs::current`; the corresponding request
  `http_policy.rs::ensure_product_session_fresh`. Explicitly route
  `user_by_id`, `user_session_by_token_hash`, `user_passkey_policy`,
  `user_api_token_by_hash` and `list_user_devices_for_user` for all
  three credential kinds and both initial/revalidation paths. Preserve any
  already separate passkey namespace. Also admit only the
  `secure_transport.rs::enforce` inbound cookie/device binding
  `browser_device_key` SELECT on the control lane before the existing
  proof consumption/dispatch checks (including the WebSocket upgrade).
  Keep the exact cookie, token-hash and expiration predicates, missing
  binding handling and fail-closed 503 behavior; the post-dispatch
  `bind_browser_device` commit remains on the main pool, as do
  credential issuance and other writers. Do not route unrelated callers of
  the same methods (login/renewal, automations, managed calls, notification
  and usage work); no change to Product credentials, login/disable/revocation
  writers, policy or authorization. Explicit request-only freshness/lookup
  variants keep ordinary callers on the main pool.
- Control lane, `client_ws::prepare_connect_bootstrap` /
  `machine_snapshots.connect_message` inventory SELECT, and exact
  committed epoch checks in `machine_connection::register_current_machine_connection`
  and `machine_connection/liveness.rs::LiveBackend::connection_is_current`
  under their existing serialized registration/liveness fences.
  Background snapshot publication, Machine writes and other inventory
  consumers keep the main pool.
- Content lane, only focused HTTP `api_session_bootstrap` Session tail
  hydration, `background_tasks::subagent_state` and `lookup_items` from
  their bootstrap/lookup endpoints, and bootstrap
  `notifications::acknowledgements`: cold tail, completed-marker read,
  bounded anchor page/row and exact-owner acknowledgement SELECTs. On a
  missing marker delegate to the original main-pool backfill with its
  locked recheck. Keep the event writer's durable anchor/rebase lookup
  and anchor repair, startup restore, Machine inventory hydration,
  background recovery/managed calls and every other caller on the main
  pool. Use a request-specific residency read entry which preserves the
  existing single-flight and incarnation recheck: if a foreground reader
  owns the flight it uses the content reservation; if a background
  hydration already owns it, join rather than duplicate or publish a stale
  tail. Report that residual wait explicitly, do not promise that lane
  isolation removes every cold-Session wait.

A reader sees a regular SQLite statement snapshot on the actual current
database and never retains a transaction across calls. A read begun after a
committed disable, cookie/token/device revocation or policy update sees the
commit; a read during an uncommitted write retains ordinary WAL isolation.
Original credential, visibility, fence and fail-closed rules remain.
Remaining main-pool work (including named Provider account admission)
has ten rather than twelve slots, so measure main-pool wait and
`PoolTimedOut` separately from write-lock busy errors; do not claim that
changing connection capacity is neutral. No change to named Provider
account admission/login transaction SQL, write fences or usage behavior,
worker/protocol or paused mutation-actor scope.

Each reserve has its own observer namespace/lifetime. Do not merge sampler
markers with the main pool, sample duplicate database/WAL/freelist gauges
or reopen shared detail caps. Expose per-pool saturation, maximum used
handles and interval coverage; legacy `saturation_seconds` remains
main-only. Attribute acquisition warnings and terminal pool-acquisition
timeouts by source and lane (explicit unknown if not available), keeping
SQLite busy classification separate. Whole-Store outage fixtures close all
pools. Retain the same hard outlier/fingerprint and storage caps; extend the
actual serialized daily-volume fixture to one main and two read-only pools
(bounded to 6 MiB/day combined under the existing aggregate/detail cadence).
No new signal registry or client transport change.

### Verification obligations

1. **Real WAL contention:** seed committed Product cookie, personal token,
   device credential, unexpired browser-cookie device binding and
   user/policy, Machine and completed-anchor Session.
   Hold a main `BEGIN IMMEDIATE` lock, put a writer on every other main
   connection waiting on that WAL lock, and retain the holder until all
   tested independent control/content SELECTs succeed with the exact
   committed results. Assert that all main handles are occupied, the
   waiting writers have not succeeded, and old production routing fails
   the same before-release progress assertions. Timeouts are watchdogs,
   not performance verdicts. Exercise both opening and recycling EACH
   reserved handle (including its hook install) while the main writer is
   held, to prove setup does not itself need a write lock.
2. **Caller protection:** a blocked content reader must not borrow/control
   or block the credential reservation. Existing methods and writer
   `resolve_durable_anchor`, startup restore and Machine/background
   hydration must not consume either reserve. Check explicit request
   selection (not just a pool helper) for cookie, token and device
   initial/revalidation paths including the actual secure-transport
   pre-dispatch binding SELECT, foreground bootstrap/lookup/acks,
   Machine connect inventory and handshake/liveness checks. Preserve
   one shared residency flight, exact generation and complete/incomplete
   subagent rules. A genuinely missing marker still queues the writer
   and rechecks under its original transaction.
3. **Read-only/freshness:** direct writes through each reader are refused;
   caps total at most twelve; in-memory/explicit readonly Store and
   PostgreSQL behavior unchanged. Execute existing original-credential,
   role, device and visibility regressions. Commit a disable/revocation/
   policy change and require a fresh read (cookie, token and device) to
   fail closed; check an expired/missing cookie-device binding and an
   unavailable control lane through the existing secure-transport
   fixture, with the binding writer still on the main pool. Check
   visibility against the committed and uncommitted
   WAL snapshots, independently failed lanes and whole-Store shutdown.
   Test lane marker completeness, retained daily volume and main-vs-read
   pool saturation/acquire-timeout attribution.
4. **Shipping:** high-risk design/implementation review because Product
   credential freshness and visibility reads change admission; obtain the
   exact approved spec digest before implementation. Preserve all
   existing gate and rollback compatibility. Activate Controller only
   from the exact integrated commit whose complete gate passed. Verify
   exact receipt, health/version and Machine presence. Compare peak holds,
   main/control/content saturation, attributed slow acquisitions and
   PoolTimedOut/busy errors, bootstrap and delivery anomalies for
   comparable traffic. Do not claim underlying idle write holds or all
   network stalls are solved by reservation.

The design reviewer for `call-fpqkqxg8` (Opus Max) confirmed the actual
WAL/SQL premise and identified method-wide routing, device admission,
connection recreation, capacity trade-off and namespace reporting as
gaps. This revision closes those design gaps before owner approval.

## Delta

### ADDED req-v8rdhq: SQLite reserves bounded committed-read admission

A file-backed Controller Store reserves two separate one-connection
read-only pools (control and foreground content) out of its existing
twelve connection limit (ten main, one each reserved). Both are the same
WAL database, not caches or replicas. Reader options cannot create the
database, perform a write or run writer-only setup PRAGMAs, including on
physical connection replacement. No writer, transaction upgrade,
migration, background scan or unrelated caller consumes these pools.
Existing Store APIs use the main pool; explicit finite read-only ports
select the reserve only for Product HTTP/WS initial and continuation
credential/user/freshness reads (cookie/token/device, including the
secure-transport inbound cookie/device binding SELECT before proof
consumption and dispatch), Machine WebSocket
connect inventory and exact handshake/liveness epoch checks (under their
existing fences), and focused Session HTTP bootstrap/lookup content reads
(tail hydration, anchor and exact-owner acknowledgement SELECTs). Keep
control and content independent and preserve the Session single-flight;
a previously owned background flight remains joined. No SQL predicates,
credential/visibility/recheck rules or result semantics change. A missing
legacy backfill marker still requires writer admission. Reads use normal
committed SQLite statement snapshots and require neither a main handle
nor a WAL write lock to open/acquire. Never see uncommitted writes,
retain cross-request snapshots or supply alternate authority. A lane
failure fails closed without fallback. Ordinary memory/explicit read-only Stores retain their
single connection; PostgreSQL unchanged; total budget and timeouts do not
increase. The smaller main-pool capacity can shift main queue waits and
timeouts and must be measured, not hidden.

All pools have independent local observer identities and lifetimes;
main-only legacy saturation and per-lane observation/acquisition evidence
obey req-y10001 and req-y10002. Whole-Store shutdown closes all. Shared
detail/retention bounds stay in force. No schema change, named Provider
account transaction SQL/fence change, worker generation, Machine or wire
change.

Source: `components/store/src/store/sqlite.rs`,
`components/store/src/store/sqlite/startup.rs`,
`components/store/src/store/read_only.rs`,
`components/store/src/store/transcript_anchors.rs`,
`components/store/src/store/task_notifications.rs`,
`components/store/src/store/session_metadata.rs`,
`components/store/src/store/browser_devices.rs`,
`components/server-auth/src/server/secure_transport.rs`,
`components/server-auth/src/server/product_continuation.rs`,
`components/server-auth/src/server/product_auth_api.rs`,
`components/server-runtime/src/server/session_api/bootstrap.rs`,
`src/core/session_residency.rs`, `src/logs/sqlite_metrics.rs`.

- Verified-by: manual:planned real WAL saturated-writer and connection-recreation fixture, caller-lane and read-only cap tests, credential/revocation and per-pool observation regressions; replace with exact test anchors before close.
- Verified-by: `check:check-compact`

### MODIFIED req-y10001 @ sha256:02e3eebb6a5c: SQLite observation must preserve lock semantics

Observe SQLite's actual transaction state, not merely SQL intent. A deferred
read transaction owns no write holder; a completed/rolled-back write clears
its holder. Separate execution, busy wait, total hold and idle-in-transaction
time; action time is a subset of idle time. Attribute a waiter to the
observed holder, retaining origin and fingerprint. Do not emit a phantom
holder for an unfinished RETURNING statement.

The bounded used-connection observation marker preserves the largest
completed hold candidate available to each five-minute drain interval
before daily detail admission, with origin, fingerprint, sanitized summary
and SQL/idle/action breakdown. The local overview projects up to three of
these retained main-pool interval exemplars inside the requested
observed-time window, not holders beyond its boundary or a proved global
maximum. File-backed Store read reservations (req-v8rdhq) have stable,
separate namespace markers (database stem plus `::control_read` and
`::content_read`), each reporting its own sampled/observed seconds,
maximum used handles, saturation pool-seconds and missing intervals.
The legacy saturation total refers to the main pool alone for historical
comparisons. Only the main pool samples database/WAL sizes and freelist.
Missing expected markers, hook failures, dropped details or incomplete
scans remain incomplete coverage; historical windows do not claim
observations for lanes that did not yet exist. Shared outlier, fingerprint
and retention caps do not reopen.

Source: `components/sqlite-observe/src/hooks.rs`, `components/sqlite-observe/src/holder.rs`,
`components/sqlite-observe/src/action.rs`, `src/logs/sqlite_metrics.rs`.

- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_transaction_state_and_idle`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_contention_and_snapshot`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_returning_never_publishes_phantom_holder`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_labeled_begin_reaches_holder`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_action_guard_unwind_and_no_leak`
- Verified-by: `test:src/logs/sqlite_metrics.rs::sqlite_observe_peak_holder_survives_daily_detail_exhaustion`
- Verified-by: manual:planned separate-pool coverage, legacy main saturation and whole-Store observation lifetime tests; replace with exact anchors before close.

### MODIFIED req-y10002 @ sha256:00127664654e: Busy handling and separate process counters

Preserve SQLite's count-based busy retry schedule and configured total
wait. Do not replace the observer's handler with a store PRAGMA.
Handler timeouts are pool observations; driver BUSY without handler timeout
and BUSY_SNAPSHOT are process-wide observations, not drained by each pool.
Unknown classification must not double count a timeout.

Slow acquisition warnings from the Store's prepared queries and pool
transaction boundaries carry their source file and line, including when no
logical origin label has been assigned. Attribute acquisition waits and
terminal `PoolTimedOut` observations separately from SQLite lock/busy
timeouts, with the known main/control-read/content-read lane or explicit
unknown attribution; no SQL values. Observer-only attribution does not
change transaction policy. Moving two existing handle slots from the main
pool to reserved reads can change which queue a remaining writer waits on;
the before/after receipt must compare those main-pool costs and error
classes, not interpret a falling busy-error count as proof of success.

Source: `components/sqlite-observe/src/{hooks,timeout,origin}.rs`,
`components/store/src/store/observed_sql.rs`, `src/logs/sqlite_metrics.rs`.

- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_count_based_schedule`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_matches_bundled_default_retry_count`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_no_store_pragma_can_replace_the_handler`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_busy_without_handler_is_counted`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_process_counters_are_not_drained_with_pools`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_slow_acquire_carries_source_callsite`
- Verified-by: `test:components/store/src/store/observed_sql.rs::sqlite_observe_query_construction_retains_callsite_across_binds`
- Verified-by: manual:planned lane-aware PoolTimedOut and acquisition attribution tests; replace with exact anchors before close.
## Verification

- Verified-by: `check:check-compact`
- Verified-by: manual:Exact Controller release receipt, health/version/Machine presence and comparable post-activation peak holders, per-pool saturation/coverage, source-attributed acquisition warnings, PoolTimedOut/busy errors, bootstrap/delivery anomaly aggregates.
