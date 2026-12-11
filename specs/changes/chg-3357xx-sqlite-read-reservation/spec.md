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
only postpone the same failure.

## Fix & Regression Guard

Reserve two of the existing 12 file-backed SQLite handle slots for an
explicit interactive read-only pool; the main pool's cap is ten. These
are connections to the **same committed WAL database**, not a replica,
cache or immutable file copy. Open after the main Store has opened the
real database and established WAL; never create or migrate from the
reader. Set SQLite read-only open mode, no uncommitted reads, and
query-only protection; verify the lane opens. Do not silently fall back
to a write-capable/acquisition-contended pool when the reserved lane
fails. Preserve one connection for in-memory stores, the separate
explicit read-only Store constructor and unchanged PostgreSQL behavior.
No new user configuration or storage/schema change.

Make selection explicit for the following audited **standalone SELECT**
methods, retaining their SQL text, predicates, decoding, owner scope and
error handling. No automatic routing based on SQL text or changing
transaction executor behavior:

- Product request credential/freshness reads: `user_by_id`,
  `user_session_by_token_hash`, `user_passkey_policy`,
  `user_api_token_by_hash`, and `list_user_devices_for_user` where
  device continuation calls it. No changes to password/sign-in,
  disable/revocation writes, policy, freshness sequencing or authorization.
- Machine list and exact connection epoch check (`list_machines`,
  `machine_connection_is_current`).
- Focused read/hydration: `load_restore_tail`,
  `transcript_anchor`, `subagent_anchor_page`/row,
  `task_acknowledgements`. The missing-sentinel legacy backfill,
  all other write transactions, row CAS and provider-account
  admission/login/usage behavior retain their existing main-pool
  transaction and locking. No worker/protocol or paused mutation-actor
  change.

A reader sees a regular SQLite statement snapshot on the actual current
database; it never retains a transaction across calls. A new read after
a committed account disable, cookie revocation or policy update sees the
commit; a read during an uncommitted write retains normal WAL isolation.
All existing original-credential/owner, fence, recheck and fail-closed
rules remain. Reserve capacity for independent reads, not an alternate
authority for writes. Bound content reads by their existing tail/page
limits; measure separate reader saturation so future read-only overload
can be attributed rather than misdiagnosed as a writer problem.

Observe the reader as its own bounded SQLite pool namespace, without
merging its sampler markers with the main pool or reopening shared detail
caps. Keep the observer lifetimes tied to both pools, close both in
whole-Store outage fixtures, and leave migrations/maintenance on the
main pool. Document total saturation as pool-seconds and project/read
separate namespace utilization. Test actual serialized daily evidence
volume for both pools under the existing retention cap.

Regression requirements:

1. Initially seed a valid Product cookie, user/policy, Machine and a
   completed-anchor Session. With every main-pool handle held by the
   real WAL contention fixture, the exact credential, user, policy,
   Machine/current-epoch, cold-tail, anchor/page and acknowledgement
   reads complete before releasing the writer and return the same
   committed results (all assertions fail before the reservation).
   Require the writer still blocked; no writer success or timeout
   relaxation is the cause of the read's progress.
2. Prove a direct write through the reader is refused, no extra handles
   beyond the total 12 were allocated, memory/read-only Store and
   PostgreSQL retain their existing behavior, and a genuinely missing
   backfill marker still requires the original writer admission.
3. Exercise original cookie/token/device continuation and visibility
   tests, committed release/revocation/policy-freshness changes,
   concurrent reads versus uncommitted writes, and independently
   failed reader/writer pools. No fallback to a stale/cached/default
   identity or bypass of a writer fence. A closed whole Store fails
   closed on both lanes.
4. Keep the existing verification and rollback compatibility; release
   Controller only from the exact integrated commit that passed the
   complete gate. Review this change as high risk because it changes
   the connection admission of Product account freshness and visibility
   reads, even though it preserves the SQL and never changes the named
   Provider account admission/login transaction. Obtain the owner's
   exact spec-digest approval before implementation. After release,
   compare peak owners, separate pool saturation, acquisition warnings,
   bootstrap and delivery anomalies with comparable traffic. Do not
   claim the underlying long write hold or all network stalls are
   solved by isolation.

## Delta

### ADDED req-v8rdhq: SQLite reserves bounded committed-read admission

A file-backed Controller Store reserves an explicit two-connection,
read-only interactive pool out of its existing twelve connection limit
(ten main, two reserved). This is the same WAL database, not a cache or
replica. No writer, transaction upgrade, migration, background bulk scan
or write-admission check may use the reserved lane. The independently
bounded Product credential/user/freshness, Machine inventory/connection
epoch and focused Session cold-tail/anchor/acknowledgement SELECTs use
this lane; their exact SQL, owner/freshness predicates, error handling,
visibility and recheck rules are unchanged. A missing backfill marker
still requires writer admission. Reads use normal committed SQLite
statement snapshots; they do not wait for a WAL writer **merely to get
a connection**, see uncommitted writes, retain cross-request snapshots,
or turn a disconnected/unknown resource into a grant. A lane failure
fails closed without fallback to the saturated pool. In-memory and
explicit read-only Stores keep their single connection, PostgreSQL is
unchanged, and the total budget and timeouts do not increase.

Both pools have independently attributed observation markers, lifetimes
and saturation, with the same local bounded detail/retention policies.
A whole-Store shutdown or test outage closes both. No schema,
Provider-account transaction, worker generation, Machine or wire change.

Source: `components/store/src/store/sqlite.rs`,
`components/store/src/store/sqlite/startup.rs`,
`components/store/src/store/transcript_anchors.rs`,
`components/store/src/store/task_notifications.rs`.

- Verified-by: manual:planned real WAL saturated-writer fixture, reader read-only and total-cap tests, committed-revocation visibility and separate observation-lane regressions; replace with exact test anchors before close.
- Verified-by: `check:check-compact`

## Verification

- Verified-by: `check:check-compact`
- Verified-by: manual:Exact Controller release receipt, health/version/Machine presence and comparable post-activation peak-holder, per-pool saturation, slow-acquisition and bootstrap/delivery anomaly aggregates.
