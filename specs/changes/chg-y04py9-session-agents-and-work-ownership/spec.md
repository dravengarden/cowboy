# Session agents and session-owned work

## Context

A Matrix session today is three things at once:

1. **The conversation**: id, transcript, workspace and worktree, folder, queue,
   Drafts, Trash and deletion unit, the identity other sessions and the owner
   refer to (`sess-…`).
2. **The agent behind it**: Provider, release pins (`provider_version`,
   `provider_generation_digest`, `provider_auth_generation`,
   `provider_behavior`), `provider_account_id`, `config_preferences`,
   `execution_binding`, the native session id (`agent_session_id`) and worker
   state. These are columns of `sessions` and fields of `SessionMeta`
   (`components/store/src/model.rs:249-346`) and are treated as immutable
   (`web/src/protocol.ts:229-242`).
3. **The owner of delegated work**: managed calls, call notices, peer watches,
   delegated sessions, approvals, turn budgets and creator grants, background
   commands, durable subagents, swarms and workflows, each keyed by the
   session id.

Because (2) cannot change in place, changing Provider or account means a new
session (Replace / Continue in new agent, `session_context.rs:949-953`), and
everything in (3) stays behind on the old id. Observed consequences:

- Replace loses or strands delegated work: notices for a Trashed source are
  held by the queue and disappear on purge; a source kept as History is woken
  by completions and plans alongside its replacement.
- The new session cannot read, cancel or answer that work (`calls.*` and the
  ledger are scoped by the creating session; executor reports go to the
  creator's peer watch).
- Retiring a Provider account (for example a default card) needs a new
  session per conversation and a transcript re-read.
- Work-like mechanisms diverge (survey of the code at `0b90d38`):
  - Only five kinds (calls, background commands, subagents, swarms,
    workflows) use the durable notice claim/echo ledger (`NoticeKind`,
    `components/store/src/agent_model.rs:107-161`); peer notices
    (`session-notice:`), approval outcomes (`call-approval-*`), subagent turn
    prompts and superagent deliveries use weaker per-path mechanisms.
  - Ownership keys differ: `parent_session_id` FK CASCADE, a coordinator id,
    `owner_user_id`, or no FK (`peer_watches`, `agent_api_operations`).
  - The Trash idle check covers an ad hoc subset (calls, background commands,
    subagents, workflows); swarms, peer watches and automation runs are not
    checked.
  - Restricted-preset approvals, hub notice claims, cleared-worker fences and
    peer reminder evidence live in process memory; turn budgets and creator
    grants live in key-value settings rows; turn numbers are event sequence
    numbers that cannot be compared across sessions.

Context rollover already proves the core mechanic: the same session id gets
a fresh native context while dormant, under the Supervisor lifecycle lock,
with a cleared-native fence and an in-transcript boundary
(`src/core/context_rollover.rs`, `src/supervisor.rs:1216`). It only refuses to
change Provider or account.

## Options & Trade-offs

| Option | Summary | Verdict |
| --- | --- | --- |
| A. Transfer work between sessions | Keep Replace; move exact in-flight items from the old session to the new one (draft chg-f8vagh) | Correct but treats the symptom: needs cross-session notice re-routing, recoverable switch records and reversal; every future work kind repeats it |
| B. Guard and surface only | Block or warn on switch; let the new session read the old session's results | Cheap; leaves automatic follow-up broken and divergent mechanisms in place |
| C. Session agents + session-owned work | The session keeps its id; the agent behind it becomes a sequence of **session agents** switched in place; every work kind obeys one ownership, Trash and notice contract | Chosen |

Sub-choices within C:

- **Keep `sessions` agent columns as a projection of the active agent**
  (vs removing them): about forty web readers, Hub pin checks and
  `StartSession`/`WorkerSnapshot` keep "current agent" semantics.
- **Cross-Machine or cross-project continuation stays a new session** (Fork
  plus take-over): workspace, worktree and Machine placement are conversation
  properties.
- **One work predicate as a SQL view, not a registry table**: a registry
  duplicates per-kind state and needs dual writes, backfill and re-backfill
  after rollback; a view over the per-kind tables has one definition and no
  synchronisation.
- **One notice contract over per-kind ledgers, not one merged outbox table**:
  the five existing notice tables carry kind-specific exactly-once columns
  (`last_undelivered_key`, `reason`, `dispatch_started_at_ms`,
  `clear_generation`, workflow `pending_sync`, swarm cursors); merging them is
  a high-risk migration with no user-visible gain. Instead the two kinds that
  lack a durable ledger (peer and approval notices) join the existing
  `NoticeKind` contract.
- **Keep event-sequence turn numbers**: with an in-place switch the session
  id never changes, so event-sequence turns stay comparable; no new turn
  counter.

## Decision & Invariants

### Session and session agents

- **Name:** "session agent" (`session_agents`), avoiding the Machine-side
  "session incarnation" storage-lineage term
  (`components/machine/src/machine_broker/incarnations.rs`).
- `session_agents(session_id, agent_no, provider, provider_version,
  provider_generation_digest, provider_auth_generation, provider_behavior,
  provider_account_id, config_preferences, execution_binding,
  agent_session_id, started_seq, ended_seq, state active|retired,
  native_retention retained|released, ended_reason, created_at)`, primary key
  `(session_id, agent_no)`, FK to `sessions` with cascade, exactly one
  `active` row per session (partial unique index). Added to
  `components/store/src/store/copy.rs` in FK order.
- The existing agent columns of `sessions` hold the active agent's values.
  Until the release after agent switching ships, the projection is the source
  of truth and startup reconciles the active row from it (an older release
  may have written only the columns); afterwards a store check rejects a
  projection that differs from the active row.
- `machine_id`, workspace, worktree, cwd, folder, queue, Drafts, transcript
  and conversation settings stay session properties.

### Agent switch (in place)

An **agent switch** changes Provider, account, release or preset on the same
Machine and workspace. It replaces Replace / Continue in new agent for those
cases.

**Machine capability.** A switch is admitted only when the session's Machine
advertises the new `session_agents` protocol capability. The Machine side then:

- keys `session-account-worker-exits`, `account-stops` and
  `session-account-worker-donors` journals by `(session_id, agent_no)` with
  versioned sidecars that older Machine releases ignore safely;
- accepts an explicit `AdvanceSessionAgent {session_id, agent_no, binding}`
  command that verifies the previous agent's worker tree has exited, then
  replaces its `Broker::sessions` entry (execution binding, MCP plan,
  account, provider generation);
- defines execution-binding transitions: the new binding is prepared exactly
  as at creation (colocated, split or unbound), including Antigravity
  direct-native `ColocatedBindingV1`, whose account is part of the binding.

Older Machines cannot switch; the client offers Fork instead.

**Preconditions** (all rechecked at commit): not a system, automation or
Trigger session; not a managed child, orchestrated child (subagent, swarm
member, workflow agent) or native fork in staging; no pending execution
preparation or recovery (`PreparationV1`, `ColocatedPendingV1`,
`RecoveryV1`); no active Provider session transition, Provider reload or
reload rollback; no `clear_pending`, `trash_pending`, `cancel_handoff_pending`
or in-flight prompts; no uncertain effect; no notice attempt in `claiming`,
`accepted` without consumption, or recoverable `unknown`, and no deferred
`UndeliveredPrompt` receipt; no active Provider-bound work (background
commands, durable subagents, swarms, workflows), which the dialog lists for
the owner to wait for or stop. Managed calls, peer watches and delegated
sessions do not block.

**Sequence.**

1. Take an async per-session `switch_pending` reservation (like
   `clear_pending`); the Hub refuses prompt dispatch, notice dispatch, Clear,
   Trash and rollover while it is held.
2. Hibernate an idle worker as rollover does; refuse if a turn is running.
3. Flush the write-behind store barrier so no buffered write of agent `n`
   (`SetAgentSessionId`, config options or preferences, usage) lands after the
   switch.
4. Prepare the new execution binding and resolve the preset (async Machine
   calls allowed here).
5. Inside the target account's admission transaction (the same code path as
   session creation, `provider_accounts/registration.rs`), recheck plugin
   lifecycle fences for `(machine, provider)`, `machine_control.is_current`,
   `runtime_allowed`, dormancy and every precondition; insert agent `n+1`,
   retire agent `n` with `ended_seq`, update the projection, append an
   `agent_switched` transcript marker `{from, to}` and advance runtime
   epochs. The Supervisor lifecycle lock is not held across awaits; the
   reservation provides exclusion.
6. Clear agent-scoped in-memory state: Hub `config_options`,
   `config_previews`, `config_in_flight`, `provider_reload_rollbacks`,
   `provider_update`, automatic-update failure marks, `usage_evidence`,
   `compaction_usage` and usage; RemoteRuntime `declarations`; broadcast
   `SessionUpdated` with empty `ConfigOptions`.
7. Send `AdvanceSessionAgent` before the next `StartSession`.

**Agent-scoped settings.** On switch: re-evaluate experiment assignments for
the new agent (assignments record `agent_no`); validate
`session_mcp_bindings:` / `session_mcp_default:` against the target Provider
and refuse if it cannot honour them; clear `session_config_revert:` and
Provider-incompatible `session_capabilities:`.

**Worker binding.** `StartSession` and `WorkerSnapshot` carry `agent_no`;
`matches_runtime_snapshot_binding` enforces Provider and account equality for
every session, named or default; frames from a non-active agent are rejected.

**Context boundary.** `agent_switched` is recognised everywhere a context
boundary is (`HistoryBoundary::from_event`, `renewal_pending`,
`current_context_has_user_message`, the session context marker index). The
first prompt to agent `n+1` carries the rollover Turn-0 digest plus a summary
of the session's active work.

**Native conversations.** A switch does not put agent `n`'s native id into
`session_cleared_native:`; fencing relies on `agent_no` and worker epochs.
By default the retired agent's native conversation is retained while the
session lives (`native_retention = retained`), so switching back to an agent
with the same Provider, account and Machine may resume it; the owner may
release it. Native tracking (`session_native_conversations`, subagent
observations, `session_fork:` settings) records `agent_no`; purge,
`check_references_*`, child-UUID guards, fork-scope resolution,
`enqueue_released_on_clear`, auth-generation retention
(`session_auth_generations`, `deleted_session_generations`) and the hard-purge
plugin-uninstall guard iterate over all of a session's agents, each with its
own Provider and account.

**Usage and telemetry.** Usage, cache and telemetry rows record `agent_no`;
resume attribution compares within one agent.

### Session-owned work

- **Owner vs creator.** Each work row distinguishes its immutable creator
  (which matches any Machine-side binding such as `ManagedChildV1`) from its
  current owner. For managed calls, `parent_session_id` stays the creator
  (document and checksum unchanged) and a new `owner_session_id` column
  (defaults to the creator) is the owner. Reads, cancellation, budgets,
  notices and Trash use the owner; `parent_deleted` deletes only children
  whose owner is the deleted session.
- **One work predicate.** A store view `session_work` (`UNION ALL` over the
  per-kind tables) yields `(kind, item_id, owner_session_id, blocks_trash,
  blocks_purge)`, reproducing today's per-kind rules exactly (for example
  background commands and subagents block Trash only while
  starting/running/stopping but block purge and pin restore until cleanup is
  confirmed; workflows block Trash until cleanup is confirmed) and adding the
  missing kinds: swarms (coordinator), peer watches (sender/owner), pending
  approvals, scheduled wakeups. Trash, hard purge and restore pins all read
  this view.
- **Not work items:** delegated sessions (their active turns are covered by
  the peer watch; sidebar cascade handles descendants), automation runs
  (owned by the user, `session_id` SET NULL), superagent deliveries and
  session task observations (projections).
- **Admission locks.** Peer-watch and approval admission lock the owner
  session row (PostgreSQL `FOR UPDATE`, SQLite `BEGIN IMMEDIATE`) so they
  serialise with Trash.
- **Durable approvals.** `managed_call_approvals(approval_id,
  owner_session_id, request_document, requested_preset, scope, state
  pending|approved|declined|expired, expires_at)`; restart keeps pending
  approvals; a decision continues exactly the stored request; session-wide
  grants never move. Added to `copy.rs` and restore pins.
- **Turns.** Event-sequence turn numbers stay. Creator grants are keyed by
  `(child_session_id, grantor_session_id)` with the grantor's last granted
  turn, so more than one grantor can hold grants on one child.

### Notices

- One contract (`NoticeKind`, claim, dispatch gate, echo projection,
  recovery) keeps its per-kind ledgers and columns. Two kinds join it:
  - **Peer notices:** `peer_watches` gains an opaque `watch_id` and an
    `owner_session_id`; terminal notices and each reminder get distinct
    notice ids under a `peer_watch_notices` ledger with the standard states;
    a wave groups notices by `batch_id`, and echo projection settles every
    member of the batch from one echo.
  - **Approval notices:** `approval_notices` ledger for
    `call-approval-declined:` / `call-approval-failed:`.
- The recipient is the item's owner, except swarm member notices, which keep
  targeting the member session.
- Agent switches move no notices: the precondition requires every attempt to
  be settled first.

### Fork take-over

- Fork and Duplicate create a new session and leave work with the source;
  the new session shows the source's active work with **Take over**.
- Transferable kinds: managed calls, peer watches and pending approvals
  attached to a transferred call. Provider-bound kinds (background commands,
  subagents, swarms, workflows) stay with the source and are shown read-only.
- Take over is one transaction: compare-and-swap `owner_session_id` of the
  enumerated rows from source to target, move only notice rows that are
  positively unsent, write an idempotent `work_transfers(operation, from, to,
  items, created_at)` receipt, then rebind live peer-watch tasks in the
  in-memory registry and waves under their lock (the task reads the owner
  from the registry, not a captured value). Items with an unsettled notice
  stay with the source. The target's execution Machine must equal each
  item's placement Machine or be Controller-colocated, checked before and at
  commit.
- Creator-grant authority for transferred watches moves to the target as a
  new grantor key.

### Access

- Agent API callers act only on items their own session owns, on every route
  (reads, wait/observe, cancel, continuation, task controls, receipts).
  Owner (human) product views may read by creator for history.
- Read and stop routes for an item never depend on the session's current
  Provider; only creating new work does.
- `sessions.info` and `sessions.list` report the active agent and
  `agent_no`; `same_model` / `exclude_caller_model` use the active agent.

### Invariants

1. A session has exactly one active agent; after the strict-check release its
   projection equals that row.
2. A worker frame is accepted only for the active `agent_no`, with matching
   Provider and account.
3. Every active work item has exactly one owner, and `session_work` decides
   Trash, purge and restore for all kinds.
4. Each notice is delivered at most once; uncertain delivery is fenced, never
   resent; no attempt is open across an agent switch.
5. Native conversations and auth generations are retained or purged under the
   Provider and account of the agent that created them.
6. Only Fork take-over moves ownership, by CAS on enumerated managed calls and
   peer watches.

## Migration / Compatibility

Each release is rollback-safe to the previous one; behaviour is enabled only
after the read side that understands it has shipped and soaked.

1. **R1 read side:** `session_agents` with agent 1 per session (projection is
   source of truth, startup reconciliation), `agent_no` columns on native
   tracking, usage and telemetry, agent-aware native purge, references and
   auth-generation retention, `agent_switched` boundary recognition, worker
   binding equality for all sessions, Machine `session_agents` capability and
   `(session_id, agent_no)` journals (inactive until used). No switching.
2. **R2 work and notices (dual):** `owner_session_id` on managed calls and
   peer watches (= creator), `watch_id`, the `session_work` view with the old
   Trash predicates still AND'd in, durable approvals written beside the
   in-memory map, peer and approval notice ledgers written beside the old
   queue paths (old paths still deliver).
3. **R3 work and notices (switch):** Trash, purge and restore read
   `session_work` only; approvals and peer/approval notices deliver from
   their ledgers; creator grants keyed by grantor.
4. **R4 agent switch:** server transaction, `POST /api/sessions/{id}/agent`
   `{provider, provider_account_id, preset, config, operation}` (idempotent
   by operation), Machine `AdvanceSessionAgent`, web UI ("Switch agent" in run
   configuration and the session header, agent segments in the transcript).
   Same-Machine Replace / Continue in new agent route to the switch.
5. **R5 strict and take-over:** projection strict check, Fork take-over,
   removal of the old in-memory approval path and old peer queue delivery.

Rolling back R4 after switches leaves R3 able to read: projection equals the
active agent, purge and boundaries already understand agents. Rolling back
R3 to R2 keeps both delivery paths and AND'd Trash predicates. Existing
`replace` lineage edges, `continued_from` and History sessions remain
readable and restorable. Older web builds see the projection and receive the
empty `ConfigOptions` broadcast.

The approved chg-f8vagh (transfer between Replace sessions) is superseded and
removed with the owner's approval.

## Delta

### ADDED req-sa4k01: A session keeps one active agent and switches agents in place

A session's Provider, account, release and preset belong to a sequence of
session agents with exactly one active agent whose values the session row
projects. An agent switch on the same Machine and workspace keeps the session
id, transcript, queue, settings and owned work. It is admitted only on a
Machine with the session-agents capability and only when the documented
preconditions hold (no live turn, settled notice attempts, no Provider-bound
active work, no pending preparation, reload, Clear or Trash); it holds a
switch reservation, hibernates an idle worker, flushes buffered writes, runs
creation-time account admission and binding preparation, commits the new
agent, retirement, projection, transcript marker and epoch advance together,
and clears agent-scoped in-memory state.

- Verified-by: test:components/server-runtime/src/server/session_agents.rs::switch_keeps_session_identity_queue_and_work
- Verified-by: test:components/server-runtime/src/server/session_agents.rs::switch_refuses_unsettled_notices_and_provider_bound_work
- Verified-by: test:components/server-runtime/src/server/session_agents.rs::buffered_writes_of_the_old_agent_never_land_after_switch
- Verified-by: test:components/store/src/store/session_agents.rs::projection_equals_the_active_agent

### ADDED req-sa4k02: Workers, Machines and native conversations are bound to their agent

Worker frames carry `agent_no` and are accepted only for the active agent
with matching Provider and account. The Machine scopes account worker exit,
stop and donor journals by session and agent and replaces a session's launch
state only through an explicit agent advance after the previous worker tree
has exited. Native conversations, subagent observations, fork scopes, auth
generations, usage and telemetry record their agent; retention, reference
checks and purge use each agent's own Provider and account, and a switch
does not blocklist the retired agent's native id.

- Verified-by: test:src/remote_runtime.rs::frames_from_a_retired_agent_are_rejected
- Verified-by: test:components/machine/src/machine_plugins/account_stop/worker_exit.rs::journals_are_scoped_by_session_agent
- Verified-by: test:components/store/src/store/native_conversation_purges.rs::purge_and_references_cover_every_agent_of_a_session

### ADDED req-sa4k03: One work predicate decides Trash, purge and restore for every kind

Managed calls, peer watches, pending approvals, background commands,
subagents, swarms, workflows and scheduled wakeups each expose their owner
and their Trash- and purge-blocking state through one store view, which
reproduces the per-kind rules and is the only predicate Trash, hard purge and
restore pins use. Each work row keeps an immutable creator and a current
owner; peer-watch and approval admission lock the owner row. Pending
approvals are durable.

- Verified-by: test:components/store/src/store/session_work.rs::view_matches_per_kind_trash_and_purge_rules
- Verified-by: test:components/store/src/store/storage_contract_tests/trash_cascade.rs::peer_watch_admission_serializes_with_trash
- Verified-by: test:components/server-runtime/src/server/managed_calls/approval.rs::pending_approval_survives_restart

### ADDED req-sa4k04: Every completion notice uses the durable notice contract

Peer-watch terminal and reminder notices and approval outcome notices have
durable ledgers under the same claim, dispatch, echo and recovery contract as
call, background-command, subagent, swarm and workflow notices, with
distinct notice ids and batch settlement for waves. Notices go to the item's
owner (swarm member notices to the member) at most once, whichever agent is
active; uncertain delivery is fenced, never resent.

- Verified-by: test:components/server-runtime/src/server/peer_notices.rs::peer_notice_and_reminders_are_delivered_once_after_restart
- Verified-by: test:components/server-runtime/src/server/session_agents.rs::notice_is_delivered_once_across_an_agent_switch
- Verified-by: test:components/server-runtime/src/server/managed_calls/approval.rs::approval_outcome_notice_is_durable

### ADDED req-sa4k05: Fork take-over moves managed calls and peer watches by CAS

Fork and Duplicate leave work with the source. Take over moves an enumerated
set of managed calls, peer watches and their pending approvals, plus only
positively unsent notices, by compare-and-swap of the owner in one
transaction with an idempotent receipt, rebinding live watch tasks; deleting
the creator never removes or cancels work it no longer owns. Agents act only
on items their own session owns, and read or stop routes never depend on the
current Provider.

- Verified-by: test:components/store/src/store/work_transfers.rs::take_over_moves_exact_items_by_cas
- Verified-by: test:components/server-runtime/src/server/managed_calls/coordinator.rs::deleting_the_creator_keeps_calls_it_no_longer_owns
- Verified-by: test:components/server-runtime/src/server/managed_calls/coordinator.rs::agents_act_only_on_items_their_session_owns

### ADDED req-sa4k06: Clients show agents and owned work

The session header, run configuration and transcript show the active agent,
agent segments and switch points; the switch control replaces Replace for
same-Machine changes and lists blocking work; Fork shows the source's active
work with Take over.

- Verified-by: test:web/src/sessionAgents.test.ts::switch_marker_and_segments_render
- Verified-by: manual:Hawk — delegate from a Codex planner session, switch it to Claude in place while the executor runs; the completion reaches the session once and the Claude agent handles it

### MODIFIED req-6d2x7b @ sha256:6dd43debc92e: The Trash move is atomic and idle-only

A working session refuses the move because hibernating it would lose work.
This covers a busy or in-flight turn, native background tasks, a pinned
colocated worker, or any work the session owns that the session work view
marks as blocking Trash (managed call, peer watch, pending approval,
background command, subagent, swarm, workflow or scheduled wakeup). One
working member refuses the whole batch.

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
- Verified-by: `test:components/store/src/store/session_work.rs::view_matches_per_kind_trash_and_purge_rules`

### MODIFIED req-6d2x7c @ sha256:d23e84780d18: Explicit Trash carries a recorded cascade

Explicitly trashing a session carries its sidebar descendants. Each member
records `session_trashed_with:<child>` (root plus Trash epoch) in the same
transaction.

- Excluded from the cascade: other owners, managed-call children,
  orchestrated children and Trigger runs.
- Legacy Replace retirement, startup-failure cleanup and automatic retirement
  move only the retired row. An agent switch retires no session row.
- Membership requires a matching root, epoch and owner. Timestamps alone
  never establish it.
- Restoring a child alone clears its membership. A later independent Trash
  does not rejoin the old batch.
- Membership survives Hub restart.

- Verified-by: `test:src/core/session_trash.rs::explicit_session_cascade_refuses_busy_child_then_restores_the_whole_batch`
- Verified-by: `test:src/core/session_trash.rs::independent_restore_and_retrash_do_not_join_the_old_purge_batch`
- Verified-by: `test:src/core/session_trash.rs::cascade_respects_owner_managed_and_orchestrated_child_lifecycles`
- Verified-by: `test:components/server-runtime/src/server/session_trash.rs::session_trash_cascade_survives_hub_startup_and_child_restore`

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:Hawk — account retirement: switch an existing session's account in place without creating a new session
