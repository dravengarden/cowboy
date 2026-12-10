# In-flight delegated work moves to a new session by explicit transfer

## Symptom & Reproduction

A planner session P has in-flight managed calls (`calls.start` /
`review.start`) or delegated executor sessions (`sessions.delegate`,
`queue.submit` with `notify:true`). The owner then moves the conversation to
a new session F on another Provider. Nothing moves the work to F:

| Owner action | What happens to P | Where results go | Defect |
| --- | --- | --- | --- |
| Replace / "Continue in new agent" | Trashed; kept as History when Trash refuses | P | Notices for a Trashed P are held by the queue (`DrainDecision::Trashed`) and disappear when P is purged; P's running calls are cancelled by `parent_deleted`. When P is kept as History, a completion wakes P's old agent, which plans alongside F (split brain). |
| Fork / Duplicate | Stays live | P | F has no indication that work is still running. |
| Clear / rollover | Same id | P | None (out of scope). |

F also cannot take the work over by hand:

- `calls.inspect`, `calls.result` and `calls.cancel` look up the ledger by the
  caller's own session id (`managed_agent_calls` keyed by
  `(parent_session_id, call_id)`), so F gets `not_found`.
- An executor that stops with `STATUS: needs_context|blocked` reports through
  the peer watch whose sender is P; nobody answers when P is Trashed.
- If F runs on another Machine, controlling the executor is refused with
  `machine_scope_denied`.
- If F sends its own `notify:true` message to the executor, a second peer
  watch is created and both P and F are notified.

Reproduction: delegate a task from P, Replace P with an agent on another
Provider before the executor finishes, then let the executor finish. The
notice never reaches F; `calls.result` from F returns `not_found`.

## Root Cause

1. Ownership of in-flight work is the immutable creating session id: managed
   call ledger rows, call notices and `peer_watches` (keyed by
   `(sender, target, prompt, generation)`) all name P, and no code resolves a
   successor. The lineage store records Replace edges
   (`LineageEdge.kind = "replace"`, `Continuations`), but nothing consults
   them for delivery or authorization.
2. Replace, Fork and Duplicate never check for in-flight work before
   switching.
3. Trash already refuses a session whose own rows hold running managed calls
   (`components/store/src/store/session_trash.rs`), so Replace keeps P as
   History; but peer watches P sent are not part of that predicate, and a
   kept P is woken by later completions. Managed-call and notice rows cascade
   on P's deletion and the runner cancels calls whose parent disappeared, so
   purging P destroys work that should belong to F.
4. `docs/durable-session-notices.md` lists a `cleared` peer-watch outcome that
   the code does not have.

## Fix & Regression Guard

### Model: transfer exact items by re-parenting

A **work transfer** atomically moves an exact, enumerated set of in-flight
items from session P to a live session S by changing their current owner
columns. It is not a session-wide pointer: work P creates later stays with P,
and a later transfer from S moves whatever S currently owns, including
inherited items.

- **Transferable items:** non-terminal managed calls whose current parent is
  P (including queued calls that have a reserved child but no executor yet);
  their call notices that are positively unsent; live peer watches whose
  sender is P (one per exact prompt); and peer-watch notices already produced
  but still positively withdrawable from P's queue.
- **Ownership columns:** the managed-call ledger, call notices and
  `peer_watches` keep their current owner in the existing parent/sender
  column, which the transfer rewrites under compare-and-swap on the expected
  owner. Each row also stores an immutable `created_by_session_id` (no
  cascading foreign key) for history and human visibility. Because current
  ownership is the existing key, all parent-keyed paths follow automatically:
  reads, `calls.observe`/`calls.wait`, listing, continuation, cancellation,
  turn-budget concurrency, notice claims and Trash admission.
- **Deletion:** a call, notice or watch row no longer cascades from its
  creator; it cascades from its current owner only. Permanently deleting P
  after a transfer never cancels or retires S's work.
- **Atomicity:** one store transaction locks P, S and every item row (the
  same endpoint locks Trash and watch admission take), re-checks every
  precondition, rewrites owners and writes one `work_transfers` receipt
  `(operation, from, to, items[], created_at)` idempotent by operation. Any
  refusal changes nothing.

### Notices across a transfer

- Call-notice claims stay keyed by `(parent_session_id, completion_id)`;
  re-parenting the row moves the claim scope with it. A notice is
  transferable only in states that prove it unsent (`enqueued` not yet
  claimed, or withdrawn under the hub claim fence with the queue row
  positively removed in the same step). A notice that is claiming,
  dispatched, accepted or uncertain blocks transfer of its call until it
  settles; the dialog shows it as "delivering" and the owner may wait or
  leave that one call with P.
- Peer notices: a watch row is deleted after queue acknowledgement, so a
  produced peer notice may sit in P's queue without a watch. Such a queued
  notice transfers only if positively withdrawn from P's queue; it is then
  re-submitted to S with the same delivery identity and batch membership.
  Inline or worker-side delivery whose outcome is uncertain is not
  transferable and is listed in S's summary instead.
- Notice text always names the creator session and the transfer, so S can
  tell inherited results from its own.

### Executors and authorization

- After transfer, S is the sender of each transferred watch and holds its
  creator-grant authority for that executor (budget turn grants); spent
  budget is preserved per item and turn numbers are never compared across
  sessions.
- A new `notify:true` prompt from S to an inherited executor creates its own
  watch for that prompt, as today; existing watches are never reused for a
  different prompt.
- Agent API callers may act only on calls and watches whose current owner is
  their own session, including on product call routes that name a parent in
  the URL; human product callers keep historical read access through
  `created_by_session_id`.

### Machine scope

A transfer is admitted only if S's validated execution binding may control
every item: for a launched executor, S's execution Machine equals the
executor's, or S's Machine is in the Controller-colocated set; for a queued
call, the same rule applies to the call's durable placement. The check runs
as a preflight before the target session is created and again inside the
transfer transaction. A refused transfer reports `transfer_machine_scope`
with the items.

### Not transferred

Pending restricted-preset approvals live in process memory and may have no
admitted call. They are not transferred: Replace and Continue in new agent
refuse to start while P has pending approvals and list them for the owner to
resolve first. Previously granted session-wide permissions never move.

### Owner actions

- **Replace / Continue in new agent:** the switch admission becomes one
  durable, recoverable record that commits the transfer, the Replace edge,
  the bootstrap intent and the handoff summary together. From the moment the
  switch is staged, P's queue holds managed-call and peer notices (they are
  not drained into a P turn); at commit they move with the transfer. Recovery
  after a crash completes the switch from that record; replay returns the
  same receipt. Cancel Switch reverses it atomically: items still owned by S
  and their positively unsent notices move back to P; anything S already
  received stays with S and is reported. If a transfer is refused (machine
  scope, delivering notice the owner chose not to wait for, pending
  approval), the switch does not start and the dialog offers Wait or Cancel
  those items; there is no "keep with the old session" mode, so the old agent
  is never woken after a switch.
- **Fork / Duplicate:** work stays with P. The dialog and F's header show
  "P still has N running items" with a Take over action that performs the
  same transfer P → F.
- **Trash:** the existing store predicate already refuses running managed
  calls by current parent; extend it to live peer watches the session sends,
  under the same locks as transfer and watch admission.

### Handoff summary

When a transfer commits, S receives one non-turn-starting context note listing
each item (kind, id, title, executor session, state) and anything left behind
(delivering or uncertain notices), with how to read each one.

### Docs

Remove the `cleared` outcome from `docs/durable-session-notices.md` and
document transfer there.

### Regression guard

Tests named in the Delta; plus a manual Hawk check: delegate from a Codex
planner and start a review call, Replace with a Claude agent, let both
finish, and confirm notices and `calls.result` reach the new session and the
old agent starts no turn; then Fork another planner and Take over.

## Delta

### ADDED req-hf3k7a: In-flight work moves only by an exact, atomic transfer

Managed calls, their unsent notices, peer watches and queued peer notices
belong to their current owner session. A work transfer moves an enumerated
set of items from one live session to another by compare-and-swap of the
owner in one transaction under the same locks as Trash and watch admission,
recorded by an idempotent receipt; work created later is unaffected. Each
row keeps an immutable creator for history, and deleting the creator never
cancels or removes transferred work.

- Verified-by: test:components/store/src/store/managed_calls/transfer.rs::transfer_moves_exact_items_and_leaves_later_work
- Verified-by: test:components/store/src/store/managed_calls/transfer.rs::deleting_the_creator_keeps_transferred_work
- Verified-by: test:components/store/src/store/managed_calls/transfer.rs::transfer_and_trash_serialize

### ADDED req-hf3k7b: Notices are transferred only when provably unsent

A notice moves with its item only when it is positively unsent or positively
withdrawn from the old owner's queue; it then keeps its delivery identity and
batch membership. A claiming, dispatched, accepted or uncertain notice blocks
transfer of its call until it settles, and uncertain peer delivery stays with
the old owner and is reported. No notice is delivered twice or lost.

- Verified-by: test:components/server-runtime/src/server/managed_calls/notice_delivery/tests.rs::transferred_unsent_notice_is_delivered_once_to_the_new_owner
- Verified-by: test:components/server-runtime/src/server/managed_calls/notice_delivery/tests.rs::dispatched_notice_blocks_transfer_of_its_call
- Verified-by: test:components/server-runtime/src/server/peer_notices.rs::queued_peer_notice_moves_only_after_positive_withdrawal

### ADDED req-hf3k7c: Only the current owner acts on transferred work

Agent API callers may read, wait on, observe, cancel or continue only calls
and watches whose current owner is their own session, on every route; the
new owner holds creator-grant authority for transferred watches, and a new
prompt to an inherited executor gets its own watch. A transfer is admitted
only if the new owner's validated execution binding may control every item,
including queued calls, checked before target creation and again at commit.

- Verified-by: test:components/server-runtime/src/server/managed_calls/coordinator.rs::previous_owner_cannot_act_on_transferred_calls
- Verified-by: test:components/server-runtime/src/server/peer_notices.rs::new_prompt_to_inherited_executor_gets_its_own_watch
- Verified-by: test:components/server-runtime/src/server/managed_calls/coordinator.rs::cross_machine_transfer_is_refused_before_target_creation

### ADDED req-hf3k7d: Replace transfers by default; Fork and Duplicate offer take-over

Replace and Continue in new agent commit the transfer, Replace edge,
bootstrap intent and summary in one recoverable switch record, hold the old
owner's notices from staging to commit, and reverse the transfer atomically
on Cancel Switch. A refused transfer or a pending approval stops the switch
before it starts; the old agent is never woken by work after a switch. Fork
and Duplicate leave work with the source and offer an explicit take-over.

- Verified-by: test:components/server-runtime/src/server/session_context.rs::replace_commits_transfer_with_the_switch_and_recovers
- Verified-by: test:components/server-runtime/src/server/session_context/cancel.rs::cancel_switch_returns_transferred_work
- Verified-by: test:components/server-runtime/src/server/session_context.rs::staged_switch_holds_source_notices
- Verified-by: test:components/server-runtime/src/server/session_context/fork.rs::fork_keeps_work_with_source_until_take_over

### ADDED req-hf3k7e: Session switches surface in-flight work

Replace, Continue in new agent, Fork and Duplicate dialogs list the source's
in-flight work, delivering notices and pending approvals before switching; a
new session that did not take over shows the source's running count with a
Take over action, and one that did receives a non-turn-starting summary.

- Verified-by: test:web/src/sessions/handoff/InflightWorkNotice.test.tsx::lists_source_work_and_offers_take_over
- Verified-by: manual:Hawk — delegate and review from a Codex planner, Replace with a Claude agent; notices and calls.result reach the new session and the old agent starts no turn

### MODIFIED req-6d2x7b @ sha256:6dd43debc92e: The Trash move is atomic and idle-only

A working session refuses the move because hibernating it would lose work.
This covers a busy or in-flight turn, native background tasks, a pinned
colocated worker, or any running background command, subagent, managed call
or peer watch it currently owns, or workflow. Work transferred to another
session no longer counts. One working member refuses the whole batch.

- The write-behind barrier flushes first. One SQL transaction then rechecks
  every row (PostgreSQL `FOR UPDATE`, SQLite `BEGIN IMMEDIATE`). Any refusal
  returns before commit and changes nothing.
- Trash and task admission serialize: they never both succeed.
- A crashed system session may be trashed; a non-crashed system session or
  an orchestrated child may not.

- Verified-by: `test:src/core/session_trash.rs::a_working_session_refuses_the_whole_move`
- Verified-by: `test:src/core/session_trash.rs::crashed_system_session_can_move_to_trash_while_non_crashed_is_refused`
- Verified-by: `test:components/server-runtime/src/server/session_trash.rs::colocated_pinned_session_refuses_trash_exposes_worker_pinned_and_deletes_permanently`
- Verified-by: `test:components/server-runtime/src/server/session_trash.rs::unpinned_colocated_worker_clears_worker_pinned_and_moves_to_trash`
- Verified-by: `test:components/store/src/store/background_commands/tests.rs::sqlite_task_admission_racing_trash`
- Verified-by: `test:components/store/src/store/storage_contract_tests/trash_cascade.rs::sqlite_trash_cascade_membership_is_atomic`
- Verified-by: `test:components/store/src/store/storage_contract_tests/trash_cascade.rs::live_peer_watch_refuses_trash_until_transferred`

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:Hawk end-to-end Replace and Fork take-over with a running delegate and a running review call
