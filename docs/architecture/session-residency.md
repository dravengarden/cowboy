# Lazy session residency

Status: target architecture and staged migration. Phase 1 introduces metadata
shells and single-flight tail admission; full residency separation and eviction
remain later phases. Compact event indexes supply context evidence, startup
failure proof and Provider-auth recovery eligibility without cold payload reads.

See the proposed [single-writer Session mutation actor](session-mutation-actor.md)
for the follow-on admission and ordering redesign; that design is not yet implemented.

## Motivation and budget

Hawk observations supplied by the planner (2026-12-10, not reproduced here):
1,088 retained non-deleted sessions, 37 running/busy/starting, 481 trashed, 308
managed-call children (4 live), 46 lineage children (31 trashed). Categories
overlap. Restore was 9.8 s (8.5 s in `load_all`); Controller RSS approximately
440 MB, peak 1.2 GB. The steady-state cost of the Controller must follow work
being done, not the volume of historical work retained.

At baseline `09ba9cd52`, SQLite reads a bounded 1,000-event/1 MiB tail and
separately searches JSON payloads for last activity for each session.
`Hub::restore_impl` reconstructs full state, including a history reducer and
global seen-set for queue/draft IDs. Authorization and list reads are coupled to
Hub membership. The client filters child and trash rows only after receiving
and replicating the full list. Merely lowering the tail limit does not solve
these ownership and cost problems.

## Target model

| Tier | Contents | Lifetime |
| --- | --- | --- |
| Index | ID, owner, title, status, folder, parent and sidebar parent, lineage kind, creation/trash/activity timestamps, event count, next sequence, next schedule, provider update inputs, visibility and child counts | All retained non-deleted rows; compact, no event payloads |
| Resident | Full mutable Session, recent canonical log, pending actions, dispatch/owner-turn state, config, queue, drafts, runtime bindings, reducer state | Pinned live set plus bounded recently-used cache |
| Cold | Durable session, transcript, configuration and pending state in Store; only its compact index projection in Hub | No resident allocation or background transcript read |

The tiers are a residency policy, not three copies of authority. The Store is
the durable authority; the Hub is the single arbiter for current mutations and
ordering. The index mirrors committed changes plus acknowledged in-process
mutations coherently with the existing write-behind protocol. Persist derived
list inputs in columns or transactionally maintained indexes; list assembly
must not parse event history. Count and sequence are separate because reduction
leaves sequence gaps. Persist last activity by latest qualifying sequence,
not maximum timestamp; lifecycle and metadata replays are not activity.
Provider generation, configuration eligibility, and next schedule are computed
from persisted projection inputs, not tail inspection.

Live pins include running/starting/busy (including persisted Busy during
reconciliation), nonempty pending queue, scheduled wakeup or scheduled draft,
awaiting input, parents of in-flight managed calls, active watches, and any
runtime or durable handoff still being reconciled. Compute the union from
durable rows and settings before serving, then maintain it on every transition.
Trash/child classification alone never overrides a pin. Unscheduled stored
drafts need not pin after full residency separation. Treat ambiguous recovery
state as live until reconciled.

## Access and concurrency

- `hub.index(id)` is a synchronous metadata read; auth existence, visibility,
  sidebar, MCP list, usage and metrics use this interface. Unknown, deleted and
  unauthorized identities behave exactly as today.
- `hub.resident(id).await` uses single-flight `ensure_resident(id)`. All callers
  for a generation share one loader. A failed read is not an empty transcript
  and may be retried; cancellation of one waiter must not strand the others.
- Authorization precedes hydration. All transcript/bootstrap, queue, dispatch,
  runtime ingress and recovery, context/fork, managed-call and watch operations
  requiring full state must enter through the resident API, including internal
  callers. Do not hide async storage access behind a synchronous mutex or
  `block_on`. Never hold the global Hub lock across an await.
- A generation token fences load/install against delete, clear, reset, and
  concurrent mutations. Install only if identity and generation still match;
  any operation that changes transcript or mutable session state must acquire
  the resident lease first. Index-only changes either merge at install or
  invalidate the generation. Publish no partial resident state. Load canonical
  tail and its count/watermark in one consistent Store read; initialize reducer,
  owner-turn, exit flags, pending actions and rollover boundary before
  releasing waiters.
- Read-only history routes already paging Store may bypass materialization
  when they do not need to overlay uncommitted events. Snapshot/stream cutover
  preserves the existing fan-out sequence fence: subscribe before capturing
  snapshot, emit a coherent watermark, replay newer frames without gaps or
  duplicates. A compatibility full-list/bootstrap client may explicitly request
  all its accessible transcripts; serve these as disposable bounded Store tails,
  never make the entire index resident. Workerless Provider re-pins likewise
  use the indexed native-context proof and binding, without admission. Hydration
  counters attribute successful materialization to a bounded ingress reason.
- An idle TTL and count/byte-bounded LRU evict least-recently-used unpinned
  residents. Lease acquisition and eviction selection are serialized per
  identity. Eviction must wait for durable writer acknowledgement through the
  last mutation, including pending/config and event writes, and for no in-flight
  operation, echo, editing or recovery reservation. Failed writes retain the
  resident and degrade health; never discard the only copy. The index remains.
  Memory-only deployments keep full state because they have no durable backing.

Introduce a ratchet recording legacy full-state call sites. New list, auth,
metrics and existence operations must use the index; no new unchecked direct
Session access from outside the resident implementation. Remove exemptions as
each caller migrates. Inventory both reads and mutations, including synchronous
log-derived helpers in `core/{hub_events,context_rollover,hub_queue,hub_peer_notice,hub_managed_calls,session_fork,session_lineage,startup_failure}`.
An empty log is a valid loaded state, never the marker for unloaded history.

## Durable reducer and queue invariants

Phase 1 retains queue/draft metadata and the existing global deterministic ID
repair (including stable sidebar order) for every session. Do not lazily heal
duplicates on first open: that changes which session keeps the original ID and
permits cross-session collisions. Later normalize pending identities into a
durable globally unique registry (ID primary key, session and queue/draft kind)
or normalized pending rows, transactionally updated with moves, deletes and
creation. Backfill and verify all existing IDs before making registry authority;
keep old pending JSON compatible until rollback window closes.

For the first tail cutover, feed the reducer only when a tail is hydrated, with
the same ordering and trim behavior as eager restore. Retain the separate
durable anchor and subagent mark warming until their consumers are migrated;
test reducer initialization against already warmed anchors. No event-producing
operation may bypass initialization. Eventually give each resident its own
incremental reducer seeded from bounded durable anchors/checkpoints; canonical
Store state must remain readable even when no resident exists.

## Client projection

Default Sessions contains ordinary visible, non-trashed top-level/sidebar
sessions, plus child counts projected on each parent (distinguish accessible
live, historical and trashed counts). Detached children follow their explicit
sidebar placement. Add owner-filtered, cursor-paged trash and per-parent child
APIs with stable ordering and explicit child lookup/open. Count and page must use
the same authorization and trash/lineage rules; do not leak hidden children via
counts. Selected child can be fetched independently. Version the list
projection and its delta stream; on reconnect rebuild the new projection rather
than merging into the old full IndexedDB replica. Preserve ordering, selection,
trash restore, and child expansion across offline/reconnect. Support old
clients with negotiated legacy projection until the supported client window
closes. Measure bytes, not just row count.

## Shippable migration

1. **Bounded-tail residency, no eviction.** Keep full-size Session shells and
   all IDs in Hub so existing metadata callers continue to work. First separate
   bounded tail reads from row loading and make last activity a cheap indexed
   source. (SQLite preparation uses an index maintained by SQLite across old
   and new writers; index construction is a one-time history scan and must be
   measured separately from warm startup.) Add a selective startup API alongside
   the eager compatibility API, an explicit unloaded/loaded state and an async
   single-flight admission boundary. Migrate every history-dependent ingress
   before switching startup to read only live tails. Preserve exact list fields
   including startup failure and provider-update projections that previously
   inspected tails: indexed durable context/turn evidence now supplies these
   inputs without decoding cold logs. Actual unresolved Provider-auth recovery
   remains pinned until reconciled. Keep
   global pending repair eager. Compare snapshots and dispatch against eager
   baseline; retain eager reader as release rollback. No eviction in this phase.
   Do not ship a partial lazy cutover that silently treats missing history as
   empty. PostgreSQL must retain equivalent semantics.
2. **Index authority and list projection.** Split Index and Resident types;
   migrate auth/list/status/metrics callers and enforce access ratchet. Persist
   remaining projections and durable pending ID uniqueness; replace global
   reducer dependencies. Introduce negotiated paged child/trash APIs and client
   replica migration. Keep legacy projection/reads during compatibility window.
3. **Eviction and removal of shells.** Enable idle TTL and count/byte LRU with
   acknowledged durability and leases. Remove always-resident shells and
   redundant global history state only after reboot/eviction equivalence tests
   pass. Roll back by disabling eviction and restoring eager admission; schema
   additions remain readable by previous release.

Each step is independently verifiable; schema changes are additive new
migrations. A rollback must not require changing checksums or discarding state.
Do not deploy the cutover before full gate passes on the exact integrated
commit. Evaluate migration space/time and rollback compatibility on an isolated
production-sized copy before activating.

## Invariants, observability and acceptance

- First WS snapshot is equivalent to eager restore; no missing canonical events,
  pending request metadata or owner-turn boundaries. Cold status/list fields
  match live projection before opening.
- [Reboot convergence](../requirements.md#reboot-convergence): no human action,
  no duplicate uncertain effects; Busy and detached worker reconciliation,
  scheduler, watch and call recovery operate even if nobody opens the session.
  Cold sessions cannot hold up the listener.
- Queue/draft/config edits, moves and dispatch IDs survive restart and eviction;
  delete/access changes fence any in-progress hydrate. Ownership and visibility
  checks do not depend on residency or client filtering.
- Measure startup index, live-tail, reducer, repair and listener phases; target
  <2 s process-start to listening on current production-sized, migrated DB.
  Report migration time separately. Compare RSS peak/startup and after ten
  minutes, resident and pinned counts/bytes, WS Sessions encoded payload bytes,
  hydrate latency distribution, cache hits/misses, flight joins, in-flight
  reads and errors, eviction and dirty-pin counters. No identifiers as metric
  labels. Record machine, revision, fixture dimensions and cache conditions.

Deterministic tests instrument Store tail reads: retained cold, trash and child
rows must cause zero startup tail reads unless live-pinned; assert exact live
set including queued, scheduled, watch and managed-call cases. Compare
cold-first bootstrap with eager snapshot, event counts, reaching start, reducer
and dispatch behavior across count/byte limits and canonical gaps. Concurrent
open/runtime/queue requests must cause one read; test retry after failure,
cancelled waiter, delete/clear and generation races. Test Busy reconnect/no
worker, scheduler first wakeup, duplicate ID repair and config/draft durability
on both Store backends. Eviction tests force dirty/leased and writer failure
cases and ensure no data loss or replay. Client tests cover paging, ownership,
offline migration and first reconnect. Full gate, synthetic 1,000-session fixture
(or isolated read-only backup), then compare production receipts and measurements
on the exact integrated release; do not infer production improvement from a
synthetic query benchmark.
