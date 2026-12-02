# Stage 3: Cowboy-Hosted Swarm — Durable Multi-Agent Board, Owner-Paced Wakeup, Worktree Roster & Trusted Launch Policy

**Status**: Design Revision 2 (incorporating pre-review codebase audit of `startup_restore`, `remote_runtime`, `revocation/pass.rs`, `server-auth/http_policy.rs`, and `memory_reclaim.rs`; ready for formal high-risk design review)  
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
- **Eliminate blocking `swarm_wait` turns and LLM monitor crons**: Replace blocking waits with **Owner-Paced Async Wakeup** (coalesced `NoticeKind::Swarm` delivery when idle or on `TurnEnd`), and replace the native 3-minute `swarm_monitor` LLM worker with a **zero-token deterministic Controller Stall Watchdog**.
- **Fit cleanly inside `agy`'s 64 KiB MCP tool budget**: Expose a tight **2-tool MCP facade** (`Swarm` + `SwarmBoard`, ~2.2 KiB total schema) gated dynamically via `cowboy_status` / `capabilities.experimental.cowboySwarm`.
- **Full SQLite + PostgreSQL parity**, crash-safe single-driver `PreparationV1`, non-circular confirmed cleanup, unified machine-wide child capacity caps (shared with Stage 2 Tier B subagents), and first-class Web/Desktop Swarm Pane UI (Overview + Roster + Live Board + Owner steering).

---

## 2. Architecture Overview

### 2.1 Relationship to Stage 2 (M3 Durable Subagents)

Stage 2 (`subagents`) and Stage 3 (`swarms`) are complementary orchestration layers that share Cowboy's underlying session, worktree, and notice infrastructure without conflating their semantics:

| Dimension | Stage 2 — Durable Subagents (`M3`) | Stage 3 — Cowboy-Hosted Swarm |
|---|---|---|
| **Topology** | Strictly star-shaped depth-1 (Parent <-> Child) | Coordinator + named workers (`depth=1`) + helpers (`depth=2`) over a shared durable Message Board |
| **Communication** | Direct `SendSubagentMessage` + 1:1 completion notice to parent | Append-only `#seq` Message Board with channels, `@mention` / `@all` routing, task queue (`claim_next`), and coalesced multi-member async wakeups |
| **Worker capabilities** | Leaf-only (`cowboy_execute` completely blocked on worker) | Scoped `swarm.*` board/roster actions allowed in worker `extension_broker.rs` + Controller `agent_api` (`depth=1` may spawn/manage own helpers; `depth=2` board-only) |
| **Workspace modes** | Tier A `inherit` (in-turn proxy); Tier B `share` / `branch` | Durable `inherit` (read-only snapshot worktree), `share` (clean HEAD worktree), `branch` (dirty working-tree worktree) |
| **Runtime identity** | `SessionMeta.subagent_parent_id` + `StartSession.subagent_policy` (protocol 58) | `SessionMeta.swarm_coordinator_id` + `SessionMeta.swarm_id` + `SessionMeta.swarm_member_name` + `StartSession.swarm_policy` (protocol 59) |
| **Machine capacity pool** | Shared unified runtime-Machine child budget (`MAX_ACTIVE_DURABLE_CHILDREN_PER_MACHINE = 8`, `MAX_TOTAL = 32`) across BOTH `subagent_sessions` and `swarm_members` | Same unified runtime-Machine child budget (prevents OVH `MemoryMax=8G` bypass when using both) |
| **Stall recovery** | 30 s reconciler settles stuck turns | 30 s reconciler settles stuck turns + recovers missed board wakeups + deterministic 180 s Stall Watchdog notice to coordinator |

### 2.2 Component Boundaries

1. **Controller (`components/server-runtime/src/server/swarms.rs` + `swarms/reconcile.rs`)**:
   - Single source of truth for Swarm lifecycle, roster, message board, channels, task queue, Overview plan, coalesced wakeups, turn/wakeup budgets, model switches, context-snapshot forks, and stall detection.
   - Reuses `execution::sessions::schedule` as the **sole driver** of `Action::Prepare` (same crash-safe `PreparationV1` contract as Stage 2 §5.3).
   - Integrates into `NoticeKind::Swarm` (`swarm-notice:<swarm_id>:<target_member_key>:<wake_seq>`) in `managed_calls/notice_delivery.rs` for durable, fenced, deduplicated cross-turn wakeup delivery.
2. **Store (`components/store/src/store/swarms.rs` + `migrations/0106_swarms.sql` + `migrations/sqlite/0081_swarms.sql`)**:
   - Additive tables (`swarms`, `swarm_members`, `swarm_messages`, `swarm_tasks`, `swarm_notices`), atomic admission & unified machine-cap transactions, `copy.rs` export/import, and both-sides retention hard-delete protection.
3. **Agent API (`components/server-agent-api/src/server/agent_api/swarm_actions.rs`)**:
   - Read-only `cowboy_read` helpers (`cowboy.swarm.status()`, `cowboy.swarm.board(...)`, `cowboy.swarm.models()`).
   - Mutating `cowboy_execute` actions (`swarm.add`, `swarm.post`, `swarm.read`, `swarm.claim`, `swarm.complete_task`, `swarm.model`, `swarm.kill`, `swarm.title`, `swarm.plan`, `swarm.close`) with strict server-side role/depth/ownership enforcement and idempotent `operation_id` replay.
   - Advertises `"swarm": { "enabled", "worktrees", "max_workers", "max_depth" }` in `agent_api::status` and `capabilities.experimental.cowboySwarm` in `cowboy mcp initialize`.
4. **Wire & Machine (`components/wire`, `components/machine`, `src/worker_execution/`)**:
   - Additive `StartSession.swarm_policy: Option<SwarmLaunchPolicy>` gated by `SWARM_LAUNCH_POLICY_PROTOCOL_VERSION = 59` (`MACHINE_PROTOCOL_VERSION = 59`).
   - Machine broker verifies worker binary supports `--swarm-policy` (`ensure_worker_accepts_swarm_policy`) and passes it at spawn.
   - `cowboy-acp-worker` writes `descriptor.swarm_policy`, enforces `read_only_gate` when `!enable_write_tools`, and enforces the strict Swarm Worker extension allowlist in `extension_broker.rs` (allowing `cowboy_execute` ONLY for explicit depth-scoped `swarm.*` actions).
5. **Antigravity ACP Proxy (`components/provider-runtime/packages/antigravity-acp/`)**:
   - Compact 2-tool facade (`Swarm`, `SwarmBoard`) in `facade-tools.mjs` + `swarm-durable.mjs`.
   - `launch.mjs` parses `descriptor.swarm_policy` fail-closed before `initialize` (mutually exclusive with `descriptor.subagent_policy`).
   - `projection.mjs` & `hook.mjs` route `/swarm` and denied native swarm built-ins to `mcp_cowboy_Swarm` / `mcp_cowboy_SwarmBoard`, and remove the "swarm is unavailable" note when `swarm.enabled === true`.
6. **Web & Desktop UI (`web/src/`)**:
   - Filters `swarm_coordinator_id != null` sessions out of the top-level sidebar.
   - Surfaces a **Swarm** section inside Desktop/Mobile Tasks View (Overview Plan + Screenshot Timeline, Member Roster with Transcript/Stop/Kill controls, and Live Channel Board with Owner Compose Box).

---

## 3. Domain Model, Roles & Semantics

### 3.1 Swarm Lifecycle & Identity

- **Cardinality**: At most **one active Swarm** (`state IN ('active', 'closing')`) per coordinator session at a time. When a Swarm reaches `closed` (all members `killed` AND `cleanup_state = 'confirmed'`), the coordinator may start a new Swarm later; historical `closed` swarms remain inspectable in read-only history.
- **Implicit Creation**: Calling `Swarm(action: "add" | "title" | "plan")` on an eligible coordinator session with no active Swarm atomically creates the Swarm (`swarm_id = "swm-" + 32 hex`, `state = 'active'`). Calling `Swarm(action: "status")` with no active Swarm returns `{ active: false, members: [], latest_seq: 0 }`.
- **Coordinator Eligibility** (fail-closed):
  - Must be an ordinary user-owned session (`!system`, `subagent_parent_id.is_none()`, `swarm_id.is_none()`, `binding.managed().is_none()`).
  - Must NOT be closing or trashed; provider account must be active (not disabled/suspended/revoking).
  - Confirmed session mode must be unrestricted (not `plan` mode; same `is_unrestricted_mode` check as Stage 2).
  - Target workspace must satisfy `binding.workspace.is_isolated_for(&coordinator_session_id)`, target Machine protocol `>= 54` (`FORK_WORKSPACE_MODE_PROTOCOL_VERSION`), and runtime Machine protocol `>= 59` (`SWARM_LAUNCH_POLICY_PROTOCOL_VERSION`).

### 3.2 Roster Names, Sharding & Depth-2 Helper Hierarchy

- **Member Name Grammar**: `^[a-z0-9][a-z0-9_-]{0,23}$`, explicitly forbidding `"all"`, `"coordinator"`, `"owner"`, `"system"`, and `"coordinator-*"`.
- **Reusing Killed Names**: Active/non-killed member names are unique per swarm via partial unique index `WHERE state <> 'killed'`. Once a member is `killed` (with `cleanup_state = 'confirmed'`), the name may be reused for a fresh worker with a new conversation (matching native `swarm` semantics: *"bringing one back means `add`ing a new worker with a new conversation"*).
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
| `add` | Allowed (creates `depth=1` worker, `spawned_by="coordinator"`) | Allowed (creates `depth=2` helper, `spawned_by=<self>`) | **Refused** (`max_depth_exceeded`) |
| `kill` | Allowed for **any** member | Allowed **only** for helpers where `spawned_by == <self>` | **Refused** |
| `model` | Allowed for **self** or any `waiting` member | Allowed for **self** or any `waiting` helper where `spawned_by == <self>` | **Refused** |
| `title` / `plan` / `close` | Allowed | **Refused** (`coordinator_only`) | **Refused** (`coordinator_only`) |

- **Helper Independence on Worker Kill**: Killing a `depth=1` worker does **NOT** kill helpers it spawned (`spawned_by == worker`), matching native Antigravity (`killing a worker does not kill its helpers`). Orphaned helpers remain killable by Coordinator and are always cleaned up on Swarm `close`, Coordinator Clear, or Coordinator Delete.

### 3.3 Workspace Modes (`inherit` | `share` | `branch`) — Zero Target-Executor Changes

Cowboy's `cowboy-execution-host` isolates every session in its own Git worktree via `Action::Prepare` (protocol 54), and `Action::Close` tears down that session's keeper and worktree. Sharing one mutable directory across concurrent sessions would violate `Ledger` isolation, `git index.lock` safety, and `Action::Close` ownership.

Therefore, Stage 3 maps all three native `workspace` modes cleanly onto existing `Action::Prepare` with **zero `cowboy-execution-host` or `executorDigest` changes**:

| `workspace` | `Action::Prepare` parameters | Default `enable_write_tools` | Intended Role & Guarantees |
|---|---|---|---|
| `"inherit"` *(default)* | `base_session_id: Some(spawner_session_id)`, `include_uncommitted: None` (snapshot of spawner's current working tree including uncommitted edits) | **`false`** (strictly read-only, enforced by Rust `read_only_gate`!) | Readers, reviewers, auditors, planners. Sees spawner's exact current files without write collisions; `Action::Close` is 100% independent. Cannot override to writable on `"inherit"` (requesting `read_only: false` with `"inherit"` is refused with `invalid_argument`: use `"share"` or `"branch"` for writable/test-running workers). |
| `"share"` | `base_session_id: Some(spawner_session_id)`, `include_uncommitted: Some(false)` (clean Git worktree from spawner's committed `HEAD`) | **`true`** (optional `read_only: true` allowed) | Parallel authors, builders, and test-running verifiers. Clean isolated branch `cowboy/<member_session_id>` in the shared Git object store. |
| `"branch"` | `base_session_id: Some(spawner_session_id)`, `include_uncommitted: None` (isolated Git worktree cloning spawner's committed + uncommitted changes) | **`true`** (optional `read_only: true` allowed) | Workers building on or verifying spawner's uncommitted edits. |

- **Landing Work Before `kill`**: `Swarm(action: "status")` and every worker's bootstrap context expose each member's `workspace_path` and `branch` (`cowboy/<member_session_id>`). Because all worktrees share the target repository's Git object store, Coordinator (or another member) can inspect diffs (`git diff HEAD..cowboy/<member_session_id>`) and merge/cherry-pick commits before calling `Swarm(action: "kill")`, which permanently tears down the worker's session and worktree.
- **No `enable_write_tools` Escalation**: A `depth=1` worker whose own `enable_write_tools == false` (`"inherit"` or `read_only: true`) **cannot** spawn a writable `depth=2` helper (`workspace: "share" | "branch"` with `enable_write_tools: true` is refused with `privilege_escalation_forbidden`). Similarly, a worker with `enable_mcp_tools == false` cannot spawn a helper with `enable_mcp_tools == true`.
- **Single-Driver Isolation Verification**: `execution/sessions.rs::verify_subagent_isolation` is generalized to `verify_child_workspace_isolation`, failing closed with `workspace_not_isolated` if `binding.workspace.is_isolated_for(session_id)` is false or `binding.workspace.cwd == spawner_cwd` for both Tier B subagents and Swarm members.

### 3.4 Model Switching (`action: "model"`) & Session Forking (`fork`)

#### Model Switching
- **Eligibility**:
  - Target worker must be in `state == 'waiting'` (idle; refuses `starting`, `working`, `stopping`, `failed`, `killed` with `member_not_waiting`).
  - Self-switch by Coordinator is allowed and updates `config_preference("model")` + sends `AgentCommand::SetConfigOption` (taking effect per provider semantics, persisted for subsequent turns).
- **Validation**: Validates requested `model` string (`1..=128` bytes) against the coordinator's confirmed `config_options` (`id == "model"`), reusing Stage 2's `validate_requested_model` so workers stay strictly within the same provider, account, and confirmed model catalog.
- **Execution**:
  1. Persist `swarm_members.model = Some(model)` in SQL.
  2. Persist `hub.set_config_preference(&member_session_id, "model", Value::String(model))`.
  3. If the worker's live ACP session is currently running (not hibernated), dispatch `supervisor.send(&member_session_id, AgentCommand::SetConfigOption { config_id: "model", value })`; if hibernated, the persisted `config_preference` applies automatically on next wake.
  4. Append a `system` board message (`Switched @<name> model to <model>` + optional `reason`).
  5. If switching a worker (not self) and `resume != false`, enqueue a coalesced wakeup for that worker with the switch notice so it resumes any unfinished work on the new model.

#### Session Forking (`add(..., fork: "<member>" | "coordinator")`)
- **Truthful Current-Provider Behavior**: In Cowboy today (`components/server-runtime/src/server/session_context/fork.rs:8`), `FORKABLE_PROVIDERS = ["claude-code", "codex"]`; Antigravity (`agy`) does not yet expose a verified native ACP `session/fork`.
- **Two-Mode Fork Contract**:
  1. **Native fork path (future / forkable providers)**: Reserved when `provider` is in `FORKABLE_PROVIDERS` and source is idle at a confirmed native thread.
  2. **Transcript-snapshot handoff (`fork_mode = "transcript_snapshot"`, default for Antigravity today)**:
     - Source must be `"coordinator"` or a non-starting member of the **same `swarm_id`** (never an external session).
     - Controller reads the source session's durable `events` up to its latest completed turn sequence (`forked_before_seq`), projecting user messages, assistant text answers, and compact tool-call headers (tool name + target path/status, omitting raw file bodies and large outputs) up to a hard cap of **`48 KiB`** UTF-8 (most recent completed turns prioritized, oldest truncated with an explicit marker).
     - Persists `forked_from_member`, `forked_from_session_id`, `forked_before_seq`, `fork_mode = 'transcript_snapshot'` on `swarm_members`.
     - Injects the fenced `<forked_context source="<name>" mode="transcript_snapshot" up_to_seq="<seq>">...</forked_context>` block into the new worker's Turn-1 prompt ahead of its `brief`.
     - Returns `fork_mode: "transcript_snapshot"` in the `add` response so the caller has exact fidelity transparency.

---

## 4. Message Board, Channels, Tasks & Owner-Paced Wakeup Engine

### 4.1 Durable Append-Only Board & Channels

- **Atomic Sequence Allocation**: Every board post executes inside one SQL transaction that increments `swarms.next_message_seq`, inserts `(swarm_id, seq, channel, sender_name, sender_kind, body, mentions_json, screenshot_json, operation_id, created_at_ms)`, updates the sender's `last_post_seq = seq`, `last_post_at_ms = now`, `last_read_seq = MAX(last_read_seq, seq)`, and updates target wake watermarks in the **same transaction**.
- **Bounds**:
  - `body`: `1..=16_384` bytes (16 KiB max per post).
  - `channel`: `^[a-z0-9][a-z0-9_-]{0,31}$` (default `"main"`; max 32 distinct channels per swarm).
  - `screenshot`: optional `{ path: string (<= 512 B), caption: string (<= 256 B) }` (stored as metadata for Overview UI; validated relative/workspace path on render, never auto-inlined as arbitrary host bytes).
  - Idempotency: `UNIQUE(swarm_id, sender_name, operation_id)` guarantees MCP/network retries never duplicate board posts or double-wake targets.
- **Channel Membership & Visibility**:
  - `"main"` is visible to all members.
  - Posting to a non-`"main"` channel automatically adds the sender and all explicitly `@mentioned` targets to that channel's membership (`channels_json`).
  - Coordinator and Owner UI can read all channels; workers reading `SwarmBoard(action: "read")` see only `"main"` and channels in their `channels_json` (filtering out private channels between unrelated workers).
- **Deterministic Mention Parsing**:
  - Controller strips fenced code blocks and inline backticks before scanning for `(^|[\s(\[,:])@([a-z0-9][a-z0-9_-]{0,23})\b`, unioned with any explicit `mentions: string[]` argument.
  - `"@all"` expands to Coordinator + all `state NOT IN ('stopping', 'killed')` members in that channel, excluding the sender.
  - Self-mentions are always stripped. Unknown `@handles` are ignored (not an error, to tolerate prose like `@types/node`).

### 4.2 Task Queue (`claim_next` & Overview Plan)

- **Durable `swarm_tasks` Table**:
  - Coordinator creates tasks via `Swarm(action: "plan", plan: { goal, threads, tasks })` or sharded `Swarm(action: "add", tasks: [...])`.
  - Any worker can call `SwarmBoard(action: "claim_next", channel?)` to atomically claim the oldest `pending` task matching its channel (or un-channeled):
    - PostgreSQL: `WITH next AS (SELECT task_id FROM swarm_tasks WHERE swarm_id = $1 AND status = 'pending' ... ORDER BY created_at_ms ASC, task_id ASC LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE swarm_tasks SET status = 'in_progress', claimed_by = $2, updated_at_ms = $3 FROM next WHERE ... RETURNING *`.
    - SQLite: single `BEGIN IMMEDIATE` transaction selecting `LIMIT 1` and updating with `WHERE status = 'pending'`.
  - Workers call `SwarmBoard(action: "complete_task", task_id, summary)` (allowed only when `claimed_by == self` or by Coordinator) to mark `completed`, automatically posting a concise board entry so Coordinator/peers observe completion.
- **Swarm Overview Plan (`swarms.plan_json`)**:
  - Replaces native `.system_generated/swarm/plan.json` (`swarm_pane/SKILL.md`) with a bounded (`<= 32 KiB`), schema-validated JSON document owned by Coordinator:
    ```json
    {
      "goal": { "title": "Short swarm goal", "line": "One-sentence concrete success criteria" },
      "threads": [
        { "id": "api", "title": "API endpoints", "goal": "Add CRUD handlers", "members": ["backend-1"] }
      ],
      "tasks": { "backend-1": "Implement store + routes", "tester": "Run integration suite" }
    }
    ```

### 4.3 Owner-Paced Async Wakeup (No Blocking `swarm_wait`)

Swarm workers and Coordinator **never** block inside an open ACP turn waiting for board activity. Instead, Controller drives wakeups reactively and durably:

```mermaid
flowchart LR
    Post["Board Post #seq (@worker-b)"] --> Tx["Atomic SQL Tx: insert swarm_messages + set pending_wake_seq"]
    Tx --> Check{"Target state?"}
    Check -->|"waiting (idle or hibernated)"| Coalesce["Upsert single enqueued swarm_notices row"]
    Check -->|"working (active turn)"| Defer["Defer until TurnEnd"]
    Defer --> TurnEnd["TurnEnd watcher: last_read_seq < pending_wake_seq?"]
    TurnEnd -->|"yes"| Coalesce
    TurnEnd -->|"no (already read)"| Done["No wakeup needed"]
    Coalesce --> Notice["NoticeKind::Swarm delivery (revives if hibernated)"]
    Notice --> Wake["Fresh ACP Turn with bounded Swarm board digest"]
```

1. **Coalesced Single Pending Notice per Target**:
   - Each target (`"coordinator"` or a `swarm_members.member_id`) has **at most ONE** `enqueued` row in `swarm_notices` at any time (enforced by partial unique index `WHERE state = 'enqueued'`).
   - If multiple messages arrive before the notice is dispatched, the existing `enqueued` row's `target_seq` and `notice_text` are updated in place (up to 12 most recent unread messages / 8 KiB digest; if more exist, digest includes a tail note *"N older unread messages; call SwarmBoard(action: 'read', since: X)"*).
2. **Wakeup Withdrawal on Explicit Read**:
   - When a member (or Coordinator) calls `SwarmBoard(action: "read", since)` and advances `last_read_seq >= notice.target_seq`, any un-dispatched `enqueued` row in `swarm_notices` for that target is atomically marked `consumed` (`reason = 'board_read'`), preventing stale wakeups after the agent already caught up.
3. **TurnEnd Settlement Watcher**:
   - In `swarms/reconcile.rs`, Hub's `Event::TurnEnd` watcher detects Swarm worker turn completions (`hub.is_swarm_worker(&session_id)`):
     - Atomically settles `swarm_members` (`state: 'working' -> 'waiting'`, CAS on `active_turn_seq`), checks whether `last_read_seq < pending_wake_seq` (messages arrived mid-turn and were not yet read), and if so immediately enqueues & dispatches ONE coalesced wakeup!
     - If a worker ends its turn cleanly **without** posting a board message since its turn began (`last_post_seq < turn_start_post_seq`) AND was woken by a brief/mention, Controller automatically appends a compact `system` board note (`@<name> finished turn <N> without posting; last reply preview: ...`, mentioning `@<spawned_by>` / `@coordinator`) so Coordinator is NEVER left hanging silently by a worker that forgot to call `SwarmBoard(action: "post")`!
4. **Loop, Storm & Quota Safety Brakes**:
   - **Per-member turn budget**: `swarms.max_turns_per_member` (default `30`, max `100`). When `member.turn_count >= max_turns_per_member`, automatic wakeups for that member pause and Coordinator receives a single `[Swarm Budget]` notice.
   - **Per-swarm total wakeup budget**: `swarms.max_total_wakeups` (default `200`, max `500`). When `swarms.total_wakeups >= max_total_wakeups`, automatic peer wakeups pause and Coordinator + Owner UI see a clear budget-paused banner (Coordinator or Owner can explicitly reset/extend or close).
   - **Per-target wake cooldown**: Minimum `2_000 ms` between successive wakeup dispatches to the same target (bursts coalesce into one digest).
   - **`@all` broadcast cooldown**: Non-coordinator `@all` broadcasts are rate-limited to at most once every `10_000 ms` per swarm (otherwise posted normally to board without mass-waking; caller gets `warning: "all_mention_throttled"`).
   - **Unified Machine Child Capacity Caps** (atomic SQL admission across BOTH `subagent_sessions` and `swarm_members`):
     - `MAX_ACTIVE_WORKERS_PER_SWARM = 6` (`state IN ('starting', 'working')`)
     - `MAX_TOTAL_MEMBERS_PER_SWARM = 16` (`state <> 'killed'`)
     - `MAX_ACTIVE_DURABLE_CHILDREN_PER_MACHINE = 8` (combined `subagent_sessions` + `swarm_members` in `starting`/`running`/`working`)
     - `MAX_TOTAL_DURABLE_CHILDREN_PER_MACHINE = 32` (combined non-killed `subagent_sessions` + `swarm_members`)
   - **OVH Hibernation Priority**: `session_reclaim::Candidate` treats idle Swarm workers (`swarm_coordinator_id.is_some()`, `status == Status::Running`, `in_flight == false`) identically to idle Tier B subagents (`subagent: true` priority tier), so idle swarm workers hibernate ahead of ordinary user sessions under OVH memory pressure and revive seamlessly on their next `[Swarm]` wakeup notice!

### 4.4 Deterministic Controller Stall Watchdog (Replaces `swarm_monitor`)

Instead of spawning a permanent LLM worker on a 3-minute cron (`swarm_monitor/SKILL.md`), `swarms/reconcile.rs` runs a deterministic check every 30 seconds for every `active` swarm:

1. **Missed-Wakeup Recovery**: Any member with `state = 'waiting'`, `last_read_seq < pending_wake_seq`, age `>= 60 s`, and no active `swarm_notices` row gets its coalesced wakeup re-enqueued immediately.
2. **Stuck-Turn Reconciliation**: Any member in `starting` `>= 90 s` (without an active in-process start lease) fails cleanly with cleanup; any member in `working` with no Hub live/pending turn and no progress `>= 10 min` is reconciled via durable `events` history (same proven pattern as `subagents/reconcile.rs`).
3. **Global Quiescence Stall Notice** (`STALL_THRESHOLD_MS = 180_000` — 3 minutes):
   - Triggers iff:
     - All non-killed workers are `waiting` (none `starting`/`working`/`stopping`), AND
     - Coordinator is idle (`Status::Running`, not busy/queued), AND
     - No unsettled `swarm_notices` row is in flight for this swarm, AND
     - At least one actionable condition holds: (`pending` or `in_progress` rows exist in `swarm_tasks`) OR (the latest board message was sent by a non-coordinator member and Coordinator has not replied since), AND
     - `now - max(last_activity_at_ms) >= 180_000`, AND
     - **`swarms.last_stall_notified_seq < latest_message_seq`** (strictly once per board watermark — never loops or spams!).
   - Action: Atomically bumps `swarms.last_stall_notified_seq = latest_message_seq` and dispatches ONE deterministic `[Swarm Stall]` notice to Coordinator listing every member's `state`, `last_post_seq`, `last_read_seq`, `turn_count`, and open `swarm_tasks`.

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
         pub member_name: String,
         pub depth: u8,                // 1 or 2 only
         pub enable_write_tools: bool,
         pub enable_mcp_tools: bool,
     }
     ```
   - `StartSession` validation **rejects** any launch where both `subagent_policy.is_some()` and `swarm_policy.is_some()` (mutually exclusive).
   - `SwarmLaunchPolicy::validate()` enforces strict ASCII identifier grammar on `swarm_id`, `coordinator_session_id`, `member_name` and `depth == 1 || depth == 2`.
2. **Controller Launch Gate, Restart Restoration & Runtime Policy Drift Fence**:
   - Persists `session_swarm_identity:<member_session_id>` containing `{ swarm_id, coordinator_session_id, member_name, depth, enable_write_tools, enable_mcp_tools }` BEFORE registering the member session.
   - `startup_restore.rs` invokes `hub.restore_swarm_identities()` alongside `hub.restore_subagent_identities()` on boot so every Swarm worker's identity and `SwarmLaunchPolicy` are restored into `Hub` before any launch, prompt gate, reclaim pass, or `TurnEnd` event runs.
   - `src/remote_runtime.rs` gates `EnsureSession` / `StartSession` / `ReadmitAccountSession` carrying `swarm_policy.is_some()` on `SWARM_LAUNCH_POLICY_PROTOCOL_VERSION = 59` (fail-closed if runtime Machine < 59), and includes `launch.swarm_policy != session.swarm_policy` in retained-worker drift comparison so a worker with stale/missing policy is never reused.
   - Populates `StartSession.swarm_policy` on every launch/resume of a Swarm worker. **Fail-closed**: if a session tagged as a Swarm worker lacks a valid persisted identity OR its runtime Machine negotiated protocol `< 59`, Controller refuses launch.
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
  - Every `swarm.*` action resolves `swarm_id` and `actor_name` authoritatively from `meta` (never from caller-supplied `swarm_id` or `sender_name` arguments!).
- **`cowboy_read` Scope**:
  - For Swarm worker sessions, `cowboy_read` permits ONLY `cowboy.swarm.*` and `cowboy.status` — refusing `sessions.*`, `drafts.*`, `calls.*`, `subagents.*`, `commands.*`, and cross-session inspection.
- **Complete External Prompt & Mutation Gate**:
  - Swarm worker sessions (`meta.swarm_id.is_some()`) reject ALL direct external prompts and user lifecycle mutations across every entrypoint: WebSocket `Send`/`RetryTurn`/`MoveDraft`/`ActivateDraft`/`Steer`/`Drain`/`Requeue`/`ClearConversation`/`SetConfigOption`/`Trash` (`client_commands.rs`), HTTP `POST /api/sessions/:id/prompt` / `current_turn` / `fork` / `duplicate` (`session_api.rs`, `session_context/fork.rs`), `external_intake.rs` webhooks/triggers, `agent_api` `queue.submit`, `scheduled_prompts`, and `peer_notices.rs`. Prompts enter a Swarm worker ONLY via the Controller's internal Swarm Turn-1 bootstrap or `NoticeKind::Swarm` wakeup dispatcher.
  - Humans interact with a Swarm by chatting with the Coordinator OR posting directly to the Swarm Board (`POST /api/sessions/:coordinator_id/swarm/messages`, `sender_kind = 'owner'`), which routes through the exact same durable board + `@mention` wakeup engine!
- **HTTP Route Authorization (`components/server-auth/src/server/http_policy.rs`)**:
  - `authorize_session_route` enforces `principal.can_see(owner)` on `GET /api/sessions/:id/swarm*` and `principal.can_mutate(owner)` on `POST /api/sessions/:id/swarm*`, and rejects Swarm REST routes when `:id` is a worker session rather than the coordinator session (except read-only observed transcript inspection).
- **Plan Mode & Account Revocation Serialization (`server-accounts`)**:
  - Coordinator entering `plan` mode triggers `stop_write_swarm_workers_on_plan_mode` (stopping active `enable_write_tools == true` workers cleanly) and refuses new `add` calls until unrestricted mode is confirmed.
  - `components/server-accounts/src/server/provider_accounts/revocation/pass.rs` & `revocation.rs` add a `stop_account_swarms` barrier alongside `stop_account_subagents` (`swarms_stopped` gate on revocation completion), querying `active_or_unconfirmed_swarm_members_for_account(account_id)` so account revocation NEVER finishes while any Swarm member is active or unconfirmed; admission rejects new `add`/`wake` under disabled, suspended, or revoking accounts.
- **Memory & Capacity Reclaim (`session_reclaim.rs` & `memory_reclaim.rs`)**:
  - `session_reclaim::candidates_in` sets `candidate.subagent = meta.subagent_parent_id.is_some() || meta.swarm_coordinator_id.is_some()`, so BOTH capacity reclaim (`session_reclaim.rs`) and cgroup memory pressure reclaim (`memory_reclaim.rs`) prioritize hibernating idle Swarm workers ahead of ordinary user sessions.

---

## 6. Durable Storage Schema & Lifecycle Fences

### 6.1 Migrations (`0106_swarms.sql` & `sqlite/0081_swarms.sql`)

All foreign keys to `sessions(id)` use `ON DELETE CASCADE` for rollback compatibility, while **retention hard-delete safety** is enforced in purge SQL (same proven invariant as Stage 2 §5.1).

1. **`swarms`**:
   - `swarm_id TEXT PRIMARY KEY`
   - `coordinator_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE`
   - `owner_user_id TEXT NOT NULL`, `provider_account_id TEXT NOT NULL`, `runtime_machine_id TEXT NOT NULL`, `target_machine_id TEXT NOT NULL`
   - `title TEXT NOT NULL DEFAULT ''`
   - `state TEXT NOT NULL CHECK (state IN ('active', 'closing', 'closed'))`
   - `plan_json TEXT NOT NULL DEFAULT '{}'`
   - `next_message_seq BIGINT NOT NULL DEFAULT 0`
   - `total_wakeups BIGINT NOT NULL DEFAULT 0`
   - `max_total_wakeups BIGINT NOT NULL DEFAULT 200`
   - `max_turns_per_member BIGINT NOT NULL DEFAULT 30`
   - `last_stall_notified_seq BIGINT NOT NULL DEFAULT 0`
   - `clear_generation BIGINT NOT NULL DEFAULT 0`
   - `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `closed_at_ms BIGINT`
   - Partial unique index: `CREATE UNIQUE INDEX swarms_active_coordinator_idx ON swarms (coordinator_session_id) WHERE state <> 'closed';`
2. **`swarm_members`**:
   - `member_id TEXT PRIMARY KEY` (`swm-m-<32hex>`)
   - `swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE`
   - `name TEXT NOT NULL`
   - `session_id TEXT NOT NULL UNIQUE`
   - `operation_id TEXT NOT NULL`, `shard_index INT NOT NULL DEFAULT 0`, `args_hash TEXT NOT NULL`
   - `spawned_by TEXT NOT NULL`, `depth SMALLINT NOT NULL CHECK (depth IN (1, 2))`
   - `workspace_mode TEXT NOT NULL CHECK (workspace_mode IN ('inherit', 'share', 'branch'))`
   - `workspace_path TEXT NOT NULL DEFAULT ''`, `branch_name TEXT`
   - `model TEXT`, `enable_write_tools BOOLEAN NOT NULL DEFAULT FALSE`, `enable_mcp_tools BOOLEAN NOT NULL DEFAULT FALSE`
   - `forked_from_member TEXT`, `forked_from_session_id TEXT`, `forked_before_seq BIGINT`, `fork_mode TEXT`
   - `channels_json TEXT NOT NULL DEFAULT '["main"]'`
   - `state TEXT NOT NULL CHECK (state IN ('starting', 'working', 'waiting', 'stopping', 'failed', 'killed'))`
   - `cleanup_state TEXT NOT NULL CHECK (cleanup_state IN ('unconfirmed', 'confirmed'))`
   - `turn_count BIGINT NOT NULL DEFAULT 1`, `active_turn_seq BIGINT NOT NULL DEFAULT 1`
   - `last_read_seq BIGINT NOT NULL DEFAULT 0`, `last_post_seq BIGINT NOT NULL DEFAULT 0`, `last_post_at_ms BIGINT`
   - `pending_wake_seq BIGINT NOT NULL DEFAULT 0`, `last_wake_dispatched_at_ms BIGINT`
   - `last_error TEXT`
   - `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `killed_at_ms BIGINT`
   - Partial unique index: `CREATE UNIQUE INDEX swarm_members_active_name_idx ON swarm_members (swarm_id, name) WHERE state <> 'killed';`
   - Idempotency constraint: `UNIQUE (swarm_id, operation_id, shard_index)`
   - Machine capacity & cleanup index: `CREATE INDEX swarm_members_runtime_machine_active_idx ON swarm_members (runtime_machine_id, state) WHERE state <> 'killed' OR cleanup_state <> 'confirmed';`
3. **`swarm_messages`**:
   - `swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE`
   - `seq BIGINT NOT NULL`
   - `channel TEXT NOT NULL DEFAULT 'main'`
   - `sender_name TEXT NOT NULL`
   - `sender_kind TEXT NOT NULL CHECK (sender_kind IN ('coordinator', 'worker', 'owner', 'system'))`
   - `body TEXT NOT NULL`
   - `mentions_json TEXT NOT NULL DEFAULT '[]'`
   - `screenshot_json TEXT`
   - `operation_id TEXT`
   - `created_at_ms BIGINT NOT NULL`
   - `PRIMARY KEY (swarm_id, seq)`
   - Partial unique index (for idempotent posts with non-null `operation_id`): `CREATE UNIQUE INDEX swarm_messages_op_idx ON swarm_messages (swarm_id, sender_name, operation_id) WHERE operation_id IS NOT NULL;`
   - Channel read index: `CREATE INDEX swarm_messages_channel_seq_idx ON swarm_messages (swarm_id, channel, seq ASC);`
4. **`swarm_tasks`**:
   - `swarm_id TEXT NOT NULL REFERENCES swarms(swarm_id) ON DELETE CASCADE`
   - `task_id TEXT NOT NULL`
   - `channel TEXT NOT NULL DEFAULT 'main'`
   - `title TEXT NOT NULL`, `body TEXT NOT NULL DEFAULT ''`
   - `status TEXT NOT NULL CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled'))`
   - `claimed_by TEXT`, `result_summary TEXT`
   - `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`
   - `PRIMARY KEY (swarm_id, task_id)`
   - Claim index: `CREATE INDEX swarm_tasks_pending_idx ON swarm_tasks (swarm_id, status, created_at_ms ASC, task_id ASC) WHERE status = 'pending';`
5. **`swarm_notices`**:
   - Exact structural parity with `subagent_notices` (`0105_subagents.sql` / `0080_subagents.sql`), keyed by `completion_id TEXT PRIMARY KEY` (`swarm-notice:<swarm_id>:<target_key>:<wake_seq>`):
     `swarm_id`, `target_session_id REFERENCES sessions(id) ON DELETE CASCADE`, `target_member_name`, `target_seq BIGINT`, `clear_generation BIGINT`, `state CHECK ('enqueued','accepted','consumed','unknown')`, `dispatch_started_at_ms`, `dispatch_command_id`, `dispatch_worker_epoch`, `echo_seq`, `reason`, `last_undelivered_key`, `notice_text`, `created_at_ms`, `updated_at_ms`.
   - Single coalesced enqueued notice per target: `CREATE UNIQUE INDEX swarm_notices_one_enqueued_idx ON swarm_notices (swarm_id, target_member_name) WHERE state = 'enqueued';`
   - Echo index on `events` (`payload ->> 'cmid' LIKE 'swarm-notice:%'`).

### 6.2 Clear, Delete, Retention Purge & Non-Circular Cleanup

- **Coordinator Clear (`order_session_clear`)**:
  - Performs **DB-only CAS** inside the Clear transaction: transitions active `swarms.state -> 'closing'`, bumps `swarms.clear_generation`, marks all non-killed `swarm_members.state -> 'stopping'`, and withdraws all `enqueued` `swarm_notices` (`consumed`, `reason = 'session_cleared'`). **Zero remote RPCs** inside the Clear lock!
- **Coordinator Delete / Trash**:
  - Marks active `swarms.state -> 'closing'` and all non-killed `swarm_members.state -> 'stopping'`; reconciler drives cleanup.
- **Non-Circular Confirmed Cleanup**:
  - Reconciler (`swarms/reconcile.rs`) processes `stopping`, `failed`, and unconfirmed `killed` members identically to Stage 2:
    1. Stop active worker process on runtime Machine (if live).
    2. Call `Action::Close` (or `Action::AbandonPreparation` if still preparing) on Target Machine and await receipt (`closed` or `not_found`).
    3. Soft-delete `member.session_id` (`deleted_at_ms`).
    4. Only after steps 1–3 succeed: commit `state = 'killed', cleanup_state = 'confirmed'`.
  - When a `closing` Swarm has zero remaining members with `state <> 'killed' OR cleanup_state <> 'confirmed'`, reconciler transitions `swarms.state -> 'closed', closed_at_ms = now`.
- **Both-Sides Retention Hard-Delete Guard**:
  - Retention purge SQL excludes any session `S` where:
    ```sql
    NOT EXISTS (
      SELECT 1 FROM swarms sw
      JOIN swarm_members sm ON sm.swarm_id = sw.swarm_id
      WHERE (sw.coordinator_session_id = S.id OR sm.session_id = S.id)
        AND (sm.state <> 'killed' OR sm.cleanup_state <> 'confirmed')
    )
    ```
  - Also guarded for `swarms` with `state <> 'closed'` so an active Swarm can never be cascade-purged!
- **Start Lease**: `hub.acquire_swarm_start_lease(&member_session_id)` shields each shard across `PreparationV1` -> `Action::Prepare` -> `working` CAS -> Turn-1 brief dispatch from premature reconciler failure/cleanup.

---

## 7. Antigravity ACP Facade & Tool Budget

### 7.1 Compact 2-Tool Surface (`facade-tools.mjs` + `swarm-durable.mjs`)

To preserve ample headroom inside `AGY_MCP_TOOL_BUDGET_BYTES = 52_000` (`applyAgyToolBudget`), Stage 3 adds only **two** Priority-1 MCP tools (~2.2 KiB combined serialized schema) — and exposes them **only** when `swarm.enabled === true` (coordinator) or `descriptor.swarm_policy` is present (workers):

1. **`Swarm`** (exposed to Coordinator and `depth == 1` workers; hidden from `depth == 2` helpers and Tier B subagents):
   - `action`: `"status" | "models" | "add" | "model" | "kill" | "title" | "plan" | "close"`
   - Optional fields (compact descriptions): `name`, `brief`, `model`, `fork`, `workspace` (`"inherit" | "share" | "branch"`), `read_only`, `enable_mcp_tools`, `n` (`2..6`), `tasks` (`string[]`, max 6), `all` (boolean for `models`), `reason`, `title`, `plan` (object `{ goal, threads?, tasks? }`), `resume` (boolean for `model`).
   - Deterministic `operation_id`: derived from `(turnNonce, callId, action, canonicalArgs)` (same Stage 2 `requireInvocationKey` contract so retries replay safely).
2. **`SwarmBoard`** (exposed to Coordinator, `depth == 1` workers, and `depth == 2` helpers):
   - `action`: `"read" | "post" | "claim_next" | "complete_task" | "status"`
   - Optional fields: `since` (integer `>= 0`), `channel` (string, default `"main"`), `message` (string), `mentions` (`string[]`), `task_id` (string), `summary` (string), `screenshot` (`{ path, caption }`).
   - Explicitly instructs: *"Do not poll or wait in a loop; after posting, end your turn and Cowboy will wake you automatically when mentioned."*

### 7.2 Routing Projection & Hook Updates (`projection.mjs`, `hook.mjs`, `launch.mjs`)

- **`launch.mjs`**: Parses `descriptor.swarm_policy` strictly fail-closed before `initialize` (rejects malformed JSON or coexistence with `subagent_policy`). Sets worker facade mode (`rootReadOnly = !enable_write_tools`, `swarmRole = { swarmId, memberName, depth, allowMcp: enable_mcp_tools }`), hiding `Subagent*` tools and exposing `SwarmBoard` (+ `Swarm` if `depth == 1`).
- **`projection.mjs`**:
  - On Coordinator when `swarm.enabled === true`: updates `UNAVAILABLE_SKILLS_NOTE` to drop `swarm` from the unavailable list (keeping `schedule`, `browser`, `run-workflow`, `learn` unavailable) and adds a 2-line Swarm routing note directing `/swarm` and multi-agent board coordination to `mcp_cowboy_Swarm` + `mcp_cowboy_SwarmBoard`, emphasizing turn-end async wakeup (no `swarm_wait`).
  - On Swarm workers (`swarmRole` present): injects a concise `<cowboy_swarm_member>` block naming `member_name`, `depth`, `spawned_by`, `workspace_path`, `branch`, and the board/turn-end wakeup contract (omitting `ROOT_DELEGATION`).
- **`hook.mjs`**: Updates `DELEGATION_REASON` for native `swarm`, `post_message`, `read_board`, `swarm_wait`, `claim_next` to point directly to `mcp_cowboy_Swarm` and `mcp_cowboy_SwarmBoard` (and explaining that `swarm_wait` is replaced by ending the turn for automatic Controller wakeup).

---

## 8. Web & Desktop UI Integration

Stage 3 extends Cowboy's existing Tasks pane (`DesktopTasksView` / `MobileTasksSheet`) and session sidebar cleanly:

- **Sidebar Filtering**: `SessionMeta::for_client()` adds `swarm_id: Option<String>`, `swarm_coordinator_id: Option<String>`, and `swarm_member_name: Option<String>`. Web/iOS top-level sidebar filters out `swarm_coordinator_id != null` (just as it filters `subagent_parent_id != null`).
- **REST & Live Update Contract**:
  - `GET /api/sessions/:id/swarm` -> `{ swarm, members, tasks, recent_messages }` (authoritative snapshot on open/reconnect).
  - `GET /api/sessions/:id/swarm/messages?since=<seq>&channel=<ch>&limit=<n>` -> paginated board log.
  - `POST /api/sessions/:id/swarm/messages` -> Owner board post (`sender_kind = 'owner'`, `sender_name = 'owner'`, optional `channel`, `mentions`), triggering standard `@mention` wakeup.
  - `POST /api/sessions/:id/swarm/members/:name/stop` and `.../kill` -> Owner emergency Stop / Kill controls (works even while Coordinator is hibernated).
  - `POST /api/sessions/:id/swarm/close` -> Owner Swarm close (stops & kills all members cleanly).
  - Lightweight WS broadcast event (`Outbound::SwarmUpdated { session_id, swarm_id, latest_seq, revision }`) triggers debounced UI refresh without bloating the main conversation event stream.
- **Swarm View inside Tasks Pane**:
  - **Overview header**: Swarm title, state chip (`active`/`closing`/`closed`), goal + threads from `plan_json`, wakeup/turn budget indicator, and screenshot timeline cards (loaded through existing authenticated session-file read endpoint scoped to the member's worktree).
  - **Roster list**: Member cards showing `name`, `depth`/`spawned_by`, `model`, `workspace` mode & branch, `state` dot, turn count, plus buttons to **View Transcript** (reusing `SubagentDetail` observed transcript reader), **Stop**, and **Kill**.
  - **Board tab**: Channel filter pills (`All`, `main`, custom channels), chronological `#seq` messages with highlighted `@mentions`, and an **Owner Compose** input to steer `@coordinator` or any `@member`.

---

## 9. Compatibility, Rollout & Verification Plan

### 9.1 Staged Zero-Downtime Rollout

1. **Step 1 — Plugin (`antigravity-acp`)**: Ship backward-compatible `Swarm` / `SwarmBoard` facade (hidden until `capabilities.experimental.cowboySwarm.enabled` / `cowboy_status.swarm.enabled` is true) + `descriptor.swarm_policy` reader. Older Controllers/Machines see zero behavior change.
2. **Step 2 — Controller (`cowboy-server`)**: Deploy additive migrations `0106_swarms.sql` / `0081_swarms.sql`, Swarm coordinator/reconciler/watchdog, `NoticeKind::Swarm`, `swarm.*` Agent API, REST/WS endpoints, and Web UI. `agent_api::status.swarm.enabled` stays `false` until runtime Machine reaches protocol 59!
3. **Step 3 — `cowboy-workers` Pin Promotion & Machine Rollout (Protocol 59)**:
   - Verify `executorDigest` mechanical equality gate (`old_pin` vs `new_pin`) and `just execution-keeper-conformance` (12/12) — `cowboy-execution-host` is untouched.
   - Advance `inputs.cowboy-workers`, deploy Hawk (`cowboy-machine-writer-host-release`) and OVH (`tools/ovh-machine-host-release.sh --workers`) so runtime Machine reaches protocol 59 and workers support `--swarm-policy` + Swarm extension allowlist.
   - `swarm.enabled` flips to `true` automatically with zero manual feature-flag toggles.
4. **Step 4 — Live OVH + Hawk Acceptance**: End-to-end production acceptance on real `antigravity` session (see §9.2).

### 9.2 Verification Matrix

| Layer | Automated & Live Verification Required |
|---|---|
| **Store & Migrations (Postgres + SQLite + `copy.rs`)** | `just test-postgres` + SQLite contract tests: `0106`/`0081` schema parity, `copy.rs` round-trip, partial unique index allowing killed-name reuse, `(swarm_id, operation_id, shard_index)` idempotency, unified machine cap across `subagent_sessions` + `swarm_members`, single-enqueued `swarm_notices` coalescing, `claim_next` race-free single-winner concurrency test, both-sides retention hard-delete guard. |
| **Trusted Launch Policy & Worker Security** | Rust tests proving: `StartSession` rejects dual `subagent_policy` + `swarm_policy`; protocol `< 59` fails closed; `ensure_worker_accepts_swarm_policy` rejects older worker binaries; `read_only_gate` blocks `fs/writeFile` and arbitrary `process/start` for `inherit`/`read_only` swarm workers; `extension_broker.rs` allows ONLY depth-scoped `swarm.*` `cowboy_execute` actions on workers and blocks `calls.*`/`subagents.*`/`commands.*`/`control.apply`/`memory_put`. |
| **Controller Coordinator, Wakeup, Budgets & Watchdog** | Integration tests proving: depth-1 worker spawning depth-2 helper + depth-2 refusal + no write/MCP privilege escalation; killing worker preserves helper; coalesced multi-mention wakeup + TurnEnd deferred wakeup + `board_read` notice withdrawal; per-member turn cap & per-swarm wakeup cap pause; `@all` 10 s throttle; 180 s Stall Watchdog firing once per `latest_message_seq`; model switch on `waiting` worker (refused when `working`) + `transcript_snapshot` fork bounded at 48 KiB; DB-only Clear CAS + non-circular `Action::Close` cleanup confirmation; plan-mode stops writable workers; external prompt gate blocks WS/HTTP/`queue.submit` on worker sessions. |
| **Antigravity ACP Proxy & Tool Budget** | Node tests proving: `Swarm`/`SwarmBoard` hidden until `swarm.enabled === true`; `applyAgyToolBudget` keeps Priority-1 tools well under 52 KiB even with 128 user MCP tools; `descriptor.swarm_policy` fails closed on malformed input and hides `Subagent*` on workers; `hook.mjs` denies native `swarm`/`post_message`/`read_board`/`swarm_wait`/`claim_next` with updated guidance; `projection.mjs` switches cleanly between coordinator and worker projections. |
| **Web UI** | Web typecheck, lint, and unit/component tests proving: `swarm_coordinator_id != null` hidden from sidebar; Swarm Overview/Roster/Board rendering, channel filtering, Owner compose, and Stop/Kill actions. |
| **Live Production Acceptance (OVH + Hawk)** | Real Antigravity session creating a 2-worker Swarm (1 `share` writer + 1 `inherit` read-only reader) + 1 `depth=2` helper: verify isolated worktree write, read-only enforcement on `inherit`, peer `@mention` board handoff waking target across turns, Coordinator idle wakeup on worker completion, `model` switch on idle worker, `fork: "coordinator"` (`transcript_snapshot`), Coordinator `git diff`/merge of worker branch, and `Swarm(action: "close")` confirming `cleanup_state = 'confirmed'`, `deleted_at_ms` committed, and zero leaked Hawk keepers. |
