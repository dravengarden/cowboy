# Phase 5a: durable worker event custody and credit

## Context

The parent mutation-authority design is in
[session mutation authority](../../../docs/architecture/session-mutation-actor.md#phase-5a-durable-worker-custody-and-independent-consumption-approved-scope).
Phase 2a has shipped. The phase-2b experiment (`8712b2cca`) reproduced a
blocked Session reservation stalling unrelated frames in the actual
Controller connection pump. The phase-5a diagnostic (`4e353f54d`) reproduced
reliable worker output exceeding the deferral budget without consumption ACK.
The existing worker outbox is process-local; its emptiness is also retirement
evidence. A broker-only credit window cannot provide bounded durable custody.
The owner approved the additional worker scope, retained worker pin advance,
and Controller-first/writer-host maintenance order on 2026-12-10.

## Options & Trade-offs

- Keep volatile producer replay plus a bounded Controller buffer: rejected;
  stalled writes either accumulate upstream or reconnect unrelated sessions.
- Treat Machine receipt as Controller consumption: rejected; it changes the
  retirement/uncertainty proof and can lose uncommitted events.
- Separate durable producer, Machine custody and Controller consumption
  frontiers (chosen): additional durable format, bounded writer/producer
  scheduling, explicit compatibility floor, but no false success or data
  loss on replay and bounded pressure isolated to its owner.

## Decision & Invariants

The detailed design, source evidence and per-finding disposition are in the
linked phase-5a section. The broker mints a durable epoch and authenticates
the exact launch/lifetime before opening spool authority; Direct mode remains
legacy until recoverable exit proof exists. P, C and D are contiguous and
monotonic with D <= C <= P. Custody follows durable payload commit and never
retires a worker. Consumption is a typed atomic event-effect+D transaction,
postcommit projection and dedup receipt, not a legacy Store barrier or RAM
highwater. Historical replay uses original immutable launch/owner/context and
turn evidence; never borrow a new epoch's authority or cap-discard/ACK.
Unresolved/quarantined evidence retains custody. Reliable sequence excludes
lossy observations entirely. All retirement/timeout fences use consumption
D == P and outstanding publisher/settlement state, never payload emptiness.
Async producer reservation before polling reliable output preserves the
current-thread ACP/control executor. Every state-affecting frame, including
Snapshot, CommandAck and inventory, enters a bounded ordered per-session F
lane; no state mutation on the connection reader and no later control-frame
bypass. Pure transport control and exact completion progress independently.

## Migration / Compatibility

1. High-risk design review; implement typed spool/protocol reader/writer and
   bounded producer/transport scaffolding **with production writes disabled**.
   Fail-closed serving authentication and existing legacy behavior remain.
2. High-risk implementation review before activation; exact integrated full
   gate on inactive Controller support, activate Controller first.
3. Build and accept immutable compatible worker bundle containing all needed
   wire capability, advance retained `cowboy-workers` pin, gate exact merged
   pin revision, activate writer-host on Hawk first and remaining Machines
   per runbook in a quiet window. Preserve existing reader floors and installed
   writers; explicitly record changed new-default CLI/executor digests and
   retain/prove recovery of exact saved old identities and closures.
4. Deploy 2b/2/3/4/5b compatible inactive authority/receipt adapters (or
   independently proven legacy-equivalent non-runtime changes). Phase 2a
   write-behind is not atomic consumption. Complete typed event-effect+D,
   all-frame F, historical B/O/D and production-handler gates before any
   new durable custody writes. No independent competing writer.
5. Accept exact compatible reader/writer/consumer rollback floors with
   outstanding reservations and lost ACK tests. Durable generation-scoped
   Disabled/Prepared/Enabled CAS enables custody and common authority together
   only after all eligible peers support it. Legacy epochs remain unchanged;
   unsupported peers cannot enable the Service cutover. Disable stops new
   admissions but settles existing custody. Compatible rollback uses bounded
   ACK-paced replay and durable completion proofs; no flush to a legacy
   discard/highwater consumer and no downgrade below the floor.
6. Record inactive compatibility and coupled active 5a/2b/2/3/5b acceptance
   separately, with actual gates/receipts and health metrics. Continue 6 only
   after coupled active gate. No forced recycle.

Existing requirements remain normative: `req-e1000s` (retirement),
`req-4p2k7c` (wire evolution), `req-4p2k7g` (retained worker/writer boundary),
and `req-4p2k7h` (reboot convergence). No existing requirement is weakened.

## Delta

### ADDED req-h7c4m2: Worker event custody is distinct from consumption

A negotiated reliable stream binds the exact Service, Machine, Session,
broker-minted worker epoch and authenticated durable launch incarnation. Durable producer and
Machine custody frontiers remain distinct from the contiguous durable
Controller consumption frontier. A custody receipt is emitted only after
complete durable payload retention; a consumption acknowledgement only after
the exact durable event effect and dedup cursor. Duplicate replay is
idempotent, conflicting identity or payload refuses, and gaps cannot advance
a cumulative acknowledgement. Historical epoch replay requires original scope
and operation evidence, not live-worker authorization or discard-cap ACK. A custody receipt may release a producer
payload but never prove retirement, completed consumption or settlement of
uncertain effects. Recovery preserves unconsumed payload through process and
broker restart; clean retirement still requires complete consumption and all
existing lifecycle fences; custody-driven payload emptiness and timeout do
not prove consumption. Lossy observations never allocate reliable sequence.

- Verified-by: manual:Phase 5a crash-point custody, consumption, replay and retirement acceptance matrix (pending implementation)

### ADDED req-k8w2q9: Reliable producer and transport backpressure is bounded and scoped

Reliable event production and delivery have byte/item/physical-storage
budgets and reserved, independently progressing settlement/control capacity.
Reserve capacity before accepting ownership, asynchronously pause polling
reliable production at its source when necessary without blocking ACP/control, and never discard an admitted reliable event to reclaim
space. No ACK pump or shared lock may wait for its own completion. A blocked
Session does not normally reconnect the Machine or stall other sessions;
negotiated per-epoch credit bounds all state-affecting frames and preserves
per-session order, including snapshots and command acknowledgements.
Unsupported peers retain the legacy path and cannot enable the new authority.
Before a new durable format is written, accept an exact compatible
reader/writer/consumer rollback floor and complete the common-executor atomic
receipt and causal-ordering gates. Activate through a durable generation fence;
rollback replay is bounded and ACK-paced, never uses legacy discard ACKs. Preserve saved executor identities and installed
writer safeguards during rollout.

- Verified-by: manual:Phase 5a full-storage, sustained blocked-A/healthy-B, mixed-version and rollback acceptance matrix (pending implementation)

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:Required high-risk design and implementation reviews before activation; receipts and 10-minute production observation per phase ledger

Before close, replace pending manual acceptance anchors with actual test
identities, exact backend gate evidence and release receipts. This draft
contains no claim that phase 5a is implemented or accepted.
