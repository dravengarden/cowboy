# Session agent foundation (S1 of chg-y04py9)

## Context

chg-y04py9 (approved) splits a session into a stable conversation and a
sequence of session agents, and ships in phases S1 → S3 → S2. This change is
S1: every schema, wire field, Machine journal, protocol and reader that a
later in-place switch needs, shipped **without any switching behaviour**.
After S1 every session still has exactly one agent (`agent_no = 1`); no API,
MCP action, Web control or background job advances an agent. The agent
advance runs only from the Controller/Machine test harness that is S1's exit
criterion.

All file:line references are to this branch at `c69d0dbc0`, which contains
the design-review base `082f4dd08`. The code survey found that agent
identity is read from the current `sessions` row, or keyed by session id
alone, at every point below. Each would misattribute, leak, purge or kill
another agent's data or worker once a session can hold two agents:

| Area | Where agent identity comes from today |
| --- | --- |
| Agent columns | `sessions` / `SessionMeta` (`components/store/src/model.rs:249-346`); `provider` and `provider_account_id` have no production UPDATE |
| Native tracking | `session_native_conversations` PK `(session_id, native_conversation_id)`, no Provider or account (`migrations/sqlite/0073_native_conversation_purges.sql:28-34`) |
| Native release | Any `agent_session_id` change releases and enqueues the old root under the row's current scope (`components/store/src/store/native_conversation_purges/writers.rs:393-455`) |
| Purge scope | `collect_purging_session_scope_*` and `rearm_on_delete_subagent_events_*` read `machine_id, provider, provider_account_id` from `sessions` (`writers.rs:220-283,922-981`) |
| Reference check | `s.provider = $2 AND s.provider_account_id = $3` (`native_conversation_purges/queries.rs:113-140`) |
| Child-UUID guard | Session's current scope (`writers.rs:676-740`) |
| Fork scopes | `session_fork:` source and destination scopes from `sessions` (`queries.rs:30-80`) |
| Purge guards | `operation.plugin_id = sessions.provider` (`session_lineage/pg.rs:646-675`, `session_lineage/sqlite.rs:651`; `prompt_dispatches.rs:340-358,406`) |
| Auth retention | `session_auth_generations` is a query over `sessions` (`components/store/src/store/auth_generation_retention.rs:25-27`) |
| Package retention | `deleted_session_generations` returns soft-deleted rows' Plugin digests (`components/store/src/store.rs:6215`); `catalog_retention_pass` adds only Hub sessions' digests (`components/server-runtime/src/server/background_jobs.rs:1035-1050`) |
| Revocation | `SELECT id,machine_id FROM sessions WHERE owner_user_id=$1 AND provider_account_id=$2` (`components/store/src/store/provider_accounts.rs:537`); `SessionTarget` is `deny_unknown_fields` and persisted in the operation `Receipt` (`provider_accounts/revocation.rs:35-40`, `provider_accounts.rs:163`); stop evidence PK `(owner, operation, session)` (`revocation/stops.rs:217`); `WorkerExitRequest` has no agent and is `deny_unknown_fields` (`components/wire/src/provider_account.rs:132-139`) |
| Stop recovery | `recover_account_stops_with` force-recycles the whole session from a stop marker (`components/machine/src/machine_broker.rs:3575-3615`) |
| Cleared fence | `session_cleared_native:<session>`: list of up to 8 native ids (`src/core/runtime_epoch_fence.rs:141-200`); one store path serves full Clear and the rollover reset (`components/store/src/store/session_metadata.rs:291`, `transcript: Option<i64>`) |
| Frames | `Frame::WorkerEvent` and `CrashedWorkerDrained` carry no agent (`components/wire/src/runtime_wire.rs:1187,1248`); turn end and uncertain effects are recorded before `admits_event` (`src/remote_runtime/highwaters.rs:250-252,274`) |
| Snapshot binding | Unbound default-account sessions skip the tuple check (`src/core/hub_provider_pins.rs:591-593`) |
| Machine journals | `sha256(session_id)` file names (`components/machine/src/machine_plugins/account_stop.rs:44`); `WorkerExit` `deny_unknown_fields`, `schema == 1` (`account_stop/worker_exit.rs:74,552`); preparations keyed by `(session, operation)` (`account_stop/transition.rs:104-109`); none removed on session deletion (`machine_broker/recycle.rs:429-442`) |
| Machine commands | Handlers run in detached tasks that outlive their connection (`components/machine/src/machine_cli.rs:2575-2600`) |
| Quiescence | In-memory `account_quiesced_sessions: HashSet<String>` (`machine_broker.rs:477`), rebuilt from stop markers at startup (`:3505-3606`) |
| Broker launch | In-memory `sessions: HashMap<String, StartSession>` (`machine_broker.rs:445`), overwritten by `mcp_launch::declare` (`machine_broker/mcp_launch.rs:442-468`) |
| Experiments | Assignment PK `(session_id, session_created_at_ms, experiment_id)`, insert conflict target the same (`components/store/src/store/experiments/queries.rs:261`); metrics join `s.provider` (`:1396-1430`) |
| MCP placement | `Placement { …, provider, … }`, `deny_unknown_fields` (`components/server-runtime/src/server/mcp_bindings.rs:52-62`); mismatch is `placement_changed` (`:175`) |
| Boundaries | Marker lists are spelled out in 19 Rust and 14 Web production files, some meaning destructive Clear and some any new context (classification in F14) |
| Indexes | Partial indexes list the markers in their predicates (`migrations/0086_wait_cache_observation.sql:31`, `migrations/sqlite/0060_wait_cache_observation.sql:22`, `migrations/0120_session_restore_projections.sql:2`, `migrations/sqlite/0095_session_restore_projections.sql:4`); SQLite pins them with `INDEXED BY` (`components/store/src/store/context_start.rs:123`, `components/store/src/store/sqlite/startup.rs:151`) |
| Wire edits | Any change under `components/wire/src` refuses every retained-worker Machine release (`flake.nix:1166-1179,1278`), including the `nix flake check` rows |

Two existing mechanisms are the model for S1's protocol: the Provider reload
persists rollback intent with the target pin and a dispatch phase before any
stop (`src/core/hub_provider_pins.rs:417-536`,
`src/core/hub_provider_pins/reload_rollback.rs:1-60`), and the gated native
session transition records planned, stop-confirmed, binding-committed and
completed stages (`components/store/src/store/provider_accounts/transitions.rs:1-60`).

## Options & Trade-offs

| Decision | Options | Chosen and why |
| --- | --- | --- |
| Agent authority in S1 | (a) `session_agents` authoritative now; (b) projection authoritative, table mirrored and reconciled | (b). A rolled-back Controller writes only `sessions`; the mirror is repaired on roll-forward. Authority flips at a later strict-check release |
| Native tracking key | (a) PK `(session, agent, native)`; (b) keep PK, add `agent_no` | (b). The old conflict target `(session_id, native_conversation_id)` (`writers.rs:418-433`) must keep resolving for a rolled-back Controller, and one native id belongs to one agent |
| Event attribution | (a) One `first_seq` per agent; (b) an activation-segment table | (b). Switching back (1 → 2 → 1) gives an agent several segments |
| Re-keying Machine journals | (a) Rewrite every journal with an agent field; (b) agent 1 keeps the legacy session-keyed slot, agents ≥ 2 use a new namespace | (b). `WorkerExit` and the donor sidecar are `deny_unknown_fields`, and stop markers fail broker startup on unknown shapes (`machine_broker.rs:3505`). A predecessor must never meet a new shape in its own directories |
| Index evolution | (a) Recreate indexes with a wider predicate; (b) add `_v2` indexes, keep the old ones | (b). Dropping or redefining a name breaks a predecessor's `INDEXED BY` at prepare time and stops `load_restore_index` |
| Advance recovery | (a) Abort from a read-only query; (b) abort only through a durable Machine tombstone, otherwise forward-only | (b). A late, detached `Advance` handler from an earlier connection could otherwise apply after the Controller aborted (split brain) |
| Wire landing | (a) Wire edits on main ahead of the Machine; (b) wire edits only in the worker-pin advance commit | (b). An earlier wire edit blocks every task's resident Machine release (`docs/machine-worker-pin-advance-runbook.md:37-43`) |
| Colocated account change | (a) New preparation; (b) rebind the finalized binding | (b). The marker attests session and preparation id, not the account (`components/store/src/session_workspace/colocated.rs:242-265`); a new `preparation_id` is `WorktreeConflict` (`:914-917`) |
| Split keeper on advance | (a) Close and re-prepare; (b) keep the session's keeper | (b). `closed.json` refuses any later Prepare for that session id (`components/machine/src/machine_cli/execution.rs:883-887`) |

## Decision & Invariants

### Architecture added by S1

1. **`session_agents` table** (PostgreSQL and SQLite, same migration pair).
   Columns: `session_id` (FK `sessions` ON DELETE CASCADE), `agent_no`
   (≥ 1), `state` (`active` | `retired`), `provider`, `provider_account_id`,
   `provider_version`, `provider_generation_digest`,
   `provider_auth_generation`, `provider_behavior`, `config_preferences`,
   `execution_binding`, `agent_session_id`, `created_at_ms`,
   `retired_at_ms`. PK `(session_id, agent_no)`; unique partial index on
   `session_id WHERE state = 'active'`.
   - **`session_agent_segments`** `(session_id, start_seq, agent_no)`, PK
     `(session_id, start_seq)`, records every activation. Agent 1's segment
     starts at 0.
   - The migration backfills agent 1 and its segment from every `sessions`
     row and carries a fixture (req-6d2w4d).
   - `SessionMeta` gains `active_agent_no` (serde default 1).
     `load_restore_index` restores it on both backends
     (`components/store/src/store/restore.rs:249-280`,
     `sqlite/startup.rs:139-170`).
2. **Projection reconciliation.** In S1 the `sessions` columns stay
   authoritative. Every writer of an agent column mirrors the active agent row
   in the same transaction, on both backends. The full inventory:
   - inserts: `session_metadata.rs:789-822`, `sqlite/session_metadata.rs:202-214`,
     `provider_accounts/logins/native_admission.rs:203`,
     `provider_accounts/portable.rs:44`;
   - native id: `update_agent_session_id` (`store.rs:5729-5747`,
     `sqlite.rs:4521-4535`) and `apply_session_metadata_batch`
     (`session_metadata.rs:519-531`, `sqlite/session_metadata.rs:142-154`);
   - `clear_conversation_inner` (`session_metadata.rs:291-347`,
     `sqlite/session_metadata.rs:53-118`);
   - release: `provider_reload.rs:212,370,425,584`;
   - binding CAS: `store.rs:2555`, `sqlite.rs:1565`, `colocated_binding.rs:210`;
   - config: `update_config_preferences` (`store.rs:5756,5763`, `sqlite.rs:4553`);
   - transition commit: `native_admission.rs:780`.

   A structure test fails when a production statement updates an agent column
   of `sessions` outside this inventory. Controller startup runs an
   idempotent reconciler: it inserts agent 1 and its segment for sessions
   without agents, copies projection values onto the active row where they
   differ, and sets `agent_no = 1` defaults where a predecessor wrote rows.
   Drift is logged and counted, never refused; the strict check is a later
   release.
3. **`session_agent_advances` table**: `(session_id, operation_id)` PK,
   `from` and `to` agent JSON (full `AgentRef`, below), `phase` (`planned`,
   `stop_requested`, `machine_advanced`, `abort_requested`, `committed`,
   `aborted`), timestamps; unique partial index on `session_id` for
   non-terminal phases.
4. **Agent columns on existing tables**, each `agent_no INTEGER NOT NULL
   DEFAULT 1` unless noted:
   - `session_native_conversations`, `subagent_events`, `transcript_anchors`;
   - `session_experiment_assignments`, `experiment_mcp_call_facts`;
   - `turn_cache_facts` and `session_cache_events` are nullable; NULL is a
     pre-S1 row of agent 1.

   New table `provider_account_agent_stops (owner_user_id, operation_id,
   session_id, agent_no, value)` holds per-agent stop evidence.
5. **Machine protocol 73, `SESSION_AGENTS_PROTOCOL_VERSION`.** It is the
   next value after `RISK_PROFILE_PROTOCOL_VERSION = 72`
   (`components/wire/src/machine_protocol.rs:99`). It gates:
   - `AdvanceSessionAgent`, `AbortSessionAgentAdvance`, `QuerySessionAgent`
     and `AttestExistingColocated`;
   - an agent-scoped `QuiesceAccountSession` and a `WorkerExitRequest`
     whose `agent_no` is not 1;
   - any launch with `agent_no > 1`.

   Gating goes through `command_unsupported_reason`
   (`src/remote_runtime/protocol_gate.rs:107`) and `minimum_protocol()`
   (`components/wire/src/machine_command_protocol.rs:11`).
   `AgentRef = {agent_no, provider, provider_account_id}`, the same identity
   F10 and F18 compare. It omits the auth generation and release pins,
   which change in place within one agent through Provider reload, auth
   recovery and native session transitions (`hub_provider_pins.rs:303-311`,
   `provider_accounts/logins/native_admission.rs:780`, `ReadmitAccountSession`).
6. **Machine session-agent namespace** at `<state_dir>/session-agents/`,
   outside `provider-auth/` so no existing scanner reads it. It holds:
   - `advances/<sha256(session)>.json`: `{schema: 1, session_id, current:
     AgentRef, last?: {operation_id, from: AgentRef, to: AgentRef}, aborted:
     [operation_id…] (bounded)}`, written with the same staged-fsync-rename
     discipline as the durable namespaces. A missing file means the session's
     current agent is agent 1 with the Provider and account of its legacy
     declaration or worker-exit receipt, no last advance and no tombstones;
     an abort for such a session creates the file;
   - per-agent `worker-exits/`, `worker-donors/` and `account-stops/` files
     named `<sha256(session)>-<agent_no>.json`, and `preparations/` named
     `<sha256(json([session_id, operation]))>-<agent_no>.json`. Each is
     wrapped as `{schema: 1, agent_no, record: <legacy shape>}`, for agents
     ≥ 2 only.

   Agent 1 always uses the legacy files in their current formats. These
   files follow the legacy slots' lifetime: `DeleteSession` keeps them, as it
   keeps the legacy slots (`recycle.rs:429-442`), so revocation, account
   removal (`account_sandbox.rs:1024-1037`) and serialized admission
   (`account_unit/serialized.rs:460-530`) still see them during the soft-delete
   window.

### Invariants

1. S1 ships no reachable agent advance. Production state after S1 differs
   from today only by additive rows and columns equal to the projection.
2. Agent 1 is the legacy agent everywhere: legacy Machine journal slots,
   legacy setting formats (`session_cleared_native`, MCP `Stored` schema 1),
   absent `agent_no` on the wire and in persisted receipts. A predecessor
   never meets a new shape in a location it reads.
3. Native conversations, subagent observations, anchors, purges, reference
   checks, auth and package generation pins, revocation targets, stop
   evidence and stop recovery are attributed to the agent that produced
   them, never to the session's current projection.
4. A frame from a non-active agent produces no projection, account signal,
   turn end or uncertain-effect record. Its `agent_no` comes from the Machine
   worker handle that launched or adopted it, not from the worker.
5. Placement (Machine, workspace, worktree, split keeper) belongs to the
   session. Only the account authorization inside a colocated binding is
   agent-scoped.
6. Every S1 release is rollback-safe to its predecessor (see Migration).

### Findings and decisions

Each design-review finding chg-y04py9 assigns to S1, and each from this
change's round-1 review, with the code path verified and its decision.

**F1 `session_agents`, projection, restore and copy coverage.** Decision:
architecture items 1–2. `copy.rs` lists tables by hand and its test fails on
an unlisted one (`components/store/src/store/copy.rs:18-150,572-585`), so
`session_agents`, `session_agent_segments`, `session_agent_advances` and
`provider_account_agent_stops` are added there.

**F2 `agent_no` on the runtime wire and frames.** `StartSession`,
`WorkerSnapshot` and `Frame` are not `deny_unknown_fields`
(`components/wire/src/runtime_wire.rs:94,544,1122-1125`).

Decision: `agent_no: Option<u32>`, omitted when 1, on `StartSession`,
`WorkerSnapshot`, `Frame::WorkerEvent` and `Frame::CrashedWorkerDrained`.
- **Machine.** Each worker handle is bound to the verified `agent_no` of the
  launch that spawned or adopted it, and the Machine stamps that value. It
  never trusts a worker-reported value. The advance journal stamps only
  broker placeholders that have no handle.
- **Controller.** `handle_worker_event` refuses a frame whose `agent_no` is
  not the active agent's before `turn_end::signal`, `turn_end::ended`,
  `record_uncertain_effect` and `admits_event` (`highwaters.rs:235-274`).
  An advance therefore requires that the from-agent has no pending prompt,
  open turn or unacknowledged uncertain effect.

Retained workers need no change. All these wire edits land in S1-R2 (F21).

**F3 Native tracking and switch back.** Decision: keep PK
`(session_id, native_conversation_id)` and add `agent_no`; one native id
belongs to one agent. `track_agent_session_id_change_*`
(`writers.rs:393-519`) releases a root only when the change happens **within
the same agent**. An advance moves the session's current agent pointer; it
neither releases nor re-records roots, so the retired agent's root stays
unreleased and resumable. Switching back reactivates the retired agent's own
row and `agent_no` (chg-y04py9 invariant 2) and opens a new segment for it;
it never creates a second agent that adopts the same native id.

**F4 Purge, references, subagents, anchors and legacy events.** Decision:
- `collect_purging_session_scope_*` returns one scope per agent: that
  agent's Provider and account, filtered by `supports_native_conversation_purge`
  (`native_conversation_purges/mod.rs:239-241`), and the native ids
  attributed to it.
- Attribution comes from the `agent_no` columns of
  `session_native_conversations`, `subagent_events` and
  `transcript_anchors`. Legacy `cowboy_subagent` events (`queries.rs:127-137`)
  go to the agent of the `session_agent_segments` row with the greatest
  `start_seq ≤ seq`. Pre-S1 rows are all agent 1.
- `rearm_on_delete_subagent_events_*` (`writers.rs:922-981`) rearms each
  child under the scope of its row's `agent_no`.
- `check_references_*_tx` joins `session_agents`: a native id is referenced
  if any agent, active or retired, of a surviving session in that
  `(machine, provider, account)` scope references it. Subagent, anchor,
  legacy and fork references stay session-level inside that join. This
  over-retains rather than under-retains.
- The purge `operation_id` keeps its derivation
  (`native_conversation_purges/mod.rs:201`), now with the agent's Provider
  and account.

**F5 Child-UUID guards and fork scopes.** `guard_session_child_uuids_*`
(`writers.rs:676-740`) reads the active agent's scope from `session_agents`.
`ForkRecord` is not `deny_unknown_fields` (`src/core/session_fork.rs:31`).
Decision: it gains `source_agent_no: Option<u32>`, and
`resolve_fork_scopes_*` (`queries.rs:30-80`) resolves the source scope from
that agent, falling back to agent 1. The destination is always its own
agent 1.

**F6 Prompt-dispatch purge and Plugin-uninstall guards.** The hard-purge
guards (`session_lineage/pg.rs:646-675`, `session_lineage/sqlite.rs:645-655`)
and the expired prompt-dispatch purge (`prompt_dispatches.rs:340-358,400-410`)
compare the uninstall's `plugin_id` with `sessions.provider`. Decision: on
both backends they match **any** agent's Provider, so a purge waits while the
Plugin of any agent, including a retired one, is being uninstalled.
Uninstall soft-deletion (`plugin_operations.rs:512-527`) still targets
sessions whose **active** agent runs the Plugin. A retired agent of an
uninstalled Plugin is recorded as not reactivatable; S2 enforces it.

**F7 Auth-generation and package retention.** Decision:
- `session_auth_generations` returns the union of the projection query and
  every `session_agents` row with a generation.
- The Controller's named and default retention maps
  (`components/server-runtime/src/server/background_jobs/auth_retention.rs:37-149`)
  take session pins from that store result, not only from Hub sessions
  (`plugin_api.rs:76`), so retired agents keep pins until the session is
  purged.
- `deleted_session_generations` (Plugin package digests, not auth) and
  `catalog_retention_pass` (`background_jobs.rs:1035-1050`) also keep every
  retired agent's digest.
- On the Machine, `resident_provider_auth_generations`
  (`components/machine/src/machine_broker/auth_generation_pins.rs:5-29`) is
  unchanged. Retired agents have no live launch, and the Controller's
  `referenced` set carries their pins.

**F8 Account revocation of retired agents.** Decision:
- `BeginRevocation` captures sessions whose **any** agent uses the account.
- `SessionTarget` gains `#[serde(default, skip_serializing_if = …)]
  agent_nos: Vec<u32>`. It is omitted when the only agent is 1, as
  `Plan.browsers` is omitted while empty (`revocation.rs:56-58`). So a
  receipt persisted by S1 is byte-compatible with the predecessor's
  `deny_unknown_fields` decoder.
- `WorkerExitRequest` gains `agent_no: Option<u32>`, omitted when 1 and
  protocol-73 gated otherwise. It reaches `WorkerExitObservation`,
  `PreparedBinding`, `PrepareNativeBinding` and `ReadmitAccountSession`
  (`provider_account.rs:132-170`; `runtime_wire.rs:899`).
- `CoreCommand::QuiesceAccountSession` (`runtime_wire.rs:894-898`) gains the
  same optional `agent_no`. `account_stop_command_id(operation, session,
  account)` (`provider_account.rs:142-151`) gains an `agent_no` argument: for
  agent 1 it hashes the legacy tuple unchanged, and above agent 1 it hashes
  `(operation, session, account, agent_no)`. So one revocation that stops two
  agents of one session issues two distinct command ids. Every caller passes
  it through: `RemoteRuntime::quiesce_account_session`
  (`src/remote_runtime/account_stop.rs:145`), `WorkerExitRequest.stop_command_id`,
  Machine `account_stop.rs`, `account_stop/transition.rs` and
  `native_profile.rs`, store `revocation/stops.rs`, and server-accounts
  `transitions.rs`.
- The Controller's tree-exit and completion logic
  (`server-accounts/.../revocation/worker_trees.rs`;
  `store/.../revocation/readiness.rs`, `completion.rs`) confirms per
  `(session, agent)` through `provider_account_agent_stops`. The legacy
  per-session row (`revocation/stops.rs:217`) is written once all the
  session's agents on that account are stopped.
- On the Machine, quiesce and stop recovery compare the stop's `agent_no`
  with the session's **durable current agent** from
  `advances/<sha256(session)>.json` (agent 1 when absent), never with a live
  worker handle. `recover_account_stops` runs at broker startup before
  `accept_runtime_peers` (`machine_broker.rs:3556-3560`), when no handle
  exists, and quiesce must also cover launching or dormant active agents.
  - **Current agent:** today's behaviour (`machine_broker.rs:2236-2350`,
    `3575-3615`).
  - **Retired agent:** the Machine persists the per-agent stop marker, adds
    `(session, agent_no)` to `account_quiesced_sessions`, verifies or fences
    that agent's exit journal, and acknowledges. It never inserts the session
    into the session-keyed `cancelled_sessions` and never calls
    `force_recycle_failed_start`, so the active agent keeps running.

**F9 Machine journals and `durable_active_worker_binding`.** Decision:
item 6, keyed by `(session, agent_no)`. Agent 1 reads the legacy files and
agents ≥ 2 the namespace. The keying is threaded through:
- `durable_active_worker_binding` (`worker_exit.rs:477`);
- account admission `Reservation` (`account_admission.rs:78`; not
  `deny_unknown_fields`, so an optional `agent_no` omitted for agent 1 is
  additive), `WorkerEvidence` (`account_admission.rs:58`) and
  `settle_worker_exit` (`:37-56`);
- the worker-holder lookups `Admissions::worker_holder`
  (`account_admission.rs:342-354`), `Broker::claim_account_stop`
  (`account_unit/serialized.rs:761-775`) and `Broker::lock_worker_stop`
  (`serialized.rs:415-436`). Each matches `(session, agent_no)` against
  `Reservation.agent_no.unwrap_or(1)`. Otherwise, revoking retired agent 1's
  account while active agent 2 holds an admission on another account fails
  with `account admission stop scope mismatch`, or loops in `lock_worker_stop`;
- `confirm_session_account_units_gone*` (`account_sandbox.rs:1184-1216`);
- `account_worker_exits_scan_locked` (`worker_exit.rs:599`, used by
  `retirement/auth.rs:125` and `account_sandbox.rs:1025`);
- `reconcile_dormant_account_worker_exit` (`account_worker.rs:15`).

The donor sidecar's rationale (`worker_exit.rs:112-116`) is the pattern: new
data lives where a predecessor never decodes it. Quiescence has no journal;
`account_quiesced_sessions` becomes a set of `(session, agent_no)`, rebuilt
from both slots. The deletion, incarnation and cleanup namespaces
(`machine_broker/{deletions,incarnations,cleanups}.rs`) are not touched by an
advance, and the `Rebound` origin stays unwritten.

**F10 Broker launch state.** `declare` overwrites the in-memory declaration
(`mcp_launch.rs:442-468`); `launch_adoption_changed`
(`machine_broker/worker_launch.rs:684`) does not compare Provider or account.
Decision: the agent identity `(agent_no, provider, provider_account_id)` of a
declaration is immutable outside an advance.
- A declaration or `EnsureSession` whose identity differs from the Machine's
  current agent is refused with `agent_identity_changed`.
- A declaration without `agent_no` matches the current agent when its
  Provider and account equal that agent's.
- A committed advance removes the session's in-memory declaration and its
  staged reset declaration (`recycle.rs:434-435`), so the next ensure
  declares the new agent.
- `verify_previous_worker_exit_locked` (`worker_exit.rs:1178`) applies within
  the agent.

**F11 Recoverable `AdvanceSessionAgent`.** `Supervisor::lifecycle` is a
synchronous `parking_lot::Mutex` (`src/supervisor.rs:25,69`) and cannot span
store or Machine awaits; Machine handlers outlive their connection.
1. **Reservation.** An asynchronous per-session advance reservation in the
   Hub excludes wake, reload, reset, Clear and delete for the session. S2
   extends its coverage list. Dormancy is checked under the lifecycle lock
   when the reservation is taken.
2. **Plan.** The Controller commits a `planned` advance with full `from` and
   `to` `AgentRef`s (agent number, Provider, account), then persists
   `stop_requested` before writing the command, as with `StopAttempted`.
3. **Machine.** `AdvanceSessionAgent { session_id, operation_id, from, to }`:
   - Refuses when `operation_id` is in `aborted`.
   - Requires `from` to equal the journal's `current` (agent 1 with its
     legacy Provider and account when the file is absent). Because
     `AgentRef` excludes auth generation and release pins, an in-place
     reload, auth recovery or native session transition of the current agent
     never wedges a later advance. Also requires the from-agent's tree to
     have exited. For a named account that is
     `WorkerExit.tree_exited`. For the default account, which has no
     `WorkerExit`, it is the same evidence `unlaunched` uses: no `launching`
     entry, worker or direct PID, and an inactive unit
     (`account_worker.rs:97-116`).
   - Requires no held account admission.
   - Writes the journal, fsyncs, and answers `Advanced{receipt}`. An exact
     replay (same operation, `from` and `to`) answers the same receipt.
     Anything else while advanced answers `Conflict{current, last}`. Anything
     refused before the journal write answers `Refused{pre_effect: true}`.
4. **Receipt.** The Controller persists `machine_advanced` as soon as the
   receipt arrives.
5. **Commit.** After flushing the write-behind barrier, one store transaction:
   - allocates the marker's event seq and updates `next_seq`;
   - writes the `agent_switched` marker (F14) and the new segment;
   - activates the new agent and retires the old one;
   - updates the projection and marks the advance `committed`.

   The Hub then applies the same state and advances the runtime epoch
   fence's context generation.
6. **Abort.** The Controller never aborts from a read-only
   `QuerySessionAgent`. It aborts from `planned` directly. From
   `stop_requested` it persists `abort_requested` and sends
   `AbortSessionAgentAdvance { session_id, operation_id }`. Under the
   session's lifecycle gate, which a late `Advance` handler must also take,
   the Machine records the operation in `aborted`, creating the journal for
   an agent-1 session that has none (`current` = agent 1, no `last`). It
   answers `Aborted` only if the journal does not show the operation as
   applied. Otherwise it answers `AlreadyAdvanced`, and the Controller
   commits forward.
7. **Recovery.** After disconnect or either side's restart, the Controller
   replays the same command for its persisted phase:
   - `stop_requested` replays `Advance`;
   - `abort_requested` replays `Abort`;
   - `machine_advanced` commits.
8. **Machine rollback below 73.** The Controller sees the negotiated
   protocol drop and refuses to launch any session whose active agent is not
   1 (`machine_runtime_upgrade_required`); those sessions stay dormant. Agent-1
   sessions are unaffected.

**F12 Colocated binding transitions.** `ColocatedPendingV1.account_id` is in
the binding; `accepts_launch` requires `antigravity` and that account
(`components/wire/src/execution_environment/colocated.rs:151-163`); the
store CAS requires both (`components/store/src/store/colocated_binding.rs:59-66`).
Decisions:
- **Antigravity, account X → Y.** Rebind in the advance commit: copy the
  finalized binding and change only `pending.account_id`. `preparation_id`,
  `worktree_incarnation`, `base_session_id`, `include_uncommitted`, workspace
  and mode stay the same, because `Marker::matches` and the launch check
  compare them (`colocated.rs:254-265,826-830`). Before spawn,
  `verify_colocated_launch` (`colocated.rs:784`) re-verifies the marker
  read-only, and `validate_colocated_launch`
  (`machine_broker/worker_launch.rs:774-803`) requires the new account's
  projected home.
- **Antigravity → another Provider.** The new agent's binding is `None` and
  `cwd` stays the session worktree. The retired agent keeps its colocated
  binding for reactivation, which re-verifies the marker.
- **Another Provider → Antigravity direct-native.** On the first such
  advance, `AttestExistingColocated` (protocol 73) attests the session's
  existing worktree on branch `cowboy/<session>`, or its in-place source.
  - Dirty content is allowed because it is the session's own work;
    `prepare_attested` refuses it today (`colocated.rs:940-945`).
  - An existing Git marker is reused only if every `Marker` field is copied
    into the new pending intent and binding.
  - An in-place marker is reused only if its `workspace_id`, `source_path`
    and `ino` also match the current source.
  - Any other marker, a foreign branch or a missing worktree is
    `WorktreeConflict`, and the advance aborts before its Machine effect.

**F13 Split binding transitions.** `BindingV1` has no Provider or account
(`components/wire/src/execution_environment.rs:38`); the keeper is per
session and survives reconnects; Close is permanent. Decision: the split
binding is session-owned. An advance keeps it and copies the session's
current binding onto the new agent. It requires the target behaviour
contract to accept `environment.protocol` and `executor_digest`
(`machine_broker/worker_launch.rs:915-930`), and refuses targets without
`execution_jsonrpc` before any effect. There are no retired keepers, so an
advance never sends `Close`; Close stays deletion-only
(`components/server-runtime/src/server/execution/sessions.rs:1000-1121`).
`RecoveryV1` (`execution/recovery.rs:471-650`) updates the active agent row
with the projection.

**F14 `agent_switched` marker and every boundary reader.**
- Schema: `Event::Update` with `{sessionUpdate: "agent_switched", at,
  before, fromAgent, toAgent, provider, providerAccountId, resumesNative}`.
  A new top-level `kind` would be dropped by older readers
  (`components/store/src/agent_model.rs:55-78`).
- **Two predicates, not one.** A Clear deletes the transcript and its
  history authority. A rollover or switch keeps every earlier event and only
  starts a new native context. Conflating them would, for example, make
  `reconcile_missing_turn_at` (`src/core/runtime_reconciliation.rs:115-140`)
  record an interruption for a turn that ended normally before the switch.
  S1 therefore defines two owners and spells no marker list anywhere else:
  - `is_context_clear` / `CLEAR_UPDATE` = {`context_cleared`}, for
    destructive Clear;
  - `is_context_boundary` / `BOUNDARY_UPDATES` = {`context_cleared`,
    `context_rolled_over`, `agent_switched`}, for "a new native context
    starts here".

  Rust and generated SQL use `components/store/src/context_rollover.rs`, and
  the Web uses `web/src/contextBoundaries.ts` (`isContextClear`,
  `isContextBoundary`). The writers (`src/core.rs:3644-3662`,
  `src/core/context_rollover.rs:361-383`) use the owners' constants.
  A structure test fails on a marker literal in any other production Rust or
  Web file. Test modules and the `*BrowserConformance.tsx` harnesses are
  exempt.
- **Classification at the base** (production code; test modules excluded):

  | Predicate | Rust and SQL sites | Web sites |
  | --- | --- | --- |
  | Destructive Clear only; the switch marker is ignored | `src/core/activity_preview.rs:46`; `src/core/runtime_reconciliation.rs:135`; `src/core/session_attention.rs:114`; `latest_context_clear_seq` (`components/store/src/store/session_lineage/turns_and_receipts.rs:556,911`); the turn-cache clear window (`components/store/src/store/turn_cache_facts/queries.rs:513-530`) | `storeTimeline.ts:49` (replaces the live timeline); `canonicalTimeline.ts:9-18` (`dropEventsBefore`); `store/inbound.ts:344-347` (`forgetSessionAuthority`); `acknowledgedCommand.ts:4-6`; `composerTimelineSlice.ts:236-245`; `managedCalls.ts:641`; `desktop/attention/attentionRequests.ts:122`; `desktop/attention/permissionReceipt.ts:26`; `storeConnection.isolated.ts:568-576`; `deriveTailSelectors.ts:35` (plan reset, which rollover does not reset either); `backgroundDockActivity.ts:15` |
  | Context boundary, including the switch marker | `src/core.rs:199`; `src/core/context_rollover.rs:100,338`; `src/core/hub_events.rs:395`; `src/core/session_fork.rs:124,161,176`; `src/core/session_lineage.rs:386`; `src/core/session_residency.rs:282`; `src/session_context_digest.rs:176`; `src/sol_delegation_delivery.rs:127`; `components/server-runtime/src/server/managed_calls/history.rs:214`; `components/server-runtime/src/server/pinned_docs/message.rs:102-103`; `components/store/src/context_rollover.rs:237,265,363`; `components/store/src/store/context_start.rs:78,94`; `restore.rs:263`; `sqlite/startup.rs:153`; `turns_and_receipts.rs:301,648`; turn-cache markers (`turn_cache_facts/queries.rs:535,541`) | `contextBoundaries.ts:34-38`; `derive.ts:328-331` (renders the divider and resets the message cursor) |

- **Per-reader semantics of the switch marker:**
  - `HistoryBoundary::from_event` (`src/core/context_rollover.rs:94-103`)
    maps it to `Known(None)`: it is not a rollover commit.
  - `renewal_pending` (`:320-347`) returns `false` at it.
  - `current_context_has_user_message` (`src/core.rs:186-205`), the live
    proof upkeep (`src/core/hub_events.rs:387-395`) and
    `RestoreIndexRow::context_has_user_message` (`restore.rs:61`) treat it
    as a user turn exactly when `resumesNative` is true.
  - It counts as session activity, as `context_rolled_over` does, because
    neither is in `NON_ACTIVITY_SESSION_UPDATES` (`components/store/src/model.rs:579-589`),
    so the activity index and its predicate are unchanged.
  - It is not turn activity on the Web: `isTurnActivityUpdate`
    (`web/src/turnWaiting.ts:112-116`) excludes it, because the marker is
    written while the session is dormant. `store/queueParking.ts:156-161`
    therefore never treats it as working evidence.

**F15 Boundary indexes and `INDEXED BY`.** Decision: add
`events_context_boundary_v2_idx` and `events_session_context_marker_v2_idx`.
- Their predicates add `agent_switched`. The marker index adds the
  `resumesNative` expression as a key column, so the restore subquery stays
  covering.
- S1 queries name the v2 indexes, with `IN` lists generated from
  `BOUNDARY_UPDATES` and identical to the v2 predicates, because SQLite only
  proves partial-index use from matching terms.
- The v1 indexes stay untouched. Dropping them is a later cleanup release,
  after no admissible rollback target names them.

**F16 Experiment assignment keys and metrics.** Decision:
- Add `agent_no`, a unique index `(session_id, session_created_at_ms,
  agent_no, experiment_id)` and a partial unique index `(session_id,
  session_created_at_ms, agent_no, layer) WHERE arm_id IS NOT NULL`.
- S1 inserts with the new conflict target. The legacy PK and
  `idx_sea_one_effective_per_layer` (`migrations/0108_experiments.sql:86-91`,
  `migrations/sqlite/0083_experiments.sql:89-94`) stay, so a predecessor's
  `ON CONFLICT (session_id, session_created_at_ms, experiment_id)` still
  resolves.
- Until S2, a session therefore holds **one assignment per experiment across
  all its agents**; S1 tests assert exactly that. S2's migration drops the
  legacy keys, which needs a SQLite table rebuild. Its rollback target, S3,
  already uses the new target.
- `compute_experiment_metrics_report` (`experiments/queries.rs:1266-1430`)
  joins `session_agents` on `agent_no` instead of `s.provider`, and carries
  `agent_no` in its join predicates and aggregation keys.
- `experiment_mcp_call_facts` gains `agent_no` for attribution; its PK is
  unchanged.

**F17 MCP binding placement.** Decision: S1 decodes `Stored` schema 2, whose
`Placement` adds `agent_no`; schema 1 means agent 1. S1 writes schema 1
while the active agent is 1 and schema 2 otherwise (harness only).
`placement_changed` compares `agent_no` as well. A predecessor never meets
schema 2, because no production advance exists before S2 and S2 rolls back
to S3.

**F18 Default-account binding equality.** There is no spelling bug:
`ProviderAccountId` admits only `default` or a UUID
(`components/wire/src/provider_account.rs:418-455`). The gap is that unbound,
default-account sessions skip the tuple check (`hub_provider_pins.rs:591-593`).
Decision: for every session, a snapshot whose `launch` is present must match
`(agent_no, provider, provider_account_id, execution_binding)`. Release pins
stay conditional, because `reconcile_provider_release` (`:618-700`)
legitimately adopts a surviving worker's release. A launch-less snapshot
keeps today's rule.

**F19 Cleared-native fence and Clear vs retained conversations.**
`clear_conversation_inner` serves full Clear (`transcript: Some`) and the
rollover and fork reset (`transcript: None`) (`session_metadata.rs:286-347`;
`sqlite/session_metadata.rs:53-118`). `begin_clear_discarding` builds the
fence from the active native id only (`src/core/clear_conversation.rs:72-88`).
Decisions:
- **Full Clear only** discards every agent's conversation. In its single
  `ClearEvents` transaction it releases and enqueues every agent's roots and
  attributed child ids, each under its own scope, nulls every agent's
  `agent_session_id`, and adds each discarded id to the fence. This keeps a
  later switch back from resuming history the owner cleared.
- **The rollover and fork reset** discard only the active agent's context,
  as today.
- The store returns the merged fence from `ClearEvents`, and
  `finish_clear_conversation` installs it in the Hub settings cache, so the
  Hub never fences fewer ids than the store.
- The fence cap becomes `max(8, 2 × agent count)`.
- An advance never adds the retired agent's native id to the fence, unlike
  rollover's `reset_context` (`src/core.rs:3555-3610`).
- Frames from a non-active agent are refused by `agent_no` first (F2),
  including `broker-*` placeholders.

With only agent 1, all of this equals today's behaviour (`writers.rs:521-577`).

**F20 Usage, cache and telemetry.** `turn_cache_facts` copies Provider and
account from `sessions` (`turn_cache_facts/queries.rs:441-444`), and
`session_cache_events` records them (`store/cache_events.rs:50-77`).
Decision: both also record `agent_no`. `provider_usage_events` carries no
session id, and `telemetry_binding_journal` is a singleton; neither changes.
`sessions.last_usage` stays a projection of the active context; S2 resets it
on a switch.

Turn-cache resume attribution is agent-scoped. Today the previous turn is
the session's latest `turn_end` regardless of agent (`prev_sql`,
`turn_cache_facts/queries.rs:497-507`), and `prev_fact` and the
lifecycle/compaction window follow it (`:513-652`). A resuming switch-back
would compare agent 1's turn with agent 2's. Decision:
- The previous turn is the latest `turn_end` before the current one that is
  later than the latest destructive Clear and lies in a
  `session_agent_segments` segment of the **same** `agent_no`.
- `prev_fact` is read for that turn only.
- The rollover, compaction, hibernation and worker-restart markers are
  counted only inside that agent's segments within the window, so another
  agent's lifecycle never classifies this agent's turn.
- If an `agent_switched` marker activating this agent with
  `resumesNative: false` lies between the previous turn and this one, the
  previous turn is reset, exactly as after a Clear.
- A resuming switch-back keeps the previous turn and is classified with a new
  `ResumeCause::AgentSwitch`. `ResumeCause` is a closed serde enum stored as
  text (`turn_cache_facts/mod.rs:46-60`; column from
  `migrations/0099_turn_cache_resume_attribution.sql:7`), so S1 ships the
  variant as a reader and first writes it in S2.
- Replay and backfill take the Provider for usage normalisation from the
  turn's segment agent, not from the projection.

**F21 Wire edits and the retained worker pin.** The retained-worker releases
assert `components/wire/src` byte-identity with the `cowboy-workers` input,
including the `nix flake check` rows (`flake.nix:1166-1179,1257-1281`).
Decision:
- No S1 commit edits `components/wire` before the pin advance.
- Every wire edit lands in the S1-R2 commit together with the `cowboy-workers`
  pin advance, following `docs/machine-worker-pin-advance-runbook.md`. That
  covers protocol 73, the `agent_no` fields of F2 and F8, and the
  `AdvanceSessionAgent`, `AbortSessionAgentAdvance`, `QuerySessionAgent` and
  `AttestExistingColocated` commands.
- S1-R1 is Controller and store only, so it can ship ahead on `main` without
  blocking other tasks' resident Machine releases.

### Conflicts with chg-y04py9

- **"Quiescence journals"** (S1 findings list). The code has no quiescence
  journal; quiescence is an in-memory set rebuilt from stop markers
  (`machine_broker.rs:477,3602-3606`). S1 re-keys the set and the markers.
  It adds no new journal.
- **"`session_auth_generations`, `deleted_session_generations`" as auth
  retention.** Only the former is auth. The latter is Plugin package digest
  retention (`store.rs:6215`; used at `background_jobs.rs:1049,1191`). S1
  makes both agent-aware.
- **"Broker launch state immutability".** The broker's launch state is a
  mutable in-memory cache rebuilt from worker snapshots
  (`runtime_wire.rs:102-106`); the durable pin is the `WorkerExit` receipt.
  S1 makes only the agent identity immutable (F10). It does not freeze the
  whole declaration, which still legitimately changes extensions and policies.
- **The session agent "holding … execution binding".** The code shows that
  split bindings and colocated worktrees are session placement, consistent
  with chg-y04py9's "placement is a conversation property". S1 stores a
  per-agent copy for projection, but the session owns the placement (F12,
  F13).
- **`agent_no` on `WorkerSnapshot`.** It is stamped by the Machine from the
  worker handle's verified launch rather than reported by the worker, so
  retained workers need no rebuild (F2).
- **Default-account binding equality.** It is an enforcement gap, not an
  inequality bug (F18).
- **"Each phase is its own change" with independent releases.** S1's wire
  edits cannot ship independently of a Machine worker-pin advance (F21). This
  constrains release packaging only; it changes no chg-y04py9 decision.

None of these changes a chg-y04py9 decision. S1 is rollback-safe without
amending it.

## Migration / Compatibility

### Releases

| Release | Output | Content |
| --- | --- | --- |
| **S1-R1** | `cowboy-controller-release` | No `components/wire` edit. Migrations (PostgreSQL `0122_session_agents.sql`, SQLite `0097_session_agents.sql`, registered in `src/migration_policy.rs`); mirror writes, reconciler and `active_agent_no` restore; agent-aware retention, purge, references, guards and revocation (`SessionTarget.agent_nos`); Clear and boundary predicate owners, v2 indexes and Rust readers; experiment and MCP readers; snapshot identity equality; the advance store machinery, reachable only from tests |
| **S1-R2** | Worker-pin advance commit | All wire edits (F21), the Machine namespace, broker agent identity, the four protocol-73 commands, handle-stamped `agent_no`, and agent-scoped quiesce and stop recovery. Deployed as `cowboy-controller-release` of the same commit, Hawk `cowboy-machine-writer-host-release` and OVH `cowboy-machine-host-release` after the pin advance |
| **S1-R3** | `cowboy-web-release` | The 14 Web marker readers move to `isContextClear` or `isContextBoundary` in `contextBoundaries.ts`, as classified in F14; `isTurnActivityUpdate` excludes the switch marker; `agent_switched` renders as a boundary and resets the message cursor (today it falls to `default: break` at `web/src/derive.ts:339`, and the next chunk can merge into the previous message) |

Ordering:
- R1 precedes R2, because R2's Controller code uses R1's schema.
- R3 is independent.
- R2 is a real worker-generation replacement on every Machine
  (`docs/machine-worker-pin-advance-runbook.md:8-33`). It needs the runbook's
  independent acceptance of the commit and the owner's explicit go, both of
  which the planner arranges.

### Rollback proofs

**R1 → predecessor Controller.**
- The migrations are additive. They add new tables, `ADD COLUMN` with
  constant defaults or NULL, and new index names. They drop, rename and
  redefine nothing.
- The migrator tolerates unknown applied migrations (`set_ignore_missing`,
  `components/store/src/store.rs:3291`, `sqlite.rs:1633`).
- Every predecessor conflict target and `INDEXED BY` name still resolves:
  `queries.rs:261,1153`, `writers.rs:418-605`, `revocation/stops.rs:217`,
  `context_start.rs:123`, `sqlite/startup.rs:136-160`.
- Predecessor inserts name their columns (`session_metadata.rs:789-822`), so
  new defaulted columns are invisible to it.
- Persisted JSON stays decodable by the predecessor's `deny_unknown_fields`
  types. `SessionTarget.agent_nos` is omitted for agent-1 sessions, which are
  all sessions in production, and `ForkRecord` tolerates unknown fields.
- No existing setting is written in a new format while the active agent is
  1, and R1 changes nothing on the wire.
- What the predecessor writes after a rollback (sessions without agent rows
  or segments, changed native ids, `agent_no` defaults) is exactly what the
  R1 reconciler repairs on roll-forward, because the projection is
  authoritative.
- The one-time PostgreSQL-to-SQLite copy run by a predecessor against a newer
  schema refuses on the table-set check (`copy.rs:440-449`). It fails closed
  and does not lose data.

**R2 → predecessor (R1 Controller, prior pinned Machine).**
- Every new wire field is optional and omitted for agent 1. `StartSession`,
  `WorkerSnapshot` and `Frame` tolerate unknown fields, so agent-1 traffic
  is byte-identical for either side's predecessor.
- New commands are sent only at negotiated protocol ≥ 73. The predecessor
  Machine negotiates 72, so the Controller withholds every agent ≥ 2 launch
  and command (F11 step 8).
- `WorkerExitRequest.agent_no`, which the predecessor's
  `deny_unknown_fields` would reject, is sent only above agent 1 and at
  protocol 73. The same holds for `QuiesceAccountSession.agent_no`.
  `account_stop_command_id` hashes the legacy tuple for agent 1, so stop
  command ids, stop markers and stop evidence written for agent 1 are
  identical to the predecessor's.
- Machine admission `Reservation` records gain an optional `agent_no`,
  omitted for agent 1. `Reservation` is not `deny_unknown_fields`
  (`account_admission.rs:78`), so a predecessor reads both shapes.
- On the Machine, `session-agents/` is empty in production. Even when the
  harness has populated it, no predecessor scanner reads that root. Legacy
  slot files keep their schemas: `WorkerExit` and the donor sidecar at 1,
  stop markers at v1–v3.
- A legacy stop marker that a predecessor writes during a rollback concerns
  agent 1 only, which is the correct scope when R2 returns.
- Rolling the Machine back across the pin follows the runbook's retained
  generation rollback.

**R3 → predecessor Web.** The predecessor ignores unknown `sessionUpdate`
values, and S1 writes no marker in production.

**Later phases.** S3 adds no agent data. S2 is the first writer of
`agent_switched`, schema-2 MCP placement, agent ≥ 2 rows and segments,
non-legacy `agent_nos` and new-namespace journals; its rollback target, S3,
contains every S1 reader. So no admissible rollback meets data its target
cannot read, as chg-y04py9 invariant 7 requires.

## Delta

### ADDED req-sg1a01: Session agents mirror the projection until the strict check

Every session has a `session_agents` row per agent, keyed by
`(session_id, agent_no)`, with exactly one `active` row, plus one activation
segment per activation. Agent 1 is backfilled from `sessions`. Until a
strict-check release, the `sessions` agent columns are authoritative. Every
writer of an agent column, on both backends, updates the active agent row in
the same transaction, and a structure test rejects any writer outside that
inventory. An idempotent startup reconciler inserts missing agents and
segments and copies drifted projection values, including rows written by a
rolled-back Controller. Restore projects the active agent number, and the
durable-store copy covers the new tables.

- Verified-by: test:components/store/src/store/session_agents.rs::agent_one_is_backfilled_and_mirrors_every_projection_writer
- Verified-by: test:components/store/src/store/session_agents.rs::reconciler_repairs_rows_written_by_a_rolled_back_controller
- Verified-by: test:components/store/src/store/session_agents.rs::restore_projects_the_active_agent_number
- Verified-by: test:components/store/src/store/copy.rs::copy_contract_covers_the_complete_migrated_schema

### ADDED req-sg1a02: Runtime frames carry the launching agent's number

`StartSession`, `WorkerSnapshot`, worker events and crashed-worker drain
frames carry an optional `agent_no`, omitted for agent 1. The Machine binds
each worker handle to the verified agent of the launch that spawned or
adopted it and stamps that value; it never trusts a worker-reported value.
The Controller refuses a frame, snapshot or placeholder from a non-active
agent before any projection, account signal, turn end or uncertain-effect
record. For every session with a reported launch, it requires agent number,
Provider, account and execution binding to match; release pins remain
reconcilable.

- Verified-by: test:src/remote_runtime.rs::frames_from_a_retired_agent_are_rejected
- Verified-by: test:src/remote_runtime/highwaters.rs::retired_agent_turn_end_and_uncertain_effect_are_not_recorded
- Verified-by: test:src/core/hub_provider_pins.rs::default_account_snapshot_with_another_agent_identity_is_rejected

### ADDED req-sg1a03: Native conversations are attributed to their agent

Native roots, subagent observations and transcript anchors record their
agent. Legacy subagent events are attributed through the session's agent
activation segments, so an agent that is switched back keeps every segment.
A root is released only by a change within its agent; an agent advance
releases nothing and never adds the retired agent's native id to the
cleared-native fence. Purge enqueue, rearm, purge `operation_id`, child-UUID
guards and fork scopes use the attributed agent's Provider and account.
Reference checks consider every agent of every surviving session.

- Verified-by: test:components/store/src/store/native_conversation_purges/tests.rs::agent_advance_is_not_a_native_release
- Verified-by: test:components/store/src/store/native_conversation_purges/tests.rs::purge_scope_uses_each_agents_provider_and_account
- Verified-by: test:components/store/src/store/native_conversation_purges/tests.rs::switch_back_segments_attribute_legacy_subagent_events
- Verified-by: test:components/store/src/store/native_conversation_purges/tests.rs::references_cover_retired_agents
- Verified-by: test:src/core/runtime_epoch_fence.rs::advance_does_not_blocklist_the_retired_native_id

### ADDED req-sg1a04: Full Clear discards every agent's native conversation

A full Clear releases and enqueues the roots and attributed child ids of
every agent of the session, each under that agent's scope. It clears every
agent's native id and records each discarded id in the cleared-native fence,
all in the one transaction that deletes the transcript, so no switch back
resumes cleared history. The rollover and fork reset discard only the active
agent's context. The store returns the merged fence, which the Hub installs.
The fence holds at least `max(8, 2 × agent count)` ids.

- Verified-by: test:components/store/src/store/native_conversation_purges/tests.rs::clear_releases_every_agents_native_conversations_under_their_own_scope
- Verified-by: test:src/core/clear_conversation.rs::hub_installs_the_merged_fence_returned_by_clear

### ADDED req-sg1a05: Purge guards and retention cover retired agents

On both backends, a hard purge or expired prompt-dispatch purge waits while
an uninstall of any agent's Plugin is unfinished. Auth-generation pins,
including both retention adapters' Controller inputs, and Plugin package
generation retention, including the catalog retention pass, include every
agent of every unpurged session.

- Verified-by: test:components/store/src/store/session_lineage/pg.rs::purge_waits_for_uninstall_of_any_agent_provider
- Verified-by: test:components/store/src/store/prompt_dispatches.rs::expired_dispatch_purge_waits_for_any_agent_provider_uninstall
- Verified-by: test:components/store/src/store/auth_generation_retention.rs::retired_agents_pin_their_auth_generation
- Verified-by: test:components/server-runtime/src/server/background_jobs/auth_retention.rs::named_retention_includes_retired_agent_pins
- Verified-by: test:components/server-runtime/src/server/background_jobs.rs::catalog_retention_keeps_retired_agent_digests

### ADDED req-sg1a06: Machine journals are keyed by session and agent

Machine protocol 73 advertises session agents. Agent 1 keeps the legacy
session-keyed worker-exit, donor, stop and preparation files in their
existing formats. Agents ≥ 2 use versioned files under a separate
`session-agents/` root that no older scanner reads, with preparations keyed
by session, operation and agent. These files outlive session deletion exactly
as the legacy files do. Keyed by session and agent:
- quiescence and admission reservations;
- worker-holder lookup and stop claims;
- worker-exit settlement, unit-gone confirmation and exit scans;
- the active worker binding and previous-exit verification.

Stop command ids include the agent above agent 1 and keep the legacy hash
for agent 1. Stop quiesce and stop recovery compare the stop's agent with the
session's durable current agent: a current-agent stop behaves as today, and
a retired-agent stop is recorded, fenced and acknowledged without cancelling
or recycling the session. An agent advance does not touch the session
deletion, incarnation or cleanup namespaces.

- Verified-by: test:components/machine/src/machine_plugins/account_stop/worker_exit.rs::journals_are_scoped_by_session_agent
- Verified-by: test:components/machine/src/machine_plugins/account_stop/worker_exit.rs::agent_one_keeps_the_legacy_slot_formats
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::agent_journals_survive_delete_session_during_revocation
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::startup_stop_recovery_of_a_retired_agent_never_recycles_the_session
- Verified-by: test:components/machine/src/account_admission/tests.rs::retired_agent_stop_claims_only_its_own_reservation
- Verified-by: test:components/wire/src/provider_account.rs::account_stop_command_id_keeps_the_legacy_hash_for_agent_one

### ADDED req-sg1a07: Agent identity changes only through a recoverable advance

The Machine refuses a declaration or ensure whose agent number, Provider or
account differs from the session's current agent. A declaration without an
agent number matches the current agent when its Provider and account do.

`AdvanceSessionAgent` carries the source and target agent references
(agent number, Provider and account; never auth generation or release pins,
which change within an agent), and the Machine journals them durably. It
requires the source to be the current agent, which is agent 1 when no
journal exists, and its worker tree to have exited, with default-account exit proven
from launch, worker, PID and unit state. It refuses an aborted operation,
answers an exact replay with the same receipt, and answers pre-effect
refusals distinctly. A committed advance clears the session's in-memory and
staged reset declarations.

The Controller holds an asynchronous per-session advance reservation and
persists the planned and stop-requested phases before writing the command.
It persists the Machine receipt on arrival. It aborts only from the planned
phase or through a durable Machine abort tombstone, never from a read-only
query. An abort names its session and also works for an agent-1 session
with no journal. Otherwise the Controller commits forward after disconnect
or either side's restart. The commit flushes buffered writes, then in one transaction
allocates the marker sequence and writes the new agent, the retirement, the
segment, the projection, the `agent_switched` marker and the committed
phase. Below protocol 73 the Controller launches no session whose active
agent is not 1.

- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::declare_refuses_agent_identity_change_without_advance
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::advance_requires_exited_tree_is_idempotent_and_survives_restart
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::abort_tombstone_refuses_a_late_advance_from_an_old_connection
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::advance_after_an_in_place_auth_transition_matches_the_current_agent
- Verified-by: test:src/remote_runtime/session_agent_advance.rs::advance_recovers_after_disconnect_and_either_restart
- Verified-by: test:components/store/src/store/session_agents.rs::advance_commit_is_atomic_on_both_backends

### ADDED req-sg1a08: Placement survives an agent advance

Split bindings and their keepers belong to the session. An advance keeps the
keeper and never closes it, and it is refused before any effect when the
target Provider cannot accept the binding's executor. A colocated account
change rebinds the finalized binding with every marker-attested field
unchanged. A first move to Antigravity direct-native attests the session's
existing worktree, dirty or not. It reuses an existing marker only with all
of its fields, and for an in-place marker also the workspace, source path and
inode, and refuses a foreign or missing one.

- Verified-by: test:components/server-runtime/src/server/execution/sessions.rs::split_binding_survives_agent_advance_and_close_stays_deletion_only
- Verified-by: test:components/server-runtime/src/server/colocated_preparation.rs::colocated_account_rebind_keeps_marker_identity
- Verified-by: test:components/store/src/session_workspace/colocated.rs::attest_existing_dirty_session_worktree

### ADDED req-sg1a09: Readers understand the agent switch marker

`agent_switched` is a non-destructive context boundary. Every Rust, SQL and
Web reader uses one of two owned predicates: destructive Clear, which the
marker is not, or context boundary, which includes Clear, rollover and the
marker. A structure test rejects marker literals elsewhere. History
boundary, renewal, answer-id, turn lookup, delegation delivery,
pinned-document, managed-call history, turn-cache and user-turn readers
recognise the marker. Timeline replacement, history drops, authority resets,
attention, plan and missing-turn reconciliation keep reacting to Clear only.
A resumed native context counts as holding a user turn. The marker is
session activity but not turn activity. Turn-cache resume attribution
compares a turn only with the previous turn of the same agent, resets after
a non-resuming activation, and classifies a resuming switch-back as an agent
switch. New `_v2` partial indexes
cover it; the predecessor indexes stay. Experiment assignments, MCP call
facts, turn cache facts and cache events record their agent; metrics join
the agent; and each session keeps one assignment per experiment until S2.
MCP binding policies decode an agent-scoped placement. The Web shows the
marker as a boundary.

- Verified-by: test:components/store/src/context_rollover.rs::agent_switched_is_a_context_boundary
- Verified-by: test:components/store/src/context_rollover.rs::no_marker_literal_outside_the_clear_and_boundary_owners
- Verified-by: test:src/core/runtime_reconciliation.rs::agent_switch_after_a_completed_turn_is_not_an_interruption
- Verified-by: test:components/store/src/store/turn_cache_facts/tests.rs::resume_attribution_compares_turns_of_the_same_agent
- Verified-by: test:web/src/canonicalTimeline.test.ts::agent_switch_does_not_drop_earlier_history
- Verified-by: test:src/core/context_rollover.rs::history_boundary_and_renewal_pending_recognize_agent_switched
- Verified-by: test:src/core.rs::resumed_agent_switch_preserves_the_native_context
- Verified-by: test:components/store/src/store/sqlite/startup.rs::restore_index_reads_agent_switched_through_the_v2_index
- Verified-by: test:components/store/src/store/experiments/queries.rs::one_assignment_per_experiment_until_s2_and_metrics_join_the_agent
- Verified-by: test:components/server-runtime/src/server/mcp_bindings.rs::schema_two_placement_is_agent_scoped
- Verified-by: test:web/src/contextBoundaries.test.ts::agent_switched_marker_renders_a_boundary

### MODIFIED req-6d2x7p @ sha256:3a413ab4df6b: Native conversation purge is a fenced outbox

Native conversations of hard-purged sessions are removed through a durable
outbox row whose `operation_id` is derived deterministically from Machine,
Provider, account, source session and native ID. Provider and account are
those of the session agent the native ID is attributed to, not the session's
current agent.

- A claim moves the row to `purging` only after rechecking every reference
  across every agent of every surviving session in the scope.
  Pinned rows wait in non-terminal `deferred`.
- An expired claim is reconciled under the same operation ID, never a new
  one.
- Settle, release and backoff compare `expected_attempts`, so a stale attempt
  cannot release a newer claim.
- A writer attaching a native ID that is already `purging` gets a terminal
  conflict.
- Completed rows are pruned after 7 days, and only once the source session is
  gone.

- Verified-by: `test:components/store/src/store/native_conversation_purges/tests.rs::h4_transactional_purging_claim_blocks_reference_writers_until_reconciled`
- Verified-by: `test:components/store/src/store/native_conversation_purges/tests.rs::sqlite_r4_f5_prune_retains_completed_row_while_source_session_survives`
- Verified-by: `test:components/store/src/store/native_conversation_purges/tests.rs::purge_scope_uses_each_agents_provider_and_account`

### MODIFIED req-a8k2pj @ sha256:422740cc9ac0: Default vs named retention adapters

| Adapter | Scope | Request |
| --- | --- | --- |
| `AUTH_ADAPTER` | `default` only | `AuthRequest { provider_id, referenced }` |
| `NAMED_ACCOUNT_AUTH_ADAPTER` (`provider-account-auth-generation-retention`) | named only | `NamedAccountAuthRequest { provider_id, account_id, referenced, native }` |

- The default wire shape is unchanged so older Machines keep serving it.
- Both deny unknown fields, reject generation 0 and cap at `MAX_REFERENCED`.
- `NativeAuthRetention` is `KeepAll`, `ActiveNative{generation}` or
  `Portable{generation}`; the latter two require a positive generation in
  `referenced`.
- The Controller snapshots admission before session pins, requests every
  named account with a nonzero generation (even idle) and never drops a
  session pin; `Portable` applies only to a `Ready` account.
- Session pins come from every session agent, active or retired, of every
  unpurged session.

Source: `src/generation_retention.rs`,
`components/server-runtime/src/server/background_jobs/auth_retention.rs`.

- Verified-by: `test:src/generation_retention.rs::named_auth_request_requires_a_named_scope_and_pinned_admission_floor`
- Verified-by: `test:src/generation_retention.rs::auth_requests_bound_and_reject_generation_zero`
- Verified-by: `test:components/server-runtime/src/server/background_jobs/auth_retention.rs::named_auth_generation_retention_scopes_include_idle_accounts_and_never_drop_session_pins`
- Verified-by: `test:components/server-runtime/src/server/background_jobs/auth_retention.rs::named_retention_includes_retired_agent_pins`

### MODIFIED req-a8k2pk @ sha256:f1408b6639d8: Machine-side generation retention

- Kept: `referenced`; `runtime/current` and `materialized/current`; the latest
  envelope and reconciled generations; the two newest per tree; anything
  within `AUTH_GENERATION_GRACE` (24 h); live process homes; for named
  accounts, active worker journal pins and donors of every session agent,
  read from the legacy slot for agent 1 and the session-agent namespace
  otherwise.
- Removal uses a unique tombstone, runtime copy before materialized copy. A
  missing or invalid `current` link retires nothing.
- A named pass never creates or follows an account path (links refused),
  skips while a non-worker admission holder exists, and holds the account
  fence, observation guard and lifecycle lock.
- Native profiles are a separate lineage; pending login/logout defers them.

Source: `components/machine/src/machine_plugins/retirement/auth.rs`,
`components/machine/src/machine_plugins/native_profile/retention.rs`.

- Verified-by: `test:components/machine/src/machine_plugins/retirement/auth.rs::retire_auth_named_keeps_scope_current_reconciled_referenced_grace_and_live`
- Verified-by: `test:components/machine/src/machine_plugins/retirement/auth.rs::retire_auth_named_does_not_create_or_follow_an_account_path`
- Verified-by: `test:components/machine/src/machine_plugins/native_profile/retention.rs::native_profile_retirement_defers_pending_login_and_logout`
- Verified-by: `test:components/machine/src/machine_plugins/retirement/auth.rs::retire_auth_named_keeps_retired_agent_journal_pins`

### MODIFIED req-a8k2pm @ sha256:8a025efce920: Vault wipe and revocation receipts (CR-8)

- Wiping an account vault commits one `SignedOut` generation for every
  Provider in the scope; a replay does not advance it. Machines receive a
  sealed `Wipe` envelope.
- Stop fences go only to Machines holding the account's sandbox or replica.
- Revocation captures every session with any agent, active or retired, on
  the account. It records stop evidence per session agent and completes a
  session only when all its agents on the account are stopped. Stopping, or
  recovering the stop of, a retired agent never quiesces or recycles the
  active agent's worker.
- A revocation receipt reports `revoking`/`unconfirmed` until completion is
  durably recorded.

Source: `components/server-accounts/src/server/provider_accounts/portable/revocation.rs`,
`components/server-accounts/src/server/provider_accounts/revocation.rs`.

- Verified-by: `test:components/server-accounts/src/server/provider_accounts/portable/revocation.rs::the_vault_wipe_is_one_generation_and_replays_without_advancing`
- Verified-by: `test:components/server-accounts/src/server/provider_accounts.rs::revocation_receipt_projects_persisted_completion_only`
- Verified-by: `test:components/store/src/store/provider_accounts/revocation.rs::begin_revocation_captures_retired_agents_on_the_account`
- Verified-by: `test:components/machine/src/machine_broker/session_agents.rs::quiescing_a_retired_agent_leaves_the_active_agent_running`

### MODIFIED req-e10002 @ sha256:34871b9f8c45: Placement determines execution ownership

The runtime Machine hosts the Provider worker; split execution separately
binds an execution Machine, workspace and target lifetime. Native colocated
execution does not require a remote keeper. The target keeper, not the
transport connection, owns the split executor and its jobs. A lost keeper
requires a new admitted incarnation, not a restart under its old identity.
Placement belongs to the session: a session agent advance keeps the keeper
and the worktree, and Close is sent only when the session is deleted.

Source: `components/machine/src/execution_host.rs`,
`components/machine/src/machine_broker/worker_launch.rs`,
`src/worker/execution_launch.rs`.

- Verified-by: `test:components/server-runtime/src/server/execution/sessions.rs::split_binding_survives_agent_advance_and_close_stays_deletion_only`

## Verification

- Verified-by: check:check-compact
- Verified-by: test:src/remote_runtime/session_agent_advance.rs::harness_advances_a_dormant_session_end_to_end
- Verified-by: manual:Hawk — after S1-R1 and S1-R2, every session has exactly one active agent equal to its projection (drift counter zero), and rolling the Controller and Machine back to their predecessor releases and forward again needs no manual step
