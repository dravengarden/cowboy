# Stage 2 (M3): Complete Antigravity Subagents — Cross-Turn Wakeup, Multi-Turn Reuse, Dynamic Definitions & Isolated Target Worktrees

**Status**: Design Draft (Revision 1 — pre-implementation design review)  
**Scope**: Stage 2 (`feat/m3-complete-subagents`) following Stage 1 (`docs/antigravity-d3-background-commands.md`, shipped in release `3.174.0`, Machine protocol 57).  
**Out of scope**: Stage 3 (Cowboy-hosted Swarm) and Stage 4 (Target-hosted `run_workflow`).

---

## 1. Problem Statement & Goals

In Cowboy today, `agy 1.5.20` declares no ACP `subagents` capability and its native `invoke_subagent` / `define_subagent` / `manage_subagents` / `send_message` tools execute locally on OVH (where the workspace directory is an empty runtime directory, `agy` processes are subject to OVH `MemoryMax=8G` hibernation, and Cowboy sees no ACP subagent lifecycle). Therefore, Cowboy's `antigravity-acp` proxy currently hosts a minimal in-turn `Subagent` + `StopSubagent` facade (`components/provider-runtime/packages/antigravity-acp/subagents.mjs`).

That baseline leaves four concrete gaps compared to full subagent workflows:

1. **One-shot only (no multi-turn reuse)**: `subagents.mjs` immediately closes a child's native `agy` session when its first prompt settles (`finishChild`), so a parent cannot send follow-up instructions to an existing subagent (`SendSubagentMessage`) or inspect/prune its active/idle subagent roster (`ManageSubagents`).
2. **No custom/read-only role definitions**: Every subagent inherits the parent's full write/MCP tool surface and static `SUBAGENT_GUIDANCE`; there is no `DefineSubagent` and no built-in read-only `research` role.
3. **No isolated target worktrees (`share` / `branch`)**: All subagents share the parent's working directory on the Target Machine, making parallel editing/building subagents collide on working-tree files and build outputs.
4. **Strict in-turn lifetime only (no cross-turn async wakeup)**: `proxy.mjs` calls `await this.subagents.finish(record.sessionId)` at parent turn end because the parent's execution `Ledger` (`src/worker_execution/ledger.rs`) strictly closes at turn end (`state.current_turn = None`) and refuses all `fs/*`, `process/*`, and `cowboy/extensionCall` traffic outside an active turn. A parent cannot launch a long-running subagent asynchronously, end its own turn to preserve prompt-cache / avoid idle-wait timeouts, and be woken automatically when the subagent completes.

**Goals of M3**:
- Provide a unified, backward-compatible 5-tool Antigravity subagent surface: `Subagent`, `SendSubagentMessage`, `ManageSubagents`, `DefineSubagent`, and `StopSubagent`.
- Preserve **100% of Cowboy's execution `Ledger` invariants** — never admitting Target Machine mutations outside an active session turn.
- Require **zero Machine protocol bump** (stays on Machine 57; reuses existing `PrepareWorkspaceRequest { base_worktree, include_uncommitted }` from protocol 54 and existing `ExecutionBinding` + `cowboy-execution-host` keepers).
- Reuse Cowboy's **generalized durable completion-notice engine** (`managed_call_notices` / `notice_delivery.rs` from Stage 1) and native **`SUBAGENT_UPDATE` (`cowboy_subagent`)** UI anchors (`web/src/TaskRow.tsx` / `SubagentCard.tsx`) so durable subagents survive parent turn end, OVH hibernation, and Controller restarts.

---

## 2. Two-Tier Architecture Overview

Rather than weakening the parent's execution `Ledger` or forcing every trivial read-only lookup to pay a ~320 MB cold OVH `agy` process, M3 uses **two cleanly separated execution tiers** behind one unified tool surface:

| Dimension | Tier A — Fast In-Turn Proxy Subagent | Tier B — Durable Cross-Turn / Worktree Subagent |
|---|---|---|
| **Selection trigger** | `workspace: "inherit"` AND `background: false` (default) | `background: true` OR `workspace: "share"` OR `workspace: "branch"` |
| **Runtime host** | Child native `agy` session inside parent's OVH `agy` process (`subagents.mjs`) | First-class Cowboy child Session (`origin = Api`, `system = true`, hidden from top-level sidebar) with its own `cowboy-execution-host` keeper & `Ledger` |
| **Startup & RAM** | ~1 s, ~10 MB incremental RAM | Normal Antigravity session (~320 MB active on OVH; auto-hibernates to ~0 MB when idle!) |
| **Target workspace** | Parent's canonical workspace root (`inherit`) | `inherit`: parent's workspace root on its own keeper; `share`: clean git worktree from parent committed `HEAD` (`include_uncommitted: false`); `branch`: isolated git worktree from parent live state (`include_uncommitted: true`) |
| **Lifetime across parent turns** | **Running** children still stop at parent turn end (preserving parent `Ledger` closure). **Settled** children stay open in `idle` state (bounded LRU `MAX_IDLE = 16`, zero work while idle) for multi-turn `SendSubagentMessage` in later parent turns. | Fully cross-turn! Child continues running in its own turn & `Ledger` after parent ends its turn, surviving parent hibernation and Controller restarts. |
| **Completion delivery** | Synchronous return to `Subagent` / `SendSubagentMessage` call (or `wait_seconds` poll within turn) | Durable `[Cowboy]` completion notice (`subagent-notice:<subagent_id>:<turn_seq>`) via `managed_call_notices` / `notice_delivery.rs`; explicit post-terminal `Subagent(subagent_id)` / `ManageSubagents(status)` withdraws pending notice (`result_read`) |
| **UI projection** | Native ACP `subagent_update` + observed child transcript (existing) | Controller projects native `SUBAGENT_UPDATE` (`cowboy_subagent`) anchor onto parent timeline (title, role, workspace/branch badge, state chip, Stop button, clickable detail card) |
| **Nesting / recursion** | Strictly depth 1 (child cannot call any subagent or background-command tool) | Strictly depth 1 (child marked `is_subagent = true`; Controller refuses `subagents.*` and `commands.*`; facade hides subagent/background tools) |
| **Capability gating** | Always available on `antigravity >= 0.2.55` (backward-compatible with older Controllers) | Exposed ONLY when Controller `agent_api::status` reports `subagents.enabled === true` (and `worktrees: true` for `share`/`branch`) |

---

## 3. Tool Surface & Schemas (`antigravity-acp`)

All five tools remain inside the closed `mcp_cowboy_*` facade namespace (`facade-tools.mjs` / `facade.mjs` / `subagent-definitions.mjs` / `subagent-durable.mjs`). Existing `Subagent` and `StopSubagent` call signatures remain 100% backward-compatible.

### 3.1 `DefineSubagent`

Registers a reusable subagent type for the current parent session (persisted to Controller `subagent_definitions` when `subagents.enabled === true`, and held in-memory in `subagent-definitions.mjs` for Tier A).

- **Inputs**:
  - `name` (`string`, required): `^[a-z][a-z0-9_-]{0,47}$`; reserved names `"self"` and `"research"` cannot be overwritten.
  - `description` (`string`, required, 1..512 chars): short purpose description.
  - `system_prompt` (`string`, required, 1..32,768 bytes): role instructions appended to `SUBAGENT_GUIDANCE`.
  - `enable_write_tools` (`boolean`, optional, default `false`): whether the child may call `WriteFile`, `EditFile`, `RunCommand`, `StopCommand`. **Fail-closed default (`false`)**.
  - `enable_mcp_tools` (`boolean`, optional, default `false`): whether the child may access the parent's extension MCP tools (excluding subagent/background-command/session-control tools).
- **Bounds**: `MAX_DEFINED_TYPES = 32` per parent session (updating an existing custom name replaces it atomically without consuming a new slot).
- **Built-in types** (always present, immutable):
  - `self`: `enable_write_tools: true`, `enable_mcp_tools: true` (inherits parent's workspace & allowed MCP tools, minus nested subagents & background commands).
  - `research`: `enable_write_tools: false`, `enable_mcp_tools: false` (strictly read-only workspace exploration: `ReadFile`, `ListDirectory`, `SearchFiles`).

### 3.2 `Subagent` (extended)

- **Existing args** (unchanged): `prompt`, `description`, `subagent_id`, `wait_seconds` (0..600), `model`.
- **New optional args**:
  - `type_name` (`string`, default `"self"`): `"self"`, `"research"`, or any custom type from `DefineSubagent`.
  - `role` (`string`, optional, <= 80 chars): concise role label shown in UI/roster (defaults to `description` or `type_name`).
  - `workspace` (`"inherit" | "share" | "branch"`, default `"inherit"`): only advertised in `inputSchema` when Controller reports `subagents.worktrees === true`; calling `share`/`branch` otherwise fails closed.
  - `background` (`boolean`, default `false`): only advertised in `inputSchema` when Controller reports `subagents.enabled === true`. When `true`, starts asynchronously as Tier B and returns `{ subagent_id, tier: "durable", state: "running", workspace_path, branch, notice_armed: true }` without blocking the parent turn (cannot be combined with `wait_seconds > 0` or `subagent_id`).
- **Behavior when called with `subagent_id` (and no `prompt`)**:
  - Looks up `subagent_id` in Tier A first, then Tier B (`subagents.read` with `wait_seconds`).
  - For a terminal Tier B subagent, explicit `Subagent({ subagent_id })` returns the full bounded report and withdraws any pending `subagent-notice:` (`result_read`), mirroring Stage 1 `RunCommand({ command_id })`.

### 3.3 `SendSubagentMessage`

Continues an existing direct subagent with a follow-up prompt, preserving its full conversation history and worktree.

- **Inputs**:
  - `subagent_id` (`string`, required)
  - `message` (`string`, required, 1..65,536 bytes)
  - `wait_seconds` (`integer`, optional, 0..600; default `600` for Tier A, `0` when `background: true`)
  - `background` (`boolean`, optional, default `false`; Tier B only — rejected on Tier A with clear guidance)
- **Semantics**:
  - **Tier A (`idle` native child)**: reopens child facade turn (`beginTurn(nativeId)`), checks parent mode & turn liveness, emits `subagent_update(state: "running")` + linked `session_message`, sends `session/prompt`, awaits up to `wait_seconds`, settles back to `idle` (never closing `nativeId` unless failed/violated/evicted). Refuses if child is already `running` or `closed`/`failed`.
  - **Tier B (durable child session)**: calls Controller `subagents.send`. If child is `idle` (or hibernated on OVH), Controller wakes/resumes it, grants a creator turn budget (`creator_grants`), submits the prompt, increments `active_turn_seq`, arms `subagent-notice:<subagent_id>:<turn_seq>`, updates parent's `SUBAGENT_UPDATE` row to `running`, and either returns immediately (`background: true` / `wait_seconds: 0`) or long-polls up to `wait_seconds`. Refuses with `subagent_busy` if child already has an active turn, or `subagent_killed` if killed.

### 3.4 `ManageSubagents`

Inspects or terminates direct subagents of the parent session across both tiers.

- **Inputs**:
  - `action` (`"list" | "status" | "kill" | "kill_all"`, required)
  - `subagent_ids` (`string[]`, required for `"kill"`, single-element required for `"status"`, forbidden for `"list"`/`"kill_all"`)
- **Semantics**:
  - `list`: merges Tier A registry + Controller `subagents.list` (read-only, zero side effects) into one deterministic list: `subagent_id`, `role`, `type_name`, `tier` (`"in_turn"` | `"durable"`), `state` (`"starting"` | `"running"` | `"idle"` | `"stopping"` | `"failed"` | `"killed"`), `workspace`, `workspace_path`, `branch`, `model`, `turns`, `last_error`.
  - `status`: returns detailed state + latest bounded report/error for one `subagent_id` (and withdraws pending `subagent-notice:` when reading a terminal Tier B subagent via explicit tool call).
  - `kill`:
    - Tier A: cancels if running, closes native `agy` session (`closeById`), transitions state to `killed`, removes from idle LRU.
    - Tier B: calls Controller `subagents.kill` — cancels active turn, stops child session, schedules durable session deletion + Target Machine worktree cleanup (`share`/`branch`), marks row `stopping` -> `killed` once confirmed, and updates parent's `SUBAGENT_UPDATE` anchor.
  - `kill_all`: applies `kill` to every live/idle Tier A and Tier B direct subagent of the parent.

### 3.5 `StopSubagent` (existing, preserved)

- Stops a currently `running` subagent (Tier A or Tier B) **without destroying** its reusable state or isolated worktree (Tier A settles to `idle`/`cancelled`; Tier B cancels the active turn and settles to `idle` so the parent can inspect partial work, merge commits, send a follow-up `SendSubagentMessage`, or explicitly `ManageSubagents({ action: "kill" })` to delete the worktree).

---

## 4. Tier A Detailed Design (Proxy-Hosted Reusable Subagents & Per-Channel Permissions)

### 4.1 Per-Channel Facade Tool Policy (`facade.mjs`)

Today `Facade` treats all channels identically except blocking `Subagent`/`StopSubagent`/`RunCommand({ background: true })` for children. M3 extends each child channel binding (`runtime.bindChannel(channel, { sessionId, readOnly, allowMcp })`) with:

- `readOnly: boolean` (`!def.enableWriteTools`):
  - `tools/list` for that channel omits `WriteFile`, `EditFile`, `RunCommand`, `StopCommand`, `UpdatePlan` (keeping strictly `ReadFile`, `ListDirectory`, `SearchFiles`).
  - `tools/call` independently enforces the same allowlist (defense in depth — a model hallucinating `WriteFile` receives a deterministic `ToolError` and never touches the Target Machine).
- `allowMcp: boolean` (`def.enableMcpTools`):
  - When `false`, `tools/list` omits all extension tools and `tools/call` rejects any extension tool call on that channel.
  - When `true`, child inherits parent's extension tools **except** subagent/background-command/session-control actions (`commands.*`, `subagents.*`, `sessions.create`, `sessions.delete`, `queue.submit` remain blocked for children).
- **Parent mode never weakened**: If the parent is in `plan` mode, even a write-enabled child (`enable_write_tools: true`) still passes through `planGate` (exact-payload owner approval for mutating calls), identical to today.

### 4.2 Idle Retention & Multi-Turn Reuse (`subagents.mjs`)

- Replace immediate `closeById(nativeId)` on normal completion (`completed` or clean `cancelled` with zero violation/uncertain effect) with transitioning `child.state = "idle"` and inserting `nativeId` into `this.idleOrder` (bounded LRU, `MAX_IDLE_CHILDREN = 16` per parent).
- **Close immediately (never retain in `idle`)** when:
  - Child failed with backend error, policy violation, uncertain effect, or unresponsive cancel (`terminate`), OR
  - Parent session is `closing`, `Clear`ed, or `agy` exits (`exited()`).
- **Eviction**: When `idleOrder.length > MAX_IDLE_CHILDREN`, evict oldest idle child and call `closeById(evictedId)` asynchronously.
- **Follow-up turn (`send(parentId, childId, message, ...)`)**:
  - Verify `child.parent === parentId`, `child.state === "idle"`, parent turn is active and not uncertain/violated, and parent mode has not changed incompatibly.
  - Re-bind `child.parentTurn = parentTurn`, reset `child.text = ""`, `child.replied = false`, `child.cancelled = false`, increment `child.turns += 1`, set `child.state = "running"`, reopen `facade.beginTurn(child.id)`, emit `subagent_update(state: "running")` + linked `session_message`, send `session/prompt`, and wait up to `wait_seconds`.
- **Parent turn end (`finish(parentId)`)**:
  - Stops ONLY children in `RUNNING` (`starting` | `running`) state, preserving `idle` children across parent turns (zero background `agy` activity while parent is idle, so parent's execution `Ledger` closes cleanly with zero open obligations).
- **Structure hygiene**: Place definition storage/validation in `subagent-definitions.mjs` and Tier B / unified dispatch in `subagent-durable.mjs` so `subagents.mjs` and `facade.mjs` stay clean and modular.

---

## 5. Tier B Detailed Design (Controller-Owned Durable Subagents)

### 5.1 Additive Storage Schema (Paired PG `0105` & SQLite `0080`)

Two additive tables with `ON DELETE CASCADE` (matching Stage 1's rollback-safe pattern — never `ON DELETE RESTRICT`!):

1. **`subagent_definitions`**:
   - Primary key: `(parent_session_id, name)`
   - Columns: `parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE`, `name TEXT NOT NULL`, `description TEXT NOT NULL`, `system_prompt TEXT NOT NULL`, `enable_write_tools INTEGER/BOOLEAN NOT NULL`, `enable_mcp_tools INTEGER/BOOLEAN NOT NULL`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`.
2. **`subagent_sessions`**:
   - Primary key: `subagent_id TEXT PRIMARY KEY` (`sub-<32hex>`)
   - Unique idempotency key: `UNIQUE(parent_session_id, operation_id)`
   - Columns:
     - `parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE`
     - `child_session_id TEXT NOT NULL UNIQUE` (real Cowboy session ID `sess-...`)
     - `owner_user_id TEXT NOT NULL`
     - `provider_account_id TEXT NOT NULL`
     - `type_name TEXT NOT NULL`
     - `role TEXT NOT NULL`
     - `workspace_mode TEXT NOT NULL` (`inherit` | `share` | `branch`)
     - `workspace_path TEXT NOT NULL` (canonical Target Machine path once prepared)
     - `branch_name TEXT` (git branch name for `share`/`branch`, NULL for `inherit`)
     - `model TEXT`
     - `enable_write_tools INTEGER/BOOLEAN NOT NULL`
     - `enable_mcp_tools INTEGER/BOOLEAN NOT NULL`
     - `state TEXT NOT NULL` (`starting` | `running` | `idle` | `stopping` | `failed` | `killed`)
     - `cleanup_state TEXT NOT NULL` (`none` | `unconfirmed` | `confirmed`)
     - `turn_count INTEGER NOT NULL DEFAULT 1`
     - `active_turn_seq BIGINT NOT NULL DEFAULT 1`
     - `last_report TEXT` (bounded <= 16 KiB, `sanitize_store_text` NUL-stripped)
     - `last_error TEXT`
     - `clear_generation BIGINT` (CAS against `session_widget_clears.generation`)
     - `operation_id TEXT NOT NULL`
     - `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `killed_at_ms BIGINT`
   - Indexes: `(parent_session_id, state)`, `(child_session_id)`, `(provider_account_id, state)`.
3. **Copy & Export**: Register both tables in `components/store/src/store/copy.rs` in FK-topological order (after `sessions`).
4. **Hard-Delete Guard**: Update `components/store/src/store/session_lineage/{pg,sqlite}.rs` retention hard-delete SQL to exclude any parent session that still has a `subagent_sessions` row with `state IN ('starting', 'running', 'stopping') OR cleanup_state <> 'confirmed'` (identical to Stage 1's `background_commands` guard!).

### 5.2 Child Session Creation, Isolation & Worktree Semantics

When Controller admits `subagents.start` (validated under `PermissionBehavior`, confirmed mode, non-subagent parent, non-closing/non-trashed parent, Clear CAS, capacity caps):

1. **Capacity & Account Fence (Atomic in Store)**:
   - Enforce per-parent `MAX_ACTIVE_TIER_B_PER_PARENT = 4`, per-parent `MAX_TOTAL_TIER_B_PER_PARENT = 16` (`state <> 'killed'`), and global `MAX_ACTIVE_TIER_B_PER_MACHINE = 8` on the runtime Machine (protecting OVH `MemoryMax=8G`).
   - Refuse if `provider_account_id` has an active revocation or account-control hold (same transaction serialization as Stage 1 `background_commands`!).
   - Idempotency on `(parent_session_id, operation_id)`: exact duplicate returns the existing `subagent_sessions` row with `replayed: true`.
2. **Worktree Preparation (Zero Machine Protocol Bump!)**:
   - Resolve parent's Target Machine execution context `(target_machine_id, parent_workspace_root, parent_source_path, workspace_id)`.
   - **`workspace: "inherit"`**: child uses `parent_workspace_root` directly (no new git worktree; `cleanup_state = 'none'` on worktree, execution keeper still stopped on kill).
   - **`workspace: "share"`**: prepare a real git worktree on `target_machine_id` via Cowboy's existing `PrepareWorkspaceRequest` with `base_worktree: Some(parent_workspace_root)`, `include_uncommitted: Some(false)` — shares the parent's `.git` common object store, starts clean at parent's committed `HEAD` on branch `cowboy/<child_session_id>`, automatically following Hawk's PM1735 vs ZFS `WorktreeRoots`!
   - **`workspace: "branch"`**: prepare an isolated git worktree via `PrepareWorkspaceRequest` with `base_worktree: Some(parent_workspace_root)`, `include_uncommitted: Some(true)` — copies parent's committed `HEAD` + staged/unstaged/untracked changes via `session_workspace/fork.rs` (bounded to 512 MiB untracked, fingerprint-checked, symlink-safe!).
   - If the parent workspace is not a Git repository, `share`/`branch` fails closed synchronously with `workspace_not_git` before creating any child session.
3. **Child Session Registration & Privilege Narrowing**:
   - Reserve `child_session_id` and register via `supervisor.prepare_session_on_with_id` + `provider_accounts::registration::register` with:
     - Parent's exact `(provider, provider_account_id, version, digest, auth_generation, behavior, owner_user_id)`.
     - `system: true` (excluded from top-level sidebar clutter; accessible from parent's `SubagentCard` and `ManageSubagents`).
     - Parent's runtime Machine (`ovh`) and target execution Machine (`hawk` / `falcon`), with its own independent `ExecutionBinding` (`cowboy-execution-host` keeper + `Ledger`).
     - **Read-only enforcement**: when `enable_write_tools == false`, bind execution with Cowboy's native `read_only` profile (`--cowboy-managed-profile=read-only-v1` / `read_only: true` on `cowboy-execution-host`), guaranteeing kernel/keeper-enforced read-only isolation even if the model attempts a shell write!
     - **Depth-1 subagent marker**: mark child session metadata `subagent_parent_id = Some(parent_session_id)` (persisted via `session_subagent_parent:<child>` setting + in-memory `SessionMeta`). Any session with `subagent_parent_id.is_some()` is refused by `subagents.*`, `commands.*`, and `sessions.create` / `queue.submit`, and `agent_api::status` reports `subagents.enabled = false`, `commands.enabled = false` to it.
     - **Model override**: if `model` is specified, validate against parent's confirmed models within the same quota group (plus M2 Orchestrator acceptance gate if an Orchestrator model is requested) and apply via `session/set_config_option` before dispatching the first prompt.
     - **Guidance injection**: prepend a bounded `[Cowboy Subagent Role]` block containing `SUBAGENT_GUIDANCE`, the role's `system_prompt`, the child's exact `workspace_mode` / `workspace_path` / `branch_name`, and explicit instructions to return a complete final report.
4. **Parent UI Projection (`SUBAGENT_UPDATE`)**:
   - Immediately push a `SUBAGENT_UPDATE` (`cowboy_subagent`) snapshot onto `parent_session_id` (`sessionId: subagent_id`, `title: role`, `description: "{type_name} · {workspace_mode}"`, `state: "running"`, `cancellable: true`, `model`), so the user immediately sees the live subagent row in Cowboy Web/Mobile `TaskRow` / `SubagentCard` and can click Stop!

### 5.3 Cross-Turn Completion Watcher & Durable Notice Delivery (`subagent-notice:`)

- Reserve prefix `SUBAGENT_NOTICE_PREFIX = "subagent-notice:"` in `components/wire/src/agent_model.rs` (`is_tracked_notice_cmid` matches `CALL_NOTICE_PREFIX | BG_COMMAND_NOTICE_PREFIX | SUBAGENT_NOTICE_PREFIX`).
- Completion ID format: `subagent-notice:<subagent_id>:<turn_seq>` — unique per turn of each durable subagent, so multi-turn `SendSubagentMessage` arms a fresh, deduplicated notice for Turn 2, Turn 3, etc.!
- **Turn settlement hook**:
  - When a child session with `subagent_parent_id` finishes a turn (via `Hub` / `remote_runtime` turn-end hook: `end_turn`, `cancelled`, `error`, or worker exit/crash while `state == "running"`):
    1. Extract the child's final assistant message (`<= 16 KiB`, NUL-stripped), stop reason, and (for `share`/`branch`) quick git HEAD/dirty summary if available.
    2. Atomically transition `subagent_sessions` (`running` -> `idle` on normal completion/stop, or `failed` on fatal error/worker crash), store `last_report` / `last_error`, and update parent's `SUBAGENT_UPDATE` anchor to `idle` / `failed`.
    3. Enqueue durable notice `subagent-notice:<subagent_id>:<turn_seq>` into `managed_call_notices` (checking parent `clear_generation` CAS first — if parent was cleared since start, do NOT deliver a stale notice!).
    4. Notice prompt format (bounded, sanitized against reminder spoofing):
       ```text
       [Cowboy] Subagent <subagent_id> (<role>, <workspace_mode>[ <branch>]) turn <N> finished (<status>).
       Use ManageSubagents(action:"status", subagent_ids:["<subagent_id>"]) or SendSubagentMessage to continue, or ManageSubagents(action:"kill", subagent_ids:["<subagent_id>"]) when done.
       Report excerpt:
       <bounded sanitized excerpt <= 2 KiB>
       ```
    5. `notice_delivery.rs` delivers this notice using the exact Stage 1 durable pipeline (wake idle/hibernated parent, honor Pause & Account Gate, retry across Controller restarts, dedup via `transcript_anchors` / `managed_call_notices`, withdraw as `result_read` if parent explicitly reads the settled result via `Subagent({ subagent_id })` or `ManageSubagents({ action: "status" })` before notice dispatch!).
- **Startup Reconciliation (`subagents/reconcile.rs`)**:
  - On Controller boot, scan `subagent_sessions` where `state IN ('starting', 'running', 'stopping')`:
    - If `state == 'starting'` and no live child session exists -> mark `failed` (`"controller_restarted_during_start"`), set `cleanup_state = 'confirmed'` (or schedule cleanup if child exists), enqueue failure notice.
    - If `state == 'running'` and child session is now `idle`/`exited`/`missing` -> settle from child's persisted transcript/status and enqueue completion/failure notice.
    - If `state == 'stopping'` -> drive durable stop + deletion/worktree cleanup until `cleanup_state = 'confirmed'`, `state = 'killed'`.

### 5.4 Lifecycle Fences (Clear, Close, Trash, Delete, Revocation)

- **Parent `Clear`**:
  - Under `order_session_clear`, kill all non-killed `subagent_sessions` for that parent (cancelling active turns, scheduling child session + worktree cleanup), delete `subagent_definitions` for that parent, and withdraw any pending `subagent-notice:` rows for older clear generations.
- **Parent `Close` / `Trash` / `Delete`**:
  - Cascade `kill_all` to every `subagent_sessions` row of the parent; await stop confirmation on running children and enqueue durable deletion of every child session + its isolated `share`/`branch` worktree.
  - Retention hard-delete skips parents until all children have `state IN ('idle', 'failed', 'killed')` AND `cleanup_state = 'confirmed'`.
- **Account Revocation & Controls (429 / Pause)**:
  - Because every Tier B child is a real Cowboy Session carrying `provider_account_id`, existing `revocation.rs` and `account_controls.rs` automatically stop/park all Tier B children on that account. Additionally, `subagents.start` / `subagents.send` refuse admission while revocation or an active account-control hold is in effect.

---

## 6. Agent API Surface (`components/server-agent-api`)

Add `components/server-agent-api/src/server/agent_api/subagent_actions.rs` mirroring Stage 1's `command_actions.rs`:

- **Read-only (`cowboy_read`, zero side effects)**:
  - `cowboy.subagents.list()` -> `{ subagents: SubagentSummary[], definitions: SubagentDefinition[] }`
  - `cowboy.subagents.read(subagent_id)` -> `SubagentDetail` (never withdraws notices!)
- **Actions (`cowboy_execute`)**:
  - `subagents.define` (no operation required; idempotent upsert by `name`): `{ name, description, system_prompt, enable_write_tools?, enable_mcp_tools? }`
  - `subagents.start` (requires `operation`): `{ prompt, type_name?, role?, workspace?, model?, background?, wait_seconds? }` -> `{ subagent_id, child_session_id, state, workspace, workspace_path, branch, turn_count, notice_armed, replayed, report? }`
  - `subagents.send` (requires `operation`): `{ subagent_id, message, background?, wait_seconds? }` -> `{ subagent_id, state, turn_count, notice_armed, replayed, report? }`
  - `subagents.read` (no operation; long-polls up to `wait_seconds <= 30`; withdraws pending `subagent-notice:` on terminal read): `{ subagent_id, wait_seconds? }`
  - `subagents.stop` (requires `operation`): `{ subagent_id, reason? }` -> stops active turn, keeps worktree/session reusable (`idle`).
  - `subagents.kill` (requires `operation`): `{ subagent_ids?: string[], all?: boolean }` -> stops, closes, deletes child sessions + isolated worktrees (`killed`).
- **Capability Advertisement**:
  - `agent_api::status` emits `"subagents": { "enabled": true, "worktrees": <bool> }` when parent is NOT itself a subagent/managed child (`worktrees: true` when parent has a Git-capable Target Machine `>= protocol 54`).
  - `agent_mcp.rs` -> `extension_broker.rs` -> `extensions.mjs` forwards `capabilities.durableSubagents` and `capabilities.subagentWorktrees` (zero protocol version bump, mirroring `backgroundCommands` and `orchestratorAccepted` from Stage 1).

---

## 7. Implementation Slices & Rollout Plan

### Implementation Slices (in `feat/m3-complete-subagents`)
- **Slice 1 (Store & Notice Prefix)**: Paired PG `0105_subagents.sql` + SQLite `0080_subagents.sql`, `components/store/src/store/subagents.rs`, `copy.rs`, retention hard-delete guard in `session_lineage/{pg,sqlite}.rs`, `SUBAGENT_NOTICE_PREFIX` in `agent_model.rs` & `notice_delivery.rs` + PG/SQLite store tests.
- **Slice 2 (Controller Durable Subagent Coordinator & Reconciler)**: `components/server-runtime/src/server/subagents.rs` + `subagents/reconcile.rs` (capacity/account fences, `PrepareWorkspaceRequest` for `share`/`branch`, child session creation with `read_only` + depth-1 marker + `SUBAGENT_UPDATE` projection, turn-end hook -> `subagent-notice:` delivery, Clear/Close/Delete cascade, boot reconciler).
- **Slice 3 (Agent API & Capability Forwarding)**: `subagent_actions.rs`, `cowboy.subagents.{list,read}` read API, `agent_api::status` capability fields, `agent_mcp.rs` + `extension_broker.rs` forwarding.
- **Slice 4 (Antigravity Proxy & Facade — Tier A + Tier B Unified Surface)**: `subagent-definitions.mjs`, `subagent-durable.mjs`, Tier A idle LRU + `SendSubagentMessage` + per-channel `readOnly`/`allowMcp` enforcement in `subagents.mjs`/`facade.mjs`, new tool schemas (`DefineSubagent`, `SendSubagentMessage`, `ManageSubagents`, extended `Subagent`) in `facade-tools.mjs`, comprehensive Node tests.
- **Slice 5 (Release Bump & Gates)**: Bump `cowboy-antigravity-acp`, `cowboy.provider-runtime`, `antigravity` (`0.2.55`), companion Providers, component release `3.175.0`; pass `just check-compact`, `just test-postgres`, managed code review, and rollout.

### Rollout Order (Zero Machine Upgrade Required!)
1. **Publish `3.175.0` Plugins (`antigravity 0.2.55` + companion Providers)**: Tier A improvements (`DefineSubagent`, `SendSubagentMessage`, `ManageSubagents`, `research` read-only role) activate immediately; Tier B parameters (`background`, `workspace: share/branch`) stay hidden until Step 2!
2. **Deploy Controller (`cowboy-controller-release`) on Hawk**: Runs additive migration `0105`/`0080`, enables `subagents.enabled = true` + `worktrees = true` (since Hawk Machine is already on protocol 57 >= 54!). Zero Machine restart needed!
3. **End-to-End Verification**: Verify Tier A (`DefineSubagent` + `research` read-only + multi-turn `SendSubagentMessage`), Tier B (`workspace: "share"` + `background: true` -> cross-turn `[Cowboy]` wakeup notice -> `ManageSubagents(kill)` worktree cleanup), and live `TaskRow`/`SubagentCard` projection.

---

## 8. Verification Matrix

| Area | Automated Verification Required |
|---|---|
| **Tier A Multi-Turn & Per-Channel Security** | Node tests proving: (a) `DefineSubagent` validation, bounds (`<= 32`), reserved-name refusal, built-in `research` read-only enforcement at both `tools/list` and `tools/call`; (b) `enable_mcp_tools: false` blocks extension tools while `true` still blocks nested subagent/command/session-control calls; (c) completed Tier A children stay `idle` (bounded LRU eviction closes oldest), `SendSubagentMessage` resumes exact `nativeId` across parent turns, running children still stop on parent turn end, failed/violated children close immediately; (d) `ManageSubagents(list/status/kill/kill_all)` operates accurately. |
| **Tier B Store, Migrations & Hard-Delete Guard** | `just test-postgres` + SQLite tests covering `0105`/`0080` migrations, `copy.rs`, idempotent `(parent_session_id, operation_id)` admission, capacity limits, Clear CAS, `ON DELETE CASCADE`, and retention hard-delete skipping active/unconfirmed children. |
| **Tier B Worktrees, Turn Wakeup & Cleanup** | Controller integration tests proving: (a) `share` (`include_uncommitted: false`) vs `branch` (`include_uncommitted: true`) vs `inherit` worktree semantics and non-git refusal; (b) `enable_write_tools: false` binds `read_only` execution; (c) depth-1 child is refused on `subagents.*` / `commands.*`; (d) child turn end / crash enqueues durable `subagent-notice:<id>:<turn_seq>` waking idle parent, explicit `subagents.read` withdraws pending notice, Clear CAS suppresses stale notices; (e) `subagents.kill` / parent Close / Delete confirms stop + worktree cleanup; (f) boot reconciler settles orphaned `starting`/`running`/`stopping` rows. |
| **Capability Gating & Backward Compatibility** | Tests proving `facade.mjs` hides `background` and `workspace: share/branch` when Controller lacks `subagents.enabled`, propagates `UncertainEffect` on `outcome_unknown`, and keeps legacy `Subagent`/`StopSubagent` callers 100% compatible. |
