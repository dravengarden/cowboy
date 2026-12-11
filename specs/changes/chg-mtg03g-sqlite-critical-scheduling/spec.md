# Keep SQLite write-lock lifetimes off the Controller request scheduler

## Symptom & Reproduction

Hawk on 2026-12-11: the original 04:15–05:50 UTC Controller window
had 209 slow shared-pool acquisitions (maximum 10.979 s) and 12
Machine runtime-pipe writer timeouts. The Desktop reported repeated
reconnects and slow bootstrap; these counts undercount offline clients.
The completed chg-3357xx committed-read reservation removes the
WAL-writer/reader admission dependency, but not the remaining execution
scheduling dependency. The main pool now has ten handles; each committed
read lane has one, with the same existing timeouts.

The 09:18:40–10:23:35 UTC post-reservation window had 226 main, 287
control-reader, one content-reader and three unattributed slow acquisition
warnings (maximum control wait 16.088 s, main 12.419 s); no observed
terminal pool timeout and three Machine runtime-pipe writer timeouts.
The named Desktop bootstrap/upgrade/abnormal-close observations were
absent in that window; mobile still reported nine slow bootstraps and
six abnormal-close/error pairs. Evidence delivery is incomplete. The
control-reader SQL execution histogram for 09:38:24–09:43:24 contains
1,561 statements totaling 68.498 ms, maximum occupied bucket <=2.097 ms.
Thus a physically separated committed reader can still wait seconds
outside its SQL execution.

The retained exact hold exemplars are especially useful:

- `native_conversation_purges::claim_sqlite`: 4,384.966 ms hold,
  0.535 ms SQL, 4,381.894 ms from BEGIN IMMEDIATE
  (`components/store/src/store/native_conversation_purges/queries.rs:459`)
  to the immediately following SELECT (:460); next dispatch 0.010 ms.
- `sessions::upsert_event_batch`: 6,580.059 ms hold, 0.569 ms SQL,
  5,846.782 ms from the high-water UPDATE
  (`components/store/src/store/sqlite.rs:4678`) to COMMIT (:4730);
  next dispatch 0.024 ms. Another 3,284.207 ms hold has 3,202.098 ms
  from BEGIN (:4653) to the first event UPSERT
  (`components/store/src/store/turn_cache_facts/queries.rs:298`).
- `provider_accounts::portable`: 3,450.499 ms hold, 4.589 ms SQL,
  76.107 ms in the measured action, 3,187.386 ms between the owner's
  revision no-op UPDATE and the immediately following SELECT
  (`components/store/src/store/provider_accounts/portable.rs:254–258`,
  macro call site :309); next dispatch 0.029 ms.

These are completed interval peaks, not a complete distribution. They
pin long lock custody outside SQL, not a particular operating-system
scheduler algorithm or a specific blocking Tokio task. At 10:22:13
a control-reader wait was 7.412 s under host CPU PSI some avg10 up to
47.65%; the four Controller runtime workers had about 10.1 CPU-seconds
and 3.4 runnable-wait seconds across the matched ~8 s window. There was
no process CPU quota or throttling. CPU pressure contributes; the
individual worker samples do not establish that all four were blocked.
The new Controller `e854d9fbfa62ba083b196033f01901f61d1f96e7`,
receipt `1796985476464167147-e854d9fbfa62` (10:38:04 UTC), adds the
bounded req-y10001 phases. Its first interval (receipt 10:42:57.447)
pins a 5,730.560 ms event-batch hold, 1.951 ms SQL. The longest gap
ended at estimated local 10:40:42.133, between two event UPSERTs at
`turn_cache_facts/queries.rs:298`: gap 4,811.387 ms,
**previous PROFILE→observed return 4,810.749 ms**, next
first-poll→STMT 0.597 ms, residual 0.041 ms. In that interval the main
sampler's maximum scheduled-tick lateness was 7,374.370 ms, sampled
global runtime queue depth 10; reader PROFILE→return-hook maxima were
950.605 ms control and 177.255 ms content. Within 10:40:34–10:40:46
there were 37 main and eight control acquisition warnings, maximum
7.343 and 6.654 s respectively. Only 283 of roughly 300 scheduled
sampler ticks were observed; 39 detailed outliers were discarded.
These field observations establish delayed execution return and runtime
progress while the lock was held, not a pure SQL, caller-work or
particular kernel scheduling duration. Do not infer that the reader's
max return-hook delay accounts for its entire queue wait.

The next retained interval (receipt 10:47:57.425) confirms the
portable boundary itself: 6,107.271 ms owner hold, 3.175 ms SQL,
8.273 ms in the action, 15.626 ms action setup; gap 6,008.285 ms,
prior return 6,008.151 ms, next dispatch 0.124 ms, residual 0.010 ms,
at the same owner UPDATE→SELECT macro boundary (estimated gap end
10:46:28.856). The two-interval main sampler maximum lateness is
8,106.525 ms; the control-reader return-hook maximum is 6,224.665 ms,
content 177.255 ms. A control handle can therefore remain in
asynchronous custody for seconds with a finished SQL PROFILE, despite
being physically independent of the writer. This is a measured
remaining read-lane scheduling defect; the draft's writer isolation
must not be mistaken for the complete read/liveness remedy.

## Root Cause

The full SQLite transaction futures execute on the same Tokio scheduler
as Product HTTP/WS, Machine runtime I/O and background work. A SQLite
worker can finish BEGIN or a statement and own the write lock, while the
caller waits to return from that execution or to be scheduled before
issuing the next trivial statement. SQLx's SQLite BEGIN acknowledges
the result through its worker channel; the next application poll is
necessary to proceed. The direct BEGIN→SELECT and UPDATE→SELECT
boundaries above have no long SQL or intentional application operation
between them. Increasing the pool or timeouts cannot remove this lock
custody dependency. Shrinking the portable owner lock or moving the
action outside it would instead break its correctness fence.

The event write-behind owner is currently spawned on the request
runtime at `components/server-runtime/src/server/startup_restore.rs::open_persistence`.
It also performs bounded event reduction/serialization and artifact
filesystem work on that runtime. The existing single writer queue and
its ordering, retries and acknowledgement/barrier policy are correct
owners; introducing another mutation authority would be the wrong fix.
The purge claimant and the portable action have independent existing
transaction owners.

The Machine writer timeout is an internal Controller UnixStream frame
write (`components/server-runtime/src/server/machine_connection.rs::write_machine_runtime_frames`),
not evidence of a failed public route: its consumer
(`src/remote_runtime.rs::connected`) processes WorkerEvent frames
and durable handoffs in order. A slow processing phase can backpressure
that pipe. Keep the existing ordering, acknowledgement and timeout
semantics. Reader-return delays and request-scheduler liveness remain
separate acceptance measurements, rather than pretending the reserved
read lane or an isolated write owner proves end-to-end responsiveness.

## Fix & Regression Guard

### Scheduling domains, not new mutation owners

For a Controller with a writable file-backed SQLite Store, own two
fixed dedicated async execution domains for the existing work. One
single-worker runtime hosts the existing StoreWrite pump as a whole;
a separate single-worker runtime hosts only the complete measured
purge-claim and portable-account transaction futures. Construct the
domains once at startup; no per-operation runtimes, configurable
thread-count tuning, new database files, handles, queue, retries,
writer actor, public query interface or mutation admission. Keep
PostgreSQL, memory/explicit read-only Store, CLI migration paths and
unselected operations on the existing execution path. Do not move
Machine dispatch, Hub projection, outbound transport or all application
tasks to either domain.

1. **Write-behind:** move the existing owner future at its Controller
   spawn boundary. Keep the same StoreSink/receiver, pending per-Session
   lanes, byte/item limits, reductions, fences, durable event/anchor/
   occurrence/high-water transaction, error classification, retries,
   clear/settlement barriers and commit acknowledgement. Preserve its
   actual startup/shutdown/health custody, including a failed task and
   shutdown deadline; the lifecycle owns the dedicated runtime until
   the existing writer has drained or reported its explicit unresolved
   shutdown. No second writer or detached background task. Synchronous
   preparation/file work now belongs to this dedicated owner, not a
   Product request worker. Do not reorder artifact durability/pinning or
   the purge-reference guard in this change.
2. **Purge claim:** select only the SQLite DB claim in
   `native_conversation_purges::claim_sqlite`. Reserve a main-pool
   handle by its existing bounded FIFO acquisition *before* taking a write
   lock; transfer its owned handle plus owned operation arguments to the
   critical-transaction domain. Run the same immediate transaction,
   reference checks, exact lease/attempt CAS, recovered disposition and
   commit/rollback as one future there, and return the same result to the
   existing claimant. The caller's pre/post-claim Hub rechecks,
   Machine dispatch, uncertain-effect reconciliation and writer-side
   reference fences remain unchanged (req-6d2x7p). Never move a partial
   transaction to the domain after BEGIN.
3. **Portable admission:** for the measured `with_portable_account`
   path only, use the same owned main-pool-handle pre-admission and
   isolated complete SQLite transaction. Audit every call site and make
   the input/predicate/action/result owned and typed where needed:
   `Use::Commit`, `SignIn`, `Insert`, `InsertWithEnrollment`,
   `Existing` and `Observe`. Do not evaluate a stale `serves`
   predicate outside the owner lock. Keep all existing owner/account/
   exact Session binding, current availability, generation/identity,
   enrollment, revocation and account-control checks, the bounded
   non-reentrant action, and commit ordering intact. Do not change the
   account registry SQL, login/selection transaction policy, vault
   semantics, scopes, or response/receipt meaning. Return the owned
   result and enrollment projection to the original caller only according
   to the original committed-operation contract; no authority is handed
   to a second owner. Keep the original PostgreSQL behavior and parity
   tests. No expansion to unrelated account transactions without fresh
   measured evidence and separate scope review.

The physical handle is the admission bound for each isolated
per-transaction job: no new semaphore wait followed by a renewed
pool timeout. Waiters acquire from the original main pool before
dispatch and do not own the WAL writer while waiting for scheduling.
At most the existing main handle budget can be in isolated transaction
custody, and there is only one existing write-behind owner. The two
committed read lanes and their exact admission/failure rules remain
unchanged (req-v8rdhq). If the main runtime itself is starved before
dispatch or after completion, an isolated job can still free the
write lock; it must not claim that response delivery is instantaneous.

### Lifetime and cancellation

The existing operation owner keeps a completion/cancellation guard for
each moved transaction. A caller dropped before dispatch cannot leave
an admitted job. An abandoned or cancelled operation must not gain a
new opportunity to begin or invoke its action/commit: check that guard
before begin and before the existing irreversible action/commit boundary
and drop the same transaction future on cancellation. Do not turn a
borrowed caller into an uncancellable detached task; do not use unsafe
lifetime extension, `block_in_place`, or an unbounded blocking queue.
A SQL command/action already started at the existing boundary retains
its existing uncertainty/rollback/receipt semantics, original operation
identity, and reconciliation; no automatic retry under a new identity.
The isolated runtime must not wait on the caller to commit or roll
back. Preserve the actual durable-operation owner rather than cancelling
an independently owned operation merely because an HTTP observer has
gone away. Document and test the cancellation linearization for each
portable action type before enabling that path.

The Controller owns both runtime lifetimes, retains the writer/operation
health and completion handles across shutdown, and cancels/drains them
with the existing operation owners. A failed runtime start fails
Controller startup before serving; a lost task cannot silently be
treated as committed. Runtime shutdown cannot deadlock the main
runtime or indefinitely postpone process exit. No account material,
principal IDs or operation data in added diagnostics.

### Verification obligations

- Real file-backed WAL controlled regression for the actual writer pump,
  purge claim and portable admission paths. Establish a test-only latch
  after SQLite has begun holding the writer; block the primary
  application scheduler without blocking the separate SQLite driver.
  Release the latch independently. An independent competing writer
  must see the original committed state and make progress **before the
  blocked application scheduler is released** after the isolated owner
  commits/rolls back. Run the same paths before the fix and prove the
  before-release assertion fails. Use bounded watchdogs, not wall-time
  performance thresholds. Confirm main handle count, one owner and no
  extra admissions; read reserves still operate under the real WAL
  contention fixture.
- Verify normal and canceled admission, cancellation before begin,
  while waiting on the lock, after begin/before action, and around
  action/commit completion. Preserve exactly-once durable results,
  error classes, cancellation/uncertainty receipts, owner disable/
  revocation and binding races, enrollment output and action failures.
  Run all existing portable account and backend parity contracts.
- Preserve fresh/recovered native purge claim outcomes and reference
  writer fencing; no release of a newer claim or completed durable
  state on an uncertain effect. Preserve event-batch rollback, replay,
  high-water/anchor/occurrence co-commit, failed batch isolation,
  barrier/ack/shutdown/restart contracts. Verify the scheduler transfer
  does not add an authority or bypass any of these.
- Measure runtime handoff phase evidence, reader returns, sampler lag,
  pool waits and terminal timeouts, holder peaks, Desktop/mobile
  reconnect and bootstrap observations and Machine runtime-pipe
  timeouts before/after under ordinary comparable host pressure.
  Report incomplete coverage and planned restart separately. If a
  reserved reader still has seconds of scheduler/return delay, or the
  Machine pump still cannot make progress, do not claim that the root
  incident is solved; attribute and design a separate narrowly measured
  read/liveness execution fix. Do not raise timeouts, relax fences or
  bypass the writer.
- High-risk design review and owner approval of this exact digest before
  any production transaction changes. Declare the justified high risk
  for implementation review and use the owner's current preferred
  reviewer, antigravity `gemini-neon-high` (no Sol escalation without
  explicit owner request). Then the exact integrated complete gate,
  Controller-only release and actual receipts/health/version/Machine
  presence, Vasco close and post-deploy evidence. No change to the
  paused mutation-authority work, Machine/worker pin or releases, Web
  transport/signal work or unexpected-scroll fix.

## Delta

### ADDED req-rs7tq2: Measured SQLite write-lock owners have isolated execution custody

For a Controller using writable file-backed SQLite, the existing
write-behind owner executes on its dedicated bounded runtime. Measured
native-conversation purge-claim and portable-account admission
transactions execute from BEGIN through commit/rollback on a separate
fixed critical-transaction runtime, admitted by an owned main-pool
handle acquired before writer custody. Their original action, fencing,
cancellation, result and durable-operation owners remain authoritative.
Maintain the existing main and read-reserve handle budgets, FIFO pool
acquisition, timeouts, rollback and settlement semantics; no detached
effect, new mutation authority or new generic SQL port. Preserve
PostgreSQL and unselected paths. Runtime failure and shutdown retain
explicit completion/health custody. Verify actual lock release and
competing writer progress while the primary request scheduler is
blocked, plus existing storage, reference and account invariants.
A remaining reader-return or request-liveness delay is a separate
observed failure, not a claimed pass.

- Verified-by: manual:Planned real WAL before/after scheduler-isolation fixture, cancellation and writer/reference/account contract tests, complete gate and Controller field receipt.

## Verification

Pending design review and exact owner approval. The cited observations
identify the scheduling custody boundary, not a completed isolation
release.
