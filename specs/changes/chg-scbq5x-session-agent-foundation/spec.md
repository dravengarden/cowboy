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

All file:line references are to this branch at `c69d0dbc0` (main plus the
approved chg-y04py9). The code survey found that agent identity is read from
the current `sessions` row, or keyed by session id alone, at every point
below. Each would misattribute, leak or purge another agent's data once a
session can hold two agents:

| Area | Where agent identity comes from today |
| --- | --- |
| Agent columns | `sessions` / `SessionMeta` (`components/store/src/model.rs:249-346`); `provider` and `provider_account_id` have no production UPDATE |
| Native tracking | `session_native_conversations` PK `(session_id, native_conversation_id)`, no Provider or account (`migrations/sqlite/0073_native_conversation_purges.sql:28-34`) |
| Native release | Any `agent_session_id` change releases and enqueues the old root under the row's current scope (`components/store/src/store/native_conversation_purges/writers.rs:393-455`) |
| Purge scope | `collect_purging_session_scope_*` reads `machine_id, provider, provider_account_id` from `sessions` (`writers.rs:220-283`) |
| Reference check | `s.provider = $2 AND s.provider_account_id = $3` (`native_conversation_purges/queries.rs:113-140`) |
| Child-UUID guard | Session's current scope (`writers.rs:676-740`) |
| Fork scopes | `session_fork:` source and destination scopes from `sessions` (`queries.rs:30-80`) |
| Purge guards | `operation.plugin_id = sessions.provider` (`session_lineage/pg.rs:646-675`; `prompt_dispatches.rs:340-358`) |
| Auth retention | `session_auth_generations` is a query over `sessions` (`components/store/src/store/auth_generation_retention.rs:25-27`) |
| Package retention | `deleted_session_generations` returns soft-deleted rows' Plugin digests (`components/store/src/store.rs:6215`) |
| Revocation | `SELECT id,machine_id FROM sessions WHERE owner_user_id=$1 AND provider_account_id=$2` (`components/store/src/store/provider_accounts.rs:537`); stop evidence PK `(owner, operation, session)` (`revocation/stops.rs:217`) |
| Cleared fence | `session_cleared_native:<session>`: list of up to 8 native ids (`src/core/runtime_epoch_fence.rs:141-200`) |
| Snapshot binding | Unbound default-account sessions skip the tuple check (`src/core/hub_provider_pins.rs:586-605`) |
| Machine journals | `sha256(session_id)` file names (`components/machine/src/machine_plugins/account_stop.rs:44`); `WorkerExit` `deny_unknown_fields`, `schema == 1` (`account_stop/worker_exit.rs:74,552`) |
| Quiescence | In-memory `account_quiesced_sessions: HashSet<String>` (`components/machine/src/machine_broker.rs:477`), rebuilt from stop markers at startup (`:3505-3606`) |
| Broker launch | In-memory `sessions: HashMap<String, StartSession>` (`machine_broker.rs:445`), overwritten by `mcp_launch::declare` (`machine_broker/mcp_launch.rs:442-468`) |
| Experiments | Assignment PK `(session_id, session_created_at_ms, experiment_id)`; insert conflict target the same (`components/store/src/store/experiments/queries.rs:261`) |
| MCP placement | `Placement { …, provider, … }`, `deny_unknown_fields` (`components/server-runtime/src/server/mcp_bindings.rs:52-62`); mismatch is `placement_changed` (`:175`) |
| Boundaries | `is_context_boundary` recognises `context_cleared` and `context_rolled_over` only (`components/store/src/context_rollover.rs:236`) |
| Indexes | Partial indexes list the markers in their predicates (`migrations/0086_wait_cache_observation.sql:31`, `migrations/sqlite/0060_wait_cache_observation.sql:22`, `migrations/0120_session_restore_projections.sql:2`, `migrations/sqlite/0095_session_restore_projections.sql:4`); SQLite pins them with `INDEXED BY` (`components/store/src/store/context_start.rs:123`, `components/store/src/store/sqlite/startup.rs:151`) |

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
| Re-keying Machine journals | (a) Rewrite every journal with an agent field; (b) agent 1 keeps the legacy session-keyed slot, agents ≥ 2 use a new namespace | (b). `WorkerExit` and the donor sidecar are `deny_unknown_fields`, and stop markers fail broker startup on unknown shapes (`machine_broker.rs:3505`). A predecessor must never meet a new shape in its own directories |
| Index evolution | (a) Recreate indexes with a wider predicate; (b) add `_v2` indexes, keep the old ones | (b). Dropping or redefining a name breaks a predecessor's `INDEXED BY` at prepare time and stops `load_restore_index` |
| Advance recovery | (a) Two-way rollback at any phase; (b) abort only before the Machine effect, then forward-only | (b). It mirrors `ReloadDispatchPhase::StopAttempted` (`reload_rollback.rs:8-20`), so an uncertain Machine effect is never undone blindly |
| Colocated account change | (a) New preparation; (b) rebind the finalized binding | (b). The marker attests session and preparation id, not the account (`components/store/src/session_workspace/colocated.rs:242-265`); a new `preparation_id` is `WorktreeConflict` (`:914-917`) |
| Split keeper on advance | (a) Close and re-prepare; (b) keep the session's keeper | (b). `closed.json` refuses any later Prepare for that session id (`components/machine/src/machine_cli/execution.rs:883-887`) |

## Decision & Invariants

### Architecture added by S1

1. **`session_agents` table** (PostgreSQL and SQLite, same migration pair).
   Columns: `session_id` (FK `sessions` ON DELETE CASCADE), `agent_no`
   (≥ 1), `state` (`active` | `retired`), `provider`, `provider_account_id`,
   `provider_version`, `provider_generation_digest`,
   `provider_auth_generation`, `provider_behavior`, `config_preferences`,
   `execution_binding`, `agent_session_id`, `first_seq` (event seq at which
   the agent became active; 0 for agent 1), `created_at_ms`,
   `retired_at_ms`. PK `(session_id, agent_no)`; unique partial index on
   `session_id WHERE state = 'active'`. The migration backfills agent 1 from
   every `sessions` row and carries a fixture (req-6d2w4d).
2. **Projection reconciliation.** In S1 the `sessions` columns stay
   authoritative. Every S1 writer of an agent column (insert, reload,
   repin, `agent_session_id`, colocated and split binding CAS, config
   preferences, native transition commit) also writes the active agent row in
   the same transaction. Controller startup runs an idempotent reconciler:
   insert agent 1 for sessions without agents; copy projection values onto
   the active row where they differ; set `agent_no = 1` defaults where a
   predecessor wrote rows. Drift is logged and counted, never refused (the
   strict check is a later release).
3. **`session_agent_advances` table**: `(session_id, operation_id)` PK,
   `from_agent_no`, `to_agent_no`, `phase` (`planned`, `stop_requested`,
   `machine_advanced`, `committed`, `aborted`), target agent JSON, timestamps;
   unique partial index on `session_id` for non-terminal phases.
4. **Agent columns on existing tables**, each `agent_no INTEGER NOT NULL
   DEFAULT 1` unless noted: `session_native_conversations`, `subagent_events`,
   `session_experiment_assignments`, `experiment_mcp_call_facts`,
   `turn_cache_facts` (nullable; NULL is a pre-S1 row of agent 1),
   `session_cache_events` (nullable, same rule). New table
   `provider_account_agent_stops (owner_user_id, operation_id, session_id,
   agent_no, value)` holds per-agent stop evidence.
5. **Machine protocol 73, `SESSION_AGENTS_PROTOCOL_VERSION`.** It is the
   next value after `RISK_PROFILE_PROTOCOL_VERSION = 72`
   (`components/wire/src/machine_protocol.rs:99`). It gates
   `AdvanceSessionAgent`, `QuerySessionAgent`, agent-scoped
   `QuiesceAccountSession` and any launch with `agent_no > 1`, through
   `command_unsupported_reason` (`src/remote_runtime/protocol_gate.rs:107`)
   and `minimum_protocol()` (`components/wire/src/machine_command_protocol.rs:11`).
6. **Machine session-agent namespace** at `<state_dir>/session-agents/`,
   outside `provider-auth/` so no existing scanner reads it. It holds:
   - `advances/<sha256(session)>.json`: `{schema: 1, session_id, agent_no,
     operation_id, from_agent_no}`, written with the same staged-fsync-rename
     discipline as the durable namespaces;
   - per-agent `worker-exits/`, `worker-donors/`, `account-stops/` and
     `preparations/` files named `<sha256(session)>-<agent_no>.json`, each
     wrapped as `{schema: 1, agent_no, record: <legacy shape>}`, for agents
     ≥ 2 only.

   Agent 1 always uses the legacy session-keyed files in their current
   formats.

### Invariants

1. S1 ships no reachable agent advance. Production state after S1 differs
   from today only by additive rows and columns equal to the projection.
2. Agent 1 is the legacy agent everywhere: legacy Machine journal slots,
   legacy setting formats (`session_cleared_native`, MCP `Stored` schema 1),
   absent `agent_no` on the wire. A predecessor never meets a new shape in a
   location it reads.
3. Native conversations, subagent observations, purges, reference checks,
   auth and package generation pins, revocation targets and stop evidence are
   attributed to the agent that produced them, never to the session's current
   projection.
4. An agent advance is never visible to a worker frame: frames carry a
   Machine-stamped `agent_no` and only the active agent's frames project.
5. Placement (Machine, workspace, worktree, split keeper) belongs to the
   session. Only the account authorization inside a colocated binding is
   agent-scoped.
6. Every S1 release is rollback-safe to its predecessor (see Migration).

### Findings and decisions

Each design-review finding chg-y04py9 assigns to S1, the code path verified
for it, and its decision.

**F1 `session_agents`, projection and copy coverage.** The agent columns are
written at insert (`components/store/src/store/session_metadata.rs:789-822`;
SQLite `sqlite/session_metadata.rs:202-214`; copies in
`provider_accounts/logins/native_admission.rs:203` and
`provider_accounts/portable.rs:44`), reload (`provider_reload.rs:212,370`),
binding CAS (`store.rs:2555`, `sqlite.rs:1565`, `colocated_binding.rs:210`),
config (`store.rs:5756`) and transition commit
(`native_admission.rs:780`). Decision: architecture items 1–2; each writer
joins the mirror write. `copy.rs` lists tables by hand and its test fails on
an unlisted one (`components/store/src/store/copy.rs:18-150,572-585`), so
`session_agents`, `session_agent_advances` and `provider_account_agent_stops`
are added there. Startup restore (`store/restore.rs:249`) keeps reading the
projection in S1.

**F2 `agent_no` on the runtime wire.** `StartSession` and `WorkerSnapshot`
are not `deny_unknown_fields` (`components/wire/src/runtime_wire.rs:94,544`).
Decision: add `agent_no: Option<u32>` (`skip_serializing_if = None`) to
both. On `StartSession` the Controller sends it only when the active agent
is not 1. On `WorkerSnapshot` the **Machine stamps it** from its advance
journal, as it stamps `incarnation`; it never trusts a worker-reported value.
Retained workers from the accepted bundle therefore need no change.
Absent means agent 1.

**F3 Native tracking and switch back.** Decision: keep PK
`(session_id, native_conversation_id)` and add `agent_no`; one native id
belongs to one agent. `track_agent_session_id_change_*`
(`writers.rs:393-519`) releases a root only when the change happens **within
the same agent**. An advance moves the session's current agent pointer; it
neither releases nor re-records roots, so the retired agent's root stays
unreleased and resumable. Switching back reactivates the retired agent's own
row and `agent_no` (chg-y04py9 invariant 2); it never creates a second agent
that adopts the same native id.

**F4 Purge, references, subagents, anchors and legacy events.** Decision:
- `collect_purging_session_scope_*` returns one scope per agent: that
  agent's Provider and account, filtered by `supports_native_conversation_purge`
  (`native_conversation_purges/mod.rs:239-241`), and the native ids
  attributed to it.
- Attribution: `session_native_conversations.agent_no`,
  `subagent_events.agent_no`, and for `transcript_anchors` `subagent:` keys
  and legacy `cowboy_subagent` events (`queries.rs:127-137`) the agent whose
  `[first_seq, next first_seq)` contains the row's seq. Pre-S1 anchors and
  legacy events are all agent 1.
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
guard (`session_lineage/pg.rs:646-675`) and the expired prompt-dispatch
purge (`prompt_dispatches.rs:340-358`) compare the uninstall's `plugin_id`
with `sessions.provider`. Decision: both match **any** agent's Provider, so a
purge waits while the Plugin of any agent, including a retired one, is being
uninstalled. Uninstall soft-deletion (`plugin_operations.rs:512-527`) still
targets sessions whose **active** agent runs the Plugin. A retired agent of
an uninstalled Plugin is recorded as not reactivatable; S2 enforces it.

**F7 Auth-generation and package retention.** Decision:
- `session_auth_generations` returns the union of the projection query and
  every `session_agents` row with a generation.
- The Controller's named and default retention maps
  (`components/server-runtime/src/server/background_jobs/auth_retention.rs:37-149`)
  take session pins from that store result, not only from Hub sessions
  (`plugin_api.rs:76`), so retired agents keep pins until the session is
  purged.
- `deleted_session_generations` (Plugin package digests, not auth) also
  returns retired agents' digests. Live Plugin retention adds every retired
  agent's digest.
- On the Machine, `resident_provider_auth_generations`
  (`components/machine/src/machine_broker/auth_generation_pins.rs:5-29`) is
  unchanged. Retired agents have no live launch, and the Controller's
  `referenced` set carries their pins.

**F8 Account revocation of retired agents.** Decision:
- `BeginRevocation` captures sessions whose **any** agent uses the account.
  `SessionTarget` gains `agent_nos`.
- Stop evidence per `(session, agent)` goes to
  `provider_account_agent_stops`.
- The legacy per-session row (`revocation/stops.rs:217`) is written once all
  the session's agents on that account are stopped, so the predecessor's
  readers see a complete session.
- A retired agent with no worker is stopped by an agent-scoped
  `QuiesceAccountSession` (protocol 73) that records its stop marker without
  touching the active agent. Today the Machine refuses a scope mismatch
  (`machine_broker.rs:2236-2266`).

**F9 Machine journals and `durable_active_worker_binding`.** Decision: item 6.
- `durable_active_worker_binding(session)` (`worker_exit.rs:477`) becomes
  `(session, agent_no)`. Agent 1 reads the legacy `WorkerExit` and donor
  sidecar; agents ≥ 2 read the versioned namespace.
- The donor sidecar's own rationale (`worker_exit.rs:112-116`) is the
  pattern: new data lives where a predecessor never decodes it.
- Quiescence has no journal. `account_quiesced_sessions` becomes a set of
  `(session, agent_no)`, rebuilt from both slots.
- The session-scoped deletion, incarnation and cleanup namespaces
  (`machine_broker/{deletions,incarnations,cleanups}.rs`) are not touched by
  an advance. The `Rebound` origin stays unwritten. Deleting a session also
  removes its agent namespace files.

**F10 Broker launch state.** `declare` overwrites the in-memory declaration
(`mcp_launch.rs:442-468`); `launch_adoption_changed`
(`machine_broker/worker_launch.rs:684`) does not compare Provider or account.
Decision: the agent identity `(agent_no, provider, provider_account_id)` of a
declaration is immutable outside an advance.
- A declaration or `EnsureSession` whose identity differs from the Machine's
  current agent is refused with `agent_identity_changed`.
- A declaration without `agent_no` matches the current agent when its
  Provider and account equal that agent's. A predecessor Controller can
  therefore keep running an already-advanced session.
- `verify_previous_worker_exit_locked` (`worker_exit.rs:1178`) applies within
  the agent.

**F11 Recoverable `AdvanceSessionAgent`.**
1. **Controller.** Under the Supervisor lifecycle lock, with the session
   dormant (`src/supervisor.rs:1216-1233`), it commits a `planned` advance and
   the target agent JSON. It then persists `stop_requested` before writing
   the Machine command, like `StopAttempted`.
2. **Machine.** `AdvanceSessionAgent { session_id, operation_id, from:
   AgentRef, to: AgentRef }` requires that the `from` agent's worker tree has
   exited (`WorkerExit.tree_exited`, or no worker and no unlaunched
   reservation) and that no account admission is held. It writes the advance
   journal, fsyncs, and answers `Advanced{receipt}`. A replay of the same
   operation answers the same receipt. A different operation while advanced
   answers `Conflict{current}`. Anything refused before the journal write
   answers `Refused{pre_effect: true}`.
3. **Controller commit.** In one store transaction it activates the new
   agent, retires the old one, updates the projection and writes the
   `agent_switched` marker (F14). It advances the context generation of the
   runtime epoch fence and marks the advance `committed`.
4. **Recovery.** After a disconnect, a Controller restart or a Machine
   restart, the Controller replays the same operation or sends
   `QuerySessionAgent`.
   - It aborts only from `planned`, or with a pre-effect refusal or a query
     showing the `from` agent and no record of the operation.
   - Once the Machine has advanced, it commits forward.
5. **Machine rollback below 73.** The Controller sees the negotiated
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
  `worktree_incarnation`, workspace and mode stay the same. The marker is
  unchanged because it attests session and preparation only. Before spawn,
  `verify_colocated_launch` (`colocated.rs:784`) re-verifies it read-only,
  and `validate_colocated_launch` (`machine_broker/worker_launch.rs:774-803`)
  requires the new account's projected home.
- **Antigravity → another Provider.** The new agent's binding is `None` and
  `cwd` stays the session worktree. The retired agent keeps its colocated
  binding for reactivation, which re-verifies the marker.
- **Another Provider → Antigravity direct-native.** On the first such
  advance, a new Machine action `AttestExistingColocated` (protocol 73)
  writes the marker for the session's existing worktree on branch
  `cowboy/<session>`, or the in-place marker. Dirty content is allowed
  because it is the session's own work; `prepare_attested` refuses it today
  (`colocated.rs:940-945`). An existing marker that matches the session is
  reused with its `preparation_id`. Any other existing marker, a foreign
  branch or a missing worktree is `WorktreeConflict`, and the advance aborts
  before its Machine effect.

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

**F14 `agent_switched` marker and boundary predicates.**
- Schema: `Event::Update` with `{sessionUpdate: "agent_switched", at,
  before, fromAgent, toAgent, provider, providerAccountId, resumesNative}`.
  A new top-level `kind` would be dropped by older readers
  (`components/store/src/agent_model.rs:55-78`).
- `is_context_boundary` includes it.
- `HistoryBoundary::from_event` (`src/core/context_rollover.rs:94-103`)
  maps it to `Known(None)`: it is not a rollover commit.
- `renewal_pending` (`:320-347`) returns `false` at it.
- `current_context_has_user_message` (`src/core.rs:186-205`) returns
  `resumesNative` at it. The live proof upkeep in `hub_events.rs:387-395`
  sets the same value.
- `RestoreIndexRow::context_has_user_message`
  (`components/store/src/store/restore.rs:61`) treats `agent_switched` with
  `resumesNative = true` as a user turn.

**F15 Boundary indexes and `INDEXED BY`.** Decision: add
`events_context_boundary_v2_idx` and `events_session_context_marker_v2_idx`.
- Their predicates add `agent_switched`, and the marker index adds the
  `resumesNative` expression as a key column so the restore subquery stays
  covering.
- S1 queries name the v2 indexes, with `IN` lists textually identical to the
  v2 predicates, because SQLite only proves partial-index use from matching
  terms.
- The v1 indexes and their queries' predecessors stay untouched. Dropping
  them is a later cleanup release, after no admissible rollback target
  names them.

**F16 Experiment assignment keys.** Decision: add `agent_no`, a unique index
`(session_id, session_created_at_ms, agent_no, experiment_id)` and a partial
unique index `(session_id, session_created_at_ms, agent_no, layer) WHERE
arm_id IS NOT NULL`.
- S1 inserts with the new conflict target. The legacy PK and
  `idx_sea_one_effective_per_layer` stay, so a predecessor's `ON CONFLICT
  (session_id, session_created_at_ms, experiment_id)` still resolves.
- S2's migration drops the legacy keys; its rollback target, S3, already
  uses the new target.
- Readers filter assignments by the active agent.
- `experiment_mcp_call_facts` gains `agent_no` for attribution; its PK is
  unchanged. Reports read the fact's own `provider`, not `s.provider`.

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

**F19 Cleared-native fence by agent and Clear vs retained conversations.**
Native ids are unique across agents, so the session-scoped list
(`runtime_epoch_fence.rs:141-200`) stays in its legacy string format.
- An advance never adds the retired agent's native id, unlike rollover's
  `reset_context` (`src/core.rs:3555-3610`), so the retired agent can resume.
- Frames from a non-active agent are rejected by `agent_no` before the
  native-id test, including `broker-*` placeholders whose launch names
  another agent.
- **Clear** discards the conversation for every agent. In its single
  `ClearEvents` transaction (`components/store/src/store/session_metadata.rs:291-347`):
  - it releases and enqueues every agent's roots and attributed child ids,
    each under its own scope;
  - it nulls every agent's `agent_session_id`;
  - it records each discarded id in the fence.

  This keeps a later switch back from resuming history the owner cleared.
  With only agent 1 this equals today's behaviour (`writers.rs:521-577`).

**F20 Usage, cache and telemetry.** `turn_cache_facts` copies Provider and
account from `sessions` (`turn_cache_facts/queries.rs:441-444`), and
`session_cache_events` records them (`store/cache_events.rs:50-77`).
Decision: both also record `agent_no`. `provider_usage_events` carries no
session id, and `telemetry_binding_journal` is a singleton; neither changes.
`sessions.last_usage` stays a projection of the active context; S2 resets it
on a switch.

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
- **`agent_no` on `WorkerSnapshot`.** It is Machine-stamped rather than
  worker-reported, so retained workers need no rebuild (F2).
- **Default-account binding equality.** It is an enforcement gap, not an
  inequality bug (F18).

None of these changes a chg-y04py9 decision. S1 is rollback-safe without
amending it.

## Migration / Compatibility

### Releases

| Release | Output | Content |
| --- | --- | --- |
| **S1-R1** | `cowboy-controller-release` | Migrations (PostgreSQL `0122_session_agents.sql`, SQLite `0097_session_agents.sql`, registered in `src/migration_policy.rs`), mirror writes and reconciler, agent-aware retention, purge, references, guards, revocation, read-side markers, v2 indexes, experiment and MCP readers, snapshot equality, frame `agent_no` admission, advance driver reachable only from tests |
| **S1-R2** | Machine resident release | Protocol 73, the `session-agents/` namespace, broker agent identity, `AdvanceSessionAgent`, `QuerySessionAgent`, `AttestExistingColocated`, agent-scoped quiesce, Machine-stamped `agent_no` |
| **S1-R3** | `cowboy-web-release` | `contextBoundaries.ts` renders `agent_switched` as a boundary and `derive.ts` resets its message cursor there (today the unknown update falls to `default: break` at `web/src/derive.ts:339` and the next chunk can merge into the previous message) |

R1, R2 and R3 are independent and may ship in any order.

For R2, the worker bundle is unaffected, because workers ignore `agent_no`
and never report it. `cowboy-machine-host-release` is therefore the intended
output. If its retained-worker admission refuses the wire source change, R2
needs `cowboy-machine-release` under separate maintenance acceptance, which
the planner arranges.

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
- No existing setting is written in a new format while the active agent is 1
  (Invariant 2). No new command reaches a Machine, and the additive
  `StartSession` field is absent for agent 1.
- What the predecessor writes after a rollback (sessions without agent rows,
  changed native ids, `agent_no` defaults) is exactly what the R1 reconciler
  repairs on roll-forward, because the projection is authoritative.
- The one-time PostgreSQL-to-SQLite copy run by a predecessor against a newer
  schema refuses on the table-set check (`copy.rs:440-449`). It fails closed
  and does not lose data.

**R2 → predecessor Machine.**
- No production advance exists, so `session-agents/` is empty. Even when the
  harness has populated it, no predecessor scanner reads that root.
- Legacy slot files keep their schemas: `WorkerExit` and the donor sidecar
  at 1, stop markers at v1–v3.
- The predecessor negotiates protocol 72, so the R1 Controller withholds
  every agent ≥ 2 launch and command (F11 step 5).
- A legacy stop marker that a predecessor writes during a rollback concerns
  agent 1 only, which is the correct scope when R2 returns.

**R3 → predecessor Web.** The predecessor ignores unknown `sessionUpdate`
values, and S1 writes no marker in production.

**Later phases.** S3 adds no agent data. S2 is the first writer of
`agent_switched`, schema-2 MCP placement, agent ≥ 2 rows and new-namespace
journals; its rollback target, S3, contains every S1 reader. So no
admissible rollback meets data its target cannot read, as chg-y04py9
invariant 7 requires.

## Delta

### ADDED req-sg1a01: Session agents mirror the projection until the strict check

Every session has a `session_agents` row per agent, keyed by
`(session_id, agent_no)`, with exactly one `active` row. Agent 1 is
backfilled from `sessions`. Until a strict-check release, the `sessions`
agent columns are authoritative. Each writer of an agent column updates the
active agent row in the same transaction, and an idempotent startup
reconciler inserts missing agents and copies drifted projection values,
including rows written by a rolled-back Controller. Both backends share the
contract, and the durable-store copy covers the new tables.

- Verified-by: test:components/store/src/store/session_agents.rs::agent_one_is_backfilled_and_mirrors_every_projection_writer
- Verified-by: test:components/store/src/store/session_agents.rs::reconciler_repairs_rows_written_by_a_rolled_back_controller
- Verified-by: test:components/store/src/store/copy.rs::copy_contract_covers_the_complete_migrated_schema

### ADDED req-sg1a02: Runtime frames carry a Machine-stamped agent number

`StartSession` and `WorkerSnapshot` carry an optional `agent_no`. Absent
means agent 1. The Machine stamps snapshots from its advance journal and
never trusts a worker-reported value. The Controller projects a frame,
snapshot or `broker-*` placeholder only from the session's active agent, and
for every session with a reported launch it requires agent number, Provider,
account and execution binding to match. Release pins remain reconcilable.

- Verified-by: test:src/remote_runtime.rs::frames_from_a_retired_agent_are_rejected
- Verified-by: test:src/core/hub_provider_pins.rs::default_account_snapshot_with_another_agent_identity_is_rejected

### ADDED req-sg1a03: Native conversations are attributed to their agent

Native roots, subagent observations, transcript anchors and legacy subagent
events are attributed to the agent that produced them, by column or by the
agent's event-sequence segment. A root is released only by a change within
its agent; an agent advance releases nothing and never adds the retired
agent's native id to the cleared-native fence. Purge enqueue, purge
`operation_id`, child-UUID guards and fork scopes use the attributed agent's
Provider and account. Reference checks consider every agent of every
surviving session.

- Verified-by: test:components/store/src/store/native_conversation_purges/tests.rs::agent_advance_is_not_a_native_release
- Verified-by: test:components/store/src/store/native_conversation_purges/tests.rs::purge_scope_uses_each_agents_provider_and_account
- Verified-by: test:components/store/src/store/native_conversation_purges/tests.rs::references_cover_retired_agents
- Verified-by: test:src/core/runtime_epoch_fence.rs::advance_does_not_blocklist_the_retired_native_id

### ADDED req-sg1a04: Clear discards every agent's native conversation

Clear releases and enqueues the roots and attributed child ids of every
agent of the session, each under that agent's scope. It clears every agent's
native id and records each discarded id in the cleared-native fence, all in
the one transaction that deletes the transcript, so no switch back resumes
cleared history.

- Verified-by: test:components/store/src/store/native_conversation_purges/tests.rs::clear_releases_every_agents_native_conversations_under_their_own_scope

### ADDED req-sg1a05: Purge guards and retention cover retired agents

A hard purge or expired prompt-dispatch purge waits while an uninstall of
any agent's Plugin is unfinished. Auth-generation pins, including both
retention adapters' Controller inputs, and Plugin package generation
retention include every agent of every unpurged session.

- Verified-by: test:components/store/src/store/session_lineage/pg.rs::purge_waits_for_uninstall_of_any_agent_provider
- Verified-by: test:components/store/src/store/prompt_dispatches.rs::expired_dispatch_purge_waits_for_any_agent_provider_uninstall
- Verified-by: test:components/store/src/store/auth_generation_retention.rs::retired_agents_pin_their_auth_generation
- Verified-by: test:components/server-runtime/src/server/background_jobs/auth_retention.rs::named_retention_includes_retired_agent_pins

### ADDED req-sg1a06: Machine journals are keyed by session and agent

Machine protocol 73 advertises session agents. Agent 1 keeps the legacy
session-keyed worker-exit, donor, stop and preparation files in their
existing formats. Agents ≥ 2 use versioned files under a separate
`session-agents/` root that no older scanner reads. Quiescence, the active
worker binding and previous-exit verification are keyed by session and
agent. An agent advance does not touch the session deletion, incarnation or
cleanup namespaces.

- Verified-by: test:components/machine/src/machine_plugins/account_stop/worker_exit.rs::journals_are_scoped_by_session_agent
- Verified-by: test:components/machine/src/machine_plugins/account_stop/worker_exit.rs::agent_one_keeps_the_legacy_slot_formats

### ADDED req-sg1a07: Agent identity changes only through a recoverable advance

The Machine refuses a declaration or ensure whose agent number, Provider or
account differs from the session's current agent. A declaration without an
agent number matches the current agent when its Provider and account do.
`AdvanceSessionAgent` requires the previous agent's worker tree to have
exited and journals the advance durably before answering. It is idempotent
per operation and answers pre-effect refusals distinctly.

The Controller persists the planned advance and its stop-requested phase
before writing the command. It aborts only before a Machine effect is
possible, and otherwise commits forward after disconnect or either side's
restart. The commit activates the new agent, retires the old one and writes
the projection, the `agent_switched` marker and the epoch advance in one
transaction. Below protocol 73 the Controller launches no session whose
active agent is not 1.

- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::declare_refuses_agent_identity_change_without_advance
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::advance_requires_exited_tree_is_idempotent_and_survives_restart
- Verified-by: test:src/remote_runtime/session_agent_advance.rs::advance_recovers_after_disconnect_and_either_restart
- Verified-by: test:components/store/src/store/session_agents.rs::advance_commit_is_atomic_on_both_backends

### ADDED req-sg1a08: Placement survives an agent advance

Split bindings and their keepers belong to the session. An advance keeps the
keeper and never closes it, and it is refused before any effect when the
target Provider cannot accept the binding's executor. A colocated account
change rebinds the finalized binding with its preparation identity and
marker unchanged. A first move to Antigravity direct-native attests the
session's existing worktree, dirty or not, and refuses a foreign or missing
one.

- Verified-by: test:components/server-runtime/src/server/execution/sessions.rs::split_binding_survives_agent_advance_and_close_stays_deletion_only
- Verified-by: test:components/server-runtime/src/server/colocated_preparation.rs::colocated_account_rebind_keeps_marker_identity
- Verified-by: test:components/store/src/session_workspace/colocated.rs::attest_existing_dirty_session_worktree

### ADDED req-sg1a09: Readers understand the agent switch marker

`agent_switched` is a context boundary. History boundary, renewal and
user-turn predicates, the restore projection and the boundary queries all
recognise it, and a resumed native context counts as holding a user turn.
New `_v2` partial indexes cover it; the predecessor indexes stay. Experiment
assignments, MCP call facts, turn cache facts and cache events record their
agent. MCP binding policies decode an agent-scoped placement. The Web shows
the marker as a boundary.

- Verified-by: test:components/store/src/context_rollover.rs::agent_switched_is_a_context_boundary
- Verified-by: test:src/core/context_rollover.rs::history_boundary_and_renewal_pending_recognize_agent_switched
- Verified-by: test:src/core.rs::resumed_agent_switch_preserves_the_native_context
- Verified-by: test:components/store/src/store/sqlite/startup.rs::restore_index_reads_agent_switched_through_the_v2_index
- Verified-by: test:components/store/src/store/experiments/queries.rs::assignments_are_keyed_by_agent_and_keep_the_legacy_conflict_target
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
  session only when all its agents on the account are stopped; stopping a
  retired agent never quiesces the active one.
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
