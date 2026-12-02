# Stage 3: Cowboy-Hosted Swarm — Durable Multi-Agent Board, Owner-Paced Wakeup, Worktree Roster & Trusted Launch Policy

**Status**: Design Revision 3 (closes all 12 findings — 5 High, 5 Medium, 2 Low — from Rev 2 high-risk design review `call-62588e2aab73521c2b5d19ca`; ready for fix-confirmation review)  
**Scope**: Stage 3 (`feat/stage3-cowboy-swarm`) following Stage 1 (`docs/antigravity-d3-background-commands.md`, Machine protocol 57) and Stage 2 (`docs/antigravity-m3-complete-subagents.md`, Machine protocol 58, live-accepted on `antigravity 0.2.56`).  
**Out of scope**: Stage 4 (Target-hosted `run_workflow`) and native ACP `session/fork` support in `agy` upstream (handled cleanly via bounded transcript-snapshot handoff today, with forward-compatible hook for future native fork).

---

## 1. Problem Statement & Goals

Native Antigravity (`agy`) exposes a built-in Swarm surface (`swarm`, `post_message`, `read_board`, `swarm_wait`, `claim_next`) plus companion `swarm_pane` (Overview plan + screenshot timeline) and `swarm_monitor` (3-minute `schedule` cron stall watchdog). In Cowboy today (`hook.mjs:103-107`, `docs/antigravity-real-accounts-design.md:1572`), all of these built-ins are denied because:

1. **Wrong machine & empty workspace**: `agy` runs inside a unit-private empty directory on the runtime Machine (OVH), not on the Target Machine (Hawk) where the user's Git repository lives.
2. **Process-bound lifetime violates OVH hibernation**: Native swarm workers and `swarm_wait` / `schedule` monitors live inside one `agy` process tree, which Cowboy hibernates on idle (`MemoryMax=8G`) and stops on turn end (`Ledger` invariant: no Target Machine execution outside an active turn).
3. **No durable shared state or observability**: Native `.system_generated/swarm/plan.json` and in-process message boards are invisible to Cowboy's Controller, Web/Desktop UI, crash recovery, Clear/Delete fences, and provider-account controls.
4. **No safety or resource-cap enforcement**: Unbounded worker spawning, recursive helpers, or peer `@mention` ping-pong loops would exhaust OVH memory and consumer account quotas.

**Goals of Stage 3**:
- Deliver **Cowboy-Hosted Swarm** as a Controller-owned, durable multi-agent orchestration layer over Cowboy's existing execution, worktree (`Action::Prepare`), and durable notice-delivery primitives.
- **Zero `cowboy-execution-host` or `executorDigest` changes**: Reuse existing Target Machine `Action::Prepare` (protocol 54 `base_session_id` + `include_uncommitted`) and `Action::Close`. Add one additive trusted worker launch gate (`SWARM_LAUNCH_POLICY_PROTOCOL_VERSION = 59` on `MACHINE_PROTOCOL_VERSION`) so Swarm worker permissions, read-only enforcement, depth limits, and extension allowlists travel through trusted launch input (`StartSession.swarm_policy` -> `--swarm-policy` -> 0600 execution `descriptor`), never optional Cowboy MCP.
- **Eliminate blocking `swarm_wait` turns and LLM monitor crons**: Replace blocking waits with **Owner-Paced Async Wakeup** (immutable `NoticeKind::Swarm` notices admitted through the active capacity gate when idle or on `TurnEnd`), and replace the native 3-minute `swarm_monitor` LLM worker with a **zero-token deterministic Controller Stall Watchdog**.
- **Fit cleanly inside `agy`'s 64 KiB MCP tool budget**: Expose a tight **2-tool MCP facade** (`Swarm` + `SwarmBoard`, ~2.2 KiB total schema) gated dynamically via `cowboy_status` / `capabilities.experimental.cowboySwarm`.
- **Full SQLite + PostgreSQL parity**, crash-safe single-driver `PreparationV1`, non-circular confirmed cleanup, unified machine-wide child capacity caps (shared atomically with Stage 2 Tier B subagents via one common store helper), and first-class Web/Desktop Swarm Pane UI (Overview + Roster + Live Board + Owner steering).

---

## 2. Architecture Overview

### 2.1 Relationship to Stage 2 (M3 Durable Subagents)

Stage 2 (`subagents`) and Stage 3 (`swarms`) are complementary orchestration layers that share Cowboy's underlying session, worktree, capacity-cap, child-isolation, and notice infrastructure without conflating their semantics:

| Dimension | Stage 2 — Durable Subagents (`M3`) | Stage 3 — Cowboy-Hosted Swarm |
|---|---|---|
| **Topology** | Strictly star-shaped depth-1 (Parent <-> Child) | Coordinator (`depth=0`) + named workers (`depth=1`) + helpers (`depth=2`) over a shared durable Message Board |
| **Communication** | Direct `SendSubagentMessage` + 1:1 completion notice to parent | Append-only `#seq` Message Board with channels, per-channel read cursors (`swarm_read_cursors`), `@mention` / `@all` routing, task queue (`claim_next`), and capacity-gated multi-member async wakeups |
| **Worker capabilities** | Leaf-only (`cowboy_execute` completely blocked on worker) | Scoped `swarm.*` board/roster actions allowed in worker `extension_broker.rs` + Controller `agent_api` (`depth=1` may spawn/manage own helpers; `depth=2` board-only) |
| **Workspace modes** | Tier A `inherit` (in-turn proxy); Tier B `share` / `branch` | Durable `inherit` (read-only snapshot worktree), `share` (clean HEAD worktree), `branch` (dirty working-tree worktree) |
| **Runtime identity** | `SessionMeta.subagent_parent_id` + `StartSession.subagent_policy` (protocol 58) | `SessionMeta.swarm_coordinator_id` + `SessionMeta.swarm_id` + `SessionMeta.swarm_member_id` + `SessionMeta.swarm_member_name` + `StartSession.swarm_policy` (protocol 59) |
| **Shared child guard** | Unified `Hub::is_orchestrated_child` / `SessionMeta::is_orchestrated_child` predicate covering subagents, swarm workers, and managed children across every external prompt & lifecycle gate | Same unified predicate (zero drift between Stage 2 and Stage 3 gate coverage) |
| **Machine capacity pool** | Shared `store::child_capacity::check_machine_child_caps_tx` helper (`MAX_ACTIVE_DURABLE_CHILDREN_PER_MACHINE = 8`, `MAX_TOTAL = 32`) serialized per `runtime_machine_id` across BOTH `subagent_sessions` and `swarm_members` | Same shared helper used on `swarm.add` AND `admit_swarm_wake_tx` (`waiting -> working`) |
| **Stall recovery** | 30 s reconciler settles stuck turns | 30 s reconciler settles stuck turns + drains deferred cap-blocked wakeups + recovers missed coordinator/worker wakeups + deterministic 180 s Stall Watchdog notice to coordinator (including hibernated coordinators) |

### 2.2 Component Boundaries

1. **Controller (`components/server-runtime/src/server/swarms.rs` + `swarms/reconcile.rs`)**:
   - Single source of truth for Swarm lifecycle, roster, message board, channels, per-channel read cursors, task queue, Overview plan, capacity-gated wakeups, turn/wakeup budgets, model switches, context-snapshot forks, and stall detection.
   - Reuses `execution::sessions::schedule` as the **sole driver** of `Action::Prepare` (same crash-safe `PreparationV1` contract as Stage 2 §5.3).
   - Integrates into `NoticeKind::Swarm` (`swarm-notice:<swarm_id>:<participant_id>:<wake_generation>`) in `managed_calls/notice_delivery.rs` with strictly immutable notice rows.
2. **Store (`components/store/src/store/child_capacity.rs`, `swarms.rs`, `migrations/0106_swarms.sql`, `migrations/sqlite/0081_swarms.sql`, plus Stage 2 `subagents/queries.rs` cap unification)**:
   - Additive tables (`swarms`, `swarm_members`, `swarm_messages`, `swarm_read_cursors`, `swarm_tasks`, `swarm_notices`), shared unified machine-cap helper (`child_capacity.rs`) wired into BOTH `subagents/queries.rs` and `swarms.rs`, `copy.rs` export/import, and both-sides retention hard-delete protection.
3. **Agent API (`components/server-agent-api/src/server/agent_api/swarm_actions.rs`)**:
   - Read-only `cowboy_read` helpers (`cowboy.swarm.status()`, `cowboy.swarm.board(...)`, `cowboy.swarm.models()`).
   - Mutating `cowboy_execute` actions (`swarm.add`, `swarm.post`, `swarm.read`, `swarm.claim`, `swarm.complete_task`, `swarm.model`, `swarm.kill`, `swarm.title`, `swarm.plan`, `swarm.close`) with strict server-side role/depth/immutable-ID ownership enforcement and idempotent `operation_id` replay.
   - Advertises `"swarm": { "enabled", "worktrees", "max_workers", "max_depth" }` in `agent_api::status` and `capabilities.experimental.cowboySwarm` in `cowboy mcp initialize`.
4. **Wire & Machine (`components/wire`, `components/machine`, `src/worker_execution/`, `src/remote_runtime.rs`)**:
   - Additive `StartSession.swarm_policy: Option<SwarmLaunchPolicy>` gated by `SWARM_LAUNCH_POLICY_PROTOCOL_VERSION = 59` (`MACHINE_PROTOCOL_VERSION = 59`).
   - Exhaustive `remote_runtime.rs` gate covering `EnsureSession`, `StartSession`, `RecoverExecutionSession`, and `ReadmitAccountSession`.
   - Machine broker verifies worker binary supports `--swarm-policy` (`ensure_worker_accepts_swarm_policy`) and passes it at spawn.
   - `cowboy-acp-worker` writes `descriptor.swarm_policy`, enforces `read_only_gate` when `!enable_write_tools`, and enforces the strict Swarm Worker extension allowlist in `extension_broker.rs`.
5. **Antigravity ACP Proxy (`components/provider-runtime/packages/antigravity-acp/`)**:
   - Compact 2-tool facade (`Swarm`, `SwarmBoard`) in `facade-tools.mjs` + `swarm-durable.mjs`.
   - `launch.mjs` parses `descriptor.swarm_policy` fail-closed before `initialize` (mutually exclusive with `descriptor.subagent_policy`).
   - `projection.mjs` & `hook.mjs` route `/swarm` and denied native swarm built-ins to `mcp_cowboy_Swarm` / `mcp_cowboy_SwarmBoard`, and remove the "swarm is unavailable" note when `swarm.enabled === true`.
6. **Web & Desktop UI (`web/src/`)**:
   - Filters `swarm_coordinator_id != null` sessions out of the top-level sidebar.
   - Surfaces a **Swarm** section inside Desktop/Mobile Tasks View (Overview Plan + Screenshot Timeline, Member Roster with Transcript / non-destructive Stop / destructive Kill controls, and Live Channel Board with Owner Compose Box).

---

## 3. Domain Model, Roles & Semantics

### 3.1 Swarm Lifecycle & Identity

- **Cardinality**: At most **one active Swarm** (`state IN ('active', 'closing')`) per coordinator session at a time. When a Swarm reaches `closed` (all members `killed`/`failed` AND `cleanup_state = 'confirmed'`), the coordinator may start a new Swarm later; historical `closed` swarms remain inspectable in read-only history.
- **Implicit Creation**: Calling `Swarm(action: "add" | "title" | "plan")` on an eligible coordinator session with no active Swarm atomically creates the Swarm (`swarm_id = "swm-" + 32 hex`, `state = 'active'`). Calling `Swarm(action: "status")` with no active Swarm returns `{ active: false, members: [], latest_seq: 0 }`.
- **Coordinator Eligibility** (fail-closed):
  - Must be an ordinary user-owned session (`!system`, `!meta.is_orchestrated_child()`, `binding.managed().is_none()`).
  - Must NOT be closing or trashed; provider account must be active (not disabled/suspended/revoking).
  - Confirmed session mode must be unrestricted (not `plan` mode; same `is_unrestricted_mode` check as Stage 2).
  - Target workspace must satisfy `binding.workspace.is_isolated_for(&coordinator_session_id)`, target Machine protocol `>= 54` (`FORK_WORKSPACE_MODE_PROTOCOL_VERSION`), and runtime Machine protocol `>= 59` (`SWARM_LAUNCH_POLICY_PROTOCOL_VERSION`).

### 3.2 Roster Names, Immutable Participant IDs, Sharding & Depth-2 Hierarchy

- **Immutable Participant Identity vs Reusable Display Name**:
  - Every non-coordinator member receives an immutable `member_id = "swm-m-" + 32 hex`. The coordinator's immutable participant ID is `"coordinator"` (and UI owner posts use `"owner"`, system notes use `"system"`).
  - **ALL authority, ownership, claim, cursor, notice, and post-idempotency keys store immutable `participant_id` (`member_id` or `"coordinator"`), NEVER the reusable `name`!** Display names (`name`, `spawned_by_name`, `claimed_by_name`, `sender_name`) are stored purely for rendering and resolved to the current active `member_id` at call time.
- **Member Name Grammar**: `^[a-z0-9][a-z0-9_-]{0,23}$`, explicitly forbidding `"all"`, `"coordinator"`, `"owner"`, `"system"`, and `"coordinator-*"`.
- **Reusing Killed Names**: Active/unconfirmed member names are unique per swarm via partial unique index `WHERE NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed')`. Once a member reaches `killed` (or `failed`) with `cleanup_state = 'confirmed'`, the name may be reused for a fresh worker with a new `member_id` and new conversation — and because all ownership/tasks/notices key on immutable `member_id`, the new worker **cannot** inherit the dead predecessor's helpers, claimed tasks, or stale notice slots!
- **Sharded Spawning (`n` or `tasks`)**:
  - Single worker: `add(name: "backend", brief: "...")` -> spawns `"backend"`.
  - Homogeneous copies: `add(name: "auditor", n: 3, brief: "...")` (`2 <= n <= 6`) -> spawns `"auditor-1"`, `"auditor-2"`, `"auditor-3"` (each validated `<= 24` chars).
  - Sharded targets: `add(name: "fix", tasks: ["pkg/a", "pkg/b"], brief: "...")` (`1 <= tasks.len() <= 6`) -> spawns `"fix-1"`, `"fix-2"`, combining each slice target with the shared `brief` and optionally creating linked `swarm_tasks` entries.
  - `n` and `tasks` are mutually exclusive.
  - All shards in one `add` call are admitted atomically in a single SQL transaction (all-or-nothing against capacity caps and name collisions) keyed by `(swarm_id, operation_id, shard_index)`.
- **Hierarchy & Ownership Matrix**:

| Action | Coordinator (`depth=0`) | Worker (`depth=1`) | Helper (`depth=2`) |
|---|---|---|---|
| `status` / `models` / `board.read` / `board.post` / `claim_next` / `complete_task` | Allowed | Allowed | Allowed |
| `add` | Allowed (creates `depth=1` worker, `spawned_by_id="coordinator"`) | Allowed (creates `depth=2` helper, `spawned_by_id=<self.member_id>`) | **Refused** (`max_depth_exceeded`) |
| `kill` | Allowed for **any** member | Allowed **only** for helpers where `spawned_by_id == <self.member_id>` | **Refused** |
| `model` | Allowed for **self** (next-turn) or any `waiting` member | Allowed for **self** (next-turn) or any `waiting` helper where `spawned_by_id == <self.member_id>` | **Refused** |
| `title` / `plan` / `close` | Allowed | **Refused** (`coordinator_only`) | **Refused** (`coordinator_only`) |

- **Helper Independence on Worker Kill**: Killing a `depth=1` worker does **NOT** kill helpers it spawned (`spawned_by_id == worker.member_id`), matching native Antigravity (`killing a worker does not kill its helpers`). Orphaned helpers remain killable by Coordinator and are always cleaned up on Swarm `close`, Coordinator Clear, Coordinator Delete, or Account Revocation.

### 3.3 Workspace Modes (`inherit` | `share` | `branch`) — Zero Target-Executor Changes

Cowboy's `cowboy-execution-host` isolates every session in its own Git worktree via `Action::Prepare` (protocol 54), and `Action::Close` tears down that session's keeper and worktree. Sharing one mutable directory across concurrent sessions would violate `Ledger` isolation, `git index.lock` safety, and `Action::Close` ownership.

Therefore, Stage 3 maps all three native `workspace` modes cleanly onto existing `Action::Prepare` with **zero `cowboy-execution-host` or `executorDigest` changes**:

| `workspace` | `Action::Prepare` parameters | Default `enable_write_tools` | Intended Role & Guarantees |
|---|---|---|---|
| `"inherit"` *(default)* | `base_session_id: Some(spawner_session_id)`, `include_uncommitted: None` (snapshot of spawner's current working tree including uncommitted edits) | **`false`** (strictly read-only, enforced by Rust `read_only_gate`!) | Readers, reviewers, auditors, planners. Sees spawner's exact current files without write collisions; `Action::Close` is 100% independent. Requesting `read_only: false` with `"inherit"` is refused with `invalid_argument` (use `"share"` or `"branch"` for writable/test-running workers). |
| `"share"` | `base_session_id: Some(spawner_session_id)`, `include_uncommitted: Some(false)` (clean Git worktree from spawner's committed `HEAD`) | **`true`** (optional `read_only: true` allowed) | Parallel authors, builders, and test-running verifiers. Clean isolated branch `cowboy/<member_session_id>` in the shared Git object store. |
| `"branch"` | `base_session_id: Some(spawner_session_id)`, `include_uncommitted: None` (isolated Git worktree cloning spawner's committed + uncommitted changes) | **`true`** (optional `read_only: true` allowed) | Workers building on or verifying spawner's uncommitted edits. |

- **Landing Work Before `kill`**: `Swarm(action: "status")` and every worker's bootstrap context expose each member's `workspace_path` and `branch` (`cowboy/<member_session_id>`). Because all worktrees share the target repository's Git object store, Coordinator (or another member) can inspect diffs (`git diff HEAD..cowboy/<member_session_id>`) and merge/cherry-pick commits before calling `Swarm(action: "kill")`, which permanently tears down the worker's session and worktree.
- **No Privilege Escalation**: A `depth=1` worker whose own `enable_write_tools == false` **cannot** spawn a writable `depth=2` helper (`privilege_escalation_forbidden`). Similarly, a worker with `enable_mcp_tools == false` cannot spawn a helper with `enable_mcp_tools == true`.
- **Single-Driver Isolation Verification**: `execution/sessions.rs::verify_subagent_isolation` is generalized to `verify_child_workspace_isolation`, failing closed with `workspace_not_isolated` if `binding.workspace.is_isolated_for(session_id)` is false or `binding.workspace.cwd == spawner_cwd` for both Tier B subagents and Swarm members.

### 3.4 Model Switching (`action: "model"`) & Session Forking (`fork`)

#### Model Switching
- **Validation**: Validates requested `model` string (`1..=128` bytes) against the coordinator's confirmed `config_options` (`id == "model"`), reusing Stage 2's `validate_requested_model` so all members stay strictly within the same provider, account, and confirmed model catalog.
- **Two Explicit Modes (Other Member vs Self)**:
  1. **Switching another member** (Coordinator switching any member, or `depth=1` worker switching an owned helper with `spawned_by_id == self.member_id`):
     - Target member MUST be in `state == 'waiting'` (refuses `starting`, `working`, `stopping`, `failed`, `killed` with `member_not_waiting`).
     - Persists `swarm_members.model = Some(model)`, calls `hub.set_config_preference(&target_session_id, "model", Value::String(model))`, and if live dispatches `AgentCommand::SetConfigOption` (if hibernated, applies on next wake).
     - Appends a `system` board message (`Switched @<name> model to <model>` + optional `reason`).
     - If `resume != false`, marks `swarm_read_cursors.pending_wake_seq` for `"main"` and runs capacity-gated `admit_swarm_wake_tx` to wake the target on the new model.
  2. **Switching self** (Coordinator with `name` omitted/`"coordinator"`, or `depth=1` worker with `name` omitted/`<self>`):
     - Permitted **mid-turn** with explicit **"apply for next turn"** semantics (no `'waiting'` precondition, since the caller is mid-turn!).
     - Persists `swarm_members.model` (for workers) and `hub.set_config_preference(&self_session_id, "model", Value::String(model))`, dispatches `AgentCommand::SetConfigOption` when supported, appends a `system` board note, and does **not** self-wake.

#### Session Forking (`add(..., fork: "<member>" | "coordinator")`)
- **Truthful Current-Provider Behavior**: In Cowboy today (`components/server-runtime/src/server/session_context/fork.rs:8`), `FORKABLE_PROVIDERS = ["claude-code", "codex"]`; Antigravity (`agy`) does not yet expose a verified native ACP `session/fork`.
- **Two-Mode Fork Contract**:
  1. **Native fork path (future / forkable providers)**: Reserved when `provider` is in `FORKABLE_PROVIDERS` and source is idle at a confirmed native thread.
  2. **Transcript-snapshot handoff (`fork_mode = "transcript_snapshot"`, default for Antigravity today)**:
     - **Fork Authority Scope (Prevents Cross-Member / MCP / Channel Leakage)**:
       - Coordinator (`depth == 0`) may fork `"coordinator"` or any non-starting member of this `swarm_id`.
       - A `depth == 1` worker may fork **ONLY itself (`<self>`) or an owned helper (`spawned_by_id == self.member_id`)** — NEVER `"coordinator"` and NEVER an unrelated peer (`fork_source_forbidden`).
     - **Content Redaction**:
       - Reads the source session's durable `events` up to its latest completed turn sequence (`forked_before_seq`), projecting user messages, assistant text answers, and compact tool-call headers up to a hard cap of **`48 KiB`** UTF-8 (most recent completed turns prioritized, oldest truncated with an explicit marker).
       - When the target worker has `enable_mcp_tools == false`, strips all MCP and Matrix memory tool-result payloads (omitting external MCP/memory data from the snapshot).
       - Strips any `[Swarm]` board digest blocks belonging to channels not in the target worker's visible `channels_json`.
     - Persists `forked_from_participant_id`, `forked_from_session_id`, `forked_before_seq`, `fork_mode = 'transcript_snapshot'` on `swarm_members`, injects the fenced `<forked_context>` block into Turn 1 ahead of `brief`, and returns `fork_mode: "transcript_snapshot"` in the `add` response.

---

## 4. Message Board, Per-Channel Cursors, Tasks & Owner-Paced Wakeup Engine

### 4.1 Durable Append-Only Board, Channels & Per-Channel Read Cursors

- **Per-Channel Watermarks (`swarm_read_cursors`)**:
  - Every participant (`participant_id = "coordinator"` OR immutable `member_id`) has one row per channel it has participated in or been mentioned on: `(swarm_id, participant_id, channel) -> (last_read_seq, pending_wake_seq)`.
  - **Posting NEVER advances `last_read_seq`!** A board post updates ONLY the sender's `last_post_seq`, `last_post_at_ms`, and `swarms.last_activity_at_ms` — never marking earlier unread messages or mid-turn mentions as read.
  - **Channel-filtered and paginated reads advance cursors safely**:
    - `SwarmBoard(action: "read", channel: Some(c), since, limit)` returns up to `limit` (default 50, max 100) messages in channel `c` with `seq > since`, and advances `swarm_read_cursors(swarm_id, participant_id, c).last_read_seq = MAX(last_read_seq, highest_returned_seq_in_c)` — touching ONLY channel `c` and NEVER advancing past unread later pages!
    - `SwarmBoard(action: "read", channel: None, since, limit)` queries all channels visible to `participant_id` contiguously in `seq ASC` order (`seq > since LIMIT limit`), and advances `last_read_seq = MAX(last_read_seq, highest_returned_seq)` across all visible channels in `swarm_read_cursors` (guaranteed contiguous up to `highest_returned_seq` with zero gaps!).
    - A participant `P` has unread mentions iff `EXISTS (SELECT 1 FROM swarm_read_cursors WHERE swarm_id = $1 AND participant_id = $2 AND last_read_seq < pending_wake_seq)`.
- **Atomic Post Transaction**:
  - Executes inside one SQL transaction: verifies idempotency on `(swarm_id, sender_participant_id, operation_id)`, increments `swarms.next_message_seq`, updates `swarms.last_activity_at_ms = now`, inserts `swarm_messages`, updates sender's `last_post_seq`/`last_post_at_ms`, adds sender and explicitly mentioned targets to `channels_json` for non-`"main"` channels, and upserts `swarm_read_cursors(swarm_id, target_participant_id, channel).pending_wake_seq = MAX(pending_wake_seq, seq)` for each resolved mention target!
- **Bounds & Mentions**:
  - `body`: `1..=16_384` bytes; `channel`: `^[a-z0-9][a-z0-9_-]{0,31}$` (default `"main"`, max 32 channels/swarm); `screenshot`: optional `{ path (<= 512 B), caption (<= 256 B) }`.
  - Controller strips fenced code blocks and inline backticks before parsing `@handle`, unioned with optional explicit `mentions: string[]`.
  - `"@all"` expands to Coordinator + all `state NOT IN ('stopping', 'failed', 'killed')` members in that channel, excluding the sender. Self-mentions are stripped; unknown `@handles` are ignored.
  - Non-coordinator `@all` broadcasts are throttled by `swarms.last_all_mention_at_ms` (`>= 10_000 ms` apart; throttled posts still land on the board with `warning: "all_mention_throttled"` without advancing other targets' `pending_wake_seq`).

### 4.2 Task Queue (`claim_next`, Overview Plan & Kill/Fail Requeue)

- **Durable `swarm_tasks` Table**:
  - Coordinator creates tasks via `Swarm(action: "plan", plan: { goal, threads, tasks })` or sharded `Swarm(action: "add", tasks: [...])`.
  - Any member can call `SwarmBoard(action: "claim_next", channel?)` to atomically claim the oldest `pending` task matching its visible channel:
    - PostgreSQL: `WITH next AS (SELECT task_id FROM swarm_tasks WHERE swarm_id = $1 AND status = 'pending' ... ORDER BY created_at_ms ASC, task_id ASC LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE swarm_tasks SET status = 'in_progress', claimed_by_id = $2, claimed_by_name = $3, updated_at_ms = $4 FROM next WHERE ... RETURNING *`.
    - SQLite: single `BEGIN IMMEDIATE` transaction selecting `LIMIT 1` and updating `WHERE status = 'pending'`.
  - `SwarmBoard(action: "complete_task", task_id, summary)` validates `claimed_by_id == Some(actor.member_id)` (or Coordinator) before marking `completed`, and posts a concise board note.
  - **Orphaned Task Recovery**: Whenever a member enters `stopping`, `failed`, or `killed`, the transition transaction atomically resets all `swarm_tasks WHERE swarm_id = $1 AND claimed_by_id = $2 AND status = 'in_progress'` back to `status = 'pending', claimed_by_id = NULL, claimed_by_name = NULL` and appends a `system` board note (`Requeued N tasks from @<name>`).
- **Swarm Overview Plan (`swarms.plan_json`)**: Bounded (`<= 32 KiB`), schema-validated JSON `{ goal: { title, line }, threads?: [...], tasks?: { ... } }` owned by Coordinator (replacing `.system_generated/swarm/plan.json`).

### 4.3 Capacity-Gated Owner-Paced Async Wakeup & Immutable Notice Protocol

Swarm workers and Coordinator **never** block inside an open ACP turn waiting for board activity, and **`swarm_notices` rows are strictly immutable once created** so they compose 100% cleanly with `managed_calls/notice_delivery.rs`'s claim & `dispatch_started_at_ms` fencing protocol:

```mermaid
flowchart LR
    Post["Board Post #seq (@target in ch)"] --> Cursor["Atomic Tx: insert swarm_messages + set swarm_read_cursors.pending_wake_seq = #seq"]
    Cursor --> Busy{"Target working or notice in-flight?"}
    Busy -->|"yes"| WaitTurn["Coalesce in swarm_read_cursors only (never mutate in-flight notice)"]
    WaitTurn --> Settled["On TurnEnd (worker OR coordinator) or notice consumed"]
    Busy -->|"no (idle / waiting)"| Admit["Worker: admit_swarm_wake_tx (shared caps + budgets + plan-mode + account); Coordinator: create next notice"]
    Settled --> Admit
    Admit -->|"cap full / plan-mode"| Defer["Leave pending_wake_seq > last_read_seq; drain on next slot free"]
    Admit -->|"admitted"| Notice["Insert immutable swarm_notices (new wake_generation) + submit_automatic"]
    Notice --> Wake["NoticeKind::Swarm delivery -> fresh ACP turn with bounded digest"]
```

1. **Coalescing Before Notice Creation (Zero Mutation of In-Flight Notices)**:
   - While a target has an active turn (`working`, or Coordinator busy) OR has an unsettled `swarm_notices` row (`state IN ('enqueued', 'accepted')`), incoming posts ONLY advance `swarm_read_cursors.pending_wake_seq`. The existing `swarm_notices` row is **never** mutated in place!
   - Each target has at most ONE active (`state IN ('enqueued', 'accepted')`) notice at a time (`CREATE UNIQUE INDEX swarm_notices_one_active_idx ON swarm_notices (swarm_id, target_participant_id) WHERE state IN ('enqueued', 'accepted')`).
   - When the target becomes eligible for its next wakeup, Controller allocates a fresh monotonic `wake_generation` (`member.wake_generation += 1` or `swarms.coordinator_wake_generation += 1`), builds an immutable digest of all unread messages (`seq > cursor.last_read_seq` across channels with `last_read_seq < pending_wake_seq`, up to 12 messages / 8 KiB), inserts `swarm_notices(completion_id = "swarm-notice:<swarm_id>:<participant_id>:<wake_generation>", target_seq = max_pending_seq, state = 'enqueued')`, and hands that exact immutable `notice_text` to `hub.submit_automatic(...)`!
2. **Capacity-Gated Worker Wake Admission (`admit_swarm_wake_tx`)**:
   - Every `waiting -> working` transition for a Swarm worker MUST pass **`admit_swarm_wake_tx`**, which runs inside the **same serialized transaction** as `store::child_capacity::check_machine_child_caps_tx` (§4.4):
     - Verifies `swarms.state == 'active'`, provider account is active, and (if `member.enable_write_tools`) Coordinator's confirmed mode is unrestricted (not `plan` mode!).
     - Verifies `member.state == 'waiting'`, no active `swarm_notices` row for this `member_id`, and `EXISTS (swarm_read_cursors WHERE last_read_seq < pending_wake_seq)`.
     - Enforces `member.turn_count < swarms.max_turns_per_member` (default 30, max 100) and `swarms.total_wakeups < swarms.max_total_wakeups` (default 200, max 500).
     - Enforces `active_workers < MAX_ACTIVE_WORKERS_PER_SWARM (6)` AND unified `active_durable_children < MAX_ACTIVE_DURABLE_CHILDREN_PER_MACHINE (8)`.
     - Enforces `now - member.last_wake_dispatched_at_ms >= 2_000` cooldown.
     - **On admission**: CASes `member.state = 'working'`, increments `member.turn_count += 1`, `member.active_turn_seq += 1`, `member.wake_generation += 1`, sets `member.turn_start_post_seq = member.last_post_seq`, `member.last_wake_dispatched_at_ms = now`, increments `swarms.total_wakeups += 1`, and inserts the immutable `swarm_notices` row.
     - **On cap hit / cooldown / plan-mode fence**: leaves `member.state = 'waiting'` and `swarm_read_cursors.pending_wake_seq > last_read_seq` intact. Whenever ANY Swarm worker or Tier B subagent settles (`TurnEnd` / kill) or on the 30 s reconciler tick, Controller calls **`drain_deferred_swarm_wakes(runtime_machine_id)`** ordered by oldest unread `pending_wake_seq ASC` so deferred workers wake promptly as soon as a slot opens!
     - **On budget hit**: leaves `member.state = 'waiting'` and dispatches at most ONE `[Swarm Budget]` notice to Coordinator (which does not consume the worker cap).
     - **On durable dispatch failure** (e.g. account revoked / notice marked `unknown` terminal before reaching worker): reconciler rolls `member.state` back `working -> waiting` cleanly so no active slot is ever leaked.
3. **Claim-Safe Withdrawal on `board_read`**:
   - When participant `P` reads the board and reduces unread mentions so that zero channels have `last_read_seq < MIN(pending_wake_seq, notice.target_seq)`, Controller withdraws an un-dispatched `enqueued` `swarm_notices` row ONLY via the exact `notice_delivery.rs` withdrawal path (`hub.begin_notice_withdrawal` + `pending_commit_lock` + Hub queued-prompt removal + SQL CAS `WHERE state = 'enqueued' AND dispatch_started_at_ms IS NULL`). A row with `dispatch_started_at_ms IS NOT NULL` is NEVER mutated or withdrawn in SQL!
4. **TurnEnd Watcher (BOTH Workers AND Coordinator)**:
   - `swarms/reconcile.rs` subscribes to Hub `Event::TurnEnd` for **BOTH** `hub.is_swarm_worker(&session_id)` AND `hub.is_swarm_coordinator(&session_id)`:
     - **Worker `TurnEnd`**: Atomically settles `member.state: 'working' -> 'waiting'` (CAS on `active_turn_seq`), checks whether the worker posted during its turn (`last_post_seq <= turn_start_post_seq`) and if not appends a compact `system` board note mentioning `@<spawned_by_name>`/`@coordinator` with the worker's last reply preview, then checks `swarm_read_cursors` for deferred unread mentions (triggering `admit_swarm_wake_tx` if present) AND calls `drain_deferred_swarm_wakes(runtime_machine_id)` to wake any cap-deferred sibling!
     - **Coordinator `TurnEnd`**: Checks `swarm_read_cursors` for `participant_id = "coordinator"`; if `EXISTS (last_read_seq < pending_wake_seq)` and no active notice is in flight, immediately enqueues & dispatches ONE immutable `swarm-notice:<swarm_id>:coordinator:<coordinator_wake_generation>`!

### 4.4 Shared Unified Machine Capacity Helper (`store::child_capacity`)

To prevent concurrent Stage 2 Tier B starts and Stage 3 Swarm adds/wakes from racing past OVH's `MemoryMax=8G` envelope, Stage 3 extracts ONE shared store helper **`components/store/src/store/child_capacity.rs`** used by BOTH `components/store/src/store/subagents/queries.rs` (`admit_subagent_start`, `admit_subagent_turn`) AND `components/store/src/store/swarms.rs` (`admit_swarm_add`, `admit_swarm_wake_tx`):

- **Serialization Lock**:
  - **PostgreSQL**: Acquires `SELECT pg_advisory_xact_lock(hashtext('cowboy_machine_child_cap:' || $1))` scoped to `runtime_machine_id` inside the admission transaction (in addition to the per-owner `provider_account_registries` row lock), serializing concurrent admissions across BOTH features AND across different accounts sharing the same runtime Machine!
  - **SQLite**: Runs inside a `BEGIN IMMEDIATE` write transaction.
- **Unified Constants & Identical Predicates**:
  - `MAX_ACTIVE_DURABLE_CHILDREN_PER_MACHINE = 8`:
    - `COUNT(*) FROM subagent_sessions WHERE runtime_machine_id = $1 AND state IN ('starting', 'running')`
    - `+ COUNT(*) FROM swarm_members WHERE runtime_machine_id = $1 AND state IN ('starting', 'working')`
  - `MAX_TOTAL_DURABLE_CHILDREN_PER_MACHINE = 32`:
    - `COUNT(*) FROM subagent_sessions WHERE runtime_machine_id = $1 AND NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed')`
    - `+ COUNT(*) FROM swarm_members WHERE runtime_machine_id = $1 AND NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed')`
  - Per-Swarm bounds: `MAX_ACTIVE_WORKERS_PER_SWARM = 6`, `MAX_TOTAL_MEMBERS_PER_SWARM = 16` (using the exact same `NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed')` total predicate!).
- **Stage 2 Scope Alignment**: Stage 3 explicitly updates `components/store/src/store/subagents/queries.rs` & `types.rs` to delegate machine-cap checks to `child_capacity.rs` (replacing the subagent-only `MAX_ACTIVE_TIER_B_PER_MACHINE` / `MAX_TOTAL_TIER_B_PER_MACHINE` counts) and adds cross-feature concurrent admission tests.

### 4.5 Deterministic Controller Stall Watchdog (Replaces `swarm_monitor`)

Every 30 seconds, `swarms/reconcile.rs` runs three deterministic passes over every `active` swarm (zero LLM tokens, zero `schedule` cron):

1. **Missed-Wakeup & Deferred-Cap Recovery (Workers AND Coordinator)**:
   - Drains cap-deferred worker wakes via `admit_swarm_wake_tx` whenever machine/swarm active slots are available.
   - Recovers missed coordinator wakeups: if Coordinator has no active turn/queue (`!hub.session_has_pending_prompt_or_queue(coord_id)` and `status` is NOT `Busy`/`Starting` — **including hibernated/exited coordinators!**) AND has `swarm_read_cursors` with `last_read_seq < pending_wake_seq` for `>= 60 s` AND no active `swarm_notices` row, enqueues & dispatches one immutable coordinator notice (reviving Coordinator if hibernated).
2. **Stuck-Turn Reconciliation**:
   - Any member in `starting >= 90 s` (without an active `hub.has_swarm_start_in_flight(&session_id)` lease) fails cleanly with cleanup; any member in `working` with no Hub live/pending turn and no progress `>= 10 min` is reconciled via durable `events` history (same pattern as `subagents/reconcile.rs`).
3. **Global Quiescence Stall Notice** (`STALL_THRESHOLD_MS = 180_000` — 3 minutes):
   - Triggers iff:
     - All non-killed/non-failed workers are `waiting` (none `starting`/`working`/`stopping`), AND
     - Coordinator is idle (**`status` is `Running`, `Exited`/hibernated, or dormant — i.e., `status != Busy && status != Starting` — and `!hub.session_has_pending_prompt_or_queue(coord_id)`**), AND
     - No unsettled `swarm_notices` row is in flight for this swarm, AND
     - At least one actionable condition holds: (`pending` or `in_progress` rows exist in `swarm_tasks`) OR (the latest board message was sent by a non-coordinator participant and `coordinator_last_post_seq < latest_message_seq`), AND
     - `now - swarms.last_activity_at_ms >= 180_000`, AND
     - **`swarms.last_stall_notified_seq < latest_message_seq`** (strictly once per board watermark — never loops or spams!).
   - Action: Atomically bumps `swarms.last_stall_notified_seq = latest_message_seq` and `swarms.coordinator_wake_generation += 1`, and dispatches ONE immutable `[Swarm Stall]` notice to Coordinator (reviving it if hibernated) summarizing every member's `state`, `last_post_seq`, unread cursors, `turn_count`, and open `swarm_tasks`.

---

## 5. Security, Trusted Launch Policy & Isolation Boundaries

### 5.1 Trusted Launch Policy (`MACHINE_PROTOCOL_VERSION = 59`)

Never rely on optional Cowboy MCP to tell a Swarm worker its role or restrictions. Following the exact fail-closed architecture established in Stage 2 (protocol 58):

1. **Wire Contract (`components/wire/src/runtime_wire.rs`, `machine_protocol.rs`)**:
   - Bump `MACHINE_PROTOCOL_VERSION` from `58` to `59`, adding `pub const SWARM_LAUNCH_POLICY_PROTOCOL_VERSION: u16 = 59;`.
   - Add `#[serde(default, skip_serializing_if = "Option::is_none")] pub swarm_policy: Option<SwarmLaunchPolicy>` to `StartSession`.
   - `SwarmLaunchPolicy` (`#[serde(deny_unknown_fields)]`):
     ```rust
     pub struct SwarmLaunchPolicy {
         pub swarm_id: String,
         pub coordinator_session_id: String,
         pub member_id: String,
         pub member_name: String,
         pub depth: u8,                // 1 or 2 only
         pub enable_write_tools: bool,
         pub enable_mcp_tools: bool,
     }
     ```
   - `StartSession` validation **rejects** any launch where both `subagent_policy.is_some()` and `swarm_policy.is_some()` (mutually exclusive).
   - `SwarmLaunchPolicy::validate()` enforces strict ASCII identifier grammar on `swarm_id`, `coordinator_session_id`, `member_id`, `member_name` and `depth == 1 || depth == 2`.
2. **Controller Launch Gate, Restart Restoration & Exhaustive Runtime Protocol-59 Fence**:
   - Persists `session_swarm_identity:<member_session_id>` containing the full `SwarmLaunchPolicy` BEFORE registering the member session.
   - `startup_restore.rs` invokes `hub.restore_swarm_identities()` alongside `hub.restore_subagent_identities()` on boot so every Swarm worker's identity and `SwarmLaunchPolicy` are restored into `Hub` before any launch, prompt gate, reclaim pass, or `TurnEnd` event runs.
   - **Fail-closed missing-policy check**: `supervisor.rs` (both initial launch and resume/recovery) checks persisted `session_swarm_identity:<sid>` / `meta.swarm_coordinator_id.is_some()`: if a Swarm worker session lacks a valid `SwarmLaunchPolicy`, Controller **refuses launch** (never launches with `swarm_policy: None`).
   - **Exhaustive `src/remote_runtime.rs` protocol-59 gate**: Extract an exhaustive helper `command_start_session(command: &CoreCommand) -> Option<&StartSession>` matching ALL variants carrying `StartSession` — **`EnsureSession`, `StartSession`, `RecoverExecutionSession`, and `ReadmitAccountSession`** (no silent wildcard bypass for launch variants!) — and refuse any launch where `session.swarm_policy.is_some() && machine_protocol < SWARM_LAUNCH_POLICY_PROTOCOL_VERSION (59)`. Because `StartSession` is forward-compatible without `deny_unknown_fields`, this Controller gate guarantees a protocol-58 Machine NEVER receives (and silently drops) `swarm_policy` on start, reconnect, or recovery!
   - Include `launch.swarm_policy != session.swarm_policy` in `remote_runtime.rs` retained-worker drift comparison so a worker with stale/missing policy is never reused.
3. **Machine Broker & Worker (`components/machine/`, `src/worker_execution/`)**:
   - `worker_launch.rs` verifies `ensure_worker_accepts_swarm_policy(&worker)` before spawning and passes `--swarm-policy <json>` to `cowboy-acp-worker`.
   - `cowboy-acp-worker` validates and embeds `"swarm_policy"` into the 0600 execution `descriptor`.
   - **Read-only Rust Gate**: When `swarm_policy.enable_write_tools == false`, `src/worker_execution.rs` enforces the exact same `read_only_gate::check_read_only_unit_request` as Stage 2 (refusing all mutating `fs/*`, `process/write`, and arbitrary `process/start`, while permitting `SearchFiles` `rg` and the exact readiness probe).
   - **Extension Broker Allowlist (`src/worker_execution/extension_broker.rs` + `read_only_gate.rs`)**:
     - Always connects the `cowboy` MCP server for Swarm workers (required for board communication even when `enable_mcp_tools == false`; `agent_mcp.rs` `resources/list` / `resources/read` serves only the static `cowboy://sdk/v1` SDK doc with zero cross-session state), while skipping folder/user MCP bindings and Matrix memory when `enable_mcp_tools == false`.
     - On Controller, `mcp_bindings/defaults.rs` (`defaults::apply` and `defaults::execution_machine`) skips folder MCP defaults whenever `meta.swarm_id.is_some() && !meta.swarm_policy.map(|p| p.enable_mcp_tools).unwrap_or(false)` (fail-closed if policy missing).
     - Enforces `is_swarm_worker_allowed_extension_tool(depth, server, original_tool, arguments, is_memory)` on BOTH `list()` and `call_guarded()`:
       - `server == "cowboy"`: allows ONLY `cowboy_status`, `cowboy_read`, `cowboy_receipt`, and `cowboy_execute` **iff** `arguments["action"]` is a string in the static allowlist:
         - `depth == 1`: `swarm.post`, `swarm.read`, `swarm.status`, `swarm.models`, `swarm.add`, `swarm.kill`, `swarm.model`, `swarm.claim`, `swarm.complete_task`
         - `depth == 2`: `swarm.post`, `swarm.read`, `swarm.status`, `swarm.models`, `swarm.claim`, `swarm.complete_task`
       - `server == "matrix"` / memory: read-only (`memory_search`, `memory_get`, `memory_read`) only when `enable_mcp_tools == true`.
       - User/folder MCP servers: allowed only when `enable_mcp_tools == true`.
       - Strips `backgroundCommands`, `orchestratorAccepted`, `durableSubagents`, `subagentWorktrees`, and `experimental` flags from `list()` capabilities on Swarm workers (Swarm workers know their role solely from trusted `descriptor.swarm_policy`).

### 5.2 Controller-Side Authoritative Gates (`server-agent-api`, `server-auth`, `server-accounts` & `server-runtime`)

Defense in depth: even if a worker process were compromised, Controller enforces every boundary independently:

- **`agent_api/actions.rs`**:
  - Sessions with `meta.swarm_id.is_some()` are **strictly limited** to the exact depth-scoped `swarm.*` action allowlist above + `receipts.get` (for `domain == "swarm"`) + read-only `code.post_edit` (only when `enable_write_tools == true`). All other actions (`subagents.*`, `commands.*`, `calls.*`, `review.*`, `control.apply`, `sessions.*`, `accounts.*`, `superagent.*`) return `swarm_worker_action_forbidden`.
  - Every `swarm.*` action resolves `swarm_id`, `member_id`, and `actor_name` authoritatively from `meta` (never from caller-supplied arguments!).
- **`cowboy_read` Scope**:
  - For Swarm worker sessions, `cowboy_read` permits ONLY `cowboy.swarm.*` and `cowboy.status` — refusing `sessions.*`, `drafts.*`, `calls.*`, `subagents.*`, `commands.*`, and cross-session inspection.
- **Unified Orchestrated-Child External Prompt & Lifecycle Gate**:
  - Introduce **one canonical predicate**: `Hub::is_orchestrated_child(&self, session_id)` / `SessionMeta::is_orchestrated_child(&self)` (`subagent_parent_id.is_some() || swarm_coordinator_id.is_some()` — plus `is_managed_child` where applicable) and replace EVERY existing child-isolation gate site with it:
    1. `components/server-runtime/src/server/client_commands.rs` (`Send`, `RetryTurn`, `MoveDraft`, `ActivateDraft`, `Steer`, `Drain`, `Requeue`, `ClearConversation`, `SetConfigOption`)
    2. `components/server-runtime/src/server/send_delivery.rs` (`:450`, `:581` HTTP prompt & `current_turn` delivery)
    3. `components/server-runtime/src/server/session_api.rs` (`reject_prompt_target`, prompt/fork/duplicate)
    4. `components/server-runtime/src/server/external_intake.rs` (webhooks / triggers)
    5. `components/server-runtime/src/server/peer_notices.rs`
    6. `components/server-runtime/src/server/scheduled_prompts`
    7. `src/supervisor.rs` (`:553` wrap-up steering)
    8. `src/core/session_trash.rs` (`:78`, `:150` single and bulk Trash)
    9. `src/core/hub_wrap_up.rs` (`:451` automatic wrap-up / continuation)
    10. `components/server-agent-api/src/server/agent_api/control.rs` (`:739` another session's `control.apply` targeting a child)
    11. `components/server-agent-api/src/server/agent_api/command_actions.rs`
  - Prompts enter a Swarm worker ONLY via Controller's internal Swarm Turn-1 bootstrap or `NoticeKind::Swarm` wakeup dispatcher. Humans steer a Swarm via Coordinator chat OR `POST /api/sessions/:coordinator_id/swarm/messages` (`sender_kind = 'owner'`).
- **HTTP Route Authorization (`components/server-auth/src/server/http_policy.rs`)**:
  - `authorize_session_route` enforces `principal.can_see(owner)` on `GET /api/sessions/:id/swarm*` and `principal.can_mutate(owner)` on `POST /api/sessions/:id/swarm*`, and rejects Swarm REST routes when `:id` is an orchestrated child rather than a coordinator session (except read-only observed transcript inspection).
- **Non-Destructive Stop vs Destructive Teardown, Plan Mode & Account Revocation**:
  - **Non-destructive Stop** (Coordinator entering `plan` mode, OR Owner UI `POST /api/sessions/:id/swarm/members/:name/stop`): sends `AgentCommand::Cancel` to cancel the worker's active turn (exact Stage 2 `subagents.rs:1294-1307` pattern) while keeping the worker's worktree, uncommitted edits, and `cowboy/<member>` branch intact; worker settles to `waiting` on `TurnEnd`. While Coordinator is in `plan` mode, `admit_swarm_wake_tx` **refuses** waking writable (`enable_write_tools == true`) workers (deferring unread mentions until unrestricted mode returns) and `swarm.add` is refused.
  - **Destructive Teardown (`state = 'stopping'`)**: triggered ONLY by explicit `Swarm(action: "kill")`, Owner UI `POST .../members/:name/kill`, `Swarm(action: "close")`, Coordinator Clear, Coordinator Delete/Trash, or Provider Account Revocation.
  - **Account Revocation Serialization (`components/server-accounts/src/server/provider_accounts/revocation/pass.rs` & `revocation.rs`)**: adds a `stop_account_swarms` barrier alongside `stop_account_subagents` (`swarms_stopped` gate on revocation completion), querying `active_or_unconfirmed_swarm_members_for_account(account_id)` (backed by `swarm_members_account_active_idx`) so account revocation NEVER finishes while any Swarm member is active or unconfirmed; admission rejects new `add`/`wake` under disabled, suspended, or revoking accounts.
- **Memory & Capacity Reclaim (`session_reclaim.rs` & `memory_reclaim.rs`)**:
  - `session_reclaim::candidates_in` sets `candidate.subagent = meta.subagent_parent_id.is_some() || meta.swarm_coordinator_id.is_some()`, so BOTH capacity reclaim and cgroup memory pressure reclaim prioritize hibernating idle Swarm workers ahead of ordinary user sessions.

---

## 6. Durable Storage Schema & Lifecycle Fences

### 6.1 Migrations (`0106_swarms.sql` & `sqlite/0081_swarms.sql`)

All foreign keys to `sessions(id)` use `ON DELETE CASCADE` for rollback compatibility (`set_ignore_missing(true)`), while **retention hard-delete safety** is enforced in purge SQL (same proven invariant as Stage 2 §5.1). Soft-delete checks use backend-specific columns (`sessions.deleted_at` on PostgreSQL, `sessions.deleted_at_ms` on SQLite, matching `subagents/queries.rs:1141,1149`).

1. **`swarms`**:
   - `swarm_id TEXT PRIMARY KEY`
   - `coordinator_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE`
   - `owner_user_id TEXT NOT NULL`, `provider_account_id TEXT NOT NULL`, `runtime_machine_id TEXT NOT NULL`, `target_machine_id TEXT NOT NULL`
   - `title TEXT NOT NULL DEFAULT ''`
   - `state TEXT NOT NULL CHECK (state IN ('active', 'closing', 'closed'))`
   - `plan_json TEXT NOT NULL DEFAULT '{}'`
   - `next_message_seq BIGINT NOT NULL DEFAULT 0`
   - `coordinator_last_post_seq BIGINT NOT NULL DEFAULT 0`
   - `coordinator_wake_generation BIGINT NOT NULL DEFAULT 0`
   - `total_wakeups BIGINT NOT NULL DEFAULT 0`
   - `max_total_wakeups BIGINT NOT NULL DEFAULT 200`
   - `max_turns_per_member BIGINT NOT NULL DEFAULT 30`
   - `last_all_mention_at_ms BIGINT`
   - `last_activity_at_ms BIGINT NOT NULL`
   - `last_stall_notified_seq BIGINT NOT NULL DEFAULT 0`
   - `clear_generation BIGINT NOT NULL DEFAULT 0`
   - `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `closed_at_ms BIGINT`
   - Partial unique index: `CREATE UNIQUE INDEX swarms_active_coordinator_idx ON swarms (coordinator_session_id) WHERE state <> 'closed';`
2. **`swarm_members`**:
   - `member_id TEXT PRIMARY KEY` (`swm-m-<32hex>`)
   - `swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE`
   - `name TEXT NOT NULL`
   - `session_id TEXT NOT NULL UNIQUE`
   - `owner_user_id TEXT NOT NULL`, `provider_account_id TEXT NOT NULL`, `runtime_machine_id TEXT NOT NULL`, `target_machine_id TEXT NOT NULL`
   - `operation_id TEXT NOT NULL`, `shard_index INT NOT NULL DEFAULT 0`, `args_hash TEXT NOT NULL`
   - `spawned_by_id TEXT NOT NULL`, `spawned_by_name TEXT NOT NULL`, `depth SMALLINT NOT NULL CHECK (depth IN (1, 2))`
   - `workspace_mode TEXT NOT NULL CHECK (workspace_mode IN ('inherit', 'share', 'branch'))`
   - `workspace_path TEXT NOT NULL DEFAULT ''`, `branch_name TEXT`
   - `model TEXT`, `enable_write_tools BOOLEAN NOT NULL DEFAULT FALSE`, `enable_mcp_tools BOOLEAN NOT NULL DEFAULT FALSE`
   - `forked_from_participant_id TEXT`, `forked_from_session_id TEXT`, `forked_before_seq BIGINT`, `fork_mode TEXT`
   - `channels_json TEXT NOT NULL DEFAULT '["main"]'`
   - `state TEXT NOT NULL CHECK (state IN ('starting', 'working', 'waiting', 'stopping', 'failed', 'killed'))`
   - `cleanup_state TEXT NOT NULL CHECK (cleanup_state IN ('unconfirmed', 'confirmed'))`
   - `turn_count BIGINT NOT NULL DEFAULT 1`, `active_turn_seq BIGINT NOT NULL DEFAULT 1`, `turn_start_post_seq BIGINT NOT NULL DEFAULT 0`, `wake_generation BIGINT NOT NULL DEFAULT 0`
   - `last_post_seq BIGINT NOT NULL DEFAULT 0`, `last_post_at_ms BIGINT`, `last_wake_dispatched_at_ms BIGINT`
   - `clear_generation BIGINT NOT NULL DEFAULT 0`
   - `last_error TEXT`
   - `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `killed_at_ms BIGINT`
   - Active/unconfirmed unique name index: `CREATE UNIQUE INDEX swarm_members_active_name_idx ON swarm_members (swarm_id, name) WHERE NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed');`
   - Idempotency constraint: `UNIQUE (swarm_id, operation_id, shard_index)`
   - Machine capacity & cleanup index: `CREATE INDEX swarm_members_runtime_machine_active_idx ON swarm_members (runtime_machine_id, state) WHERE NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed');`
   - Account revocation index: `CREATE INDEX swarm_members_account_active_idx ON swarm_members (provider_account_id) WHERE NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed');`
3. **`swarm_read_cursors`**:
   - `swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE`
   - `participant_id TEXT NOT NULL` (`"coordinator"` or immutable `member_id`)
   - `channel TEXT NOT NULL`
   - `last_read_seq BIGINT NOT NULL DEFAULT 0`
   - `pending_wake_seq BIGINT NOT NULL DEFAULT 0`
   - `updated_at_ms BIGINT NOT NULL`
   - `PRIMARY KEY (swarm_id, participant_id, channel)`
   - Unread scan index: `CREATE INDEX swarm_read_cursors_unread_idx ON swarm_read_cursors (swarm_id, participant_id) WHERE last_read_seq < pending_wake_seq;`
4. **`swarm_messages`**:
   - `swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE`
   - `seq BIGINT NOT NULL`
   - `channel TEXT NOT NULL DEFAULT 'main'`
   - `sender_participant_id TEXT NOT NULL`, `sender_name TEXT NOT NULL`
   - `sender_kind TEXT NOT NULL CHECK (sender_kind IN ('coordinator', 'worker', 'owner', 'system'))`
   - `body TEXT NOT NULL`
   - `mentions_json TEXT NOT NULL DEFAULT '[]'`
   - `screenshot_json TEXT`
   - `operation_id TEXT`
   - `created_at_ms BIGINT NOT NULL`
   - `PRIMARY KEY (swarm_id, seq)`
   - Idempotency index (keyed on immutable `sender_participant_id`): `CREATE UNIQUE INDEX swarm_messages_op_idx ON swarm_messages (swarm_id, sender_participant_id, operation_id) WHERE operation_id IS NOT NULL;`
   - Channel read index: `CREATE INDEX swarm_messages_channel_seq_idx ON swarm_messages (swarm_id, channel, seq ASC);`
5. **`swarm_tasks`**:
   - `swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE`
   - `task_id TEXT NOT NULL`
   - `channel TEXT NOT NULL DEFAULT 'main'`
   - `title TEXT NOT NULL`, `body TEXT NOT NULL DEFAULT ''`
   - `status TEXT NOT NULL CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled'))`
   - `claimed_by_id TEXT`, `claimed_by_name TEXT`, `result_summary TEXT`
   - `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`
   - `PRIMARY KEY (swarm_id, task_id)`
   - Claim index: `CREATE INDEX swarm_tasks_pending_idx ON swarm_tasks (swarm_id, status, created_at_ms ASC, task_id ASC) WHERE status = 'pending';`
   - Active-claim recovery index: `CREATE INDEX swarm_tasks_claimed_idx ON swarm_tasks (swarm_id, claimed_by_id) WHERE status = 'in_progress';`
6. **`swarm_notices`**:
   - Exact structural parity with `subagent_notices` (`0105_subagents.sql` / `0080_subagents.sql`), strictly immutable once inserted, keyed by `completion_id TEXT PRIMARY KEY` (`swarm-notice:<swarm_id>:<target_participant_id>:<wake_generation>`):
     `swarm_id`, `target_session_id REFERENCES sessions(id) ON DELETE CASCADE`, `target_participant_id`, `target_seq BIGINT`, `clear_generation BIGINT`, `state CHECK ('enqueued','accepted','consumed','unknown')`, `dispatch_started_at_ms`, `dispatch_command_id`, `dispatch_worker_epoch`, `echo_seq`, `reason`, `last_undelivered_key`, `notice_text`, `created_at_ms`, `updated_at_ms`.
   - At most one active (`enqueued` or `accepted`) notice per immutable participant: `CREATE UNIQUE INDEX swarm_notices_one_active_idx ON swarm_notices (swarm_id, target_participant_id) WHERE state IN ('enqueued', 'accepted');`
   - Echo index on `events` (`payload ->> 'cmid' LIKE 'swarm-notice:%'`).

### 6.2 Clear, Delete, Retention Purge & Non-Circular Cleanup

- **Coordinator Clear (`order_session_clear`)**:
  - Performs **DB-only CAS** inside the Clear transaction: transitions active `swarms.state -> 'closing'`, bumps `swarms.clear_generation`, marks all non-killed `swarm_members.state -> 'stopping'`, requeues any `in_progress` tasks, and withdraws all unstamped `enqueued` `swarm_notices` (`consumed`, `reason = 'session_cleared'`). **Zero remote RPCs** inside the Clear lock!
- **Coordinator Delete / Trash**:
  - Marks active `swarms.state -> 'closing'` and all non-killed `swarm_members.state -> 'stopping'`; reconciler drives cleanup.
- **Non-Circular Confirmed Cleanup**:
  - Reconciler (`swarms/reconcile.rs`) processes `stopping`, `failed`, and unconfirmed `killed` members identically to Stage 2:
    1. Stop active worker process on runtime Machine (if live).
    2. Call `Action::Close` (or `Action::AbandonPreparation` if still preparing) on Target Machine and await receipt (`closed` or `not_found`).
    3. Soft-delete `member.session_id` (`sessions.deleted_at` on Postgres / `sessions.deleted_at_ms` on SQLite).
    4. Only after steps 1–3 succeed: commit `state = 'killed'` (or preserve `'failed'`), `cleanup_state = 'confirmed'`, and call `drain_deferred_swarm_wakes(runtime_machine_id)`.
  - When a `closing` Swarm has zero remaining members with `NOT (state IN ('killed', 'failed') AND cleanup_state = 'confirmed')`, reconciler transitions `swarms.state -> 'closed', closed_at_ms = now`.
- **Both-Sides Retention Hard-Delete Guard**:
  - Retention purge SQL excludes any session `S` where:
    ```sql
    NOT EXISTS (
      SELECT 1 FROM swarms sw
      LEFT JOIN swarm_members sm ON sm.swarm_id = sw.swarm_id
      WHERE (sw.coordinator_session_id = S.id OR sm.session_id = S.id)
        AND (
          sw.state <> 'closed'
          OR (sm.member_id IS NOT NULL AND NOT (sm.state IN ('killed', 'failed') AND sm.cleanup_state = 'confirmed'))
        )
    )
    ```
- **Start Lease**: `hub.acquire_swarm_start_lease(&member_session_id)` shields each shard across `PreparationV1` -> `Action::Prepare` -> `working` CAS -> Turn-1 brief dispatch from premature reconciler failure/cleanup.

---

## 7. Antigravity ACP Facade & Tool Budget

### 7.1 Compact 2-Tool Surface (`facade-tools.mjs` + `swarm-durable.mjs`)

To preserve ample headroom inside `AGY_MCP_TOOL_BUDGET_BYTES = 52_000` (`applyAgyToolBudget`), Stage 3 adds only **two** Priority-1 MCP tools (~2.2 KiB combined serialized schema) — exposed **only** when `swarm.enabled === true` (coordinator) or `descriptor.swarm_policy` is present (workers):

1. **`Swarm`** (exposed to Coordinator and `depth == 1` workers; hidden from `depth == 2` helpers and Tier B subagents):
   - `action`: `"status" | "models" | "add" | "model" | "kill" | "title" | "plan" | "close"`
   - Optional fields: `name`, `brief`, `model`, `fork`, `workspace` (`"inherit" | "share" | "branch"`), `read_only`, `enable_mcp_tools`, `n` (`2..6`), `tasks` (`string[]`, max 6), `all`, `reason`, `title`, `plan`, `resume`.
   - Deterministic `operation_id`: derived from `(turnNonce, callId, action, canonicalArgs)` (same Stage 2 `requireInvocationKey` contract so retries replay safely).
2. **`SwarmBoard`** (exposed to Coordinator, `depth == 1` workers, and `depth == 2` helpers):
   - `action`: `"read" | "post" | "claim_next" | "complete_task" | "status"`
   - Optional fields: `since` (`>= 0`), `limit` (`1..100`), `channel`, `message`, `mentions`, `task_id`, `summary`, `screenshot` (`{ path, caption }`).
   - Explicitly instructs: *"Do not poll or wait in a loop; after posting, end your turn and Cowboy will wake you automatically when mentioned."*

### 7.2 Routing Projection & Hook Updates (`projection.mjs`, `hook.mjs`, `launch.mjs`)

- **`launch.mjs`**: Parses `descriptor.swarm_policy` strictly fail-closed before `initialize` (rejects malformed JSON or coexistence with `subagent_policy`). Sets worker facade mode (`rootReadOnly = !enable_write_tools`, `swarmRole = { swarmId, memberId, memberName, depth, allowMcp: enable_mcp_tools }`), hiding `Subagent*` tools and exposing `SwarmBoard` (+ `Swarm` if `depth == 1`).
- **`projection.mjs`**:
  - On Coordinator when `swarm.enabled === true`: drops `swarm` from `UNAVAILABLE_SKILLS_NOTE` (keeping `schedule`, `browser`, `run-workflow`, `learn` unavailable) and adds a 2-line Swarm routing note directing `/swarm` and multi-agent board coordination to `mcp_cowboy_Swarm` + `mcp_cowboy_SwarmBoard`, emphasizing turn-end async wakeup (no `swarm_wait`).
  - On Swarm workers (`swarmRole` present): injects a concise `<cowboy_swarm_member>` block naming `member_name`, `depth`, `spawned_by`, `workspace_path`, `branch`, and the board/turn-end wakeup contract (omitting `ROOT_DELEGATION`).
- **`hook.mjs`**: Updates `DELEGATION_REASON` for native `swarm`, `post_message`, `read_board`, `swarm_wait`, `claim_next` to point directly to `mcp_cowboy_Swarm` and `mcp_cowboy_SwarmBoard` (explaining that `swarm_wait` is replaced by ending the turn for automatic Controller wakeup).

---

## 8. Web & Desktop UI Integration

Stage 3 extends Cowboy's existing Tasks pane (`DesktopTasksView` / `MobileTasksSheet`) and session sidebar cleanly:

- **Sidebar Filtering**: `SessionMeta::for_client()` adds `swarm_id`, `swarm_coordinator_id`, `swarm_member_id`, and `swarm_member_name`. Web/iOS top-level sidebar filters out `swarm_coordinator_id != null` (just as it filters `subagent_parent_id != null`).
- **REST & Live Update Contract** (all authorized via `http_policy.rs::authorize_session_route`):
  - `GET /api/sessions/:id/swarm` -> `{ swarm, members, tasks, recent_messages }` (authoritative snapshot on open/reconnect).
  - `GET /api/sessions/:id/swarm/messages?since=<seq>&channel=<ch>&limit=<n>` -> paginated board log.
  - `POST /api/sessions/:id/swarm/messages` -> Owner board post (`sender_kind = 'owner'`, `sender_participant_id = 'owner'`), triggering standard `@mention` wakeup.
  - `POST /api/sessions/:id/swarm/members/:name/stop` -> **non-destructive** `AgentCommand::Cancel` (keeps worktree & branch intact).
  - `POST /api/sessions/:id/swarm/members/:name/kill` -> **destructive** teardown (`stopping` -> `Action::Close` -> `killed`/`confirmed`).
  - `POST /api/sessions/:id/swarm/close` -> Owner Swarm close (tears down all members cleanly).
  - Lightweight WS broadcast event (`Outbound::SwarmUpdated { session_id, swarm_id, latest_seq, revision }`) triggers debounced UI refresh without bloating the main conversation event stream.
- **Swarm View inside Tasks Pane**:
  - **Overview header**: Swarm title, state chip (`active`/`closing`/`closed`), goal + threads from `plan_json`, wakeup/turn budget indicator, and screenshot timeline cards (loaded through existing authenticated session-file read endpoint scoped to the member's worktree).
  - **Roster list**: Member cards showing `name`, `depth`/`spawned_by`, `model`, `workspace` mode & branch, `state` dot, turn count, plus **View Transcript** (reusing `SubagentDetail`), **Stop** (non-destructive), and **Kill** (destructive with confirm).
  - **Board tab**: Channel filter pills (`All`, `main`, custom channels), chronological `#seq` messages with highlighted `@mentions`, and an **Owner Compose** input to steer `@coordinator` or any `@member`.

---

## 9. Compatibility, Rollout & Verification Plan

### 9.1 Staged Zero-Downtime Rollout

1. **Step 1 — Plugin (`antigravity-acp`)**: Ship backward-compatible `Swarm` / `SwarmBoard` facade (hidden until `capabilities.experimental.cowboySwarm.enabled` / `cowboy_status.swarm.enabled` is true) + `descriptor.swarm_policy` reader. Older Controllers/Machines see zero behavior change.
2. **Step 2 — Controller (`cowboy-server`)**: Deploy additive migrations `0106_swarms.sql` / `0081_swarms.sql`, shared `child_capacity.rs` helper, Swarm coordinator/reconciler/watchdog, `NoticeKind::Swarm`, `swarm.*` Agent API, REST/WS endpoints, and Web UI. `agent_api::status.swarm.enabled` stays `false` until runtime Machine reaches protocol 59!
3. **Step 3 — `cowboy-workers` Pin Promotion & Machine Rollout (Protocol 59)**:
   - Verify `executorDigest` mechanical equality gate (`old_pin` vs `new_pin`) and `just execution-keeper-conformance` (12/12) — `cowboy-execution-host` is untouched.
   - Advance `inputs.cowboy-workers`, deploy Hawk (`cowboy-machine-writer-host-release`) and OVH (`tools/ovh-machine-host-release.sh --workers`) so runtime Machine reaches protocol 59 and workers support `--swarm-policy` + Swarm extension allowlist.
   - `swarm.enabled` flips to `true` automatically with zero manual feature-flag toggles.
4. **Step 4 — Live OVH + Hawk Acceptance**: End-to-end production acceptance on real `antigravity` session (see §9.2).

### 9.2 Verification Matrix

| Layer | Automated & Live Verification Required |
|---|---|
| **Store, Migrations & Shared Machine Cap (`0106`/`0081`, `child_capacity.rs`, `copy.rs`)** | `just test-postgres` + SQLite contract tests: `0106`/`0081` schema parity (including `runtime_machine_id`/`provider_account_id`/`clear_generation` on `swarm_members`, `swarm_read_cursors`, `swarms` coordinator watermarks, and PG `deleted_at` vs SQLite `deleted_at_ms`), `copy.rs` round-trip, killed-name reuse without inheriting `spawned_by_id`/`claimed_by_id`/notice slots, `(swarm_id, operation_id, shard_index)` idempotency, concurrent Tier B + Swarm admission serialized by `pg_advisory_xact_lock` enforcing unified 8-active / 32-total cap, `admit_swarm_wake_tx` cap enforcement & FIFO deferred-wake drain, immutable `swarm_notices` + claim-safe withdrawal, `claim_next` race-free single-winner concurrency test, task requeue on kill/fail, both-sides retention hard-delete guard. |
| **Trusted Launch Policy, Protocol 59 & Worker Security** | Rust tests proving: `StartSession` rejects dual `subagent_policy` + `swarm_policy`; `remote_runtime.rs` gates `EnsureSession`, `StartSession`, `RecoverExecutionSession`, and `ReadmitAccountSession` on protocol `>= 59` (never fail-open on protocol 58); persisted swarm identity never launches with `swarm_policy: None`; `ensure_worker_accepts_swarm_policy` rejects older worker binaries; `read_only_gate` blocks `fs/writeFile` and arbitrary `process/start` for `inherit`/`read_only` swarm workers; `extension_broker.rs` allows ONLY depth-scoped `swarm.*` `cowboy_execute` actions on workers and blocks `calls.*`/`subagents.*`/`commands.*`/`control.apply`/`memory_put`. |
| **Controller Coordinator, Wakeup, Budgets, Watchdog & All Gate Sites** | Integration tests proving: posting NEVER advances `last_read_seq` and channel-filtered/paginated reads never swallow unread mentions in other channels/pages; busy Coordinator deferred wakeup on `TurnEnd` + 60 s missed-wakeup recovery + 180 s Stall Watchdog firing even when Coordinator is hibernated; depth-1 helper spawn + depth-2 refusal + no write/MCP escalation + worker kill preserves helpers; non-destructive Owner Stop & Plan Mode cancel preserve worktrees/branches while Plan Mode fences writable worker wakeups; self model-switch applies next-turn while peer model-switch requires `waiting`; `transcript_snapshot` fork enforces authority scope and redacts MCP/private-channel content; `is_orchestrated_child` blocks all 11 external prompt/lifecycle gate sites (`send_delivery`, `supervisor` steering, single/bulk `session_trash`, `hub_wrap_up`, `control.apply`, `client_commands`, `external_intake`, `peer_notices`, `scheduled_prompts`, `session_api`, `command_actions`); `revocation/pass.rs` `stop_account_swarms` blocks revocation completion until all swarm members are confirmed cleaned up; DB-only Clear CAS + non-circular `Action::Close` cleanup confirmation. |
| **Antigravity ACP Proxy & Tool Budget** | Node tests proving: `Swarm`/`SwarmBoard` hidden until `swarm.enabled === true`; `applyAgyToolBudget` keeps Priority-1 tools well under 52 KiB even with 128 user MCP tools; `descriptor.swarm_policy` fails closed on malformed input and hides `Subagent*` on workers; `hook.mjs` denies native `swarm`/`post_message`/`read_board`/`swarm_wait`/`claim_next` with updated guidance; `projection.mjs` switches cleanly between coordinator and worker projections. |
| **Web UI** | Web typecheck, lint, and unit/component tests proving: `swarm_coordinator_id != null` hidden from sidebar; Swarm Overview/Roster/Board rendering, channel filtering, Owner compose, non-destructive Stop vs destructive Kill actions. |
| **Live Production Acceptance (OVH + Hawk)** | Real Antigravity session creating a 2-worker Swarm (1 `share` writer + 1 `inherit` read-only reader) + 1 `depth=2` helper: verify isolated worktree write, read-only enforcement on `inherit`, peer `@mention` board handoff waking target across turns, Coordinator idle wakeup on worker completion, `model` switch on idle worker, `fork: "coordinator"` (`transcript_snapshot`), Coordinator `git diff`/merge of worker branch, and `Swarm(action: "close")` confirming `cleanup_state = 'confirmed'`, soft-delete committed, and zero leaked Hawk keepers. |
