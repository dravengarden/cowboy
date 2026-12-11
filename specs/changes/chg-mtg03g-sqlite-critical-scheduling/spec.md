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
primary HTTP/WS/Machine runtime, with a fixed two-worker Tokio runtime
(one sequential StoreWrite pump and at most one live pure purge claim).
No per-operation runtime, new producer/queue/handle budget,
user-configurable thread tuning or generic SQL executor. The two
existing application owners remain authoritative; this is execution
placement, not additional transaction authority.

1. Move the **entire existing StoreWrite pump**
   (`run_store_writer_with_floors`) including its existing shutdown
   watch, ACK sink, reducer, pending dependencies and retry policy onto
   that domain from `open_persistence`. Retain the same JoinHandle
   supervision, health, queue backpressure and acknowledgement ordering.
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
   serial due-list loop provides a finite submission bound (no second
   independent sweeper, generic job admission or replay queue).
   Only this DB operation moves: keep the authoritative fresh/recovered
   claim outcome, pre/post-claim Hub checks, external dispatch,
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

### Lifetime, failure and observation

Own the persistence runtime at Controller startup/shutdown, outside an
async Runtime destructor. If runtime start fails, fail readiness before
serving. Retain and supervise its task handles; no detached
`spawn_blocking` job or unbounded executor. On shutdown stop admission
from the sweeper, cancel/join its outstanding pure DB future before
stopping the domain, and retain the existing writer drain and deadline
(10 s). On failed drain record the existing writer health failure,
cancel the remaining task/runtime work, and do not claim a successful
drain or ACK uncommitted work. Do not block a primary runtime worker
waiting for the isolated runtime to be destroyed.

The pure claim job must have abort-on-drop ownership held by its
caller. A dropped caller cannot leave a queued claim that later starts;
an already begun SQL transaction follows the original rollback or
uncertain-commit semantics. A panic unwinds to the original task owner;
domain closed/not-started/canceled/unknown commit outcomes carry a
typed execution-loss disposition, not a definitive claim result.
Never run downstream Machine dispatch, lease release or stale
reschedule on a lost result. Reread durable state at the next
sweep; a committed but unobserved `purging` claim remains recoverable
using the original lease/attempt fences. Keep the original SQL error
path and CAS semantics. Explicitly test cancellation around begin and
commit and shutdown while a SQLx command is in flight. Preserve the
original acquired connection/pool and lane/driver error scope;
fixture-scoped counters must be re-entered on the isolated task, not
silently bypassed by a new runtime.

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
- Inject start failure, queued cancellation, cancellation/panic while
  claim in flight and shutdown at the existing writer deadline. No
  new activity after caller cancellation before begin, no false
  settled report if SQL already started, and no leaked runtime or
  abandoned task able to dispatch an external effect. No extra
  connections or queues. Preserve read reservation tests.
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
from request/Machine I/O polling. The pure claim uses the existing Store
method from acquire through commit/rollback, submitted serially by its
existing sweeper. Preserve original owners, bounds, SQL/lease/ACK and
durability semantics, error attribution and main/read-reserve budgets.
Do not move account admission actions, reference/external dispatch
effects or unrelated Store work. Cancel or drain within existing
shutdown ownership and report execution loss distinctly from committed
results. Never dispatch or release a purge claim whose result was lost;
recover its durable identity via the original claim lease. Preserve
PostgreSQL and unselected paths. Verify actual lock release and an
independent competing writer's progress while primary runtime polling
is blocked.

Retain bounded, static portable transaction call-site attribution,
nested Machine worker-event timing, main runtime and artifact/metrics
I/O phase bounds with existing observation coverage and volume limits
(req-y10001/req-y10002). Preserve all SQL, authorization, owner-lock,
runtime order and ACK decisions. Remaining reader/admission/liveness
delay is evidence to investigate, not a claimed pass; no duplicate
mutation authority or active transport cutover.

- Verified-by: manual:Planned real WAL before/after isolated writer and claim fixtures, cancellation/shutdown and existing durable/account contracts, bounded observations, complete gate and Controller receipt.

## Verification

Design review call-b57a725p (previous proposal) confirmed the event
writer scheduling boundary, challenged blanket portable relocation,
unclassified dropped work, incomplete blocker attribution and fixture
scope propagation. This revision excludes portable relocation,
retains one bounded domain and pure claim only, specifies cancellation,
typed outcomes, scoped fixtures and content-free attribution. Pending
review of this revised design and exact owner approval. No production
implementation or activation yet.
