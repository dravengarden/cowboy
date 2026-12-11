---
description: Proposed single-writer Session command actor, durable admission receipts and staged migration.
---

# Session mutation ownership (proposed)

Status: **approved design; implementation proceeds by the phase ledger below**.
The planner approved progressive compatibility floors after design review. This supersedes the long-term ingress portion of
[lazy session residency](session-residency.md), not the shipped phase-one
implementation. In persistent deployments the Store remains the durable
authority; the Controller owns ordered admission. Internal no-Store Hub and handler fixtures retain the process-local
contract below, not simulated Store durability or a serving mode. Code references below refer to the inspected base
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
resident (all Sessions stay resident in memory-only mode). No caller
obtains a mutable Session or independently checks and changes an admission
predicate.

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

**Convert transaction callbacks before executor activation (phase 2).**
Today `Store::with_portable_account`
(`components/store/src/store/provider_accounts/portable.rs:250-296`)
locks the owner's account registry, conditionally locks the exact Session
binding row for `Use::Existing`, runs the supplied action, then commits.
`src/remote_runtime/native_admission.rs:78-106` awaits that callback under
those locks; `native_admission.rs:206-237` invokes runtime projection from
the admission callback. A naive adaptation of that projection into an
actor await would invert the order with an actor waiting for the same
account/Session transaction. This is a phase-2 prerequisite, not deferred
to the domain-policy work of phase 4.

Convert *every* such existing callback boundary (portable and native
account admission, snapshot/event projection, Provider reload/binding,
registration, domain-ledger transactions) as a compatibility slice:

1. Prepare off-actor; acquire the Session authority's exact scoped
   reservation **before** acquiring account-registry, credential, Session
   row or domain transaction locks. Release the authority turn. Capture
   binding, owner, credential/registry generation, runtime/context epoch,
   expected revision and fingerprint. No mutable projection yet.
2. Open the Store transaction in its documented account/row lock order.
   Recheck the account's availability, authorized Provider/native binding
   and current credential proof under its existing protection, then
   validate and consume the reservation by revision CAS. Write the domain
   effect, allowed Session fields and committed/settled receipt atomically.
   For a pure admission observation, record the exact proof and its
   ordered projection obligation, not an unscoped grant. The transaction
   may use synchronous/pure computation and bounded local Store operations,
   but must neither call a mutable Hub projection nor await an authority
   (including an ACK that needs the held locks). Require typed reservation
   and receipt APIs instead of arbitrary projection callbacks.
3. Commit or definitively abort; release **all** transaction/account locks.
   Only then send the completion/abort to the authority. It projects the
   matching receipt under the reservation fence, settles the operation and
   releases conflicting commands. Unknown commit outcome retains the
   reservation until receipt reconciliation. A rollback cannot publish
   accepted state. Never reuse an observation as authorization for a fresh
   credential-sensitive effect after account revocation: subsequent sends/
   dispatches need current admission. Coordinate revocation/binding changes
   with the same reservation order and revision proof (account-wide
   changes use an explicit dependency scope; advance credential fences
   atomically and notify authorities after unlock, never wait for them
   from inside the account transaction); do not weaken the
   existing account isolation or use a pre-lock check in place of the
   protected credential recheck.

If an existing protected send needs a bounded non-transactional external
effect, stage a correlated durable intent, release the Session turn, retain
the existing protected send/revocation ordering without any actor callback
under its lock, then settle by receipt after releasing the guard. Never
await external effect completion from the authority's exclusive turn.
Enumerate callbacks and their lock edges in the manifest; phase 2 cannot
activate until every writer of shared predicates uses this conversion
or a proven equivalent reservation transaction. Phase 4 can refine
domain-specific policy on these already-installed primitives, not
introduce reservation plumbing for the first time.

The initial migration is a **complete writer inventory and shared boundary**:
a generated/checked manifest of (field or setting prefix, owning authority,
Hub method, Store writer/SQL transaction, handler/recovery/Drop/timer
entry, temporary adapter, retirement step). At minimum include:

| Actor-owned durability scope | Existing evidence / entry points to inventory |
| --- | --- |
| Session lifecycle, native ID, placement, pending JSON, config, seq/event log | Store API `components/store/src/store.rs:1661-1795`; persistence dispatch `components/server-runtime/src/server/background_jobs.rs:744,859,879`; startup pending repair `startup_restore.rs:164` |
| Draft archive/import, restore, notice withdrawal and pending ownership | `components/store/src/store/draft_documents/atomic_transfers.rs:617-664`; `components/store/src/store/managed_calls/notice_delivery.rs:595-640`; direct pending write `components/server-runtime/src/server/draft_documents/trash_routes.rs:359` |
| Session-scoped settings (context/fork, dispatch and delivery holds, native release/credentials, steer, continuation, lineage/sidebar, deletion, schedule, recovery markers) | `components/store/src/model/settings_keys.rs`; `components/server-runtime/src/server/session_context/fork.rs:238`, `session_api/sidebar_detach.rs:66-75`, `sol_delegation.rs:70`; `components/server-agent-api/src/server/agent_api/control/apply.rs:342`; generic Hub/Store setting writers |
| Domain transactions touching session rows or admission predicates | `components/store/src/store/provider_accounts/portable.rs:250-296` and `src/remote_runtime/native_admission.rs:78-106,206-237` (account-lock callbacks); `components/store/src/store/provider_accounts/logins/native_admission.rs:224-313,401-553`; widget generation/order `components/store/src/store/session_widgets/order.rs:88-125` and `clears.rs:9-44`; Call/Automation/execution admission, dispatch evidence, deletion, create and placement transactions |

The phase-1 static inventory is `tools/session-mutation-inventory.json`,
generated by `tools/check-session-mutation-inventory.ts`. It records
per-source-file counted legacy call, StoreWrite, lock/callback, raw SQL
and session-setting edges for the scopes above. The structure gate and
Controller release check prohibit unrecorded or growing edges; retired
edges may shrink freely. Explicit changes to the inventory require
classification against the owning field/phase in the table (not an
automatic baseline refresh on failure). This conservative lexical
inventory intentionally includes ambiguous production SQL fragments;
it is not a proof of control flow, aliasing, or correct transaction
authority. Review each recorded site during conversion, and strengthen
the ratchet with typed capabilities once the shared executor exists.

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

### S1 session-agent edges (chg-scbq5x)

S1-R1/R2 retain the compatibility writers until the shared Session mutation
executor lands. The following are the exact 29 counted additions/growth
against the phase-1 inventory, not a refresh of other legacy edges. Scope
codes refer to the owning rows of the table above:

- **L** — Session lifecycle, native ID, placement, pending JSON, config,
  seq/event log.
- **S** — Session-scoped settings, including native release and recovery markers.
- **D** — Domain transactions touching session rows or admission predicates
  (account revocation and Plugin uninstall).

The draft/notice/pending-ownership row gains no edge in this delta. Each
retirement entry is the phase-2 shared Session mutation executor conversion:
move the indicated action to its typed command, reservation or receipt
boundary (no external Machine effect awaited inside an exclusive actor turn).
Fixture counts are noted explicitly because the lexical inventory includes
them; they do not confer serving write authority.

| Source | Counted edge | Scope | S1 requirement | Retirement at shared executor |
| --- | --- | --- | --- | --- |
| `components/server-accounts/src/server/provider_accounts/revocation.rs` | `call:record_provider_account_agent_stop` (0 → 1) | D | F8: record current-agent revocation stop evidence after Machine acknowledgement | scoped account-stop receipt |
| `components/server-accounts/src/server/provider_accounts/revocation/worker_trees.rs` | `call:record_provider_account_agent_stop` (0 → 2) | D | F8: settle retired-agent proof locally and current-agent exit through the account transaction | scoped account-stop receipt |
| `components/server-runtime/src/server/background_jobs/store_writer/clear.rs` | `store_write:ClearEvents` (0 → 1) | L | F19: dispatch the full Clear transaction and project its merged fence | Clear command and receipt |
| `components/store/src/store/native_conversation_purges/writers.rs` | `sql:update:session_agents` (0 → 2) | L | F19: null every agent native ID in the full Clear transaction on both backends | Clear command and receipt |
| `components/store/src/store/plugin_operations.rs` | `sql:update:session_agents` (0 → 1) | D | F6: mark retired agents of the uninstalled Plugin non-reactivatable | Plugin transaction reservation |
| `components/store/src/store/provider_accounts/revocation/agent_stops.rs` | `sql:insert_into:provider_account_agent_stops` (0 → 2) | D | F8: materialize per-agent stop proof (one production insert, one fixture insert) | account-stop receipt; retain fixture |
| `components/store/src/store/provider_accounts/revocation/agent_stops.rs` | `sql:insert_into:provider_account_stops` (0 → 2) | D | F8: aggregate the legacy session stop only when all captured agents settle (one production insert, one fixture insert) | account-stop receipt; retain fixture |
| `components/store/src/store/provider_accounts/revocation/agent_stops.rs` | `sql:update:provider_account_operations` (0 → 1) | D | F8: fixture-only update to seed revocation plan for per-agent versus legacy proof test | fixture outside serving writer |
| `components/store/src/store/provider_accounts/revocation/stops.rs` | `call:record_provider_account_agent_stop` (0 → 1) | D | F8: legacy stop adapter delegates to the per-agent evidence writer | account-stop receipt |
| `components/store/src/store/provider_accounts/revocation/stops.rs` | `sql:insert_into:provider_account_agent_stops` (0 → 1) | D | F8: persist current-agent stop proof in the account-locked transaction | account-stop receipt |
| `components/store/src/store/session_agents.rs` | `sql:insert_into:session_agent_segments` (0 → 1) | L | F1: seed the agent-1 segment on reconciliation of legacy sessions | startup/create reservation |
| `components/store/src/store/session_agents.rs` | `sql:insert_into:session_agents` (0 → 1) | L | F1: materialize legacy sessions as agent 1 | startup/create reservation |
| `components/store/src/store/session_agents.rs` | `sql:update:session_agents` (0 → 1) | L | F1: synchronize active agent from the compatibility projection | projection receipt |
| `components/store/src/store/session_agents/advance.rs` | `sql:insert_into:events` (0 → 1) | L | F11/F14: persist the switch marker atomically with the new segment | advance commit receipt |
| `components/store/src/store/session_agents/advance.rs` | `sql:insert_into:session_agent_advances` (0 → 1) | L | F11: durable planned advance before Machine effects | advance intent |
| `components/store/src/store/session_agents/advance.rs` | `sql:insert_into:session_agent_segments` (0 → 1) | L | F11/F14: open the new agent segment at marker sequence | advance commit receipt |
| `components/store/src/store/session_agents/advance.rs` | `sql:insert_into:session_agents` (0 → 1) | L | F3/F11: activate a new or retained agent without transferring its native ID | advance commit receipt |
| `components/store/src/store/session_agents/advance.rs` | `sql:update:session_agent_advances` (0 → 2) | L | F11: advance phase CAS and committed receipt | advance intent and commit receipt |
| `components/store/src/store/session_agents/advance.rs` | `sql:update:session_agents` (0 → 1) | L | F8/F11: retire the from-agent with complete exit evidence | advance commit receipt |
| `components/store/src/store/session_agents/advance.rs` | `sql:update:sessions` (0 → 2) | L | F11: allocate marker sequence and update active compatibility projection | advance commit receipt |
| `src/core/clear_conversation.rs` | `call:commit_setting_locked` (1 → 2) | S | F19: install the returned merged native Clear fence in settings | Clear receipt projection |
| `src/core/hub_provider_pins.rs` | `ordering:sessions` (11 → 12) | L | F2/F18: check active runtime identity against the session projection; read-only lock counted conservatively | actor read snapshot |
| `src/core/session_agent_advance.rs` | `call:apply_canonical_hot_log` (0 → 1) | L | F11/F14: apply committed marker to canonical hot history | advance receipt projection |
| `src/core/session_agent_advance.rs` | `call:finish_pushed_event` (0 → 1) | L | F11/F14: publish the committed marker without writing it again | advance receipt projection |
| `src/core/session_agent_advance.rs` | `ordering:sessions` (0 → 2) | L | F11: check dormancy and apply committed projection under the Session lock | advance reservation and receipt |
| `src/remote_runtime/session_agent_advance.rs` | `call:apply_committed_agent_advance` (0 → 1) | L | F11: install durable committed advance projection | advance receipt projection |
| `src/remote_runtime/session_agent_advance.rs` | `call:record_machine_agent_advance` (0 → 1) | L | F11: settle Machine acknowledgement durably before commit | advance receipt |
| `src/remote_runtime/session_agent_advance.rs` | `call:release_agent_advance` (0 → 3) | L | F11: release reservation on no-plan, failed pre-effect plan or terminal phase | advance reservation settlement |
| `src/supervisor/session_agent_advance.rs` | `call:reserve_agent_advance` (0 → 1) | L | F11: reserve while Supervisor lifecycle lock establishes dormancy | advance reservation |

#### R2 review corrections

The following six additional edges retain the same owning table row and
phase-2 retirement rule; no existing edge is reduced or reclassified.

| Source | Counted edge | Scope | S1 requirement | Retirement at shared executor |
| --- | --- | --- | --- | --- |
| `components/server-runtime/src/server/execution/recovery.rs` | `call:reserve_execution_maintenance` (0 → 2) | L | F11/F13, R2 review 2: manual and automatic split recovery reserve the lifecycle before target effects | typed recovery reservation |
| `components/server-runtime/src/server/execution/sessions.rs` | `call:reserve_execution_maintenance` (0 → 2) | L | F11/F13, R2 review 2: both split Close and confirmed child deletion exclude agent advance | typed deletion reservation |
| `components/server-runtime/src/server/startup_restore.rs` | `call:restore_agent_advance_reservations` (0 → 1) | L | F11, R2 review 1: restore persisted nonterminal lifecycle fences before ingress | startup reservation restoration |
| `src/remote_runtime.rs` | `ordering:runtime_projection_guard` (0 → 1) | L | F2/F11, R2 review 3: crashed-drain frame admission and projection share the advance exclusion | typed agent-scoped observation |
| `src/remote_runtime/inventory.rs` | `ordering:runtime_projection_guard` (0 → 1) | L | F2/F11, R2 review 3: cold terminal snapshot admission and synchronous observation share the advance exclusion | typed agent-scoped observation |
| `src/remote_runtime/session_agent_advance.rs` | `call:restore_agent_advance_reservations` (0 → 1) | L | F11, R2 review 1: resume the persisted operation without rechecking fresh dormancy | typed advance recovery |

#### R2 second-review corrections

The three counted additions below use the same scope and shared-executor
retirement rule. The moved status edge retains its original classification;
no prior inventory count is reduced.

| Source | Counted edge | Scope | S1 requirement | Retirement at shared executor |
| --- | --- | --- | --- | --- |
| `components/server-plugins/src/server/plugin_uninstall.rs` | `call:begin_checked_plugin_uninstall` (0 → 1) | D | F6/F11, review A/G: validate approved session impact and pending advances before the durable uninstall intent, preserving definite refusal | typed Plugin transaction reservation |
| `components/store/src/store/plugin_operations.rs` | `call:begin_plugin_uninstall_inner` (0 → 2) | D | F6/F11, review A/G: checked writer and test-only compatibility adapter share the uninstall transaction | typed Plugin transaction reservation; retain fixture adapter |
| `src/supervisor/session_agent_advance.rs` | `call:set_status` (0 → 1) | L | F11/F13, review D: moved recovery replacement status publication to agent-checked handoff owner | typed lifecycle receipt projection |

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

- **O, lifecycle observation:** highest authoritative observation for
  each causal field (status/current turn, native ID, permissions, config).
  It has a broker lifecycle-generation component B and a worker-event
  sequence component S, plus source/field coverage, not just a scalar
  runtime sequence. A snapshot's `last_runtime_seq` covers its
  authoritative worker fields, not every field or side effect. Only the
  current proved owner and newer covered observation may change live
  state; at equal coordinates merge only defined equivalent/broker
  metadata. An older worker observation must not release/start the live
  turn, drain, complete the wrong dispatch, resurrect permission or
  overwrite config. Keep correlated current-turn and command identities;
  an unrelated historical completion may update its own ledger, not the
  current turn. Do not project unknown fields as empty.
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

**Broker lifecycle authority at the same worker sequence.** Worker
sequence alone cannot order a disconnect. In
`components/machine/src/machine_broker/recycle.rs:1402-1443`,
`finalize_unreplaced_disconnect` clears turn, permissions, prompt count
and native cycle, changes state to Exited/Crashed, and sends the snapshot
without changing `last_runtime_seq`. Controller
`src/remote_runtime/snapshot.rs:1331-1364` intentionally treats only
smaller sequences as stale. Rejecting all equal-sequence snapshots as
duplicates would lose authoritative disconnection; blindly accepting
them lets historical state resurrect the worker.

The negotiated broker protocol must assign a monotonic lifecycle
generation B per logical worker authority/epoch, minted by the
Machine broker (not a worker or Controller receipt time). Increment
on authoritative owner loss, replacement or explicitly admitted
re-adoption, including a disconnect with no new WorkerEvent. Retain the
owner/terminal fence, B and its provenance in the broker's retained
identity/inventory and replay metadata across reconnects. A broker
restart proves continuity or establishes a new fenced broker
incarnation/authority, rather than resetting an ordered B to zero under
the same identity. A connection token alone is not a new lifecycle
generation. Worker events/snapshots carry the generation under which
they were observed; replay retains the original stamp, never relabels
old frames with the currently connected generation.

For broker-owned lifecycle fields, compare the authenticated
`(authority incarnation, worker epoch, B, S)` within a proven authority
lineage: a current broker transition with greater B dominates the
same (or older) S for its **explicitly covered fields**. Its terminal
fence revokes live owner admission for the earlier generation; do not
invent a worker sequence or advance D. Within one B, larger S wins
for covered worker fields; equal S must be equivalent except for
separately versioned broker metadata. Lower B or a retired epoch cannot
project live state even if its worker sequence is unexpectedly higher
than the disconnect snapshot. Fields not covered by the broker edge
retain their own O. A stale Busy snapshot/event from the old owner,
including at the exact S of disconnect, cannot clear the terminal fence,
restore permission/current turn or re-arm dispatch. Only a proved new
owner (new epoch or explicitly admitted later B) may reopen live
projection; ownerless placeholders cannot do so. Persist B/terminal
authority and covered O with the corresponding committed observation
so a Controller restart cannot forget the disconnect. In memory-only
mode the same fences hold only within the process.

For an unconsumed event (seq > D), reconcile historical transcript
and correlated ledger evidence exactly once if admitted by the current
context; if Clear, epoch authority or deletion definitively discards it,
record that discard proof rather than append old history. If its generation is
retired or its S is no newer than the covered O, mask stale live-state
and dispatch side effects field by field. Otherwise apply current-state
effects and advance the applicable O in that commit. A gap blocks
cumulative D/ACK for that epoch, not other sessions. An earlier
unadmitted event position cannot be overtaken by a later snapshot; the
O/D distinction governs historical replay arriving after a newer
observation. Adjacent snapshots may compact only if equivalent in
coverage/authority and no event/ACK, reset or generation boundary
intervenes. Clear, reset, connection fencing and worker replacement
invalidate stale authority. For older peers without trustworthy
generation/coverage, retain the compatibility path with proven
broker-terminal/refusal semantics and a negotiated replay/ownership
barrier; do not cut over the new projection until its ordering contract
can be proved. Never infer generation from arrival order.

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

In a **persistent deployment**, scope operation identity to the authorized
principal/authority, command domain and logical target(s). Authenticate/authorize receipt visibility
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

### Process-local acceptance for internal no-Store fixtures

The no-database-url construction branch creates `Hub::new()`,
`store: None`, `health: None`, `writer_task: None`
(`components/server-runtime/src/server/startup_restore.rs:471-486`).
However, the Controller does **not** serve without a Store: it rejects
disabled authentication (`components/server/src/server.rs:70-73`) and
requires durable storage for secure transport
(`components/server/src/server.rs:385-389`). Preserve that fail-closed
production contract unchanged. Process-local semantics apply to
internal and handler-level fixtures only, not an authenticated
volatile deployment. Never fall back to them on a database failure.

Select acceptance mode once from the authority construction (Store-backed
production or internal no-Store fixture). Expose it in the receipt type.
In process-local fixtures the same ordered authority atomically installs process-local
ownership **and an in-memory receipt** under one turn before returning
`Accepted { durability: process_local, process_incarnation }`.
For an existing same-ID fingerprint, return the original receipt within
that process incarnation before current eligibility; refused admission
does not burn the ID. Pending/uncertain reservations, lifecycle/epoch
fences, timer generations, causal projection and cross-session atomicity
remain ordered. Cross-session operations commit both local states and
receipt under one publication fence; no fake Store transaction or wait
for a nonexistent writer. Local ACK D means contiguous consumed in this
incarnation, not durable across restart. Handler fixtures assert the process-local outcome, never a durable
claim or a public no-Store wire contract. Durable-only domain operations with no Store retain
their existing unavailable/refusal behavior.

There is **no eviction or cold-tail loading** in memory-only mode; keep
all full state in memory, including receipts/fences for their required
process-local lifetime, bound new work with explicit admission capacity,
and do not silently discard accepted state. On process death this state
and its receipts are lost by design. Never promise reboot survival or
dedupe across process incarnations, and do not replay an uncertain
external effect as if a lost local receipt proved non-admission. Machine
reconnect continues to use its real ownership/epoch evidence; stale
process receipts are not authority. Store-backed reboot convergence and
durable ACK guarantees apply only to configured persistent mode.

Every phase gate uses the actual Controller startup test to prove
no-Store serving still fails closed. Exercise process-local acceptance
through the real submit/queue, Clear/Trash/restore, timer, cross-session
and runtime handlers **in internal fixtures with an explicitly supplied
test principal**; these fixtures never stand up an unauthenticated
production listener. Assert same-process duplicate, concurrent
reservation ordering, no Store calls/acks expected, no eviction and
new fixture incarnation; preserve durable-only refusals. Persistent
WS/HTTP/MCP serving tests run on SQLite/PG with mandatory authentication.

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

In persistent mode, Store batching may group independent sessions but
must preserve order and atomic ack per transition. Only committed receipts publish committed
ownership; definite failure preserves prior state, uncertain write keeps
its recoverable fence. Live event streaming may expose an explicitly
uncommitted suffix under the existing write-behind contract, but the
durable event ACK D and command admission receipt cannot falsely attest
that suffix. No eviction with unpersisted effects or outstanding fences.

### Persistence isolation before mandatory durable admission

The existing writer is deliberately strict **global FIFO** to avoid
reordering Barrier and FreezeLineagePrefix
(`components/server-runtime/src/server/background_jobs/store_writer.rs:1133-1140`).
Its `drain` tries the front unit, returns on retryable event, metadata
or Other failure, and only then pops completed work (945-1011,1062-1068).
This head-of-line failure cannot be carried into mandatory synchronous
durable admission: blocking session A would stall all unrelated B
commands even if B's Store transaction is healthy.

Before any mandatory durable admission (and before phase-2 authority
activation), ship an independently verified dependency-aware writer:

- Give each Session an ordered persistence lane with monotonic
  revision/sequence frontier and per-operation committed/failure/uncertain
  receipt/ack; order event, metadata, pending and setting writes within
  that lane, including reducer canonicalization and Clear/freeze edges.
  Independently retry a blocked lane using bounded backoff, attempt
  deadlines and fair scheduling. Limit queued items/bytes both per lane
  and globally, reserve completion capacity, and never silently drop an
  accepted mutation or advance its acknowledged frontier past a gap.
- Classify writes by actual dependency set from the writer manifest,
  not just a guessed session ID. A move, folder/cascade transaction,
  account binding or lineage freeze may require multiple session,
  topology, account or other domain lanes. Reserve their dependencies
  in stable order; run the atomic transaction only when each predecessor
  frontier is settled, publish one receipt to the participating lanes.
  No unrelated lane may invent or split that transaction. Explicit
  global writer operations retain their genuine global dependencies.
- A barrier captures its dependency frontiers when admitted: a
  Session-local barrier/freeze waits the exact relevant prefix, while a
  true all-writes barrier (`StoreWrite::Barrier`, 1431-1444) must not
  report success while any captured prefix is unresolved. Failure or
  uncertainty is explicit; do not redefine global barriers as one-lane
  flushes. Later independent writes may commit when they have no causal
  dependency on the blocked prefix, but cannot satisfy the earlier
  barrier or bypass an actual cross-lane fence. Preserve freeze floors,
  creation before events, purge/quarantine and shutdown drain semantics.
- Batch compatible ready writes across lanes for throughput only.
  A failed mixed batch must roll back/resolve its receipt, then isolate
  independently retryable units (including retryable local failures,
  not just terminal/FK failures). Do not repeatedly retry the same
  mixed head as one global unit. Do not split atomic multi-lane
  transactions or retry uncertain effects without resolving commit
  identity. A DB-wide outage or physical DB lock can still prevent all
  commits: bound attempts/lock waits, report unavailable/pending honestly,
  and retry without implying per-session isolation creates database
  availability. Both SQLite's serialized physical writer and PostgreSQL
  transactions must implement the logical ordering.
- Provide scoped ack/failure and lane health metrics; persistent mode
  must not accept B merely because A's write was queued or dropped.
  No eviction of undurable state. Keep the old compatibility receipt
  surface during this prerequisite slice, but produce the correct
  scoped durable acknowledgements before enabling step 3's
  mandatory durable ownership/receipt contract.

Gate this prerequisite with a real persistent session-local failure
in A (event or pending write, not a mock admission refusal) followed
by production submission to healthy B. Keep A failing across retries;
B commits admission ownership + receipt and receives its durable ACK
without waiting for A. Prove no A success/ACK past its failed head,
a dependent cross-session move and true global barrier remain
unsettled/explicitly failed, and unrelated commits do not unblock
either. Recover A and settle dependent operations exactly once.
Run both backends, including failure of a mixed batch, lost ack,
lineage freeze, shutdown/reboot and scoped versus global barriers.
Mandatory durable admission cannot be enabled before this gate passes.

Phase-2a implementation scope: the legacy StoreWrite formats remain
unchanged. A dependency classifier in `src/core/persistence_queue.rs`
identifies proven Session-local intents; relationship settings,
ancestor-dependent creation, deletion and topology/service-wide writes
remain conservative global fences until explicit topology reservations
are available. The actual queue drains independent ready units, splits
failed mixed event/metadata batches into Session slices, and maintains
per-scope retry state. Scoped Clear/freeze/pending ACKs check only their
dependencies; explicit all-writes barriers still force the prior global
prefix and fail if any dependency is unresolved. The sender retains
accepted intents for capped failed lanes and preserves capacity for other
lanes without overtaking a global fence. New sink refusals retain the
existing explicit persistence-health signal; this step does not claim
legacy fire-and-forget commands already have the new durable admission
contract. Mandatory command receipts and reservation-based backpressure
are enabled only by the later authority phases. The static inventory
update is confined to the dependency scheduler, moved StoreWrite
classification, and associated persistence-queue/metrics edges.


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

In persistent mode every periodic producer must select **unresolved durable
work from indexed metadata/ledger before admission**, not loop over all retained sessions
and open history to discover work. Selection carries stable work ID,
expected session revision/context/epoch and eligibility evidence.
Page candidates with a cursor and bounded concurrent independent work
items; failures back off per candidate with next-attempt scheduling,
fairness and ageing. Do not loop-retry a single candidate inline across
the scan: a later healthy worker/Call/timer must progress. Receipt/
dedupe checks before hydration skip already-settled work. If evidence is
unavailable, retain work and retry; never conclude absence or extend an
absolute deadline silently. Memory-only mode uses the corresponding
process-local unresolved-work projections and receipt identities, not
history inspection or a fictitious persistence query.

Zero hydration is necessary but not sufficient: candidate discovery must
use indexed scalar metadata/ledger evidence, **not scans of transcript
JSON or event payloads**. Today
`components/store/src/store/session_widgets/interactions.rs:197-219`
selects undelivered widget decisions with a correlated NOT EXISTS over
`events.payload->>'cmid'` in PG and `instr/json_extract` in SQLite.
Even though that path can avoid Hub admission, it still scans history
to discover missing echoes. Replace it with a durable indexed admission/
echo/withdrawal settlement projection updated transactionally with the
canonical event/ownership commit and widget generation, keyed by
session/decision CMID (legacy receipts backfilled in bounded checkpointed
migration before enabling the new selector). Incomplete legacy proof
remains unknown/reconcilable, not "echo absent"; do not reintroduce a
periodic history scan as fallback. The same rule applies to terminal
detail, credentials, Automation, Call anchors, and every other periodic
candidate selector. A selected unresolved candidate may use a targeted
indexed evidence lookup or bounded history read for its specific
settlement; discovery itself must not inspect payloads.

Phase 4 must audit production SQL/query plans and measure actual read
origins on both PG and SQLite. For large histories under an otherwise
idle 1,000+ Session index and several real periodic passes, assert
candidate discovery uses the indexed receipt/marker queries and reads
**zero history payload rows** (no correlated event JSON scan; assert
query shape/plan plus read instrumentation). Exercise settled and
unsettled legacy markers, successful/new echoes, withdrawal, Clear,
failed candidate before healthy one and varying event volume while
keeping candidate count fixed. Bound discovery work by indexed candidates
and pages, not transcript size. Gate both hydration count and
history-payload reads; test metadata-only work in memory-only mode
using its process-local projection, not a Store fallback.

| Producer | Candidate and settlement proof |
| --- | --- |
| Machine inventory, standalone snapshots/replay | Real live owner, unresolved command/turn, or changed authoritative terminal projection. Index durable terminal status, detail/identity/epoch/coverage needed for comparison; matching ownerless terminal snapshots including unchanged exit detail are metadata-only. Targeted indexed lookup if detail is unknown, not unconditional hot-tail load. A genuinely new crash/detail may require admission and event commit. Already consumed event uses D and ACK. |
| Call anchor repair | Bounded missing-anchor ledger rows excluding dismissed/settled; reserve Clear generation/anchor key, check at commit. Per-parent/task retry, no scan-wide head-of-line block. |
| Widget decisions | Indexed unsettled delivery/echo receipt in current widget generation, not withdrawn/retired/echoed; no events JSON scan; retry refused availability per row. |
| Credential recovery | Indexed unresolved auth incident plus eligible status, generation and actual credential change; settled tuple excludes before admission. Dormant repin is index-only. |
| Automation, notices, execution recoveries, timers/deletion | Unsettled run/claim, pending wakeup/schedule, live ownership or exact expiry/stop intent. Deadline processing independent of unavailable transcript and other candidates. |

Evidence: `components/server-runtime/src/server/background_tasks.rs:128-163`
still loops indefinitely on one failed parent hydration.
`src/core/session_residency.rs:93-119` accepts an ownerless terminal
match only when exit detail is absent, so replayed unchanged detail
can cause a needless load. Do not ignore changed crash evidence.
`components/server-agent-api/src/server/agent_api/widget_interactions.rs:163-201`
uses a durable decision selector (currently with the event-payload scan
above); `components/server-runtime/src/server/background_jobs.rs:1290-1360`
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

### Phase 5a: durable worker custody and independent consumption (approved scope)

The owner accepted worker-side durable output custody and the resulting retained
worker pin advance, preserving both installed schema-one writers and their
existing reader floors. The in-flight [Vasco change](../../specs/changes/chg-c0t73x-worker-runtime-custody/spec.md)
tracks the normative delta. High-risk design and implementation reviews are
required before activation. The following revised design narrows early 5a to
compatibility and preflight only: **ship the reader/writer capability, not active
custody or new ACK semantics**. The later authority/receipt and causal-ordering
prerequisites must be ready before a coupled cutover. This avoids pretending
that phase 2a's scoped write-behind lanes already provide atomic consumption.

**Scope and launch authority.** Negotiate a new capability on each hop
(Controller/Machine and Machine/worker). The broker mints a never-reused epoch
and launch nonce, and durably reserves the exact Service/Machine/Session,
incarnation, owner, account/provider binding, worker executable/generation and
mode before spawn. The worker receives the scoped one-use launch grant via a
protected launch channel, not a caller-selected spool path or command-line
secret; reconnect proves the same launch against the broker's retained record
and current authenticated local peer/lifetime identity. A Hello claim alone
cannot create custody authority. Existing `worker.rs:605` generates an epoch
when none is supplied; `machine_broker.rs:3772-3828` accepts Hello epoch and
checks protocol minima, not a durable minted grant. Those paths remain legacy;
new-mode validation must be a prerequisite to any spool open/write/ACK. Persist
launch binding in Controller before granting consumption eligibility and in
Machine before process launch; a lost grant/receipt is retryable by exact
identity, not a new incarnation. Existing owner/credential checks still gate
fresh execution; historical replay is not fresh credential authorization.

Limit initial custody support to SystemdUser/verified boot+unit+cgroup lifetime
ownership. Direct mode stays legacy (and prevents active Service-wide cutover while it
is an eligible ingress peer) until a later
explicitly tested recoverable process-tree exit proof is available; PID/leader
exit or TCP disconnect is insufficient (`machine_broker.rs:1814-1822,2343-2347`).
Do not invent a proof or weaken delete/replacement safeguards. Broker imports a
worker spool only after exact terminal lifetime and exclusive former-writer
ownership are proven. Reboot recovery must use saved incarnation identity;
revocation/delete does not manufacture a successful drain receipt.

**Two custody boundaries, one consumption frontier.** For each reliable stream
use monotonic contiguous `P` (durably published by worker), `C` (durably in
Machine custody), and `D` (durably consumed by Controller), with `D <= C <= P`.
Persist each owned frontier and original payload digest; gaps never advance a
receipt. Frame arrival, TCP write, connection loss and snapshot observation prove
none of these boundaries. A duplicate exact event is idempotent; conflicting
payload or scope is quarantined, not ACKed. Never repurpose legacy `Ack` as
custody. In active mode:

1. Reserve exact encoded byte/item capacity before publication, allocate reliable
   sequence and commit immutable WorkerEvent plus P in one durable producer
   transaction. Only then publish snapshot changes. On lost append response,
   inspect the same operation/digest; a volatile queue is not custody.
2. Machine validates the original launch/epoch and sequence, durably stores
   payload and C in one transaction, then sends distinct `CustodyAck`. Worker
   may delete covered payload after its own durable custody-frontier update;
   retain P, D and unresolved lifecycle evidence. This never proves retirement,
   prompt acceptance, or disposal of uncertainty. Broker spool survives worker
   exit, reboot and lease changes.
3. Controller computes a pure transition plan from exact expected durable
   Session revision and admitted epoch/ledger evidence, including all event,
   queue, status, setting and domain changes. Commit all required effects,
   operation receipt, durable dedup cursor D and any external-effect outbox
   intents **atomically**, then project committed state to Hub and ACK. A
   multi-domain operation uses one typed Store transaction; no multi-transaction
   write-behind or saga is a consumption proof. No Hub publish or fresh external
   effect on an uncommitted plan. External effects have their own stable identity,
   durable outbox ownership, unknown-result reconciliation and completion receipts.
   D may include an external-effect intent only when ownership is the complete
   promised event effect; it is not proof that the remote action completed. If
   settlement is required, retain D until the exact effect receipt and final
   transaction commit; never replay an unknown effect. Telemetry may remain
   best-effort only if not part of the effect.
   Scope transactions to Session or genuine cross-session dependencies; use
   bounded independent retry lanes. Never wait on global barriers or allow
   an unrelated oversized item/poisoned FK row to satisfy or hold a local
   receipt. No accepted reliable event may be silently dropped. A failure or
   unknown commit retains exactly the old D; projection recovery reads the
   durable receipt, not an in-memory highwater. Both DB backends must prove
   the complete set of RuntimeEvent and control-frame effect plans.
4. Machine validates current Controller lease and stream, commits D and
   retires only covered payload in one transaction; relay consumption ACK
   to worker, retry on reconnect. Worker durably updates D independently
   of C. Every retirement admission and completion check (including ordinary
   clean exit, terminal Stop, crashed drain, hibernation and replacement)
   uses D == P plus no outstanding publishers/reservations and the existing
   uncertainty/settlement/lifetime fences. `outbox.is_empty()` now only
   measures payload custody; it cannot substitute for consumption. Keep
   existing drain deadlines and abort/uncertain-hold behavior: timeout while
   D < P aborts/holds, never emits `CrashedDrainCompleted`, drops custody,
   or synthesizes a final ACK. A proven externally killed worker may have
   undelivered custody; Machine owns replay, not a clean drain claim.

**Historical epoch consumption and lifecycle ordering (H1).** Admission
must distinguish valid historical custody replay from live runtime authority.
Current `native_admission::event` rejects cached worker-epoch mismatch
(`native_admission.rs:164-203,215-245`); `highwaters.rs:328-351,449-474,542-590`
can cap/discard and then ACK. Neither path is legal for the new reliable
stream. On a dead/replaced epoch, resolve an immutable original launch receipt,
Controller owner/context and exact durable epoch/turn fence; authenticate
Machine custody against that receipt. Replay missing effects with historical
semantics, no current-worker authorization and no fresh dispatch or credential
use. Preserve original transcript/turn/notice/uncertain evidence and complete
only the matching old operation; lifecycle/permission/current runtime state
cannot regress from historical data (requires 5b's O/D/B ordering or equivalent
complete historical projector). Clear/delete disposition is a *durably recorded*
command-specific effect/receipt, not blanket dropping old epochs; a verified
same-identity duplicate or explicit authorized disposal advances D only after
that receipt. Unknown, unsupported, revoked or conflicting scope is held
quarantined with retry/explicit domain resolution, never current live authority,
never cap-to-ACK. Fence successor dispatch until the old prefix settles (or a
verified command-specific durable resolution). Never confuse a terminal broker
observation at equal sequence with replay or use sequence alone as a lifecycle
fence. Test dead worker and replacement absent from live cache, revoked binding,
Clear and deletion, legitimate old evidence, newer Busy and historical replay.

**Reliable versus lossy sequence (H3).** The existing observation paths allocate
normal runtime sequence on accepted lossy updates (`remote_sink.rs:535-566`,
`request_observation/heartbeat.rs:205-217`, `worker.rs:190-204`). Legacy mode is
unchanged. New-mode reliable sequence contains only reliable durable records;
lossy observations use a separate unsequenced, bounded lane with explicit gap
counters, no P/C/D or snapshot watermark increment. If an observation is to
count as reliable it must reserve, commit and replay like any reliable event.
Never assign a reliable sequence and then drop it or convert it to loss after
allocation. Legacy peers cannot receive new observation discriminants. Verify
alternating observation loss/reliable records and restart, with no reliable gap.

**Storage ownership and recovery.** Use schema-versioned local SQLite spools
(existing `rusqlite` dependency), full durable commit and fsynced directory
creation, separate from Controller Store and existing deletion/incarnation
namespaces. Validate private roots, owner/scope, non-links and replacement fences.
Worker writes only its epoch staging spool; Machine writes only its custody
spool. Broker recovery reads a staging spool only with exact former-writer
exit/ownership proof. Preserve old epochs until D covers all rows and associated
settlement records. Permanent deletion may dispose only via existing authorized
terminal evidence plus durable disposal acknowledgement; Trash is not disposal.
Unavailability/corruption keeps scope unsettled, not a reset of payload/frontiers.
Initial readers preserve unknown format fields; no writer caps advance by
silently truncating a spool. Retain durable metadata before GC and root closure
of accepted worker and saved execution identities.

**Bounded async producer admission and settlement (H4).** Charge exact serialized
bytes/items, physical SQLite/WAL/temp usage, and bounded decode/encode buffers.
Proposed starting ceilings: 256 MiB per-epoch data, 64 MiB reserved settlement,
16 GiB aggregate, negotiated downward by preflight and budget reservations;
32 MiB framing maximum (`runtime_wire.rs:72`). Allocate exact encoded size and
required control slots before accepting an action, reserve per-epoch minimum
progress so blocked A cannot exhaust B. An admitted turn may emit arbitrarily
many updates; stop polling its reliable output producer when its permits are
exhausted, without blocking the ACP executor or control/ACK lane. The ACP
connection uses `new_current_thread` (`src/acp.rs:2981-2993`); the dedicated OS
thread is **not** permission to block it. Convert reliable sink callbacks to
async admission/publication at producer boundaries, with a bounded capacity
channel and independently polled ACP transport/control/response paths. Audit
provider receive/dispatch and upstream queues, permit before retaining payload,
no unbounded intermediary task/queue, no waiting while holding a lock or inside
the ACK reader. If the provider API cannot selectively backpressure reliable
output without starving control/settlement, that provider/epoch remains legacy
until the adapter supports this contract; never activate a partial path.
Reserve settlement slots before admitting a command or effect; commands that
cannot reserve refuse retryably before effect, not after. Keep one bounded
in-flight publication per producer; disk error retains the pending identity,
pauses source, and retries the exact append. No loss or false receipt after
accepted event. A process loss before publish is explicit lost-lifetime evidence,
not a clean completion. Test current-thread ACP with blocked reliable output and
permission/cancel/termination/uncertain settlement, physical quotas and recovery;
no deadlock, no outbox-empty false retirement, no timeout-based disposal. Device
TOML owns budgets; physical limits and reserve enforcement are gates, not just
metrics. Do not claim a third-party Provider's internal memory is controlled.

**All-frame ordered ingress and credit (H5).** New flow-control transport assigns
broker per-Session ingress position F to every state-affecting frame (event,
Snapshot, CommandAck, terminal/recovery status, inventory entry, control reply
that mutates Session). F differs from reliable event sequence and B/O: replay
preserves the original ordered envelope; durable control/snapshot evidence and
terminal markers are scoped to the owning epoch and ordered before subsequent
frames. Machine retains state-affecting frames until a corresponding durable
completion receipt; a bounded broker journal or proven durable idempotent
command ledger/observation record backs that order. No unbounded control buffer.
Reserve bounded control slots per admitted action, charge byte/item budget for
all frame classes. If A is blocked, its later Snapshot/CommandAck stay behind A
in its ordered lane and consume only reserved A capacity; never evaluate them
on the connection reader or ahead of the blocked event. Non-mutating transport
heartbeat, lease management, credit and receipt completions bypass blocked
Session projection but may not mutate it. Welcome is a paged/credited inventory
of bounded per-session entries, metadata-only candidate discovery, independently
retried unsettled inventory; no synchronous full inventory merge before reader.
Controller reader only validates/demuxes into pre-reserved per-session queues,
never awaits admission, hydration, Store or actor; fair independently polled
lanes process F in order. Writer separately multiplexes bounded replies. An
ACK completion may release its exact pending slot without projecting a later
frame. A malformed/over-credit peer is a protocol fault; ordinary A pressure
pauses only A. Negotiate monotonic grant version, lease/epoch, bytes/items,
after durable F/D; grant from reserved global memory (initial proposal one
in-flight reliable frame per stream, 64 MiB aggregate payload plus explicit
bounded control/decode overhead). Reconnect resets grant, not durable F/D.
Test A's blocked event followed by A's Snapshot and CommandAck, B's Busy event
and ACK and heartbeat; B progresses while A remains unsettled, then A resumes
in exact order. Existing `inventory.rs:125-178,181-200,224-249` and
`remote_runtime.rs:2408-2475` are not a suitable demultiplexer unchanged.

**Activation dependency and mixed-version compatibility (H2, H6, M2).**
Phase 2a's scoped persistence lanes are useful but not atomic event-effect+D
transactions. `highwaters.rs:405-474` performs independent worker-task/subagent
writes, Hub projection and RAM highwater advance before durable settlement;
`hub_events.rs:368-426,527-530` mutates and enqueues separately;
`store_writer/dependencies.rs:328-362,386-423` can split/drop poisoned writes.
The oversized slot and global barriers are not exact event receipts
(`persistence_queue.rs:136,201-291`). No legacy projection, discard cap, or
fenced highwater can authorize durable custody/consumption. There is no safe
"receipt barrier" wrapper around that path. Move all event/control pure plans,
transactional effects and receipts into the common authority and durable
admission work of 2b/2/3, with 5b's historical causal ordering. **Deployment may
be incremental, but activation is coupled:** early 5a ships inactive compatible
Controller and Machine/worker readers/writers, flow-control/producer scaffolding
and tests only, no authoritative new durable events, no new ACKs, no active
runtime reservation in legacy ingress. Ship 2b/2/3/4/5b as compatible inactive
adapters or independently proven behavior-preserving non-runtime work; do not
activate a second writer. After all common-executor, exact-consumption,
historical and all-frame bounded-ingress gates pass, activate the new authority
and custody together under a durable generation fence. Do not assert that an
inert 5a release accepted the active custody contract. Record inactive and active
acceptance separately in ledger. This avoids the phase-2b HOL regression without
inventing atomic durability before the common authority. A phase that needs the
coupled cutover stays inactive until that gate; no mandatory new-format writes
from legacy paths.

Select mode before first publication, persist it per launch/epoch; no mid-epoch
negotiation downgrade. Old worker/Machine/Controller combinations retain exactly
legacy behavior for legacy epochs; no new authority or new reliable sequence on
unsupported peers. New mode requires every eligible ingress peer to support the
same complete authority/receipt and producer contract, or cutover remains off;
no separate unrestricted legacy writer for the same Session. Existing bound
old epochs continue legacy until safely settled and retired naturally; no forced
recycle. A new-capability peer can reconnect with a legacy epoch in legacy mode.
Before activating any spool/receipt format, accept exact floor binaries on all
participating hops, with format-preserving reader/writer and *durable consume*
ability even if new feature admission disabled. Test outstanding C-D and lost
ACKs through downgrade/re-upgrade to that floor. A compatible rollback consumer
may use ordinary WorkerEvent/Ack framing **only with the same durable receipt
proof**, ACK-paced (at most one outstanding frame per stream + aggregate bound)
selective replay, and ordered control cursor support; never flush a large suffix
onto an old consumer. If it lacks those capabilities, it is below the floor:
retain/quarantine C-D, refuse that stream and do not falsely ACK or send an
unsupported frame. Match existing legacy epochs normally; fence active new-mode
traffic from unsupported peer; production rollback below floor is forbidden.
Old legacy Controller does not receive custody payload; a large C-D suffix never
uses its discard/highwater ACK. Compatibility floor is not merely a schema reader.

The cutover mechanism is a typed Service-owned durable activation record (not an
implicit version check or environment flag), with generation, exact accepted
floor receipts, peer capability set and `Disabled -> Prepared -> Enabled` CAS.
Disabled preserves legacy production; Prepared only verifies readiness and
reserves mode/launch identities, no authoritative custody writes. Enable requires
all coupled gates, both backend receipts, and exact compatible live peers; commit
record then send authenticated generation-scoped directives. Broker and worker
persist accepted generation/mode before new launch publication, refuse stale or
unknown directives, and acknowledge capability/activation separately from event
receipts. New epochs begin only after each hop has recorded matching enablement;
no partial mode switch of existing workers. Lost directive ACK retries the same
generation. Disable stops **new** admissions but still consumes already durable
new-mode epochs through the accepted reader/writer; it cannot erase or downgrade
an outstanding spool. Never infer authority from an instance restart. Expose
activation state and blocked peer/epoch reason through typed operator discovery;
verify crash/restart at every transition and rollback while Enabled/settling.

**Release order and pin scope.** Controller support first, exact integrated gate,
then build and accept immutable compatible worker bundle (no ordinary reader-only
Machine activation), advance `cowboy-workers` to that committed source, rerun gate
on exact pin commit and build writer-host artifact. Retain existing deletion and
incarnation writer schemas, root exact-native admission, reader floors. Advancing
`cowboy-workers` changes the default `agent_cli` digest and possibly executor
digest for *new* environments (`flake.nix:1142-1176` computes digest from pinned
CLI and runtime). Do not claim defaults unchanged. Existing saved launch contracts
must retain exact old executable paths/digests and closures, and recovery must
use those saved identities; verify actual old/new digests and retain old closure
before activating, prove recovery of both old and new bindings and lost lifetime.
Do not rewrite a saved contract to use the new default. If old closure cannot be
retained/recovered, stop before activation. Activate Hawk first at a quiet window,
then other Machines per actual release variants/runbook, preserving writer
capability and checking active turns. Record exact receipts and acceptance floor.

**Gate matrix.** Inactive releases: both DBs, fail-closed executable and internal
no-Store fixtures, legacy mixed versions with unchanged receipts, exact integrated
complete gate and isolated binary downgrade/re-upgrade; no new durable writes.
Active coupled gate: pure-plan/commit/project tests for every reliable and control
frame effect, before/after commit, lost ACK, stale epoch, dead historical replay,
Clear/delete/revocation, physical disk exhaustion, worker/broker reboot/import,
current-thread pressure, full-byte/item budgets, active retirement D<P/timeout,
A's ordered event+snapshot+ACK vs healthy B, large C-D rollback paced replay,
legacy/floor interop, exact saved executor/CLI recovery, realistic inventories,
zero demand-free hydrations and bounded RSS. Test production handlers/real frame
pump, both SQLite/PG, no global barrier bypass; successful B durable ACK while
A persistently fails. Only then enable compatible new epochs and record actual
10-minute activation metrics and receipts. No phase acceptance by design alone.

## Restart, compatibility and rollback

In persistent mode, durable rows/receipts reconstruct Index, live pins,
pending commands, reservations, timers, row ownership, topology,
scoped persistence frontiers and both runtime watermarks including B.
A Controller/Machine reboot converges without humans
([reboot convergence](../requirements.md#reboot-convergence)).
Do not replay uncertain effects as new commands. Recovery inspects the
same operation and generation; committed reservations project, definite
aborts release, uncertain ones remain fenced until reconciled. Timer
registration and overdue delivery re-drive desired state, including
cancel tombstones, Trash holds and durable occurrence receipts. Actor
failure isolates work; no generation advance erases uncertainty.

**Progressively advanced compatibility floors (approved amendment).**
Phase 1 is inert inventory, vocabulary and additive schema compatibility.
It writes no new authoritative mutation state, so the previously accepted
Controller remains a safe rollback target for this phase. The first
active mutation-writer floor is established only after persistence
isolation (2a), transaction-order conversion (2b), common executor (2),
atomic receipt ownership (3) and causal/bounded ingress (5a/5b) are accepted
at the coupled cutover. An inert reader is not an active writer floor.

For each subsequent new durable format, first ship and activate the
compatible reader/writer that preserves, refuses conflicting operations
against, and consumes that format. Keep production writes in the prior
format until that release is accepted and recorded as the floor. Before
enabling the new format, exercise downgrade/re-upgrade to that exact
floor on isolated copies with outstanding reservations and lost ACKs
appropriate to the format. No phase may emit authoritative state that
its recorded floor cannot read and settle. The floor may advance
monotonically as capabilities are accepted, not simply by version or
feature flag. A release below the recorded floor is not a permitted
rollback target. The activation guard and durable capability marker
must enforce that boundary before new incompatible state can appear.

Use additive migrations only, retain legacy projections transactionally
where needed, and validate both PG and SQLite. Existing migrators
intentionally allow unknown additive migrations
(`components/store/src/store.rs:3286-3292`,
`components/store/src/store/sqlite.rs:1627-1633`); SQLx compatibility
alone is not permission to run a pre-floor writer. Do not drop flags,
columns, receipts or rewrite migration checksums to downgrade. Recovery
tooling must settle or explicitly migrate state before any separately
approved floor change. Retained Machine replay/worker data must continue
across Controller rollback; protocol changes require compatible peers.

For each feature writer floor, prove the reservation and receipt states
that the phase can create (Trash/Clear/move/timer, admission/event ACKs,
D/O/B, as applicable): crash before/after commit, downgrade to the
accepted reader/writer, retry/abort/commit with the same identity,
re-upgrade and compare row ownership, deadlines, fences and receipts.
No future-format fixture is required to be executable by the inert
phase-1 release before that format has an accepted active floor.
Phase-1 downgrade only tests the empty additive schema and unchanged
legacy behavior. Record the exact phase gate, rollback floor, supported
wire capabilities and activation receipt in the phase ledger.

## Incremental route (each step independently deployable)

1. **Inert inventory/contracts and schema compatibility.** No changed
   mutation routing and no new authoritative state. Catalog shared
   predicates, Store/setting writers, implicit/drop effects and lock
   edges; freeze growth with ratchet. Add receipt/result vocabulary and
   inert additive schema reader, prove legacy behavior and empty-schema
   downgrade/re-upgrade. Activate and accept without claiming a future
   mutation-writer rollback floor.
2. **Common ordering boundary before domain slices, with prerequisite
   slices.** Deploy compatible inactive adapters in order 2a, 5a, 2b, 2,
   3, 4, 5b. The active runtime authority/custody cutover requires the coupled
   gate at 5b, not merely the early transport compatibility release. Do not
   activate a competing legacy writer or emit new durable formats before
   the exact reader/writer floor is accepted:
   - **2a — persistence isolation:** replace global FIFO head blocking
     with session/dependency-scoped persistence lanes and durable acks,
     preserve real cross-session/system dependencies and barriers.
     Gate on A's sustained local failure while B commits and receives
     its own admission ACK. This accepted release is not an atomic
     event-consumption receipt.
   - **5a — early negotiated flow-control compatibility:** ship inactive
     compatible Controller support first, then the authorized Machine/worker
     maintenance release with exact accepted retained pin and writer-host
     capability. Install spool readers/writers, producer/credit plumbing
     and isolated tests, but keep legacy runtime semantics and no new
     authoritative writes in production. The full active custody and ordered
     ingress gates execute later with transactional D and historical replay.
     Preserve saved executor/CLI bindings and record exact receipts.
   - **2b — transaction-order conversion:** install the shared
     reservation primitive on the existing Hub authority (no second
     writer), then replace portable/native account admission and other
     Store projection callbacks with
     reservation-before-lock, consume-in-transaction,
     projection-after-unlock. Verify revocation/binding/credential
     generation fences, competing callback/actor/Store commit and lost
     ACK orders in both backends. Install all reservation plumbing
     here, not phase 4. No await of an actor under account/Session DB
     or other needed locks. Ship inactive for runtime paths; do not add a
     blocking reservation to the legacy connection pump.
   Then route *all* writers of shared eligibility, dispatch and lifecycle
   through one compatibility command executor over existing Session
   state. Convert synchronous status/drain/drop, Trash/closing/topology
   claims, Clear/widget order together, pending commits and Store
   reservation checks. Legacy adapters use the same authority, not a
   second writer. No actor residency/eviction change and no mandatory
   durable authored acceptance until the coupled active gate is green. Gate both
   reservation orderings, production WS/HTTP handlers, lock-order
   tests, direct Store and setting writer ratchet and the memory-only
   contract. Do not ship an intermediate queue actor competing with
   unfenced lifecycle, account or widget writers. Install the common
   executor and exact event-effect plan API without enabling the new runtime
   writer; establish the active mutation-writer floor at the coupled cutover.
3. **Durable pending and timers.** After phase 2 isolation/conversion
   gates, implement mandatory atomic durable admission/receipt ownership
   in persistent mode (process-local acceptance in memory-only mode).
   Introduce versioned wheel/outbox/occurrences; migrate queue/draft + withdrawal,
   bulk activation and cross-session coordinator. Backfill and dual-write
   identity registry, retain global allocator until verified authoritative.
   Roll back only to compatible writer; gate on both backend atomicity,
   lost ACK and stale timer effects. Move folder Trash scope reservations
   to metadata authority without requiring actors for members. Install typed
   atomic event-effect+D and control-frame completion transactions; keep
   new formats/writers inactive until compatible floor and coupled gate.
4. **Domain proposals and background selection.** Refine Widget/Call,
   Provider, Automation, notices, execution and cleanup policies through
   the existing reservation plumbing from step 2; do not introduce a
   transaction callback or competing projection order. Add indexed
   durable candidate/evidence projections and checkpointed legacy
   backfill. Prove independent retry and no idle hydrations **or
   history-payload scans in candidate discovery**, including actual
   PG/SQLite query plans and read-origin counts on realistic histories
   with failed and healthy candidates. Clear/widget common order,
   account/Session transaction conversion and writer isolation are
   already implemented and gated, not assignments to this later phase.
   Independently proven legacy-compatible candidate-selection fixes may be
   activated; new authority-dependent effects stay inactive.
5b. **Runtime causal ordering and coupled activation.** Phase 5a inactive
   compatibility is already accepted before the common executor. Route
   all-frame demultiplexed ingress through the same authority; implement
   O/D coverage including broker B and same-sequence terminal fence,
   and reuse phase-5a per-stream credit/deferral; shadow compare read
   projections only, never double-apply effects. Cut over by negotiated
   generation fence, not per-frame mixing. Gate on realistic inventory,
   replay including Busy at N / broker disconnect at N / replay, Busy
   worker behind blocked cold session, old-wire rollback
   and bounded spool pressure. After the full gate, activate custody and
   common runtime mutation authority together via the durable generation
   record. Record the first active writer/consumer rollback floor and
   active acceptance separately from inactive compatibility receipts. No
   unsupported Machine generation upgrade.
6. **Actual actor residency and bounded eviction.** After mutation writer/
   Store ratchet proves no bypasses, separate full state from index,
   introduce resident-only mailboxes and single-flight admission, then
   enable idle TTL/LRU eviction only in persistent mode subject to
   durable ack and pins; retain full state in memory-only mode.
   Gate on first-open equivalence, 1,000+ idle index, background/transport
   replay and memory targets. Remove old accessors and compatibility
   projections only after accepted rollback window closes.

Every cutover ships on an exact integrated tested revision, progressively
recorded format-compatible rollback target and activation receipt. Stop/proceed gates are phase
specific; shadow comparison does not write. Every phase also exercises
the process-local internal/handler fixtures and fail-closed executable startup. No required
recycling of active Machine workers merely to introduce the Controller
boundary.

## Phase ledger

Entries are written only from completed gates and actual activation
receipts; a planned or inert compatibility reader must not be mistaken
for an accepted mutation-writer floor.

| Phase | Integrated revision | Gate | Activation receipt | Rollback floor | Observation |
| --- | --- | --- | --- | --- | --- |
| 1 | `bdf783b3f046921e510b102df3f28b26cfdaeefc` | check-compact passed (5,804 + 1,521 Rust tests; PG/SQLite; process-local fixture and fail-closed startup) | `1796913938193619342-bdf783b3f046` | `60cab4463af2315bb7b4af89d463d77df1f787ca` (inert schema only; actual predecessor/upgrade/downgrade/re-upgrade binary cycle passed on isolated PG and SQLite) | 2026-12-10 14:56 UTC: 1,114 cold / 87 resident; hydration machine_inventory=1, errors=0; RSS 410 MiB, peak 453 MiB; restore 4,750 ms, listening 6,458 ms; all four Machines online, no admission anomaly |
| 2a | `352409c3f7ec2b1c875f9703959fbd37ca178659` | check-compact passed (5,807 + 1,521 Rust tests; both DBs, sustained failure A / real WS withdrawal B ACK) | `1796915395717138132-352409c3f7ec` | `e108a446812d7df39bc4cf2cc5c8a427d73a562b` (actual predecessor; isolated binary downgrade/re-upgrade PG and SQLite passed against both phase 1 and actual predecessor; no new authoritative format) | 2026-12-10 15:19 UTC: 1,113 cold / 90 resident; machine_inventory=1, no other hydration/error; RSS 422 MiB, peak 456 MiB; restore 2,862 ms, listening 3,952 ms; persistence healthy, no dropped/failed/retained writes, all four Machines online, no admission anomaly |
| 5a (paused, inactive branch only) | `4e93c7c10` review fixes, bounded Session journal and ACP serial-dispatch diagnostic; integrated `80e30835a` | exact integrated check-compact passed (5,945 + 1,561 Rust tests, plus 177 feature tests); owner deferred cutover | none | unchanged; no active writer floor; retained pin not advanced by this task | no phase-5 production activation; see pause decision and resume triggers below |
| 2b | deferred by owner | no further coupled implementation planned | none | unchanged; no active writer floor | no production changes |
| 2 | deferred | not attempted | none | unchanged | no production changes |
| 3 | deferred | not attempted | none | unchanged | no production changes |
| 4 | deferred | not attempted | none | unchanged | no production changes |
| 5b + active 5a/2b/2/3 | deferred | not attempted | none | unchanged | no production changes |
| 6 | deferred | not attempted | none | unchanged | no production changes |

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
- Account callback lock inversion: instrument a real portable/native
  runtime admission and an account mutation/Session command racing it.
  Reservation precedes account/row locks; commit consumes exact
  reservation; ordered projection happens after unlock. Barrier both
  orders with revocation/binding change and lost commit ACK; no deadlock,
  stale authorization or uncommitted projection. Gate before executor
  activation, not in phase 4.
- Persistent Store lane isolation: keep A's local write retryably failing
  at the head while B's production submission receives a durable
  ownership/receipt ACK; A's dependent move and true global barrier
  remain unresolved. Release failure and reconcile in order exactly
  once. Verify mixed batch isolation, scoped barriers/freeze and both
  databases before mandatory durable admission.
- No database URL: assert the real Controller executable fails closed
  with or without the authentication flag. Test process-local ownership
  through internal/handler fixtures with supplied test principal,
  matching receipt, no fake Store ACK or eviction, duplicate and
  reservation ordering within the fixture incarnation.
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
- Same-sequence broker lifecycle: project Busy at worker seq N with
  B=1, turn/permission and pending ownership; real broker
  unreplaced-disconnect sends Crashed (or clean Exited) at the same N
  with B=2 and explicit cleared fields. Then replay historical
  Ready/Busy/permission/TurnStarted at <=N and an old equal-seq Busy
  snapshot; preserve terminal fence and no live turn/permission
  resurrection or new dispatch. Commit unconsumed history/ledger
  and D in order without fabricating worker seq. Repeat with a
  Controller restart between disconnect and replay, stale broker
  incarnation and a genuinely admitted successor generation; only the
  latter may reopen live state. Verify legacy wire cutover guard.
- 1,000+ retained rows with realistic workerless Machine inventory,
  incomplete legacy state, replay and real periodic loops several ticks.
  Zero idle hydration absent unresolved evidence and zero history payload
  rows read by candidate discovery (query-plan/read-origin gates on PG
  and SQLite including widget echo/withdrawal receipts); one failing candidate
  followed by healthy controls must not block them or false-interrupt a
  surviving Busy turn. Exercise per-session spooling/flow control at
  capacity; no connection-wide reconnect due solely to one blocked stream.
- Concurrent cold open/submit/Clear/delete and eviction while writes
  pending; one load, coherent first snapshot, no lost suffix or write.
  Record hydration by reason, first WS payload, latency, RSS and startup
  phases. Include compatibility rollback tests at every new writer floor.

Metrics: command count/wait/bytes, admission outcomes and receipt latency,
O/D gap, broker lifecycle-generation conflicts and oldest blocked position,
per-lane persistence wait/retry/ack and dependency backlog, persistence
mode, candidate-discovery payload reads, pinned reasons, hydration reason/join/
error counts, candidate backlog/age/retries, registration/due retries and
stale-effect drops, spool bytes/credit starvation by bounded class,
inventory settlement, topology/reservation conflicts, startup/RSS/list
payload. No per-session high-cardinality metric labels; use sampled
correlated diagnostics.

## Review disposition and open questions

All eleven supplied round-one findings are accepted; no finding is
dismissed. Round two confirmed nine and identified two residual gaps
plus two new findings. Code evidence and resolution map:

| # | Verified problem / relevant source at base | Resolution in this proposal |
| --- | --- | --- |
| 1 | Welcome before replay, `machine_broker.rs:684-704`; cached event projection, `highwaters.rs:128-174` | Separate O/D with broker lifecycle B and field coverage; historical effect rules |
| 2 | Unversioned wheel effects and due removal, `src/core.rs:2080-2100`, `src/scheduler.rs:128-169` | Version registration/cancellation/due, durable desired state/tombstones and retry |
| 3 | `PromptAdmission`, `hub_queue/submit.rs:17-26`; durable pending writes distinct from admission | Atomic receipt + ownership; exact duplicate lookup, non-consuming retryable refusal |
| 4 | Status then drain, `src/core.rs:3751-3759`; Drop mutation at 485-493; Clear/widget locks and account transaction callbacks cited above | Shared boundary before domain split; convert callback reservations before activation; co-migrate locks/fences |
| 5 | Direct Store writes, settings and domain transactions in writer inventory above | Complete manifest, typed reservations/revision CAS, ratchets |
| 6 | Two emits and timer effects, `hub_queue/drafts.rs:648-714`; global allocator | Two-session atomic transaction and receipt; registry migration |
| 7 | Scope candidate/reservation, `session_trash.rs:339-449` | Index-only topology scope, phantom fence and exact commit |
| 8 | Retry loop and detail comparison cited above; re-pin/legacy sweep evidence from 548249dea | Independent candidate selection/retry, realistic inventory + tick gates |
| 9 | `inventory.rs:157-178` shared buffer errors | Negotiated per-session credits/durable deferral; bounded spool |
| 10 | `http_policy.rs:967-978`, `session_trash.rs:684-718`, Trash 614-663 | Command eligibility table preserving exceptions and exact epochs |
| 11 | Existing legacy batch epoch safeguard in `docs/sessions-folders.md:628-631`; new formats would exceed it | Compatibility writer first, rollback floor and downgrade tests |

Round-two disposition (all four accepted; code inspected at the same
production-code base, plus the indexed discovery acceptance note):

| Finding | Verified code evidence | Resolution |
| --- | --- | --- |
| H1 (round-one #1 residual) | `components/machine/src/machine_broker/recycle.rs:1402-1443` sends a terminal snapshot without incrementing worker seq; `src/remote_runtime/snapshot.rs:1331-1364` treats only smaller worker seq as stale | Add broker-owned lifecycle B/authority coverage/fence to O, independent of D; Busy N, disconnect N, replay and restart tests |
| H2 (round-one #4 residual) | `components/store/src/store/provider_accounts/portable.rs:250-296` locks registry and Session binding then invokes action before commit; `src/remote_runtime/native_admission.rs:78-106,206-237` runs projection through callbacks | Phase 2b requires reservations before locks, validation/consumption inside transaction, projection after unlock; no callbacks awaiting actor under locks; preserves credential access decision |
| H3 | `components/server-runtime/src/server/startup_restore.rs:471-486` constructs Hub with no Store/writer; `session-residency.md:92` keeps full state | Explicit process-local receipt and acceptance mode, no reboot claim or eviction; internal no-Store handler fixtures plus fail-closed serving gate every phase |
| H4 | `components/server-runtime/src/server/background_jobs/store_writer.rs:945-1011,1062-1068` retries FIFO head and stops on incomplete; 1133-1140 and 1431-1444 explain genuine barriers | Independently deployable phase 2a dependency-scoped persistence, ACKs and truthful barriers before mandatory durable admission; persistent local failure A + healthy B ACK test |
| Phase 4 note | `components/store/src/store/session_widgets/interactions.rs:197-219` queries event JSON for missing CMID echoes in both backends | Indexed transactionally maintained settlement evidence, bounded migration backfill, query-plan/read-origin no-payload-scan gate plus hydration counts |

**Accepted narrowing (phase 1, 2026-12-10):** production executable
verification contradicted the earlier memory-only serving assumption.
The Hub construction branch (`startup_restore.rs:471-486`) is reachable,
but `components/server/src/server.rs:70-73,385-389` rejects disabled
authentication and missing durable authentication storage respectively.
The executable fixture
`no_database_controller_refuses_serving_without_authentication_storage`
reproduces both refusals. The planner accepted retaining process-local
semantics only in internal/handler fixtures, with production authentication
unchanged. No volatile serving mode will be implemented.

**Implementation disposition — phase 2b transport prerequisite (2026-12-10).**
The phase-2a release passed both backend gates and its production observation
window. The next, active transaction-order conversion exposes a dependency
on phase 5's flow control earlier than the reviewed route permits. The
following evidence is from accepted revision `352409c3f`:

- `components/server-runtime/src/server/client_commands.rs:1283-1308`
  holds the existing per-session pending-commit mutex across the durable
  withdrawal ACK. `background_jobs/store_writer/dependencies.rs:386-398`
  retains/retries a retryable write, with no finite success bound. This is
  deliberate: the phase-2a production WS gate proves a healthy Session can
  commit while another retained write keeps failing. An authority reservation
  must order with that same mutex, not silently introduce a second writer.
- `src/remote_runtime/native_admission.rs:339-372,621-664` projects named
  snapshots/events under account admission. Phase 2b must take the reservation
  **before** that transaction; an account-stop ACK must also order with a
  pending registration/projection to prevent stale lifecycle resurrection.
  `src/remote_runtime.rs:1965-2005` drives buffered frames, the live reader,
  commands and heartbeats on one serial `connected` task. Waiting for A's
  reservation on this task stops B's unrelated frame and heartbeat progress,
  even when B's Store lane works. This recreates head-of-line failure after
  phase 2a's accepted independent-write guarantee.
- Merely moving the wait off the pump is insufficient as a bounded production
  solution on the current wire. `src/remote_runtime/inventory.rs:157-178`
  has a connection-wide 256-frame / 8 MiB deferral limit and explicitly fails
  the connection on overflow. `highwaters.rs:542-567` likewise reconnects
  for unresolved admission after bounded inline retries; neither provides
  per-session replay/credit. Reusing this for a resident Session whose write
  can fail indefinitely introduces new connection-wide reconnects. Unbounded
  retention instead defeats the lazy-residency and memory bounds. Discarding
  or cumulatively ACKing uncommitted events would weaken delivery durability.
- The current Machine broker's Controller receiver
  (`components/machine/src/machine_broker.rs:3935-3959`) accepts CoreCommand,
  cumulative Ack and Heartbeat, not a per-session pause/resume/replay request.
  `machine_broker/wrap_up.rs:1283-1310,1359-1382` forwards worker events on the
  unbounded Controller sender regardless of outstanding ACK distance;
  `:994-1009,1218-1234` arms worker replay in the broker's connection/welcome
  path. The Controller cannot request bounded replay of precisely A's held
  suffix on an otherwise healthy Machine connection under this protocol.

A non-shippable experiment is retained separately at
`8712b2cca06a48cc040366a9a5cd2e979ebf3cb5` on
`cowboy/sess-y7n7jykk-phase2b-experiment`. It converts representative
portable/native observation, registration and binding callbacks using the
existing pending order and reproduces the dependency; it is not a complete
or approved authority implementation. The real `connected` pump diagnostic
`phase2b_reservation_stalls_unrelated_frame_in_real_connection_pump` holds A's
reservation, delivers A's account-stop ACK followed by B's WorkerEvent, and
uses the consumed-command barrier to show B's turn and ACK cannot progress
until A releases. The diagnostic and existing named WorkerEvent handler
reservation/refusal contract passed (`just test-rust-filter`, 2 tests);
the latter also passed against an isolated PostgreSQL fixture. The diagnostic
is deliberately a reproduction, not a desired acceptance assertion.
The experiment must not be merged or deployed as phase 2b.

**Historical approved route amendment (owner decision, 2026-12-10; active
sequencing superseded by phase-5a review disposition below):** split
phase 5 into an early compatibility prerequisite (5a) and a later causal
ordering cutover (5b). After phase 2a, ship inert reservation plumbing only
if useful, then ship/activate negotiated per-session credit, durable bounded
replay/deferral and capability negotiation on the Machine and Controller
before enabling ordered runtime admission in 2b. Retain exact old-wire
fallback only for compatible rollback, with the new authority cutover
fenced until every eligible runtime peer supports it. Gate an indefinitely
failed A reservation plus B's surviving worker events, ACKs and heartbeat
on the real connection, at and beyond the old buffer limit, on both DBs;
verify old-wire downgrade/re-upgrade with unacknowledged frames. Then
continue 2b, 2, 3, 4, 5b (broker B/O/D causal ordering), 6. No new durable
format or active writer floor is accepted before its compatible release.

Leaving the old mutable projection callbacks as an independent writer
would preserve the old transport but violate the reviewed shared-authority
and lock-order invariant; it is not an acceptable active 2b cutover.
Failing retained writes simply to release the lock is not acceptable either.
The owner authorized the early Machine compatibility maintenance boundary
and Controller-first release order. The earlier experiment is not a production
release. The later round-one custody review narrowed 5a to inactive compatibility
and coupled active 2b/2/3/5b, as specified above.

**Phase 5a preflight: worker custody and writer-host boundary.**
The approved early Controller/Machine compatibility work does not by itself
provide a bounded durable producer. The retained worker source is
`082f4dd0810aa0ba3480ab097285640c0bda3c1d`, and the following paths have the
same relevant behavior at that revision and the integrated starting revision
`bfef69152`:

- `src/worker.rs:88,181-205,416-421,1087-1123` retains every reliable runtime
  event in a process-local `BTreeMap` until the completion ACK; sending or
  replaying events does not release custody. A broker forwarding window alone
  moves the unbounded retention upstream. The child observation budget is
  intentionally lossy (`src/worker/remote_sink.rs:535-566`); applying that
  policy to reliable events is not permitted.
- `src/worker.rs:1005-1025` treats an ACK as removal from that outbox and
  immediately attempts retirement. `src/worker/crashed_drain.rs:489-541,
  609-613` uses its emptiness and publisher fence as proof of Controller
  acknowledgement. An early broker-spool ACK repurposed as completion would
  weaken the existing retirement/uncertainty contract, including
  `specs/domains/execution/worker-and-machine-lifecycle.md#req-e1000s`.
- `src/agent_sink.rs:100-109` publishes reliable events synchronously and
  infallibly; `src/worker.rs:181-205` assigns their sequence before returning.
  Blocking the generic emitter under its outbox lock prevents ACK progress;
  refusing or dropping an already-admitted reliable event after a finite
  spool fills breaks the existing output contract. The independent producer
  and transport paths (`worker.rs:710-744`, `remote_sink.rs:228-253`) need a
  deliberate worker-side capacity contract with reserved settlement/control
  space, not simply a Controller/Machine frame credit.

The owner subsequently approved the further worker scope as a distinct acceptance boundary: a
versioned durable custody receipt (separate from Controller consumption),
explicit producer admission/backpressure outside the ACK pump, durable spool
ownership through worker/broker restart and retirement, and an independently
preserved completion frontier for the retirement/uncertainty safeguard. Test
full storage, sustained reliable output during A's blocked commit, B's
independent progress, lost custody and completion receipts, epoch replacement,
crashed drain and downgrade/re-upgrade. Old workers must not advertise this
capability or enable active 2b. This preserves the existing completion ACK
meaning rather than weakening it to free memory. Resolve and accept this
worker-side contract before selecting the new retained worker generation.

Release preflight also found a separate active-writer constraint. Hawk's
actual Machine receipt `1796901630716762702-33ac0f07d560` selects
`33ac0f07d560fa8cb4fa01c46235bb8b86734263`, writer schema 1 for both deletion
and incarnation, retained worker `worker-47219ad1e6b9cace9e1a` at `082f4dd0`.
`flake.nix:1177-1192,1278-1289` and the living requirement
[`req-4p2k7g`](../../specs/architecture/platform-releases.md#req-4p2k7g-retain-worker-and-writer-boundaries)
require byte-compatible retained interfaces and forbid a writer variant that
is not retaining an accepted worker bundle. `nix eval --raw
.#cowboy-machine-writer-host-release.drvPath` already refuses current main
with `retained-worker-interface-compatible` false: the Cargo dependencies,
SDK and wire have changed independently of this task. The ordinary full
Machine release is reader-only, so substituting it would retire Hawk's
existing writer. Do not bypass the assertion, change the root writer floor,
or substitute a reader-only artifact. After the additional worker contract
is accepted, build and verify that exact new worker bundle, advance the
retained input to it with explicit acceptance, then use the writer-host
output with unchanged existing reader floors and exact selected-native
admission (`src/session_deletion_admission/owner_writer.rs:234-280`). Preserve
saved executor digests and prove their recovery before activation. No pin or
writer capability has been changed here.

The isolated diagnostic commit `4e353f54d1bc56fe8d8758f238ce74ea3bcd9755`
(`cowboy/sess-y7n7jykk-phase5a-worker-diagnostic`) drives the real reliable
`RemoteSink::push` path and `send_outbox`, retaining 257 events and more than
8 MiB until the completion ACK. It passed the targeted Rust gate. This is a
negative reproduction, not an acceptance test for the future implementation;
it is not merged to main. The existing production Controller and writer-host
remain unchanged by this task. Phase 5a has not shipped, and 2b remains gated. The owner subsequently
approved this worker scope, the resulting retained pin advance and
writer-host release. See the expanded phase-5a contract above, which must
receive the requested design review and implementation review.

**Phase-5a high-risk design review round 1 (call-eh6twznd, 77bf934b7).**
The planner supplied six high and two medium findings. Both requested
`matrix.calls.result` reads (offsets 0 and 12000, 12000 characters) returned
`not_found`: parent-managed calls are scoped to their originating session.
The disposition below uses the supplied findings and directly verified code;
no claim is made to have read the unavailable full review. All findings are
accepted as design risks; H3 is a prospective gap, not an assertion that the
current pre-allocation drop already creates reliable sequence holes.

| Finding | Verified source at review base | Resolution in revised contract |
| --- | --- | --- |
| H1 | `src/remote_runtime/native_admission.rs:164-203,215-245` requires cached matching epoch; `highwaters.rs:328-351,449-474,542-590` caps/discards and ACKs | Separate historical authenticated epoch receipt and projector; no discard/cap ACK in custody mode; successor fence, exact Clear/delete disposal, coupled 5b ordering |
| H2 | `highwaters.rs:405-474` independent domain writes, projection and RAM highwater; `src/core/hub_events.rs:368-426,527-530` Hub mutation then enqueue; `background_jobs/store_writer/dependencies.rs:328-362,386-423` poison drops/partition; `src/core/persistence_queue.rs:136,201-291` global barrier/oversized slot | Withdraw unsafe 5a active-consumption prerequisite. Inactive compatibility first; typed single-transaction effect+D/ordered-control receipt, postcommit projection and independent retry lanes in common executor/3; coupled activation only after 5b. No legacy barrier or saga substitute |
| H3 | `src/worker/remote_sink.rs:535-566` and `request_observation/heartbeat.rs:205-217` drop before allocation if full; accepted observations go through `worker.rs:190-204` and share the sequence | Existing legacy drop-before-allocation retained. New lossy lane entirely outside reliable P/C/D and observation watermark, or durable reliable record. Test no gaps |
| H4 | `src/acp.rs:2981-2993` current-thread cooperative connection; `worker/crashed_drain.rs:350-353,489-542` emptiness gates admission/retirement and timeout abort | Async producer admission before polling reliable source, independently progressing control, no blocking ACP thread; preserve timeout abort/uncertainty and replace emptiness checks with D==P plus publishers/fences |
| H5 | `src/remote_runtime/inventory.rs:125-178` defers only WorkerEvent; `:181-200,224-249` awaits snapshot; `src/remote_runtime.rs:2408-2475` awaits frame handlers | Per-Session F for all state-affecting frames incl. inventory, Snapshot/CommandAck, bounded ordered control replay, independent reader/writer/lane execution; exact blocked A / healthy B frame test |
| H6 | `flake.nix:1142-1176` calculates default executor/agent CLI from retained input; `components/machine/src/execution_host.rs:132-168,1170-1174` checks saved contract and executable identity | Explicitly report new-default digest change, retain and test saved old bindings/closures. Durable Disabled/Prepared/Enabled generation CAS, exact accepted capable floors first, separate inactive/active receipts; no ordinary reader-only release |
| M1 | `src/worker.rs:605` generates epoch fallback; `components/machine/src/machine_broker.rs:3772-3828` accepts Hello epoch/protocol; `:1814-1822,2343-2347` refuses Direct exit proof / distinguishes leader exit | Broker-minted persisted scope/launch grant and peer identity validation before spool authority; Direct stays legacy and blocks Service cutover until exact recoverable exit proof |
| M2 | `src/worker.rs:1087-1123` copies whole suffix; existing `highwaters.rs:449-474` legacy ACK cannot prove durable D | Compatible rollback floor must include durable consumer and ACK-paced selective replay of large C-D suffix plus ordered control; older Controller refuses that active stream and retains custody, legacy epochs unchanged; no downgrade below floor |

These are conservative activation narrowings, not a reduction in durability
or the existing serving/authentication and writer safeguards. The earlier
5a-before-active-2b sequence is replaced by early compatible inactive 5a,
inactive authority/receipt preparation, and coupled active 5b cutover.
The worker bundle approved for the maintenance boundary must contain all
required later wire capabilities before the pin advance; do not promise a
second unplanned worker-pin advance. Implementation remains unstarted.

**Phase-5a review round 2 and approval checkpoint.** Gemini 4 Neon High,
`call-n93eyn13` (follow-up to `call-eh6twznd`), reviewed `e4692d212` and
approved with zero findings. The planner approved Vasco `chg-c0t73x`, digest
`sha256:6490ad3cca48e3d037b524a372c5b7c251281171696076a433944983c631278d`.
The approved spec checkpoint records that exact digest.

Early 5a activates only compatibility binaries, readers/writers capable of
preserving the future format, and the retained worker bundle / writer-host
release. Production stays Disabled: no new spool rows, no custody ACK,
no changed reliable sequence, no active per-session authority admission.
The original A/B transport blocker is not fixed in legacy production by
that activation alone. It is unblocked for **implementation** of inactive
2b/2/3 and resolved at the coupled active 5b cutover only if the real
per-session transport proof shows B's frames, durable ACKs and heartbeats
continue while A is indefinitely blocked. Until that test passes, active
2b remains prohibited; an independently active 2b on legacy transport
would reproduce the diagnosed failure and is not approved. Record inactive
and active receipts separately. The planner will run the requested high-risk
implementation review before any Machine activation, with the exact commit/base.

**Phase-5a implementation checkpoint (not a release/floor).** The inactive
substrate includes scoped custody wire vocabulary with distinct P/C/D and
F/B/S coordinates, a private bounded per-epoch SQLite payload spool with
separate custody/consumption and confirmation-based digest reclamation,
async producer/settlement capacity reservations, broker credit accounting,
and ordered Controller lanes. Legacy protocol max stays 12; unexpected
custody frames are refused rather than consumed. The actual A/B frame-handler
fixture drives two production UndeliveredPrompt salvage handlers, withholding
A's exact Store ACK while B's simulated durable ACK completes. A's subsequent
Snapshot and CommandAck remain ordered behind A; B's Frame::Ack and heartbeat
handling progress. This is a transport prerequisite proof using StoreAckSink
fixture responses, not proof that all reliable event kinds already commit D.
No production path opens a new-format spool or advertises custody. The
remaining release work must wire the authenticated broker launch/epoch grants,
producer async source boundaries, durable ordered-control journal and actual
bounded connection reader/writer, including both backend receipt and
restart tests. **Do not advance the single retained-worker pin on this
checkpoint:** the complete worker-side compatibility code and all required
wire capabilities must be in the pinned source first. The existing writer-host
and Controller release remain unchanged until the required implementation
review, full release gate and explicit maintenance acceptance.

**Inactive substrate implementation review (call-rhff0cky, base ee67fdf47,
head 85ae27f12).** The planner reported 2 high and 2 medium findings and
confirmed Disabled production semantics, contiguous durable P/C/D spool,
async producer reservation and inactive wire compatibility. All supplied
findings are valid; the fixes retain the reviewed activation boundary.

| Finding | Resolution |
| --- | --- |
| H1 | `custody_ingress` tracks JoinSet task IDs and exact lane, rejects new frames while Awaiting/Fenced/Aborting, aborts and drains exact running task before releasing budget; cancelled/raced success does not advance F/D. Multiple admitted epoch/launch scopes share one ordered Session lane. |
| H2 | `runtime_custody/credit` retains each outstanding position and exact encoded byte charge, accepts monotonic partial replenishment up to sent cursor and deducts outstanding items/bytes without resetting next. |
| M1 | `runtime_custody/spool` cleans validated uncommitted staging and rollback journal only under owner lock with final path absent and explicit create; failed creation retries, final path or ambiguous ownership remains untouched. |
| M2 | Deterministic tests cover hot and torn-prewrite journal reopen, digest corruption, physical page exhaustion and settlement, exact live worker/broker/Controller refusal, lane error/panic/cancel/re-admission and partial grant. |

Integration with `80e30835a` retained the upstream extracted runtime codec;
only the custody validation was ported to it. Upstream now has per-Session
agent numbers: the new, still inactive custody scope includes exact
`agent_no` and validates it on worker events/snapshots/retirement frames;
all authorized agent/epoch scopes share Session F, never parallel writers.
No upstream legacy behavior was changed. The substrate review is not a
release acceptance; no confirmation round is requested. The pre-Machine
review is reserved for the complete integration.

**Pre-pin producer capability audit (blocked active route, proposed amendment).**
The review fixes were integrated and verified at `3242c2ff09a3e307f9325964d9b1dfa979bc1e91`
and pushed to the task branch. The remaining integration added an inactive,
private Session F journal using the reviewed bounded storage mechanics; its
cursor is separate from per-worker P/C/D and shares order across agent/epoch
scopes, including command receipts. It does not yet make the required
atomic original-source-to-F and custody receipt binding, and emits no ACK.

The provider-side source boundary is a concrete missing capability, not a
Controller demultiplexer implementation detail:

- `src/acp.rs:3182-3187,3229-3253` connects both normal v1 and v2 Provider
  paths directly to one pair of subprocess byte streams. The current-thread
  executor is at `src/acp.rs:2981-2993`.
- `src/acp_v1_connection.rs:31-39,65-81` registers reliable updates and
  permission requests with the same SDK dispatcher. The v2 equivalents are
  `src/acp_v2.rs:103-140`. Both synchronously project the notification before
  returning. The pinned SDK is `agent-client-protocol 5.6.1`
  (`Cargo.lock:46-50`); its `src/concepts/ordering.rs:9-21,43-46,135-136`
  and `src/jsonrpc.rs:1417-1431` explicitly guarantee that the connection
  dispatch loop waits for each callback before dispatching the next message.
- Awaiting a full reliable budget inside that callback therefore blocks
  subsequent permission requests, irrespective of the separate worker
  ACK pump or settlement RAM reservation. The byte-stream diagnostic
  `custody_acp_ordered_callback_blocks_permission_under_reliable_pressure`
  enters the notification callback, holds its reliable permit, sends a
  later permission request on the same real ACP connection and observes
  that the request dispatches only once the permit is released.
- Returning from the callback after spawning an unbounded waiter transfers
  the unboundedness rather than solving it. A bounded intermediary eventually
  fills and reproduces the dispatch barrier. A finite durable spool likewise
  eventually fills under sustained missing C/D. Pausing the entire Provider
  byte stream cannot make a control message behind arbitrary reliable
  output independently available. Dropping reliable output, aborting the
  turn for capacity, or sending premature custody/consumption ACKs would
  violate the approved invariants or existing retirement safeguards.

The approved H4 clause already keeps unsupported Providers legacy; the
actual shared ACP ingress has no negotiated source-side reliable credit or
separate independently progressing settlement path. There is no verified
eligible ACP producer for the active cutover. Inactive scaffolding alone
cannot unblock the original active 2b transport blocker, and advancing
the only accepted worker pin now would not install the missing capability.

**Historical proposed amendment (not accepted):** insert an explicit Provider/ACP
source-capability prerequisite before the single retained-worker maintenance
boundary. Negotiate credit *at the Provider producer*, with credit reserved
before reliable output, bounded in-flight publication and independently
progressing control/settlement (including permission, cancel and terminal
effect evidence); require signed adapter/SDK compatibility and prove this
through the real subprocess transport under sustained full capacity for
each eligible Provider. Retain the legacy path and block Service-wide
activation for every unsupported or not-yet-verified peer. Alternatively
accept only inactive compatibility as a deferred checkpoint, without
claiming 2b unblocked or advancing the worker pin. Either requires a
sequencing/scope decision: the former changes the Provider transport
contract, and the latter leaves the original active blocker outstanding.
No new Provider pin, worker pin, Controller activation, Machine maintenance,
or custody writes have been attempted on this checkpoint.

**Owner pause decision (2026-12-11).** Option 2 accepted: defer the
coupled active mutation-authority cutover. Do not pursue the Provider/ACP
source-credit prerequisite or further phase-5 implementation. Retain the
reviewed inactive substrate on the task branch only. The current default
branch (`80e30835a`) contains none of the phase-5a custody wire, spool or
ordered-ingress modules; Runtime protocol remains 12. No new format or
custody ACK is active, no Controller/Machine activation or retained worker
pin advance is authorized by this task, and no new rollback floor is
established. Phases 1 and 2a remain the accepted production checkpoints.
Fix observed defects with narrowly scoped point fixes rather than treating
unrealized design risks as work to implement.

Resume the larger authority work only on renewed owner direction supported
by either of these observed production triggers:

1. An incident demonstrates cross-Session stalls attributable to one
   Session's Store or event backlog (with affected Sessions, timestamps,
   queued/committed work and causal evidence, rather than a synthetic
   reproduction alone).
2. The cost of maintaining point fences becomes unsustainable, evidenced
   by repeated production regressions or measured operational/maintenance
   cost that cannot reasonably be handled with localized fixes.

The diagnostic
`custody_acp_ordered_callback_blocks_permission_under_reliable_pressure`
remains evidence of the paused proposal's implementation constraint, not
a production failure. A future resume must revisit the exact peer and
backpressure contract rather than enabling the stored scaffolding.

**Pause-time production observation (Hawk, 2026-12-11 00:57 UTC).**
Read-only metrics: 1,144 cold / 79 resident, seven hydrations since process
start (machine_inventory=1, runtime_command=3, websocket_command=3), zero
hydration errors; persistence healthy, no pending, dropped, failed or
retained writes. Controller RSS about 325 MiB (process high-water about
459 MiB); health OK. The live journal since 2026-12-10 15:19 UTC contains
four peer-watch prompt-evidence barrier timeouts, including three for the
same target at 22:07:27–42; a completion notice for that target was queued
at 22:35:17. The existing fallback is a five-second global Store barrier
(`peer_notices.rs:411-423`), so the smallest follow-up on recurrence is
a target-scoped durable evidence fence, retaining retry on uncertainty.
The journal also contains transient SQLite acquire waits over two seconds
(maximum 6.46 s); their causal relationship to any Session backlog has not
been established. Neither observation establishes a cross-Session stall
caused by one Session, nor an unsustainable point-fence maintenance cost.
No new phase-5 work is justified by this snapshot.

Open design decisions for the next review (not omissions of findings):
choose the exact representation of the durable revision/receipt and
identity registry after inventory of SQLite and PostgreSQL transactions;
specify retention for receipt, D/O/B and timer tombstones against the
oldest supported replay peer; negotiate precise snapshot field coverage,
spool credits and compatibility wire floor with the Machine/worker
contract owners. Resolve the dependency manifest and concrete scoped
writer/transaction types before phase 2; the phase ordering and acceptance
contracts are not optional. These must be resolved before enabling the
respective phase. The full managed review results (rounds 1 and 2) were
inaccessible from this delegated session (parent-scoped calls); this
revision follows the planner-supplied findings and independently inspected
code. No finding is disputed; no design/implementation review was started
here.

The remaining round-three ordering findings and earlier H1–H4 race classes
are structurally prevented only once shared admission predicates, Store
writers, timer effects, Clear/widget order and runtime causal projection
actually pass through this authority. Adding a mailbox alongside existing
writers is explicitly not sufficient. This is a design, not an assertion
that the hotfix implemented an actor.
