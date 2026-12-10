# In-flight delegated work follows an explicit session handoff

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
3. `req-6d2x7b` already requires a session with a running managed call to
   refuse Trash, but `trash_refusal` (`src/core/session_trash.rs`) checks only
   turns, native background tasks and background commands, so Replace can
   Trash a P that still owns running calls.
4. `docs/durable-session-notices.md` lists a `cleared` peer-watch outcome that
   the code does not have.

## Fix & Regression Guard

### Work handoff record

- A **work handoff** moves the ownership of P's in-flight work to a live
  session S. It is one durable row `(from_session, to_session, operation,
  created_at)`, created by an explicit action and idempotent by `operation`.
  The **work owner** of an item created by P is the end of the handoff chain
  starting at P. Chains are acyclic (a handoff to a session already in the
  chain is refused) and only end at live, non-Trashed sessions.
- History is not rewritten: ledger rows, notices and watches keep P as
  creator. Delivery and authorization resolve the current work owner at the
  time of use.
- "In-flight work" is: non-terminal managed calls whose parent is P,
  undelivered or unclaimed call notices for P, live peer watches whose sender
  is P, and pending budget/approval continuations for those calls.

### What follows a handoff

- **Notices:** call notices and peer-watch notices are delivered to the work
  owner. Exactly-once is preserved: the existing dedupe key
  (`call-notice:<call_id>`, peer-watch identity) is unchanged; a notice still
  queued in P's queue is withdrawn only on positive withdrawal and
  re-dispatched to S; a notice already sent, or one with uncertain post-send
  state, stays fenced at P and is listed in S's handoff summary instead of
  being resent. The notice text names the original creator session.
- **Reads and control:** `calls.inspect`, `calls.result`, `calls.cancel` and
  their product HTTP routes accept a call created by any session in the chain
  that ends at the caller. P loses these rights after handing off.
- **Executors:** S may submit to, answer or stop an executor whose watch was
  handed to it. Submitting with `notify:true` to such an executor reuses the
  existing watch instead of creating a second one.
- **Machine scope:** a handoff is admitted only if S may control every
  handed-off executor (same execution Machine or colocated). Otherwise the
  handoff is refused with `handoff_machine_scope` listing the items; nothing
  moves.

### Defaults per owner action

- **Replace / Continue in new agent:** hands P's in-flight work to F in the
  same transaction that records the Replace edge, before P is retired. P is
  then idle with respect to managed work and may be Trashed. If the handoff
  is refused (machine scope), Replace does not start: the dialog lists the
  items and offers *Wait*, *Cancel these items* or *Keep them in the old
  session* (P kept as History; its agent is not woken by their completion —
  notices are delivered with `delivery: "held"` and shown in P's transcript
  without starting a turn).
- **Fork / Duplicate:** work stays with P. The dialog and F's header show
  "P still has N running items" with an explicit *Take over* action that
  performs a handoff P → F (same admission rules). F's handoff summary lists
  the items it took over.
- **Trash:** implement `req-6d2x7b` for managed work — a session with
  non-terminal managed calls or live peer watches it sent refuses Trash
  unless they were handed off.

### Handoff summary

When a handoff commits, S receives one non-turn-starting context note listing
each item (kind, id, title, executor session, state, and any already-sent or
fenced notice) and how to read it (`calls.result`, `sessions.history`).

### Docs

Remove the `cleared` outcome from `docs/durable-session-notices.md` and
document handoff resolution there.

### Regression guard

Tests named in the Delta below; plus an end-to-end manual check on Hawk:
delegate from a Codex planner, Replace with a Claude agent, let the executor
finish, and confirm the notice and `calls.result` reach the new session and
the old agent never starts a turn.

## Delta

### ADDED req-hf3k7a: In-flight work follows an explicit handoff

Managed calls, their notices, peer watches a session sent, and their pending
continuations belong to the creating session until an explicit, durable,
idempotent work handoff moves them to a live session. Delivery and
authorization resolve the end of the acyclic handoff chain at time of use;
ledger history is not rewritten. Exactly-once notice delivery is preserved
across a handoff: only positively withdrawn queued notices are re-dispatched,
and sent or uncertain notices stay fenced at the creator.

- Verified-by: test:components/server-runtime/src/server/managed_calls/handoff.rs::handed_off_notice_is_delivered_once_to_the_successor
- Verified-by: test:components/server-runtime/src/server/managed_calls/handoff.rs::uncertain_notice_stays_fenced_at_the_creator
- Verified-by: test:components/server-runtime/src/server/managed_calls/handoff.rs::handoff_chain_refuses_cycles_and_trashed_targets

### ADDED req-hf3k7b: The work owner can read, cancel and answer handed-off work

`calls.inspect`, `calls.result`, `calls.cancel` and their product routes
accept calls created anywhere in the handoff chain ending at the caller; the
previous owner loses them. The owner may control handed-off executors, and a
`notify:true` submission to one reuses its existing watch. A handoff whose
target may not control every executor is refused with
`handoff_machine_scope` and moves nothing.

- Verified-by: test:components/server-runtime/src/server/managed_calls/handoff.rs::successor_reads_and_cancels_handed_off_calls
- Verified-by: test:components/server-runtime/src/server/peer_notices.rs::handed_off_watch_is_reused_not_duplicated
- Verified-by: test:components/server-runtime/src/server/managed_calls/handoff.rs::cross_machine_handoff_is_refused_atomically

### ADDED req-hf3k7c: Replace hands off by default; Fork and Duplicate offer take-over

Replace and Continue in new agent hand off the source's in-flight work to the
new session in the same transaction as the Replace edge, before retiring the
source; if the handoff is refused the switch does not start and the owner
chooses wait, cancel, or keep in the old session (whose agent is then never
woken by those completions). Fork and Duplicate leave work with the source,
show its count on the new session and offer an explicit take-over.

- Verified-by: test:components/server-runtime/src/server/session_context.rs::replace_hands_off_inflight_work_before_retiring_the_source
- Verified-by: test:components/server-runtime/src/server/session_context.rs::kept_source_is_not_woken_by_held_notices
- Verified-by: test:components/server-runtime/src/server/session_context/fork.rs::fork_keeps_work_with_source_until_take_over


### ADDED req-hf3k7d: Session switches surface in-flight work

Replace, Continue in new agent, Fork and Duplicate dialogs list the source's
in-flight work before switching; a new session that did not take it over
shows the source's running count with a Take over action, and one that did
receives a non-turn-starting handoff summary.

- Verified-by: test:web/src/sessions/handoff/InflightWorkNotice.test.tsx::lists_source_work_and_offers_take_over
- Verified-by: manual:Hawk — delegate from a Codex planner, Replace with a Claude agent, executor finishes; notice and calls.result reach the new session and the old agent starts no turn

### MODIFIED req-6d2x7b @ sha256:6dd43debc92e: The Trash move is atomic and idle-only

A working session refuses the move because hibernating it would lose work.
This covers a busy or in-flight turn, native background tasks, a pinned
colocated worker, or any running background command, subagent, managed call,
peer watch the session sent, or workflow, unless that managed work was handed
off to another session. One working member refuses the whole batch.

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
- Verified-by: `test:src/core/session_trash.rs::running_managed_call_refuses_trash_until_handed_off`

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:Hawk end-to-end Replace and Fork take-over with a running delegate and a running review call
