# Isolate measured SQLite persistence work and attribute remaining stalls

## Symptom & Reproduction

Hawk, 2026-12-11, 04:15–05:50 UTC: 209 slow shared-pool acquisitions
(maximum 10.979 s) and 12 Machine runtime-pipe write timeouts. The Desktop
reported repeated reconnects and slow bootstrap; offline client evidence
is incomplete. chg-3357xx removes the shared admission dependency for
selected committed reads, not the subsequent execution dependency. The
main pool now has ten handles and each of the two read reservations one,
with unchanged timeout policy.

09:18:40–10:23:35 after read reservation: 226 main, 287 control-reader,
one content-reader and three unattributed slow acquisitions; maxima
12.419 s main, 16.088 s control. No observed terminal pool timeout;
three Machine runtime-pipe timeouts. The named Desktop bootstrap,
upgrade and abnormal-close anomalies were absent; mobile reported nine
slow bootstraps and six abnormal-close/error pairs. In 09:38:24–09:43:24,
the control-reader SQL execution histogram covers 1,561 statements,
68.498 ms total and maximum occupied bucket <=2.097 ms. These reads are
physically independent of the main pool yet can wait seconds outside SQL.

The bounded completed-holder evidence shows:

- `native_conversation_purges::claim_sqlite`: 4,384.966 ms hold,
  0.535 ms SQL, 4,381.894 ms from BEGIN IMMEDIATE
  (`components/store/src/store/native_conversation_purges/queries.rs:459`)
  to the immediately following SELECT (:460); next dispatch 0.010 ms.
  This predates the previous-execution return-phase observer.
- `sessions::upsert_event_batch`: 6,580.059 ms hold, 0.569 ms SQL,
  5,846.782 ms from the high-water UPDATE to COMMIT; next dispatch
  0.024 ms. Another earlier hold crossed synchronous event preparation
  after BEGIN, so do not attribute that one to scheduler delay alone.
- Controller `e854d9fbfa62ba083b196033f01901f61d1f96e7`, receipt
  `1796985476464167147-e854d9fbfa62` at 10:38:04, adds req-y10001 phase
  attribution. Gap end 10:40:42.133: 5,730.560 ms event-batch hold,
  1.951 ms SQL. Consecutive UPSERTs at
  `turn_cache_facts/queries.rs:298` delimit a 4,811.387 ms idle gap:
  previous PROFILE→observed return **4,810.749 ms**, next dispatch
  0.597 ms, residual 0.041 ms. Main sampler maximum tick lateness
  7,374.370 ms. Within 10:40:34–46, 37 main and eight control acquisition
  warnings (maxima 7.343/6.654 s); interval coverage incomplete.
- Gap end 10:46:28.856: `provider_accounts::portable` 6,107.271 ms
  owner hold, 3.175 ms SQL, 8.273 ms action, 15.626 ms action setup.
  The owner no-op UPDATE→immediately following SELECT
  (`provider_accounts/portable.rs:254–258`, macro invocation :309)
  spans 6,008.285 ms: previous return **6,008.151 ms**, next dispatch
  0.124 ms, residual 0.010 ms. The main sampler maximum lateness is
  8,106.525 ms and the control-reader PROFILE→return-hook maximum
  6,224.665 ms, content 177.255 ms.
- Gap end 11:01:14.956: `provider_accounts::native_admission`
  3,846.533 ms hold, 3.390 ms SQL. Longest gap 3,805.445 ms
  (`provider_accounts/logins/native_admission.rs:823` macro site),
  previous return 3,790.973 ms, next dispatch 0.036 ms.

The subsequently released binding-read amendment, Controller
`38524c597d72494d83740fa75f34f66227edf308`, receipt
`1796988591931910377-38524c597d72` at 11:30:05 UTC, does not eliminate
the remaining return delay. The first retained marker includes a
2,147.985 ms portable hold, 1.031 ms SQL, 2,101.172 ms gap
with 2,059.325 ms previous return; maximum control return-hook delay
1,753.970 ms. In 11:30:20–11:35:15 there were 15 main and 11 control
slow acquisitions (maxima 3.732/4.458 s), no browser-binding slow warning
and no Machine pipe timeout. Two Desktop reconnect bursts occurred at
11:32 and 11:33, after the planned restart. These incomplete,
differently loaded windows are not a controlled before/after verdict;
the amendment fixes the known reader admission boundary, not all
connect-path delays.

These are retained interval peaks, not a distribution or a proved global
maximum. The measured return endpoint includes SQLx's asynchronous result
handoff and caller polling; it is not a measurement of pure OS runqueue
wait. At 10:22:13, CPU PSI some avg10 reached 47.65%. The four Controller
workers accumulated about 10.1 CPU-seconds and 3.4 runnable-wait seconds
across the matched ~8 s window, without a CPU quota or throttling. The
remaining off-CPU time is not attributable to a particular lock or task.
A read-only 90-second, four-worker syscall summary at 11:17:20–18:50
observed a maximum futex interval 1,435.142 ms and eight fsyncs totaling
13.732 ms, maximum 4.838 ms. There were no slow pool acquisitions or
Machine runtime-pipe timeouts during that sample. It neither establishes
nor rules out synchronous artifact or log I/O as a cause of the earlier
multi-second intervals. Do not use quiet-sample maxima to exonerate a
blocking path.

## Root Cause

The two trivial-statement lock gaps establish an execution-custody
problem: the SQLite driver can finish a statement while holding the WAL
writer, but the operation still needs its next asynchronous return and
poll before it can proceed and commit. The event writer and pure purge
claim share the scheduler with Product HTTP/WS, Machine I/O and other
Controller work. Physical read reservations isolate acquisition, not
return or pool-handle release. The measured return delay plus late main
sampler and control-reader return is evidence of stalled asynchronous
progress, not proof that all four workers were CPU-bound, blocked in a
specific mutex or starved by a single task.

`components/server-runtime/src/server/startup_restore.rs::open_persistence`
spawns the existing StoreWrite pump on the request runtime. Its queue,
dependency reduction, retries, writer ACKs and shutdown are already the
authoritative owner. `native_conversation_gc::process_record` awaits the
pure DB claim before performing its existing Hub recheck and Machine
dispatch; the claim transaction is entirely Store SQL and has the
measured BEGIN→SELECT boundary. They can run independently of unrelated
request polling without moving authorization or external effects.

**Portable exclusion.** The owner revision UPDATE label is shared among
several transaction uses/call sites. The measured gap occurs before the
action; the generic action is not self-contained: worker event/snapshot
projection, Machine command sends (the borrowed broker writer), session
registration/release projection, usage dispatch and vault changes are
different actions under the same lock. Moving just BEGIN or splitting
the action breaks the custody or owner/revocation fence. Moving the
whole generic future would relocate Hub projection, borrowed transport
and detached follow-ups, and may still wait for the primary runtime.
Do not change any portable/native admission transaction or action
lifetime in this change. Attribute actual callers before selecting a
further account-specific solution.

**Independent head-of-line boundary.** The two post-observer Machine
writer warnings at 10:40:48.581 and 10:46:29.080 show OVH's internal
Controller UnixStream writer timed out; the reader was respectively
in `worker_event` for 11,791 ms and just after a 6,197 ms
`worker_event` phase. These are not public WebSocket network writes.
`src/remote_runtime.rs::connected` (1967ff.) awaits inventory draining
and each `handle_frame` before polling another incoming frame, commands
or heartbeats. `highwaters.rs:494ff.` takes the per-Session advance gate,
hydrates a cold tail, retries admission inline and emits the cumulative
ACK after settlement. `highwaters.rs:419–452` may perform optional
observation/delivery admission and separately await projection admission.
`native_admission.rs:135ff.` reaches fresh named portable/native account
admission. The existing phase evidence establishes the slow request was
a worker event, but not which of those waits occupied it. Even on an
unstarved scheduler, a single pending admission stops the entire Machine
reader. `docs/architecture/session-mutation-actor.md` records the real
pump diagnostic at 8712b2cca06a48cc040366a9a5cd2e979ebf3cb5; legacy
wire deferral is connection-wide and cannot bound an indefinitely
blocked Session's suffix without disconnecting other Sessions. Do not
work around that by unbounded retention, ACKing undecided frames, or
enabling the paused authority design. Per-stream progress requires the
previously specified coupled custody and authority acceptance; it is
outside this change.

## Fix & Regression Guard

### Isolate the existing persistence work, not ownership

For a serving Controller with writable file-backed SQLite, construct one
bounded persistence execution domain at startup, separate from the
primary HTTP/WS/Machine runtime. A non-Tokio owner thread constructs
and supervises one fixed two-worker Tokio runtime (one sequential
StoreWrite pump and one explicitly tracked pure purge-claim slot).
No per-operation runtime, additional mutation producer, general job
queue, extra database handles, user-configurable thread tuning or
generic SQL executor. The two existing application owners remain authoritative; this is execution
placement, not additional transaction authority.

1. Move the **entire existing StoreWrite pump**
   (`run_store_writer_with_floors`) including its existing shutdown
   watch, ACK sink, reducer, pending dependencies and retry policy onto
   that domain from `open_persistence`. Retain the existing writer handle
   and health semantics under the explicit supervision below; preserve
   queue backpressure and acknowledgement ordering.
   Do not move the separate subagent transcript writer, turn-cache
   backfill, cache-events collector, or unrelated Store operations.
2. At the existing production native-purge sweep owner only, give the
   pure database claim a narrow dispatch entry to the same domain.
   It submits exactly one owned invocation of the unchanged
   `claim_native_conversation_purge` with existing arguments and awaits
   completion before another. The entire acquire/BEGIN/reference
   checks/lease CAS/commit/rollback future runs there, using the original
   main pool and its existing bounds and origin labels. Nothing already
   owning the WAL lock is transferred between runtimes. The existing
   serial due-list loop is the sole production submitter. The domain
   also enforces its own one-slot bound across cancellation (below);
   there is no second independent sweeper, generic job admission or
   replay queue. Only this DB operation moves: keep the authoritative
   fresh/recovered claim outcome, pre/post-claim Hub checks, external dispatch,
   reconciliation and reference fences (req-6d2x7p) in their existing
   owner. No detached external operation.
3. Keep PostgreSQL, CLI/readonly/memory stores, direct test Store methods
   and other callers on their existing execution paths. Both domains
   share the same Store/database and original ten+one+one budget. A
   main-runtime delay before dispatch or after commit may still delay
   response delivery; no claim of end-to-end liveness from this alone.
   The two persistence workers do not guarantee progress against every
   synchronous lock, artifact I/O or OS-wide pressure; the field
   verification must report any such residual.

### Lifetime and shutdown are explicit ownership contracts

**Runtime owner.** The outer `server::serve` owns an initially empty
persistence-lifetime guard, around the fallible startup and serving
continuation. Move the existing exclusive `ControllerLock` into
shared lifetime custody (`Arc<ControllerLock>`, not a new lock
acquisition); both the outer serve owner and the non-Tokio domain
owner retain it. Thus an async guard Drop cannot unlock the Service
while the domain is still running. The outer owner also retains the
relevant log/health guards through normal cleanup. Pass this owner
into `open_persistence` and install it before any isolated task is
started. The selected file-backed SQLite path starts a named
non-Tokio owner thread; the thread constructs the runtime, reports
its startup result, owns its task supervisor and destroys the runtime
on that thread. The async owner retains a stop signal, completion
and thread-join custody, not a Tokio Runtime that can be dropped on
a runtime worker. Install the stop/termination guard before awaiting
the construction handshake, and do not start the writer until the
owner acknowledges readiness. A failed construction/handshake
closes the domain and fails startup before serving; a dropped
startup observer cannot start a late writer.

All normal return paths, including the existing fallible Plugin,
credential-storage, usage, reconciliation and listener setup steps
after `open_persistence`, return through the outer async cleanup
postlude before releasing the Controller lock or reporting startup
success/failure. The normal `ControllerTasks::shutdown` ordering uses
the same owner, not a second runtime owner; finish is idempotent for
already-stopped components. Do not depend on reaching that normal
shutdown constructor after every `?`. On an early error stop any
started GC, close the writer's admission and use the existing bounded
drain/reap path before returning the error. Explicit cleanup waits
for a reaped terminal result (sent only after destroying the Runtime)
and joins the owner thread off primary runtime workers. On
cancellation/unwind the guard's Drop atomically closes admission and
signals emergency cancellation; the non-Tokio owner independently
retains/reaps both its own tasks and the registered main GC handle,
and retains its Controller-lock reference until actual termination.
Drop never synchronously joins or destroys a Tokio Runtime. There is
no self-retaining AppState/domain ownership cycle. Async fixtures
install the same owner and await its terminal/reaped witness, including
after fixture cancellation.

**Writer health and termination.** Keep the normal dispatcher and
runtime quiescence, telemetry drain and existing 10 s StoreWrite
drain window. The lifetime owner retains the writer JoinHandle,
RuntimeHealth, PersistenceHealth, StoreAckSink and a close-only handle
to the existing Store queue (obtained from its shared admission
state, not a second write queue). Close Store admission atomically
with the existing queue lock when its owning writer must stop.
The normal writer consumes the existing shutdown watch and drains
the accepted queue. Observe the retained handle by mutable reference;
a timeout must not consume/detach it. On a panic, unexpected exit or
drain deadline, close admission, set store-writer liveness false,
record one explicit degraded persistence failure with a static
termination reason (a writer-lifecycle health path, not a fabricated
successful batch or generic retry-exhaustion diagnosis), and fail
every outstanding ACK waiter through the original StoreAckSink.
An already failed writer cannot satisfy startup readiness. Late producers see the existing
closed-queue rejection and cancel their allocated ACKs as before.
A committed completion racing failure can win only through the
existing ACK registry; failure before observed completion is
uncertainty, never a successful ACK. Receiver Drop still accounts
for actually abandoned queue entries; retain known pending/retained
loss evidence instead of treating a timed-out drain as success.
A terminal guard covers
abort-before-first-poll, panic and other non-normal task exits;
normal drain does not record a spurious failure.

On a missed drain deadline explicitly abort and reap the retained
writer before normal runtime destruction. Use bounded cancellation
grace, at most two seconds for the combined GC/claim reap, two for
writer reap after a failed drain, and two for final runtime/thread
teardown, not more time for ordinary writes or a renewed drain
deadline. These are teardown watchdogs, not new operation timeouts.
If a non-cooperative synchronous call prevents cancellation or final
destruction, send a distinct fatal (not reaped) result, record fatal
teardown failure and keep admission closed. The Controller must not
continue serving or report successful shutdown: the top-level service
invocation terminates unsuccessfully under the existing process stop
boundary (Hawk's stop limit is 30 s, unchanged). Propagate the typed
fatal teardown disposition through `Cli::run` to the top-level main,
which exits unsuccessfully rather than waiting on the unreapable
domain or attempting to serve again. This fatal path is distinct from
normal errors and observed by a subprocess fixture. The owner thread
retains its Runtime and Controller-lock reference until real teardown
or process termination; do not use a timeout that leaks an active
runtime and unlocks a continuing Controller. The async fatal path
does not wait indefinitely for a blocked OS thread. Use a subprocess
fixture to verify unsuccessful process termination for an unreapable
task; normal fixtures release controlled latches and prove actual
task/thread termination. The
domain does not execute arbitrary external effects or detached
blocking jobs.

**One claim slot, through reaping.** The pure claim executor is a
private domain-owned single slot, occupied for handoff, running and
reaping; an empty slot plus an open flag under the same admission
lock is required to accept one request. No queued second claim, even
if an isolated caller is cancelled. The slot carries the original
owned operation arguments, one result endpoint and cancellation
identity. The domain supervisor (not an awaiting caller) retains the
claim JoinHandle and abort capability. At the actual first poll of
the claim, grant start under the same admission state: cancellation
or close that wins before the start grant prevents any poll of the
Store claim; after that linearization point cancellation aborts
the running task and preserves the existing rollback/uncertain-commit
rules. Dropping the caller's
ticket only requests cancellation; it cannot remove the slot,
detach the handle or release the permit. The supervisor joins the
actual task, including its future/transaction/connection Drop,
before reporting a completed result or permitting another claim.
If a next submitter arrives during reaping, return a retryable
execution-busy disposition; do not allocate or queue a second job.
SQLx's queued rollback/connection return remains the driver's
ordinary custody; keep the domain alive for cleanup, do not
claim that joining the task itself proves every SQL command
committed or rolled back. Test actual WAL release and subsequent
competing writer progress.

`close_claim_admission_and_join` atomically sets the slot closed,
cancels a not-started handoff and aborts/joins any active future.
The closed flag stays closed; no cancellation or completion can
reopen it. A lost result, panic or executor failure is distinguished
from an ordinary Store error/claim outcome. Re-raise a task panic
to the waiting original owner; if no waiter survives, report failure
and reap without synthesizing a result. Map cancelled/not-started/
domain-closed/uncertain completion to a typed execution-loss
disposition. Never run downstream Machine dispatch, lease release
or stale reschedule on a lost result. On the next sweep reread the
durable row and use the same lease/attempt and operation identity;
a committed but unobserved `purging` claim remains recoverable.
Keep the SQL error path and CAS semantics; re-enter the original
lane/error-counter scope on the isolated task (including fixture
scopes).

**Native GC shutdown.** Move the existing `native_conversation_gc::run`
task out of the fire-and-forget background abort array in
`server.rs::spawn_background_tasks`. The GC future stays on the
primary runtime; register its JoinHandle with the persistence
lifetime supervisor before allowing the first sweep, so there is
one retained reap authority even if the async serving caller is
cancelled. Startup/registration failure never leaves an unowned,
active GC. Use a stop signal and explicitly stop, abort if necessary
and await that handle at the `serve_axum` exit before persistence
teardown. Close the claim slot and stop sweep admission before
joining the GC; join/reap the isolated claim independently even if
the GC task drops its ticket. A closed-domain disposition
ends the current due-list loop immediately; check the stop signal
before each next row and before the existing first dispatch, so no
subsequent defer/claim/dispatch begins after stop is observed.
A Machine RPC racing shutdown after its existing dispatch boundary
remains an uncertain fenced claim; no fresh lease release is
invented. Both the main GC and the isolated claim must be reaped
(or the failure explicitly fatal) before the writer drain/domain
stop. Unselected backends keep direct claim execution and a locally
retained GC JoinHandle with explicit shutdown; no additional runtime. No new deletion scope
or transport changes.

### Bounded attribution

Add bounded, content-free attribution before selecting another
behavioral fix:

- Separate the shared portable origin by fixed call-site class and
  `Use` (vault commit/sign-in/refresh, registration insert/projection,
  release, worker event observation/projection, worker snapshot,
  command, usage dispatch and revocation; separate test/other class).
  Pass an explicit closed diagnostic enum to the existing admission
  wrappers and select a bounded static label at the existing owner
  UPDATE; no change to the SQL, binding predicates, retry, action,
  authorization or error handling. All portable labels share one stable
  prefix for comparable aggregate totals. Do not attach account,
  owner, Session/operation IDs, keys, arguments or dynamic strings.
- Extend the existing Machine pump observation with a fixed nested
  worker-event stage (advance gate, hydration, optional task/delivery
  admission/persistence, projection admission/settlement, ACK).
  Preserve the top-level phase/last completed slow phase, its existing
  timeout, order, retry and ACK behavior. No new per-event logs or
  parallel admission. Record only current elapsed subphase and bounded
  last slow completion in the existing timeout report.
- Use fixed, bounded maxima/counts in the existing five-minute
  SQLite observation/health evidence for artifact global-lock wait,
  file/directory fsync and the synchronous SQLite metrics-drain wall
  duration. Attribute only static caller classes and no artifact
  names/paths, data or identifiers. Measure wait/body separately.
  Add main-runtime worker busy/park deltas (finite worker count,
  baselined within the observed interval, missing if incomplete) beside
  existing late-tick/queue evidence. These are wall-clock bounds, never
  a CPU/scheduler diagnosis. Preserve marker completeness, original
  reader and error attribution, daily caps and <=6 MiB serialized
  daily-volume guard. If evidence points at a particular blocker,
  propose the narrower durable fix; do not move artifact publication
  or weaken GC pins/lock ordering merely because it is synchronous.

### Verification obligations

- Same real WAL fixture fails before, passes after: latch the actual
  writer-pump transaction after it obtains the WAL lock and before its
  next SQL progress. With the main application runtime blocked (not
  SQLx's driver), independently release the transaction latch. Prove a
  competing writer on a separate test execution thread makes progress
  before the blocked application scheduler releases. Repeat for the
  actual isolated pure purge claim. Check durable results, not tight
  wall-clock thresholds. Test both selected production placement and
  normal unselected fixture paths.
- Preserve event-batch rollback/replay, high-water/anchor/occurrence
  co-commit, failed-batch isolation, barrier/ACK and shutdown/restart.
  Preserve native purge claim/reference and lease/recovery contracts
  (fresh and recovered, no stale lease release, no external action on
  an uncertain outcome) and backend parity. Run selected-path fixtures
  with the actual persistence domain and verify scope propagation,
  observer origin and main-only timeout classification.
- Inject actual post-`open_persistence` startup failures before listening,
  constructor/handshake failure and outer async owner cancellation in
  the selected production path. Prove the exclusive Controller lock is
  retained until teardown and the domain thread, writer and health
  guards settle without a Runtime-drop panic or retained-task leak.
  Exercise graceful and missed 10 s writer drain using a fixture latch/
  clock: the missed deadline closes the original queue, records degraded
  and not-alive health, fails pending ACKs, rejects a racing late send,
  and aborts/reaps the retained writer, without acknowledging an
  uncommitted operation. Include panic and abort-before-first-poll.
- Test one-slot cancellation across a queued start, running SQL and
  reaping: use a Drop latch/witness and a competing submitter to prove
  a cancelled ticket never opens the slot early. Test before-start and
  close/submit races, cancellation around BEGIN/COMMIT/return, committed
  but unobserved result, actual rollback/WAL writer progress and
  original lease recovery. Stop the real GC during a claim and before
  another due row; prove the GC and domain claim handles are both
  reaped before writer/domain stop, no subsequent deferral or Machine
  dispatch, no false result or stale release, and no additional
  connections/jobs. Exercise unselected/fixture paths and a fatal
  unreapable-task subprocess; no leaked supervisor in a continuing
  Controller. Preserve read reservation tests.
- Exercise each bounded origin/stage marker and runtime/artifact timing
  using deterministic fixture boundaries. Preserve the existing
  fields' interpretation and combined daily serialized-volume cap.
  No extra content, per-event log stream or observer overhead that
  prevents timely work. Existing account/backend tests must pass,
  though no account admission semantics change.
- Compare hold phases by origin, main/control/content waits, terminal
  pool and busy timeouts, reader return-hook delay, runtime tick lag,
  Machine pipe timeouts/stages and browser bootstrap/reconnect
  observations under ordinary comparable pressure. Distinguish
  planned restart and incomplete evidence. If portable or reader
  custody remains delayed, identify the observed remaining path
  and report it rather than declaring the incident solved.

High-risk design review because durable writer and deletion-claim
execution ownership/lifetime change, obtain approval of this exact
digest before implementation. Implementation review with actual risk
and the owner's selected `antigravity/gemini-neon-high` (no Sol
escalation). Exact integrated complete gate, Controller-only activation,
health/version/Machine receipts, Vasco close and post-deploy evidence.
No account transaction-policy, active mutation-authority, worker/peer,
Machine pin/release, Web signal transport or unexpected-scroll changes.

## Delta

### ADDED req-rs7tq2: Measured SQLite persistence work has isolated execution custody

A serving Controller with writable file-backed SQLite runs its existing
sequential StoreWrite pump and at most one pure native-conversation
purge claim on one fixed, bounded persistence execution domain separate
from request/Machine I/O polling. The claim slot is owned by that
domain from admission through actual task reaping, not by its
observer. The original Store SQL, lease, queue and ACK owners remain
authoritative. Preserve original bounds, error attribution,
main/read-reserve budgets and PostgreSQL/unselected operation paths.
Do not move account admission actions, reference/external dispatch
effects or unrelated Store work.

The Controller's outer persistence-lifetime guard and the
non-Tokio domain owner share exclusive service-lock custody through
normal shutdown, every post-startup failure and async cancellation.
The owner retains the lock until actual termination, and retains
health, ACK and task custody including the main-scheduled GC's
reap handle. The Runtime is constructed/destroyed outside async
workers. Close admission before teardown; stop/join the native GC and
its independently tracked claim before the existing writer drain.
Keep the 10 s drain deadline; an unexpected writer exit or timeout
closes the original queue, records degraded persistence and not-alive
health, fails outstanding ACK waiters and explicitly aborts/reaps
the writer. Never detach the timed-out handle, acknowledge
uncommitted writes, or claim successful teardown if a task is lost.
Unreapable work is fatal to the Controller under the existing process
stop boundary. A lost claim result is distinct from durable settlement;
preserve its original identity/lease for recovery (req-6d2x7p).
Verify actual lock release and an independent competing writer's
progress while primary runtime polling is blocked, plus startup
failure, cancellation, reaping and existing durable contracts.

Retain bounded, static call-site attribution and runtime/artifact/
Machine-stage evidence under req-y10001, req-y10002 and req-v10003.
Preserve all SQL, authorization, owner-lock, runtime order and ACK
decisions. Remaining reader/admission/liveness delay is evidence to
investigate, not a claimed pass; no duplicate mutation authority or
active transport cutover.

- Verified-by: manual:Planned actual selected-path real WAL fail-before/pass-after and startup/teardown, claim-slot cancellation/reaping, writer-health/ACK, durable/reference/account contracts, bounded observations, complete gate and Controller receipt.

### MODIFIED req-y10001 @ sha256:47309ecea1dc: SQLite observation must preserve lock semantics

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

For a completed long hold, the same bounded detail and peak marker may
retain the longest observed PROFILE-to-next-STMT gap with the two
sanitized fingerprints and compile-time source sites. The optional
next-dispatch measurement bounds the next execution's first poll through
its trace start only when that poll follows the previous PROFILE.
When a single observed execution has a generation-matched return before
that next poll, retain its PROFILE-to-return bound separately (zero if the
result returned before PROFILE). Multi-statement, unobserved or incomplete
executions do not fabricate a return boundary. Estimate the gap's end on
the local observation clock from the monotonic trace timestamp.
For each single-handle read reserve, retain the largest observed latest
PROFILE-to-return-hook interval before the ordinary SQLx return ping;
clear pending observations at checkout and physical replacement. The
existing main sampler also retains its maximum scheduled-tick lateness
and sampled global runtime queue depth. These maxima use the same bounded
used-connection marker and requested receipt window, not new streams or
proof of a specific scheduler cause.
Measure observer action-handoff setup separately from the action body;
both are subsets of idle time. These are wall-clock phase bounds, not
attribution of pure CPU, scheduling or application execution. Omit
unavailable endpoints (including close without another traced statement)
rather than inventing a duration or source. No new record stream or
writer-policy change.

Retain fixed call-site classes for portable-account holds under their
stable origin prefix, without changing SQL, authorization or owner fences.
Within the same bounded marker retain separate maxima/counts for
artifact global-lock acquisition wait, file/directory fsync and
synchronous metrics-drain wall time, and main-runtime worker busy/park
deltas over correctly baselined intervals. Carry only static classes,
not identifiers, names/paths or content. Missing/incomplete measurements
remain unknown; do not interpret wall time as pure CPU or claim a
particular blocking task from aggregate coincidence. Preserve the
existing marker, detail/fingerprint/coverage bounds and combined
6 MiB/day serialized-volume guard.

Source: `components/sqlite-observe/src/hooks.rs`, `components/sqlite-observe/src/holder.rs`,
`components/sqlite-observe/src/action.rs`, `src/logs/sqlite_metrics.rs`.

- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_transaction_state_and_idle`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_contention_and_snapshot`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_returning_never_publishes_phantom_holder`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_labeled_begin_reaches_holder`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_action_guard_unwind_and_no_leak`
- Verified-by: `test:src/logs/sqlite_metrics.rs::sqlite_observe_peak_holder_survives_daily_detail_exhaustion`
- Verified-by: `test:src/logs/sqlite_metrics.rs::sqlite_observe_longest_interstatement_gap_identifies_actual_idle_boundary`
- Verified-by: `test:src/logs/sqlite_metrics.rs::sqlite_observe_previous_return_phase_distinguishes_caller_work`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_reader_handoff_is_not_sql_or_a_previous_lease`
- Verified-by: `test:components/sqlite-observe/src/reader_handoff.rs::sqlite_observe_reader_late_profile_is_cleared_at_checkout`
- Verified-by: `test:components/sqlite-observe/src/completion.rs::sqlite_observe_stale_completion_cannot_overwrite_newer_statement`
- Verified-by: `test:src/logs/sqlite_metrics.rs::sqlite_observe_reserved_pool_markers_coverage_and_legacy_saturation`
- Verified-by: `test:src/logs/sqlite_metrics.rs::sqlite_observe_daily_caps`
- Verified-by: `test:components/store/src/store/read_reservations/tests.rs::sqlite_read_reservation_open_recycle_and_independent_admission`
- Verified-by: `test:components/store/src/store/read_reservations/tests.rs::sqlite_read_reservation_freshness_and_failure_are_not_fallbacks`
- Verified-by: manual:Planned bounded static origin classes, artifact/metrics and runtime interval timing/coverage, actual combined serialized-volume regression.

### MODIFIED req-y10002 @ sha256:ffd627e1966e: Busy handling and separate process counters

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

When the selected pure persistence operation executes on the isolated
domain (req-rs7tq2), preserve the original operation/acquisition label,
main lane and driver error classification. Scoped error counters and
lane attribution travel with the actual isolated execution, including
verification fixtures. Do not add a second timeout population or
reclassify executor loss as a SQLite busy/acquisition error.

Source: `components/sqlite-observe/src/{hooks,timeout,origin}.rs`,
`components/store/src/store/observed_sql.rs`, `src/logs/sqlite_metrics.rs`.

- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_count_based_schedule`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_matches_bundled_default_retry_count`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_no_store_pragma_can_replace_the_handler`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_busy_without_handler_is_counted`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_process_counters_are_not_drained_with_pools`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_slow_acquire_carries_source_callsite`
- Verified-by: `test:components/store/src/store/observed_sql.rs::sqlite_observe_query_construction_retains_callsite_across_binds`
- Verified-by: `test:components/sqlite-observe/src/tests.rs::sqlite_observe_terminal_pool_timeouts_are_not_busy_and_keep_lane`
- Verified-by: `test:src/logs/sqlite_metrics.rs::sqlite_observe_pool_timeouts_are_separate_and_lane_attributed`
- Verified-by: manual:Planned isolated selected-path scoped lane/error/operation attribution and original timeout/busy classification fixture.

### MODIFIED req-v10003 @ sha256:0582f8371012: Explicit diagnostic loss and safe failure evidence

The tracing sink retains failure evidence independently of the stderr
filter without capturing agent content or credential bodies. Queue overflow
reserves a failure lane; storage failures, queue loss and incomplete shutdown
flush degrade coverage, rather than claiming missing records were persisted.

The Controller's local Machine runtime-tunnel writer failure reports the
receiver pump's current processing phase and elapsed time, and at most one
recently ended slow phase (two-second threshold, thirty-second lifetime).
For a worker-event phase, report the current nested processing stage
and its elapsed time and at most one recently ended slow nested stage
under the same two-second/thirty-second bound. Use finite static
classes for advance gate, hydration, task/delivery observation,
projection admission/settlement and ACK without changing the top-level
phase history. No per-event log stream or parallel admission.
The phase and stage names carry no Session, command or frame content. A reader waiting
for a frame or not polled by its executor is not itself proof of a slow SQL
statement or a lost remote socket.

Source: `src/logs/capture.rs`, `src/logs/reason.rs`, `src/logs/storage.rs`,
`src/remote_runtime/pump_observation.rs`,
`components/server-runtime/src/server/machine_connection.rs`.

- Verified-by: `test:src/logs/tests.rs::tracing_evidence_survives_disabled_stderr_filter_and_excludes_bodies`
- Verified-by: `test:src/logs/tests.rs::telemetry_write_failure_kind_and_sink_are_queryable`
- Verified-by: `test:src/logs/tests.rs::queue_overflow_keeps_the_reserved_failure_lane_and_reports_lost_evidence`
- Verified-by: `test:src/logs/tests.rs::storage_failure_is_visible_after_recovery_without_claiming_durability`
- Verified-by: `test:src/logs/tests.rs::incomplete_shutdown_flush_is_explicit_in_coverage`
- Verified-by: `test:src/observability.rs::frontend_performance_write_failure_records_cause_and_last_error_code`
- Verified-by: `test:src/remote_runtime/pump_observation.rs::runtime_pump_progress_attributes_pending_and_recent_ended_stall`
- Verified-by: manual:Planned bounded nested worker-event stage timing and real pump timeout-report regression.

### MODIFIED req-6d2x7p @ sha256:6eb4673193b1: Native conversation purge is a fenced outbox

Native conversations of hard-purged sessions are removed through a durable
outbox row whose `operation_id` is derived deterministically from Machine,
Provider, account, source session and native ID. Provider and account are
those of the session agent the native ID is attributed to, not the session's
current agent.

- A claim moves the row to `purging` only after rechecking every reference
  across every agent of every surviving session in the scope.
  Pinned rows wait in non-terminal `deferred`.
- An expired claim is reconciled under the same operation ID, never a new
  one.
- Settle, release and backoff compare `expected_attempts`, so a stale attempt
  cannot release a newer claim.
- A writer attaching a native ID that is already `purging` gets a terminal
  conflict.
- Completed rows are pruned after 7 days, and only once the source session is
  gone.
- For selected isolated SQLite execution (req-rs7tq2), the domain's one
  claim slot stays occupied through cancellation, task Drop and reaping;
  a lost execution/result is not a successful, deferred or definitive
  claim. It triggers no external dispatch, release or stale reschedule.
  Reread the durable row in the next sweep and recover any committed
  but unobserved claim under its original lease and attempt fences.
  Closing the domain stops sweep admission and joins both the GC task
  and its independently owned claim before persistence teardown; no
  later due row begins after stop is observed. A previously enqueued
  Machine operation retains the original uncertain-effect fence.

- Verified-by: `test:components/store/src/store/native_conversation_purges/tests.rs::h4_transactional_purging_claim_blocks_reference_writers_until_reconciled`
- Verified-by: `test:components/store/src/store/native_conversation_purges/tests.rs::sqlite_r4_f5_prune_retains_completed_row_while_source_session_survives`
- Verified-by: `test:components/store/src/store/native_conversation_purges/tests.rs::purge_scope_uses_each_agents_provider_and_account`
- Verified-by: manual:Planned domain claim-slot cancellation/reap, lost-commit lease recovery and native GC shutdown/stop-admission regressions.

## Verification

Design review call-b57a725p identified blanket portable relocation,
unclassified lost work, incomplete blocker attribution and fixture
scope propagation. The narrowed design excluded portable relocation.
Neon High call-fkaxcpwk reviewed snapshot 7d695d89d75d5195ea75d4b82de45764f7e22496:
execution scope and observation bounds sound; two high lifecycle
findings on early startup teardown, writer deadline health/ACK
custody and caller-only claim cancellation/unjoined GC, plus missing
Living Spec targets. This revision adds the explicit outer lifetime
owner, independent slot reaper, retained health/ACK/queue-close and
actual shutdown paths, corresponding regression requirements and
all affected normative deltas. Pending final high-risk design round
and exact owner approval. No production implementation or activation.
