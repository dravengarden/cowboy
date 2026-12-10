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

The detailed design, proposed sizing, ownership/lock protocol, wire credits,
crash recovery and failure acceptance matrix are in the linked phase-5a
section. In particular the stream key binds Service, Machine, Session, worker
epoch and authenticated launch identity; P, C and D are contiguous and
monotonic with D <= C <= P. Custody receipts follow a durable Machine commit;
consumption receipts follow the entire durable Controller event effect and
dedup cursor, not arrival or write-behind enqueue. Durable custody never
satisfies the retirement safeguard. Identical replay is idempotent; conflicting
payload or epoch cannot advance frontiers. No reliable event is silently
coalesced or dropped. Producer capacity is reserved before publication and
before accepted effects, control settlement capacity is non-stealable, and
quota waits occur outside the ACK pump and shared locks. Bounded credit and
ordered ingress isolate blocked A from healthy B without reconnect. Scope
corruption or unavailable durability fails closed for that scope with retry;
never erase the proof to recover capacity.

## Migration / Compatibility

1. High-risk design review; implement typed spool and protocol reader/writer
   with writes disabled, preserve existing Controller serving authentication.
2. High-risk implementation review before activation. Exact integrated full
   gate on the Controller release; deploy Controller support first.
3. Build and accept immutable compatible worker bundle, advance retained
   `cowboy-workers` pin, gate exact merged pin revision, activate the
   writer-host release on Hawk first and remaining Machines per maintenance
   runbook in a quiet window. Preserve exact saved executor/CLI digests,
   installed writer capabilities and reader floors. Record receipts.
4. Verify reader/writer rollback floor with outstanding rows/lost ACKs before
   enabling writes. Negotiate capabilities across every participating hop;
   legacy peers keep their current behavior for legacy epochs. Never downgrade
   a custodied epoch to an incompatible spool reader, nor enable active 2b
   when an eligible peer lacks the bounded ordered path. No forced recycle.
5. Accept phase 5a only after the real end-to-end gate and production health,
   then continue active 2b, common executor, 3, 4, 5b and 6.

Existing requirements remain normative: `req-e1000s` (retirement),
`req-4p2k7c` (wire evolution), `req-4p2k7g` (retained worker/writer boundary),
and `req-4p2k7h` (reboot convergence). No existing requirement is weakened.

## Delta

### ADDED req-h7c4m2: Worker event custody is distinct from consumption

A negotiated reliable stream binds the exact Service, Machine, Session,
worker epoch and authenticated launch incarnation. Durable producer and
Machine custody frontiers remain distinct from the contiguous durable
Controller consumption frontier. A custody receipt is emitted only after
complete durable payload retention; a consumption acknowledgement only after
the exact durable event effect and dedup cursor. Duplicate replay is
idempotent, conflicting identity or payload refuses, and gaps cannot advance
a cumulative acknowledgement. A custody receipt may release a producer
payload but never prove retirement, completed consumption or settlement of
uncertain effects. Recovery preserves unconsumed payload through process and
broker restart; clean retirement still requires complete consumption and all
existing lifecycle fences.

- Verified-by: manual:Phase 5a crash-point custody, consumption, replay and retirement acceptance matrix (pending implementation)

### ADDED req-k8w2q9: Reliable producer and transport backpressure is bounded and scoped

Reliable event production and delivery have byte/item/physical-storage
budgets and reserved, independently progressing settlement/control capacity.
Reserve capacity before accepting ownership, block reliable production at its
source when necessary, and never discard an admitted reliable event to reclaim
space. No ACK pump or shared lock may wait for its own completion. A blocked
Session does not normally reconnect the Machine or stall other sessions;
negotiated per-epoch credit bounds payloads and preserves replay order.
Unsupported peers retain the legacy path and cannot enable the new authority.
Before a new durable format is written, accept an exact compatible
reader/writer rollback floor. Preserve saved executor identities and installed
writer safeguards during rollout.

- Verified-by: manual:Phase 5a full-storage, sustained blocked-A/healthy-B, mixed-version and rollback acceptance matrix (pending implementation)

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:Required high-risk design and implementation reviews before activation; receipts and 10-minute production observation per phase ledger

Before close, replace pending manual acceptance anchors with actual test
identities, exact backend gate evidence and release receipts. This draft
contains no claim that phase 5a is implemented or accepted.
