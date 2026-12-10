---
description: Proposed single-writer Session command actor, durable admission receipts and incremental migration.
---

# Session mutation ownership (proposed)

Status: **design only, not approved or implemented**. This proposal supersedes
the long-term ingress portion of [lazy session residency](session-residency.md),
not the current phase-one implementation. It assumes the Store remains the
durable authority and the Controller remains the ordering authority.

## Problem and decision

Phase one separated cold history loading from metadata, but it did not separate
state ownership. Three review rounds exposed the same structural defect:
independent WebSocket, HTTP, timer, recovery, notification, Machine inventory
and worker-event writers acquire different locks and perform admission checks
before asynchronous work. Another writer can change the Session between check
and commit. Adding another check at a call site cannot establish an ordering
contract for its next call site.

Replace the mutable Hub Session API with **one ordered command executor for
each resident Session generation**. A command has one identity, one ordered
admission decision and one outcome. No external caller receives a mutable
Session, acquires the actor's lock or executes an independent check-then-write
sequence. Use a logical actor (a bounded serial mailbox plus an exclusive
state owner); a dedicated OS thread is unnecessary. Preserve the metadata
index as a separate read projection, rather than turning every retained row
into a mailbox or Tokio task.

## Command and ownership contract

Each submitted command carries the session ID, operation ID when authored,
caller/authority and observed identity or generation as applicable. The
router authorizes visibility before routing, and the actor verifies operation
authority and all mutable predicates against the state at its execution turn.
An unprivileged caller cannot submit internal Machine, timer or reconciliation
commands.

| Command family | Examples | Actor-owned effect |
| --- | --- | --- |
| Admission | Ensure resident, open/bootstrap snapshot, explicit resume | Select exact generation, load canonical bounded state, establish snapshot watermark |
| Pending work | Submit, edit, withdraw, clear queue, move or activate draft, steer reservation | Queue/draft transition, provenance, ID deduplication, operation receipt |
| Scheduled work | Schedule, reschedule, cancel, fire generation | Durable timer identity and current schedule, expired-event admission, queue transfer |
| Lifecycle | Trash reserve/commit/abort, restore, Clear, context change, reload, delete | Lifecycle/context generation, reversible reservation, writer fences |
| Runtime | Welcome inventory observation, Snapshot, WorkerEvent, command ACK, owner disconnected | Per-connection arrival and worker-epoch order, lifecycle/replay admission, cumulative acknowledgement |
| Reconciliation | Recover widget decision, reconcile managed-call anchor, credentials, Automation, pending runtime delivery | Durable evidence read followed by an ordered, conditional proposal, never an unchecked side effect |
| Projection | Snapshot, publish queue/config/list delta, retire idle actor | Immutable revision, publication watermark, durability and eviction eligibility |

Services own domain policy and durable ledgers (managed Calls, widget
interactions, Automations, credentials, Machine bindings); they submit
commands and receive typed results. The actor owns the Session's queue, hot
history, draft schedules, context, delivery/turn guards, lifecycle and
transcript order. A policy service may compute a candidate off-actor, but
committing it requires an actor command with the observed revision and
domain receipt. Existing source of truth and account/owner checks are never
relaxed.

The scheduler owns the global timer wheel only. Arm and cancel are effects of
a committed actor transition; a firing timer posts
`TimerDue(session, draft_id, schedule_generation, due_at)`. The actor verifies
the exact generation and eligibility and moves the row atomically. A stale
timer is a no-op. Trash reservation holds the schedule, abort re-arms it if
needed, committed Trash leaves it overdue, and restore posts a new ordered
eligibility command. Timer receipt and pending row transition share a durable
commit where required.

## Ordering and admission

The mailbox orders all mutation commands for one Session. It assigns a
monotonic command position for diagnostics and an immutable generation for
its loaded lifetime. Admission is not an exported Boolean; it is part of
executing a command. At its position, the actor checks that the current
Session exists, is visible to the authorized caller, is not closing or
reserved/committed Trash (except named allowed cancellation and restore
commands), has the correct context/runtime generation, and can perform the
requested mutation. It then applies or stages the transition without yielding
the mutable state to another writer.

Trash reserve is a command, not a separate lock acquired by another service.
Its receipt freezes conflicting mutations until exactly its commit or abort
command. Clear and ordinary queue/draft transitions are ordered against that
same reservation. A read performed before awaiting hydration grants no
mutation authority. A command queued before a Trash reserve may win; a
command whose admission follows reserve must be refused. On abort a command
may be retried with its original operation identity. Committed Trash cannot
be bypassed by a stale request, timer or deferred Store callback.

Machine ingress has a separate **connection-specific demultiplexer**. It
assigns a per-session ingress position as each frame arrives, before any
await or coalescing. Snapshot and WorkerEvent positions share one stream;
Welcome contributes an initial inventory position for each listed identity,
followed by buffered replay positions and later frames. A snapshot is never
allowed to overtake an earlier unadmitted event; it can compact only adjacent
snapshot observations when no intervening event, command ACK, reset or
generation boundary exists and the projection contract proves equivalence.
Broker placeholder is a typed observation, not a worker owner. Disconnection,
new connection token, worker replacement and Clear invalidate stale
positions using existing epoch fences. Cumulative WorkerEvent ACKs advance
only through contiguous committed observations in the admitted epoch. A
failed read for one Session cannot block demultiplexing or other resident
actors. Absence settlement consumes a per-session authoritative inventory
receipt, or an explicitly expired absence policy, not connection age alone.

At a mailbox head, a Store operation may await. The actor cannot process
other mutations while an indivisible transition awaits a durable acknowledgement;
a safe split operation first installs a durable/recoverable reservation,
then releases the actor, and later returns a completion command with the
reservation ID. Completion is checked against the current generation and
reservation, not assumed successful. No lock is held across an arbitrary
external service call; reads of other Sessions use their immutable projections.
Cross-session transfers use a small transaction coordinator that reserves actors
in sorted identity order with one transaction ID, commits the existing
atomic Store transaction, then projects its receipts. Never await one actor
while holding another actor's exclusive turn. Retry/abort must release both
reservations. Global folder operations use the same coordinator and explicit
scope, rather than a global lock that loads every transcript.

## Durable receipts, failures and read projections

Use an explicit result:
- **Accepted**: the transition is owned by the actor; when required by the
  command contract, the Store transaction and its receipt have committed.
  Dispatch acceptance means queued or staged work, not proof of a remote
  effect.
- **Duplicate**: the same operation ID and request fingerprint already has
  durable admission/outcome evidence; return that original receipt.
- **Rejected**: nothing was accepted; include a stable reason and retryability.
  A conflicting fingerprint is a rejection, never a duplicate. A pending
  or uncertain receipt is separately observable, not converted to accepted.

Durable state transitions update the Session row, pending-work/decision
settlements, relevant domain receipts and sequence watermark transactionally
where the contract requires it. Widget delivery settlement is separate from
UI decision retirement and transcript echo; a withdrawn accepted queue row
can never be regenerated by a recovery tick. Provider credential recovery
records failure identity and synchronized credential generation independently
of the native-home pin; Ready settles exactly that attempt. Call anchor repair
is an ordered proposal carrying the Clear generation and current eligibility,
and cannot recreate a dismissed Call. Automation deadlines are independent
of history evidence availability. In-flight dispatch, broker ACK and external
effects retain their operation IDs and uncertainty fences until observed or
reconciled.

The Store writer can batch independent sessions but must preserve every
session's admitted ordering and acknowledgements. Cache mutation and public
projection happen at one defined commit boundary. On failure, keep the prior
durable state or a recoverable reservation, emit a precise error, and do not
turn rejection into a success receipt. Never evict the only undurable state.
An actor processing an event may publish a live suffix only under the existing
write-behind durability contract, with its unpersisted watermark and explicit
recovery obligation; durable receipts cannot claim that suffix was committed.

The immutable Index projection serves existence, access checks, sidebar,
metrics and MCP metadata without loading an actor. Opening a transcript
subscribes before capturing its ordered snapshot watermark; subsequent
events are strictly newer, with no gaps or duplicates. Durable history reads
continue to page Store and overlay only the actor's immutable live suffix
when their contract requires it. Existing visibility, account separation,
artifact references, queue editing and PWA continuity contracts remain
unchanged.

## Cold admission and bounded work

A small registry entry per retained ID is sufficient to authorize routing.
The first command requiring mutable history installs one single-flight
admission token and a bounded pending mailbox for that generation, then
loads metadata and the existing bounded canonical tail. Other commands for
that session join the same flight and retain their arrival order; they do
not individually load or bypass it. A load result may be installed only if
the identity, index generation and durable watermark are still current.
A deleted or superseded generation refuses outstanding commands. A failed
read remains unavailable, not an empty transcript; cancellation of one
waiter cannot cancel the shared responsibility or permit a later command
to overtake its predecessor.

No actor exists for a cold session with no pending command or live pin.
Bound admission concurrency globally, mailbox length and bytes per session,
and total queued work. Reserve bounded priority capacity for lifecycle
completion and durable ACK processing without reordering accepted commands
within a session; fairness across sessions prevents a cold burst from
starving live work. For overloaded authored requests, refuse before admission
with a retryable receipt or wait for bounded capacity. For Machine ingress,
apply flow control, leave unadmitted events unacknowledged, and reconnect for
replay on buffer exhaustion. Never discard accepted commands or advance
ACKs beyond a blocked per-session position. Retain enough compact highwater
and inventory evidence to avoid materializing workerless placeholders.
An idle actor can evict only after no live pin, reservation, queued command,
undurable mutation or outstanding publication remains. Actor removal and
registry generation advance are atomic with new admission.

## Restart and recovery

Durable rows and receipts reconstruct the Index, live pins and pending
commands. A successful Controller or Machine reboot must converge with no
human action, following [reboot convergence](../requirements.md#reboot-convergence).
Do not replay uncertain external effects as new commands. Unsettled
reservations reconcile their durable receipt and epoch; completed receipts
restore the projection only. Machine reconnect resends inventory and
unacknowledged events; stale epochs cannot write to a replacement actor.
Persist timer generations and absolute deadlines, including overdue state
held by Trash. Actor failures are isolated; supervise and retry admission
or restart the actor from durable state without advancing its generation
until uncertainty is resolved.

Metrics: queue length/bytes and wait time by command class, rejected versus
duplicate outcomes, admission latency and single-flight joins, actor count
and pinned reasons, pending reservations, durable ACK latency, oldest blocked
runtime position, deferred timer count, and existing startup phases/RSS/list
payload. Bound high-cardinality dimensions; keep session IDs in sampled local
diagnostics rather than metric labels.

## Incremental route (each step independently deployable)

1. Document the command/result vocabulary and ordering invariants. Add
   deterministic contract tests around the existing production entry points,
   and an access ratchet enumerating legacy state mutation sites. No runtime
   behavior change.
2. Introduce a serial mailbox facade for one small domain (queue/draft
   commands and timers) backed by existing state and Store transaction
   writers. Route all its ingress through the facade; compatibility adapter
   calls the same command executor, never a second writer. Keep existing
   durable schema. Ship only after equivalence and both reservation orderings
   pass. Roll back through the same compatible receipts.
3. Move Trash/Clear and pending-commit ownership into that executor; use
   explicit reservation commands and transfer coordinator. Retire legacy
   lock-based writer entry points for the migrated domain; reject new
   bypasses using the ratchet. Maintain reader compatibility, add only
   additive migrations when needed.
4. Route Widget, Call, Provider and Automation recovery proposals through
   the same command boundary, with durable settlements and timeout semantics.
   Prove that recovery may read evidence concurrently but cannot apply a
   stale action, then remove each independent mutation path.
5. Move Machine demultiplexing to shared per-session ingress positions and
   ordered snapshot/event/ACK commands. Shadow compare only projections
   against the old path, never duplicate effects. Switch ownership by a
   generation fence, keep old-wire adapters. Roll back at a clean admission
   boundary with the same durable highwaters. Verify full reconnect and
   replay, including blocked cold session ahead of a surviving Busy worker.
6. Only after every mutating ingress has migrated, separate the full actor
   state from the index and retire synchronous full-state accessors. Enable
   single-flight cold creation and bounded idle eviction under explicit
   durable acknowledgement. Measure production cardinality, compare startup
   and first-open snapshots, and progressively remove legacy exemptions.

Each change is gated on exact integrated revision tests, reversible
component activation and observable receipts. None requires recycling
active Machine workers or changing their generation.

## Acceptance and adversarial tests

Use production WS/HTTP handlers, actual scheduler/recovery passes and
broker frames with controllable barriers and Store failure injection.
Assert conservation of queue/draft rows, identities, provenance, deadlines
and operation receipts, not just final counts.

- Trash reserve versus Clear, ordinary/notice withdrawal, archive transfer,
  bulk activation and due timer in both orders. A reserve that wins cannot
  consume the draft; a transfer that wins cannot be purged outside its
  transaction.
- Simultaneous cold first open, submit, Clear and delete: one load, coherent
  snapshot, deterministic ordered refusal or commit, no resurrection.
- Confirm paused widget, withdraw, reboot and repeat recovery ticks: no
  duplicate prompt; failed admission stays retryable.
- Machine Welcome and standalone Snapshot before/after WorkerEvent of the
  same session, including old epoch, new crash detail and failed first
  hydration. A later snapshot cannot overtake an earlier blocked event;
  replay ACK is contiguous. A second session's surviving Busy turn is
  reconciled even while the first is blocked; no false interruption.
- Delayed recovery evidence around Clear and credential refresh around a
  Ready transition; stale generations are rejected, same successful attempt
  never loops, and a new incident or generation can proceed.
- Durable writer failure, lost acknowledgement, actor cancellation, full
  mailbox, Machine reconnect and Controller reboot: no duplicate effects,
  no lost ownership, no discarded accepted writes, bounded memory.
- Production-sized index with 1,000+ cold sessions: zero eager tail reads
  for idle rows, bounded per-session ingress, and on-demand snapshot
  equivalence.

The remaining round-three ordering findings (3 and 6) and earlier H1–H4
failure classes are addressed structurally: there is no external mutable
Session writer, no authority acquired before hydration, no independent
queue extraction/submission, and no parallel snapshot/event projection.
Acceptance hinges on retiring the bypass APIs, not merely adding a mailbox
next to them. This proposal deliberately does not claim those changes are
already implemented by the hotfix.
