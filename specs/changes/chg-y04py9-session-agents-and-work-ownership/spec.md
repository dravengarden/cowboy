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
| C. Session agents + session-owned work | The session keeps its id; the agent behind it becomes a sequence of **session agents**; all work is owned by the session through one registry and one notice outbox | Chosen: removes the cause for Provider/account/preset switches, gives every work kind one ownership, Trash and delivery contract, and leaves transfer only for the genuinely cross-session case (Fork take-over) |

Within C, two sub-choices:

- **Keep `sessions` agent columns as a projection of the active agent** (vs
  removing them). Chosen: about forty web readers, Hub CAS checks and
  `StartSession`/`WorkerSnapshot` keep working on "current agent" semantics,
  and the switch transaction updates projection and agent row together.
- **Cross-Machine or cross-project continuation stays a new session** (Fork
  plus explicit take-over) rather than moving a worktree in place. A session's
  workspace, worktree and Machine placement are conversation properties; moving
  them is a different feature.

## Decision & Invariants

### Session and session agents

- **Name:** "session agent" (`session_agents`), to avoid the existing
  Machine-side "session incarnation" storage-lineage term
  (`components/machine/src/machine_broker/incarnations.rs`).
- `session_agents(session_id, agent_no, provider, provider_version,
  provider_generation_digest, provider_auth_generation, provider_behavior,
  provider_account_id, config_preferences, execution_binding,
  agent_session_id, started_seq, ended_seq, state active|retired,
  ended_reason, created_at)`, primary key `(session_id, agent_no)`, FK to
  `sessions` with cascade. Exactly one `active` row per session (partial unique
  index). `agent_no` starts at 1 and increases by one per switch.
- The existing agent columns of `sessions` hold the active agent's values and
  are written in the same transaction as `session_agents`. A store check
  rejects a projection that differs from the active row.
- `machine_id`, workspace, worktree, cwd, folder, queue, Drafts, settings and
  transcript stay session properties.
- Migration creates agent 1 for every existing session from its current
  columns. `ended_seq` is null for the active agent.

### Agent switch (in place)

- An **agent switch** changes any of Provider, account, release or preset on
  the same Machine and workspace. It replaces Replace / Continue in new agent
  for those cases.
- Preconditions, checked under the Supervisor lifecycle lock as context
  rollover does: no live worker, no running or in-flight turn, not a managed
  child, not closing, not Trashed. In-flight delegated work does **not** block
  a switch: it belongs to the session and keeps running.
- One store transaction: run the same admission as session creation for the
  new agent (account and native generation registration, plugin lifecycle
  fence for `(machine, provider)`, preset resolution, execution binding
  preparation — today only at row creation, `provider_accounts/registration.rs:327`),
  insert agent `n+1` as active, mark agent `n` retired with `ended_seq`,
  update the projection, write a `cleared-native` fence for agent `n`'s
  native id, advance `runtime_epochs`, and append an `agent_switched`
  transcript marker `{from: {agent_no, provider, account}, to: {...}}`.
- The next prompt (owner prompt or queued notice) starts the new agent's
  worker with a fresh native session and the same Turn-0 digest that rollover
  uses, plus a summary of the session's active work items.
- `StartSession` and `WorkerSnapshot` carry `agent_no`; Controller and Machine
  registries reject a worker frame whose `agent_no` is not the session's
  active agent.
- **Switching back** is another switch. If the target agent is an earlier
  agent with the same Provider, account and Machine whose native conversation
  is still retained, the owner may resume it; otherwise it starts fresh.
- Native conversation tracking (`session_native_conversations`) records
  `agent_no`; native purge scopes each root by its own agent's Provider and
  account, never by the session's current one.
- Usage, cache and telemetry rows record `agent_no`; resume attribution
  compares within one agent.

### Session-owned work

- **Work item registry** `session_work_items(kind, item_id, owner_session_id,
  created_by_session_id, created_by_agent_no, active, machine_id,
  created_at_ms, updated_at_ms)`, primary key `(kind, item_id)`,
  `owner_session_id` FK to `sessions` with cascade, `created_by_*` without FK.
  Every mechanism writes its registry row in the same transaction that
  creates the item or changes it between active and terminal. Kinds at
  introduction: `managed_call`, `peer_watch`, `delegated_session`,
  `approval`, `background_command`, `subagent`, `swarm`, `workflow`.
- Per-kind tables keep their own state machines; their owner column equals
  the registry owner (checked in tests).
- **Trash and deletion:** a session refuses Trash while it owns any active
  work item; one query replaces the per-kind subset. Rows cascade only from
  their current owner.
- **Approvals become durable:** `managed_call_approvals(approval_id,
  owner_session_id, request_document, requested_preset, scope, state
  pending|approved|declined|expired, expires_at)`; restart keeps pending
  approvals; a decision is an exact-request continuation; session-wide grants
  never transfer.
- **Turns:** `sessions.turn_no` is a monotonic per-session counter recorded on
  each owner turn. Turn budgets and creator grants move from settings rows to
  `session_turn_budgets` / `session_creator_grants` keyed by session and item,
  and compare only `turn_no` values of the same session.

### One notice outbox

- `session_notices(notice_id, kind, item_kind, item_id, recipient_session_id,
  state enqueued|claiming|accepted|consumed|unknown|withdrawn, attempt_id,
  attempt_agent_no, attempt_worker_epoch, dispatch_command_id, echo_seq,
  batch_id, text, created_at_ms, updated_at_ms)`; `notice_id` is the existing
  immutable completion id (`call-notice:<call>`, `bg-command-notice:…`,
  `subagent-notice:…`, `swarm-notice:…`, `workflow-notice:…`) plus new kinds
  `peer-notice:<watch>`, `approval-notice:<approval>`.
- Claims, dispatch gates, echo projection and recovery use one
  implementation keyed by `notice_id` and the attempt; the recipient is the
  item's owner at enqueue. Kind-specific extras (workflow `pending_sync`,
  swarm one-active-per-participant) are columns or constraints on the outbox,
  not separate tables.
- The five existing notice tables migrate into the outbox with their state;
  peer and approval notices move onto it. Hub notice claims become derivable
  from outbox state after restart.
- Agent switches never move notices: the recipient is the session. An
  attempt records the agent that received it; a switch requires no in-flight
  turn, so no attempt is open across a switch.

### Fork take-over (the only transfer)

- Fork and Duplicate create a new session and leave work with the source.
  The new session shows the source's active work count with **Take over**.
- Take over is one store transaction: compare-and-swap `owner_session_id` of
  an enumerated set of active registry rows (and the per-kind owner columns)
  from source to target, move only outbox rows in `enqueued`, and write an
  idempotent `work_transfers(operation, from, to, items, created_at)`
  receipt. Items with a notice in `claiming|accepted|unknown` stay with the
  source until it settles. Machine scope: the target's execution Machine
  must equal each item's placement Machine or be Controller-colocated.
- After take-over the target holds creator-grant authority for transferred
  watches; new prompts to an inherited executor get their own watch.

### Access

- Agent API callers act only on items their own session owns, on every route
  (reads, wait/observe, cancel, continuation, task controls, receipts).
  Owner (human) product views may read items by `created_by_session_id` for
  history.
- `sessions.info` and `sessions.list` report the active agent and
  `agent_no`; `same_model` / `exclude_caller_model` use the active agent.

### Invariants

1. A session has exactly one active agent; its projection equals that row.
2. A worker frame is accepted only for the active `agent_no`.
3. Every active work item has exactly one owner session, and that session
   cannot be Trashed while it is active.
4. Each notice is delivered at most once; uncertain delivery is fenced, never
   resent; a notice is never routed by a session's agent.
5. Native conversations are purged under the Provider and account of the
   agent that created them.
6. Only Fork take-over moves ownership, by CAS on enumerated items.

## Migration / Compatibility

Delivered in five steps, each independently releasable and reversible by
Controller rollback to the previous release (migrations are additive until
step 5):

1. **Session agents (schema + projection):** create `session_agents` with
   agent 1 per session; add `agent_no` to `session_native_conversations`,
   usage/cache rows, `StartSession`/`WorkerSnapshot` (optional field, older
   Machines ignore it; Controller rejects stale frames only when present).
   No behaviour change.
2. **Agent switch:** server switch transaction, Agent API and product route
   `POST /api/sessions/{id}/agent` `{provider, provider_account_id, preset,
   config, operation}` (idempotent by operation), transcript marker, Turn-0
   summary, and web UI ("Switch agent" in run configuration and the session
   header; transcript shows agent segments with the existing continuity
   styling). Replace / Continue in new agent on the same Machine and
   workspace route to the switch; cross-Machine or cross-project choices
   become Fork. Existing `replace` lineage edges, `continued_from` and
   History sessions stay readable and restorable.
3. **Work registry, durable approvals, turn counter:** registry rows
   backfilled from active per-kind rows; Trash uses the registry; approvals,
   budgets and grants move to tables; peer watches gain registry rows.
4. **Notice outbox:** dual-write the outbox beside the five tables for one
   release, switch reads to the outbox, then stop writing the old tables;
   peer and approval notices start on the outbox.
5. **Take over and cleanup:** Fork/Duplicate take-over UI and API; drop the
   old notice tables and settings-row budgets after one release on the
   outbox.

Machines: `agent_no` is additive; a Machine without it keeps working because
a switch requires no live worker and runtime epochs already advance.
Clients: older web builds see the projection and keep working; agent segments
appear after a reload.

The draft chg-f8vagh (transfer between Replace sessions) is superseded by
this change and is removed with the owner's approval.

## Delta

### ADDED req-sa4k01: A session keeps one active agent and switches agents in place

A session's Provider, account, release and preset belong to a sequence of
session agents with exactly one active agent whose values the session row
projects. An agent switch on the same Machine and workspace keeps the session
id, transcript, queue, settings and owned work; it runs creation-time
admission for the new agent, retires the old one, fences its native id,
advances runtime epochs and records a transcript marker, all in one
transaction under the lifecycle lock while no worker or turn is live.

- Verified-by: test:components/server-runtime/src/server/session_agents.rs::switch_keeps_session_identity_queue_and_work
- Verified-by: test:components/server-runtime/src/server/session_agents.rs::switch_requires_dormant_session_and_runs_admission
- Verified-by: test:components/store/src/store/session_agents.rs::projection_always_equals_the_active_agent

### ADDED req-sa4k02: Workers and native conversations are bound to their agent

Worker frames carry `agent_no` and are rejected unless it is the session's
active agent. Native conversations, usage and cache records carry the agent
that produced them, and native purge uses that agent's Provider and account.

- Verified-by: test:src/remote_runtime.rs::frames_from_a_retired_agent_are_rejected
- Verified-by: test:components/store/src/store/native_conversation_purges.rs::purge_scopes_each_root_by_its_own_agent

### ADDED req-sa4k03: Work belongs to the session through one registry

Every managed call, peer watch, delegated session, approval, background
command, subagent, swarm and workflow has one registry row naming its owner
session, written in the transaction that creates it or changes its activity.
A session with any active work item refuses Trash; rows cascade only from
their owner. Pending approvals, turn budgets and creator grants are durable
and compare turns only within one session.

- Verified-by: test:components/store/src/store/session_work_items.rs::every_kind_registers_and_trash_refuses_active_work
- Verified-by: test:components/server-runtime/src/server/managed_calls/approval.rs::pending_approval_survives_restart
- Verified-by: test:components/server-runtime/src/server/managed_calls/coordinator/turn_budget.rs::budgets_compare_turns_within_one_session

### ADDED req-sa4k04: One notice outbox delivers all completion notices to the owner session

All completion and outcome notices, including peer and approval notices, are
rows of one outbox keyed by immutable notice id with one claim, dispatch,
echo and recovery implementation. A notice is delivered at most once to its
owner session, whichever agent is active; uncertain delivery is fenced and
never resent.

- Verified-by: test:components/server-runtime/src/server/session_notices.rs::notice_survives_agent_switch_and_is_delivered_once
- Verified-by: test:components/server-runtime/src/server/session_notices.rs::uncertain_attempt_is_fenced_not_resent
- Verified-by: test:components/store/src/store/session_notices.rs::legacy_notice_tables_migrate_with_state

### ADDED req-sa4k05: Fork take-over is the only ownership transfer

Fork and Duplicate leave work with the source. Take over moves an enumerated
set of active items and only their `enqueued` notices to the new session by
compare-and-swap in one transaction with an idempotent receipt, only when the
target's Machine may control each item; agents act only on items their own
session owns.

- Verified-by: test:components/store/src/store/work_transfers.rs::take_over_moves_exact_items_by_cas
- Verified-by: test:components/server-runtime/src/server/managed_calls/coordinator.rs::agents_act_only_on_items_their_session_owns

### ADDED req-sa4k06: Clients show agents and owned work

The session header, run configuration and transcript show the active agent,
agent segments and switch points; the switch control replaces Replace for
same-Machine changes; Fork shows the source's active work with Take over.

- Verified-by: test:web/src/sessionAgents.test.ts::switch_marker_and_segments_render
- Verified-by: manual:Hawk — delegate from a Codex planner session, switch it to Claude in place while the executor runs; the completion reaches the session and the Claude agent handles it; old agent never runs again


### MODIFIED req-6d2x7b @ sha256:6dd43debc92e: The Trash move is atomic and idle-only

A working session refuses the move because hibernating it would lose work.
This covers a busy or in-flight turn, native background tasks, a pinned
colocated worker, or any active work item the session owns in the session
work registry (managed call, peer watch, delegated session, approval,
background command, subagent, swarm or workflow). One working member refuses
the whole batch.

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
- Verified-by: `test:components/store/src/store/session_work_items.rs::every_kind_registers_and_trash_refuses_active_work`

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
