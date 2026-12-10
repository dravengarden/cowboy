---
description: Proposed single-writer Session command actor, durable admission receipts and staged migration.
---

# Session mutation ownership (proposed)

Status: **design only, not approved or implemented**. Revision after design
review round 1. This supersedes the long-term ingress portion of
[lazy session residency](session-residency.md), not the shipped phase-one
implementation. The Store remains the durable authority; the Controller
owns ordered admission. Code references below refer to the inspected base
`548249dea`; they describe existing behavior, not completed migration.

## Problem and decision

Independent WebSocket, HTTP, timer, recovery, notification, Machine inventory,
worker-event and Store writers acquire different locks and make admission
decisions across awaits. Adding another call-site check cannot guarantee
ordering. Three implementation reviews exposed this same defect. Residency
also makes an unnecessary first-touch expensive: a background sweep or a
legacy full-bootstrap reader must not make the entire index resident.

Replace the mutable Hub API with **one ordered Session mutation authority
per logical session**, initially a compatibility command boundary over the
existing state, ultimately a bounded serial mailbox and exclusively owned
resident state. A dedicated task or full actor is not necessary for an idle
cold session. The registry provides a small metadata record, revision and
reservation routing; metadata-only commands execute through the same logical
authority without loading the transcript. A full actor exists only while
resident. No caller obtains a mutable Session or independently checks and
changes an admission predicate.

## Command and ownership contract

A command carries session ID, scoped operation ID and request fingerprint
when authored, caller/authority, and the applicable observed revision,
context/worker epoch or reservation ID. Authenticate and authorize visibility
and operation scope before routing, and check current mutable eligibility at
execution. Unprivileged callers cannot synthesize Machine, timer, or recovery
commands. The actor returns a typed result and publishes immutable
projections. Policy services may do read-only preparation off-actor, never
commit actor-owned fields from their stale observation.

| Family | Examples | Responsibility |
| --- | --- | --- |
| Index/lifecycle | Admission, rename, placement, Trash reserve/commit/abort, restore, delete claim | Logical revision, authority, topology and exact reservation; no history load for metadata-only effects |
| Pending work | Submit, edit, withdraw, clear queue, move/activate draft, steer, release dispatch ownership | Pending rows, provenance, identity, editing, delivery/turn and dispatch guards, receipt |
| Schedules | Schedule, reschedule, cancel, due, register/resume timer | Durable schedule identity, generations, due ownership, pending transfer |
| Context | Clear, reset, fork, replacement, reload | Context/worker fences, widget ordering and ledger generation, native binding revision |
| Runtime | Welcome, Snapshot, WorkerEvent, command ACK, disconnect | Ordered ingress, lifecycle observation and durable replay progress, command correlation |
| Recovery | Widget decision, Call anchor, credential recovery, Automation, delivery/cleanup | Conditional proposal against durable candidate and generation, receipt |
| Projection | Snapshot, publish queue/config/list, admit tail/evict | Immutable version, publication and durability watermark |

Services continue to own their *domain* ledgers and policy. They may only
write an actor-owned row, setting, or other admission predicate using the
authority's commit API, or an actor-issued transaction reservation as
described below. Domain ledger writes unrelated to admission remain outside.
The registry is not a second writable Session. Every view is derived from
the same committed revision or an explicitly marked live suffix.

### One ordering boundary, including legacy and Store writers

The serial turn covers **all** writers of shared predicates, not just queue
entry points. Admission checks and stage/commit are one turn, unless a
durable reservation explicitly fences intervening operations. In particular:

- Status updates and their consequent drain are one transition: compute
  eligibility and select the exact admitted dispatch row with its original
  provenance, not a subsequent arbitrary queue head. Today
  `src/core.rs:3640-3759` changes status, writes/pushes a lifecycle event and
  separately calls `drain_head`. Its ordinary, runtime, and recovery callers
  must share the boundary before any of them can migrate separately.
- A dropped `DispatchOwnership` currently mutates `dispatch_pending` under
  the sessions lock (`src/core.rs:485-493`). Replace Drop's mutation with an
  epoch-scoped release signal on a reserved control lane; the actor performs
  the compare-and-release. Drop must not block or silently lose the signal.
  A bounded ownership slot per active dispatch holds a coalescible release
  bit until consumed; durable reservations and recovery cover process death.
- Clear, widget publication/decision delivery, anchor dismissal/repair,
  notice settlement and prompt submission must co-migrate their ordering
  contract. Clear currently takes widget order before runtime preparation
  (`components/server-runtime/src/server/client_commands/clear.rs:47-86,98-117`);
  widget recovery holds widget order then pending-commit lock
  (`components/server-agent-api/src/server/agent_api/widget_interactions.rs:172-201`).
  Keeping either as an independent writer after cutover risks stale commit
  or lock inversion. The ordered Clear reservation captures the widget/
  transcript generation and worker fence; its atomic transaction advances
  the generation, clears eligible rows/anchors and settles the receipt.
  Competing widget/anchor proposals revalidate that generation and dismissal
  in their own reserved commit, never resurrect cleared data.

**Lock protocol:** no external caller may await the authority while holding
a Hub, pending-commit, widget-order, folder, Provider fence, DB transaction,
or any lock the authority/its completion needs. An exclusive turn may await
a bounded local Store commit whose writer does not call back into the actor.
Long I/O (remote stop, authentication, hydration, cross-domain transaction)
uses prepare/reserve, release turn, await externally with no such lock, then
complete or abort through the authority with exact reservation identity.
Adapters and RAII cleanup enqueue commands or mark control slots, never
take another actor's lock. Document the lock order at each compatibility
boundary and test the cycles with barriers.

The initial migration is a **complete writer inventory and shared boundary**:
a generated/checked manifest of (field or setting prefix, owning authority,
Hub method, Store writer/SQL transaction, handler/recovery/Drop/timer
entry, temporary adapter, retirement step). At minimum include:

| Actor-owned durability scope | Existing evidence / entry points to inventory |
| --- | --- |
| Session lifecycle, native ID, placement, pending JSON, config, seq/event log | Store API `components/store/src/store.rs:1661-1795`; persistence dispatch `components/server-runtime/src/server/background_jobs.rs:744,859,879`; startup pending repair `startup_restore.rs:164` |
| Draft archive/import, restore, notice withdrawal and pending ownership | `components/store/src/store/draft_documents/atomic_transfers.rs:617-664`; `components/store/src/store/managed_calls/notice_delivery.rs:595-640`; direct pending write `components/server-runtime/src/server/draft_documents/trash_routes.rs:359` |
| Session-scoped settings (context/fork, dispatch and delivery holds, native release/credentials, steer, continuation, lineage/sidebar, deletion, schedule, recovery markers) | `components/store/src/model/settings_keys.rs`; `components/server-runtime/src/server/session_context/fork.rs:238`, `session_api/sidebar_detach.rs:66-75`, `sol_delegation.rs:70`; `components/server-agent-api/src/server/agent_api/control/apply.rs:342`; generic Hub/Store setting writers |
| Domain transactions touching session rows or admission predicates | `components/store/src/store/provider_accounts/logins/native_admission.rs:224-313,401-553`; widget generation/order `components/store/src/store/session_widgets/order.rs:88-125` and `clears.rs:9-44`; Call/Automation/execution admission, dispatch evidence, deletion, create and placement transactions |

The manifest is a required implementation deliverable, not a claim that
the table is exhaustive. Audit both backends, raw SQL, direct Store calls,
setting-prefix writes, callbacks and implicit writes, including startup and
repair paths. Startup may repair before accepting ingress using the same
durable expected revision contract. Once wired, prohibit new bypasses by
module visibility, typed field-specific transaction capability and static
writer/SQL/setting-prefix ratchets; permit reads freely. Direct Store
transactions are not forbidden if necessary for atomic domain invariants:
they require an actor-issued, scoped reservation carrying expected durable
session revision(s), context/epoch, allowed fields and operation fingerprint;
the transaction checks/consumes it and writes its receipt atomically. The
actor projects the receipt before releasing the fence. A domain cannot
mint this capability or change an actor-owned setting by a generic put.
Out-of-process writers, migrations and restore tools have an explicit
offline/fenced compatibility mode, never race a serving writer.

## Ordering and admission

Each logical Session has an ordered command position for diagnostics,
durable mutation revision and context generation. These are distinct from
the resident actor incarnation (which changes on eviction). The authority
checks current predicates at the execution position. A pre-hydration read
grants no mutation right. An accepted, conflicting command either commits
before a reservation or cannot interleave with it. Completions match the
exact reserved revision and ID. No arbitrary later command may bypass an
unsettled admission. Durable completion and disjoint metadata reads may
progress while a long external effect is reserved.

### Eligibility is command-specific

Apply visibility/operation authority in addition to the following
lifecycle policy. This is a contract to preserve existing exceptions, not
a blanket "not Trashed" predicate. See
[Sessions and folders: Trash](../sessions-folders.md#trash),
`components/server-auth/src/server/http_policy.rs:967-978`,
`components/server-runtime/src/server/client_commands.rs:102-116`, and
`src/core/session_trash.rs:120-134,684-718`.

| Command | Normal | Trash reserved | Committed Trash | Closing/deletion claimed |
| --- | --- | --- | --- | --- |
| Inspect/list/history/open | Read; open does not invent work | Read only; no wake | Read/open inspection only; no wake | Authorized inspection until durable deletion; no wake |
| Rename/metadata edits | Authorized, revision checked | Conflicting edits retry after settlement; nonconflicting reads allowed | Authorized rename; placement/restore uses topology contract | Reject new edits |
| Submit, activate, edit/remove/reorder pending work, config/reload, Clear | Usual domain eligibility | Retryable refusal except explicit cancellations below | Reject user mutation/dispatch; preserve parked rows | Reject new work |
| Cancel turn/subagent/submitted prompt; clear queue-editing token | Allow scoped cancellation | Allow narrowly defined cancellation/release (must not admit/dispatch new work) | Allow existing cancellation and unmount cleanup | Only cleanup/stop/release fitting current deletion intent |
| Schedule due (draft) | Atomic due transfer when eligible | Retain due schedule, retry after abort | Overdue, retain draft; no activation | Cancel/settle with deletion receipt |
| Schedule due (wakeup) | Durable transfer to queued prompt | Retain due occurrence until reservation settles | Preserve admitted wakeup queued, never dispatch | Settle cancellation with deletion |
| Trash/restore | Reserve if current status, worker/turn and domain pins permit | Only matching commit/abort, no second conflicting reserve; retry deletion/restore | Restore exact Trash epoch unless closing; purge may claim it | Restore refused |
| Permanent deletion | Existing eligible explicit single-session deletion | Retry after reserve settles | Claim exact Trash batch and epoch, stop before delete | Only matching stop/commit/abort/retry |
| Machine observation, durable ACK, ledger completion | Correlated observation | Record evidence/release already-owned work; no new dispatch | Record stop/settlement evidence, never revive | Only current cleanup/evidence |

Admission for an already committed identical operation returns its original
receipt even if current lifecycle would refuse a *new* operation. A
reservation that wins cannot consume a conflicting draft. Failed remote
stop retains the row for retry; purge retains no authority to restore.
Restore does not dispatch pending work implicitly. Folder and child rules
remain as in the normative document; exact command-by-command tests must
cover all existing WS/HTTP/MCP exceptions before cutover.

### Runtime: arrival order is not causal state order

A connection demultiplexer assigns a per-session ingress position to
every frame before awaits/coalescing. Snapshot, event, ACK, reset and
connection boundaries share this sequence. A Welcome inventory observation
is not proof of contiguous event consumption: `components/machine/src/machine_broker.rs:684-704`
sends Welcome and catch-up snapshots **before** arming replay. Thus a
Welcome snapshot may describe Running/turn B at runtime seq 100 while the
first replayed unacknowledged event is Busy/turn A at seq 91. Current
`src/remote_runtime/highwaters.rs:128-174,265-295` advances cached
`last_runtime_seq` but also changes state; `snapshot.rs:1335` checks stale
snapshots in the opposite direction. Arrival order alone is insufficient.

Maintain two different per-worker-epoch watermarks:

- **O, lifecycle observation:** highest authoritative runtime sequence for
  each causal state projection (status/current turn, native ID, permissions,
  config and other fields). A snapshot's `last_runtime_seq` covers its
  authoritative fields, not necessarily every field or side effect.
  Accept a newer value only for the current epoch and coverage; same-seq
  snapshots may merge explicitly defined broker metadata. An event older
  than or equal to O must not regress a newer covered field or release/start
  its live turn, drain the queue, complete the wrong dispatch, restore a
  superseded permission, or overwrite config. Keep correlated current-turn
  and command identities; an unrelated historical completion may update its
  own ledger, not the current turn. Do not project unknown fields as empty.
- **D, durable contiguous event acknowledgement:** highest contiguous
  runtime event sequence whose canonical history and corresponding
  idempotent domain effects (or definitive discard proof) committed.
  Persist epoch, event identity `(session, worker_epoch, runtime_seq)`,
  event-to-transcript mapping and outcome atomically with D. Replay of a
  committed sequence returns its ACK; never requires history hydration.
  Snapshot O cannot advance D, imply an echo or justify dropping a gap.
  Establish the initial D from a durable acknowledgement/retention floor
  and epoch, not the first received sequence minus one without proof.
  Existing reconnect code explicitly permits a first replay sequence above
  one because the worker may have discarded an acknowledged prefix
  (`src/remote_runtime/highwaters.rs:501-506`); retain that evidence in the
  compatibility handshake or reconcile the missing prefix before claiming
  a contiguous durable ACK.

For D < seq <= O, append/reconcile the historical event exactly once,
including needed transcript and correlated ledger evidence, but mask stale
lifecycle/dispatch side effects field by field. For seq > O, process its
current-state effects and advance the applicable observation watermarks in
the same commit. Persist enough observation state/provenance to retain
these fences on restart; reconstruct only from authoritative evidence. A
gap blocks cumulative ACK for that epoch, not other sessions. A snapshot
can compact adjacent equivalent observations only when no event/ACK,
reset or generation intervenes and coverage is preserved; never overtake
an earlier admitted but blocked event position. Connection token, worker
replacement, Clear and reset invalidate the relevant stale authority.
Ownerless broker placeholders cannot prove live ownership. For old wire
versions lacking trustworthy coverage/sequence semantics, require a
negotiated replay barrier or keep the compatibility path fenced until
a complete authoritative observation; do not infer O from receipt time or
advance D from a snapshot. Wire conformance must prove the promised
snapshot coverage, including permission/config/turn state, before enabling
the new projection.

Absence settlement uses an authoritative inventory receipt for the exact
session/connection and proof that its reconciliation is settled (or an
explicit, durable expiry policy with no surviving owner), never Machine
connection age alone. A failed admission of one worker cannot cause
another Busy session to be recorded as interrupted.

### Timer effects have generations too

Today draft arm/cancel use unversioned `try_send`
(`src/core.rs:2080-2100`), after releasing the Session lock
(`src/core/hub_queue/drafts.rs:327-360`). The wheel inserts/removes by key
and removes due entries before delivery (`src/scheduler.rs:39-86,128-169`).
Versioning only TimerDue does not prevent a stale cancel erasing a newer
registration or a stale arm resurrecting a cancelled timer.

Persist a schedule revision, absolute deadline and owner for each logical
timer (wakeup or globally identified draft); advance the revision on
arm, rearm, cancel, transfer and consumption. The revision is independent
of actor eviction. The schedule row is the desired state/outbox, and
registration is a retryable derived effect. Commands
`Register(timer, owner, revision, deadline)` and
`Cancel(timer, owner, revision)` carry that revision; the wheel compares
against its highest observed revision, including cancellation tombstones.
Identical effects are idempotent, lower versions rejected, conflicting
same-version payloads anomalous. Keep cancellation watermarks until the
producer's durable acknowledgement/replay floor proves no older effect can
arrive; after wheel restart seed from durable latest revisions (including
tombstones), not a blind empty map. A retrying registration scanner selects
unobserved desired state from the Store, no tail reads. Saturation/lost
registration ACKs leave the desired record outstanding, rather than relying
on best-effort channel sends.

A due delivery carries exact timer identity, current owner, revision and
deadline and a deterministic occurrence operation ID. It remains retryable
until the authority proves committed consumption, definitive cancellation
or supersession. Queue/draft transfer, outgoing timer revision/tombstone,
occurrence receipt and any wakeup cap accounting commit together.
Temporary Trash/closing/queue eligibility or Store failure must not silently
drop the schedule or burn the occurrence ID. Reserved Trash holds it; abort
re-registers if needed. Committed Trash retains overdue drafts and queues
the allowed wakeup without dispatch (per the eligibility table). Restore
reconciles the durable desired state. Scheduler effects are independent
work items, not an await while holding a session or wheel lock.

### Cross-session transactions and global identities

A draft move is not two separate durable writes: current
`src/core/hub_queue/drafts.rs:648-714` removes/inserts under one Hub lock,
then emits two pending snapshots and retargets the timer separately.
`src/core/hub_queue.rs:76-92` has a global qid allocator and
`src/core/session_residency.rs:47-78` repairs duplicate restored IDs.
Existing archive/restore transactions are useful precedents, not proof
that ordinary move is atomic.

Use a transaction coordinator. Scope/authenticate both endpoints, reserve
their logical mutation authorities in stable ID order (without holding
one actor's turn while awaiting the other); if either fails, abort the
matching reservations with no row loss. Each reservation includes expected
durable revision, pending state, row identity/owner, schedule revision and
eligibility (e.g. Trash, managed child, steer/edit pins). Only these two
sessions need admission if the requested fields require residency.

One PG/SQLite transaction checks both reservations and row revisions,
moves the same globally unique row ID (including its origin/CMID policy,
edit state and cleared initiator), updates both pending collections and
their revisions, transfers schedule ownership with a new revision and
tombstones the old registration, and records the scoped move receipt.
Use deterministic lock order in Store (including row identity registry)
and conditional writes; a stale source/target or failed second update
rolls back the whole move. Projection publishes the pair from the committed
receipt under a short registry publication fence before either authority
accepts conflicting work. Do not treat two asynchronous publish messages
as a durable transaction. On lost ACK, read transaction receipt; neither
rerun under a new ID nor independently reverse one side. Restart reconciles
both reservations together.

Keep the existing global allocator and duplicate repair until a durable
unique pending-row registry is backfilled and validated across queue,
draft, recovery IDs, archive/restore paths and cross-session moves. During
transition register every allocation/transfer/retirement transactionally,
including legacy writers, and check invariants against JSON projections.
Registry ownership/uniqueness then becomes authoritative; only then retire
the global scan/allocator or switch allocation scheme. Preserve legacy IDs.

### Folder and cascade Trash: topology, not residency

Folder Trash is not the two-session coordinator scaled up into thousands
of actor loads. Existing `src/core/session_trash.rs:339-449` captures folders,
targets, pins and sidebar membership under the folder/sync/session locks,
and `components/server-runtime/src/server/session_trash.rs:197-294`
awaits durable effects before Hub commit. Preserve the exact topology
contract and all-or-nothing working-member refusal
([requirements](../sessions-folders.md#trash), including lines 614-645).

Introduce a metadata-only topology/scope reservation keyed by owner and
affected effective subtree(s), with topology revision/digest, exact
folder/session membership, explicit selection, placement pins, effective
sidebar-parent edges, applicable owner/working/domain-pin predicates and
each member's admission revision. Creation/move/reparent, folder edits,
workspace binding/rebinding, parent/continuation/detach, owner changes,
Restore and deletion all participate in the same topology revision/fence
if they could affect that scope. Domain pin/status changes use the member's
logical authority. Acquire metadata reservations without hydrating cold
members; hot actors honor their index fence before conflicting work.

The Store transaction locks/checks scope and member revisions against
current canonical topology, re-derives or validates the exact eligible
target set, including no newly matching rows (scope revision provides
the phantom fence), and rechecks ownership, working state and relevant
pins. Any mismatch aborts all, releases reservations, returns retry/
specific refusal; never silently Trash a changed subset. Commit folder
state, placement pins, member Trash epochs, cascade memberships and receipt
atomically, then publish one coherent index revision. Folder-only move,
restore and undo use the same scope fence and explicit different target
contract; retention uses exact batch/epoch claims. A 1,000-member cold
folder must require zero event reads. No coordination lock is held while
waiting for members' remote effects, DB callbacks or hydration.

## Durable receipts, failures and read projections

Scope operation identity to the authorized principal/authority, command
domain and logical target(s). Authenticate/authorize receipt visibility
first; look up durable receipt and fingerprint **before current eligibility**
(including Trash, closing or deletion where the authorized receipt remains
available). Same fingerprint returns the existing outcome; different
fingerprint rejects conflict, never replays it. Retries keep the same ID.
Internal work uses deterministic occurrence identities or a durable claim.

| Result/state | Meaning and retry rule |
| --- | --- |
| Not admitted / retryable rejection | Nothing acquired durable ownership. Operation ID remains reusable with same request. No terminal dedupe record that would consume it. |
| Terminal rejection | Definite non-retryable refusal; may retain fingerprint and explicit rejection receipt. No accepted side effect. |
| Pending | Durable reservation/intention exists, ownership transfer not yet committed. Return pending and poll/reconcile the same ID; not Accepted. |
| Uncertain | A write or external effect may have happened (lost ACK, timeout). Keep fence; read authoritative receipt/remote correlation to resolve. Never retry as fresh work. |
| Committed / Accepted | Atomic durable ownership of the command's promised transition **and** its admission receipt committed. For submission this means queued/dispatch-owned work, not remote success. No success merely from enqueueing a volatile Store write. |
| Duplicate | Lookup of exact existing fingerprint returns the original pending, uncertain, rejected or committed outcome, not a separate Boolean success. |

Existing `PromptAdmission` collapses Accepted/Duplicate/Rejected
(`src/core/hub_queue/submit.rs:17-26`); the replacement cannot use
`.admitted()` as proof of durable settlement. Durable command admission
requires atomic Store state and receipt, including queue/draft ownership,
domain decisions, context and relevant generation/sequence state. A
read-only snapshot/query is not durable work and needs no admission receipt.
An asynchronous worker-effect result is a later correlated transition,
not proof implied by Accepted. A duplicate of a committed admission
after Trash returns the committed receipt, without re-execution.

Widget delivery settlement stays separate from UI retirement and transcript
echo. Explicit withdrawal of accepted work settles the durable decision
and cannot be regenerated by recovery. Credential recovery tracks exact
failure + synchronized generation independent of native-home pin; Ready
settles that attempt. Call anchor repair checks Clear and dismissal
generation under its reserved transaction. Automation deadline decisions
are independent of transcript availability; unavailable evidence is not
absent evidence. Domain receipts and actor reservation are one atomic
transaction where they share a durable invariant. In-flight dispatch,
remote ACKs and external effects keep correlation and uncertainty until
reconciled.

Store batching may group independent sessions but must preserve order and
atomic ack per transition. Only committed receipts publish committed
ownership; definite failure preserves prior state, uncertain write keeps
its recoverable fence. Live event streaming may expose an explicitly
uncommitted suffix under the existing write-behind contract, but the
durable event ACK D and command admission receipt cannot falsely attest
that suffix. No eviction with unpersisted effects or outstanding fences.

The Index serves existence, ownership, list/metrics/MCP metadata and
eligibility without loading an actor. Subscribe before capturing ordered
snapshot watermark; replay strictly newer events, deduplicate at overlap.
Store history paging may overlay an immutable live suffix when required.
Legacy full bootstrap streams disposable bounded tails, not resident
admission. Ownership/visibility, native account separation, artifacts,
queue and PWA continuity remain unchanged.

## Cold admission, background selection and flow control

A full-state command installs one bounded single-flight admission per
logical identity/generation, reading the canonical bounded tail and
associated watermarks. Other full-state commands join while retaining
order. Install only on matching identity, revision/context and durable
watermark; merge permitted metadata changes or retry. Missing/deleted
identity refuses, failed read is unavailable rather than empty. Cancelled
waiter cannot cancel shared responsibility or allow overtaking. Cold
metadata-only commands stay in the same logical order; if conflicting
with an in-flight hydration reservation they wait or invalidate its
result, never mutate around it. Eviction requires no live pin, command,
reservation, unacknowledged write or publication; registry generation
fence and actor removal are atomic.

### Candidate-only background work

Every periodic producer must select **unresolved durable work from indexed
metadata/ledger before admission**, not loop over all retained sessions
and open history to discover work. Selection carries stable work ID,
expected session revision/context/epoch and eligibility evidence.
Page candidates with a cursor and bounded concurrent independent work
items; failures back off per candidate with next-attempt scheduling,
fairness and ageing. Do not loop-retry a single candidate inline across
the scan: a later healthy worker/Call/timer must progress. Receipt/
dedupe checks before hydration skip already-settled work. If evidence is
unavailable, retain work and retry; never conclude absence or extend an
absolute deadline silently.

| Producer | Candidate and settlement proof |
| --- | --- |
| Machine inventory, standalone snapshots/replay | Real live owner, unresolved command/turn, or changed authoritative terminal projection. Index durable terminal status, detail/identity/epoch/coverage needed for comparison; matching ownerless terminal snapshots including unchanged exit detail are metadata-only. Targeted indexed lookup if detail is unknown, not unconditional hot-tail load. A genuinely new crash/detail may require admission and event commit. Already consumed event uses D and ACK. |
| Call anchor repair | Bounded missing-anchor ledger rows excluding dismissed/settled; reserve Clear generation/anchor key, check at commit. Per-parent/task retry, no scan-wide head-of-line block. |
| Widget decisions | Unsettled delivery receipt in current widget generation, not withdrawn/retired/echoed; retry refused availability per row. |
| Credential recovery | Indexed unresolved auth incident plus eligible status, generation and actual credential change; settled tuple excludes before admission. Dormant repin is index-only. |
| Automation, notices, execution recoveries, timers/deletion | Unsettled run/claim, pending wakeup/schedule, live ownership or exact expiry/stop intent. Deadline processing independent of unavailable transcript and other candidates. |

Evidence: `components/server-runtime/src/server/background_tasks.rs:128-163`
still loops indefinitely on one failed parent hydration.
`src/core/session_residency.rs:93-119` accepts an ownerless terminal
match only when exit detail is absent, so replayed unchanged detail
can cause a needless load. Do not ignore changed crash evidence.
`components/server-agent-api/src/server/agent_api/widget_interactions.rs:163-201`
uses a durable decision selector; `components/server-runtime/src/server/background_jobs.rs:1290-1360`
selects Provider failures via status and marker, not an all-session tail
read. Verify Store predicates and generation/receipt completeness at
each migration step, including direct settings and old rows.

The production regression on `9e9e4016e` admitted all 1,111 initially
cold sessions (ten-minute RSS 1,141 MiB). The confirmed all-visible
legacy bootstrap sweep and needless dormant Provider re-pin loads
were removed in `548249dea`. That release also skips already-consumed
event replays before admission and adds
`cowboy_hub_hydrations_total{reason=...}` plus compatibility read metrics.
Ten-minute production observation: 1,111 cold / 78 resident, five
hydrations (one inventory, four runtime command), RSS 372 MiB.
The precise historical trigger was not instrumented; don't claim it
was proved. Existing tests run 64 restored cold sessions through three
real reconciliation ticks (zero hydrations) and test successful dormant
repin and compatibility snapshots. Extend these gates with realistic
1,000+ row inventories, unchanged terminal detail, failed candidate
before healthy candidates, settled/new recovery evidence and repeated
ticks. Keep zero demand-free hydration as an explicit phase acceptance
criterion, not a performance aspiration.

### Per-session backpressure, not connection-wide head-of-line blocking

Bound concurrent admissions, mailbox items/bytes, global memory and
durable deferral storage. Reserve completion/control capacity per active
reservation and fair scheduling across sessions. Overloaded authored
requests that have not acquired ownership get retryable non-admission,
without consuming their operation ID.

Today's `src/remote_runtime/inventory.rs:125-178` has a shared 256-event/
8 MiB buffer and errors to reconnect on overflow. A single blocked
session must not cause all Machine transport and other worker lifetimes
to restart. Negotiate per-session/worker-epoch credits and resume/replay
requests. The proposed Machine contract retains ordered unacknowledged events in a
bounded durable replay spool, and stops emitting for the blocked stream
when its credit is exhausted, while control traffic and other sessions
continue. Snapshots/ACKs use bounded reserved control capacity, still
ordered with events at the demultiplexer. The Controller can retain a
compact durable deferred position/gap, latest proven observation and
receipt plus bounded payloads if needed; request replay from D after
admission rather than buffer unbounded history. Reject/coalesce only
where causal projection equivalence is proven; never ACK discarded
uncommitted events. Durable deferral in Controller is not event
consumption unless the entire promised durable effect is committed.

Specify spool byte limits and storage-pressure behavior in the transport
contract: throttle the affected producer/worker or refuse further
admission with explicit recoverable state; do not silently drop events.
A whole-connection reconnect is exceptional transport failure recovery,
not flow control for a single session. Older wire peers lack selective
credit/replay: retain a compatible bounded durable deferral path where
proven safe, otherwise **do not enable** the new ingress cutover for those
peers until the negotiated protocol is available; no unbounded buffer or
per-session-overflow reconnect as normal operation. The compatibility
release and Machine pin boundaries are explicit deployment prerequisites.
Test high-rate cold event stream + failing Store + unrelated live Busy
and ACK stream, bounded spool capacity, reconnect/replay and recovery.

## Restart, compatibility and rollback

Durable rows/receipts reconstruct Index, live pins, pending commands,
reservations, timers, row ownership, topology and both runtime watermarks.
A Controller/Machine reboot converges without humans
([reboot convergence](../requirements.md#reboot-convergence)).
Do not replay uncertain effects as new commands. Recovery inspects the
same operation and generation; committed reservations project, definite
aborts release, uncertain ones remain fenced until reconciled. Timer
registration and overdue delivery re-drive desired state, including
cancel tombstones, Trash holds and durable occurrence receipts. Actor
failure isolates work; no generation advance erases uncertainty.

**Reader/writer compatibility first, schema activation later.** Rollback
is not simply restoring the old binary with the new schema. Before any
new-format durable admission, ship and accept a compatibility
reader/writer release that understands and honors both receipt formats,
reservations/fences, revisions, timer tombstones, row identity ownership
and D/O state. It must faithfully preserve/settle new state, refuse
conflicting legacy mutations and understand new settings/prefixes even
when its feature flag is off. Use additive migrations only, validate
PG and SQLite parity; retain legacy projections transactionally while
any permitted rollback reader needs them. Add explicit writer floor/
capability marker and release activation guard once new durable state
can appear; do not rely on flags in an earlier unaware binary. Restrict
rollback targets to the accepted compatibility floor or descendants.
An older pre-floor target is not safe while new state or outstanding
reservations exist. Do not drop flags/columns/receipts or rewrite
migration checksums to force it. Recovery tooling must settle or
explicitly migrate state before any separately approved floor change.
Retained Machine replay/worker data must continue across Controller
rollback; protocol changes require compatible negotiated peers.

Before each feature phase's rollout, downgrade to the approved
compatibility writer with outstanding Trash/Clear/move/timer
reservations and lost admission/event ACKs, exercise retry/abort/commit,
re-upgrade and compare receipts, identities, deadlines, D/O and queue/
draft conservation. Repeat with crashes before/after DB commit,
registration ACK, actor publish and connection fencing in both backends.
Rollback must not replay accepted work, reopen cancelled timer, lose
pending ownership, advance ACK past a gap or restore a closing session.
Record the rollback floor, supported wire capabilities, exact gate and
activation receipt for each phase.

## Incremental route (each step independently deployable)

1. **Inventory/contracts and compatibility floor.** No changed mutation
   routing. Catalog all shared predicates, Store/setting writers,
   implicit/drop effects and lock edges; freeze growth with ratchet.
   Add receipt/result vocabulary and compatibility readers/writers for
   the proposed additive state, downgrade/re-upgrade tests; activate and
   accept this release before writing new authoritative formats.
2. **Common ordering boundary before domain slices.** Route *all* writers
   of shared eligibility, dispatch and lifecycle through one compatibility
   command executor over existing Session state. Convert synchronous
   status/drain/drop paths, Trash/closing/topology claims, Clear and
   widget order together, pending commits and Store reservation checks.
   Legacy entry adapters call the same boundary, never a second writer.
   No actor residency or eviction change. Gate on both ordering directions,
   production WS/HTTP handlers, lock-order tests, direct Store and setting
   writer ratchet. Do not ship an intermediate phase with a queue actor
   competing with unfenced lifecycle or widget writers.
3. **Durable pending and timers.** Use atomic receipt ownership,
   versioned wheel/outbox/occurrences; migrate queue/draft + withdrawal,
   bulk activation and cross-session coordinator. Backfill and dual-write
   identity registry, retain global allocator until verified authoritative.
   Roll back only to compatible writer; gate on both backend atomicity,
   lost ACK and stale timer effects. Move folder Trash scope reservations
   to metadata authority without requiring actors for members.
4. **Domain proposals and background selection.** Migrate Widget/Call,
   Provider, Automation, notices, execution and cleanup domain
   transactions with exact authority reservations and durable candidate
   selection. Prove each producer retries independently and never hydrates
   idle historical rows. Clear/widget common boundary was already migrated
   in step 2, so this step cannot introduce competing order. Ratchet
   bypasses and test periodic passes with unavailable evidence.
5. **Runtime causal ordering and flow control.** Compatibility wire support
   first. Route demultiplexed ingress through the same authority; implement
   O/D coverage and per-stream credit/deferral; shadow compare read
   projections only, never double-apply effects. Cut over by negotiated
   generation fence, not per-frame mixing. Gate on realistic inventory,
   replay, Busy worker behind blocked cold session, old-wire rollback
   and bounded spool pressure. No unsupported Machine generation upgrade.
6. **Actual actor residency and bounded eviction.** After mutation writer/
   Store ratchet proves no bypasses, separate full state from index,
   introduce resident-only mailboxes and single-flight admission, then
   enable idle TTL/LRU eviction subject to durable ack and pins.
   Gate on first-open equivalence, 1,000+ idle index, background/transport
   replay and memory targets. Remove old accessors and compatibility
   projections only after accepted rollback window closes.

Every cutover ships on an exact integrated tested revision, compatible
rollback target and activation receipt. Stop/proceed gates are phase
specific; shadow comparison does not write. No required recycling of
active Machine workers merely to introduce the Controller boundary.

## Acceptance and adversarial tests

Use production WS/HTTP/MCP handlers, real scheduler/reconciler passes,
Store failure injection and broker frames with controllable barriers.
Assert row identities, provenance, deadlines, receipts, revision/order and
durable effects, not merely final counts.

- Both reservation orders: Trash versus Clear, ordinary/notice withdrawal,
  archive transfer, bulk activation, status-triggered drain, dropped
  dispatch ownership, schedule due and explicit cancellation; no loss or
  re-attribution of an unrelated crash-held head.
- Timer register/cancel/rearm effects reordered after commit, lost/full
  channel, wheel restart, duplicate due, move across owners and overdue
  Trash/restore. Cancellation watermark survives; exactly one durable due
  transfer or definitive cancellation.
- Receipt commit vs lost ACK, duplicate after Trash/close, changed
  fingerprint, retryable refusal then same-ID success; widget confirmation
  while paused followed by withdrawal, reboot and recovery ticks.
- Clear vs widget publication/decision/Call anchor and lifetime
  reconciliation under opposite barrier orders; no deadlock or
  resurrection. Direct Store write with stale revision/reservation fails
  in both backends. Check all migrated bypass sites.
- Move draft: source/destination Trash, due timer, opposite-direction
  contention, second write failure and lost ACK; one durable owner, same
  row ID/provenance, correct schedule, both projections restored on reboot.
  Folder Trash: concurrent create/move/reparent/continue/restore, membership
  phantom or changed working pin; all-or-nothing, 1,000 cold members, zero
  hydrations, preserve placement pins and exact batch epoch.
- Welcome snapshot at seq 100 followed by replay of seq 91 Busy/old turn,
  old Ready/native ID, permission/config and turn-end, then seq 101;
  preserve current causal state while committing history/D in order. Crash
  between observation and replay, old epoch, missing event/gap, stale
  snapshot, changed and unchanged terminal detail, duplicate replay.
  Acknowledgements never cross gaps; no duplicate dispatch/drain.
- 1,000+ retained rows with realistic workerless Machine inventory,
  incomplete legacy state, replay and real periodic loops several ticks.
  Zero idle hydration absent unresolved evidence; one failing candidate
  followed by healthy controls must not block them or false-interrupt a
  surviving Busy turn. Exercise per-session spooling/flow control at
  capacity; no connection-wide reconnect due solely to one blocked stream.
- Concurrent cold open/submit/Clear/delete and eviction while writes
  pending; one load, coherent first snapshot, no lost suffix or write.
  Record hydration by reason, first WS payload, latency, RSS and startup
  phases. Include compatibility rollback tests at every new writer floor.

Metrics: command count/wait/bytes, admission outcomes and receipt latency,
O/D gap and oldest blocked position, pinned reasons, hydration reason/join/
error counts, candidate backlog/age/retries, registration/due retries and
stale-effect drops, spool bytes/credit starvation by bounded class,
inventory settlement, topology/reservation conflicts, startup/RSS/list
payload. No per-session high-cardinality metric labels; use sampled
correlated diagnostics.

## Review disposition and open questions

All eleven supplied round-one findings are accepted; no finding is
dismissed. Code evidence and resolution map:

| # | Verified problem / relevant source at base | Resolution in this proposal |
| --- | --- | --- |
| 1 | Welcome before replay, `machine_broker.rs:684-704`; cached event projection, `highwaters.rs:128-174` | Separate O/D, field coverage and historical effect rules |
| 2 | Unversioned wheel effects and due removal, `src/core.rs:2080-2100`, `src/scheduler.rs:128-169` | Version registration/cancellation/due, durable desired state/tombstones and retry |
| 3 | `PromptAdmission`, `hub_queue/submit.rs:17-26`; durable pending writes distinct from admission | Atomic receipt + ownership; exact duplicate lookup, non-consuming retryable refusal |
| 4 | Status then drain, `src/core.rs:3751-3759`; Drop mutation at 485-493; Clear/widget locks cited above | Shared boundary before domain split, co-migrate locks/fences |
| 5 | Direct Store writes, settings and domain transactions in writer inventory above | Complete manifest, typed reservations/revision CAS, ratchets |
| 6 | Two emits and timer effects, `hub_queue/drafts.rs:648-714`; global allocator | Two-session atomic transaction and receipt; registry migration |
| 7 | Scope candidate/reservation, `session_trash.rs:339-449` | Index-only topology scope, phantom fence and exact commit |
| 8 | Retry loop and detail comparison cited above; re-pin/legacy sweep evidence from 548249dea | Independent candidate selection/retry, realistic inventory + tick gates |
| 9 | `inventory.rs:157-178` shared buffer errors | Negotiated per-session credits/durable deferral; bounded spool |
| 10 | `http_policy.rs:967-978`, `session_trash.rs:684-718`, Trash 614-663 | Command eligibility table preserving exceptions and exact epochs |
| 11 | Existing legacy batch epoch safeguard in `docs/sessions-folders.md:628-631`; new formats would exceed it | Compatibility writer first, rollback floor and downgrade tests |

Open design decisions for the next review (not omissions of findings):
choose the exact representation of the durable revision/receipt and
identity registry after inventory of SQLite and PostgreSQL transactions;
specify retention for receipt, D/O and timer tombstones against the
oldest supported replay peer; negotiate precise snapshot field coverage,
spool credits and compatibility wire floor with the Machine/worker
contract owners. These must be resolved before enabling the respective
phase. The full managed review result was inaccessible from this delegated
session (parent-scoped calls); this revision follows the planner-supplied
eleven findings and independently inspected code. No design/implementation
review was started here.

The remaining round-three ordering findings and earlier H1–H4 race classes
are structurally prevented only once shared admission predicates, Store
writers, timer effects, Clear/widget order and runtime causal projection
actually pass through this authority. Adding a mailbox alongside existing
writers is explicitly not sufficient. This is a design, not an assertion
that the hotfix implemented an actor.
