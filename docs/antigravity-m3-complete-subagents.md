# Stage 2 (M3): Complete Antigravity Subagents — Cross-Turn Wakeup, Multi-Turn Reuse, Dynamic Definitions & Isolated Target Worktrees

**Status**: Design Revision 2 (addressing all 15 findings from Rev 1 high-risk design review `call-90a712939d6264f82a00fc7f`)  
**Scope**: Stage 2 (`feat/m3-complete-subagents`) following Stage 1 (`docs/antigravity-d3-background-commands.md`, release `3.174.0`, Machine protocol 57).  
**Out of scope**: Stage 3 (Cowboy-hosted Swarm) and Stage 4 (Target-hosted `run_workflow`).

---

## 1. Problem Statement & Goals

In Cowboy today, `agy 1.5.20` declares no ACP `subagents` capability and its native `invoke_subagent` / `define_subagent` / `manage_subagents` / `send_message` tools execute locally on OVH (where the workspace directory is an empty runtime directory, `agy` processes are subject to OVH `MemoryMax=8G` hibernation, and Cowboy sees no ACP subagent lifecycle). Therefore, Cowboy's `antigravity-acp` proxy currently hosts a minimal in-turn `Subagent` + `StopSubagent` facade (`components/provider-runtime/packages/antigravity-acp/subagents.mjs`).

That baseline leaves four concrete gaps:

1. **One-shot only (no multi-turn reuse)**: `subagents.mjs` immediately calls `retire()` + `closeById()` when a child settles (`finishChild`), preventing follow-up prompts (`SendSubagentMessage`) or roster inspection/pruning (`ManageSubagents`).
2. **No custom or read-only role definitions**: Every child inherits the parent's full tool surface and static `SUBAGENT_GUIDANCE`; there is no `DefineSubagent` and no built-in read-only `research` type.
3. **No isolated target worktrees (`share` / `branch`)**: All subagents share the parent's working directory on the Target Machine, so parallel writers/builders collide.
4. **Strict in-turn lifetime only (no cross-turn async wakeup)**: `proxy.mjs` stops all running children at parent turn end (`await this.subagents.finish(record.sessionId)`) because the parent's execution `Ledger` (`src/worker_execution/ledger.rs`) strictly closes at turn end (`state.current_turn = None`).

**Goals of M3**:
- Expose a unified, backward-compatible 5-tool Antigravity surface: `Subagent`, `SendSubagentMessage`, `ManageSubagents`, `DefineSubagent`, and `StopSubagent`.
- Preserve **100% of Cowboy's execution `Ledger` invariants** — never admitting Target Machine requests outside an active turn.
- Require **zero Machine protocol bump** (stays on Machine 57; reuses existing `Action::Prepare` with `base_session_id` + `include_uncommitted` from protocol 54, existing `PreparationV1` creation-intent lifecycle, and existing `ExecutionBinding` keepers).
- Reuse Cowboy's **durable completion-notice engine** with dedicated `subagent_turns` + `subagent_notices` tables and a prefix-dispatched `NoticeKind` enum across all notice/recovery/origin paths.
- Reuse Cowboy's **native `SUBAGENT_UPDATE` (`cowboy_subagent`)** UI rows with Controller-owned Stop routing (`sessions.cancel_subagent`) so Tier B rows work seamlessly even when the parent is hibernated.

---

## 2. Two-Tier Architecture Overview

M3 separates subagent execution into two clean, honest tiers behind one unified tool surface:

| Dimension | Tier A — Fast In-Turn Proxy Subagent | Tier B — Durable Cross-Turn & Isolated-Worktree Subagent |
|---|---|---|
| **Selection trigger** | `workspace: "inherit"` AND `background: false` (default) | `workspace: "share"` OR `workspace: "branch"` (required when `background: true`; Tier B has **no** `inherit` mode) |
| **Runtime host** | Native child `agy` session inside parent's OVH `agy` process (`subagents.mjs`) | First-class Cowboy child Session (`system: false`, tagged `subagent_parent_id: Some(parent)`) with its own `cowboy-execution-host` keeper & `Ledger` |
| **Startup & RAM** | ~1 s, ~10 MB incremental RAM | Normal Antigravity session (~320 MB active on OVH); because `system: false`, **eligible for normal OVH capacity/memory hibernation when idle** (prioritized ahead of ordinary user sessions) |
| **Target workspace** | Parent's canonical workspace root (`inherit`) | Always an isolated Git worktree created via `Action::Prepare { base_session_id: Some(parent_session_id), include_uncommitted: Some(false for share \| true for branch) }`; fails closed if `isolated == false` (non-Git) |
| **Read-only enforcement (`enable_write_tools: false`)** | Facade-enforced at both `tools/list` and `tools/call` (zero shell / write tools exposed on that child channel) | **Facade-enforced** via child's Controller-supplied `subagent_policy` (omits/refuses `WriteFile`, `EditFile`, `RunCommand`, `StopCommand` at `tools/list` and `tools/call`) **plus** isolated `share`/`branch` worktree (never touches parent's working tree). **Explicitly NOT claimed as kernel/keeper-enforced** — for keeper-enforced read-only cross-turn analysis over a snapshot, use `cowboy_execute calls.start` (`ManagedChildV1` / `read-only-v1`). |
| **Lifetime across parent turns** | **Running** children still stop at parent turn end (parent `Ledger` closes cleanly). **Settled** children stay open in `idle` state (bounded LRU `MAX_IDLE = 16`, zero `agy` work while idle) and reopen via `reopen()` on `SendSubagentMessage` in later parent turns. | Fully cross-turn! Child runs in its own turn & `Ledger` after parent ends its turn, surviving parent hibernation and Controller restarts. |
| **Completion delivery** | Synchronous return to `Subagent` / `SendSubagentMessage` (up to `wait_seconds` inside parent turn) | Durable `[Cowboy]` completion notice (`subagent-notice:<subagent_id>:<turn_seq>`) stored in `subagent_notices`; explicit post-terminal read withdraws pending notices with `turn_seq <= read_turn_seq` |
| **UI projection & Stop** | Native ACP `subagent_update` + observed child transcript; Stop routes to parent worker | Controller projects `SUBAGENT_UPDATE` (`incarnation: "durable-subagent-v1"`, monotonic `revision`, `terminalSeq`); UI Stop intercepts Tier B IDs in `cancel_subagent` and routes to `subagents::stop_subagent` even while parent is hibernated |
| **Nesting / recursion** | Depth-1 enforced by strict allowlist in `facade.mjs` **and** `channelKind: "subagent"` enforcement in `extension_broker.rs` | Depth-1 enforced by Controller (`subagent_parent_id.is_some()` refuses `subagents.*`, `commands.*`, `calls.*`, `review.*`, `sessions.*`, `queue.submit`) **and** facade hides subagent/background tools |
| **Capability gating** | Always available on `antigravity >= 0.2.55` | Exposed ONLY when Controller + worker `extension_broker.rs` advertise `capabilities.durableSubagents === true` and `capabilities.subagentWorktrees === true` (requires worker pin advance in §7 rollout) |

---

## 3. Tool Surface & Schemas (`antigravity-acp`)

All five tools stay inside the closed `mcp_cowboy_*` facade namespace. Existing `Subagent` and `StopSubagent` signatures remain 100% backward-compatible.

### 3.1 `DefineSubagent`

Registers a reusable custom subagent type for the current parent session (in-memory in `subagent-definitions.mjs`, and synced to Controller `subagent_definitions` when `durableSubagents` is enabled so definitions survive OVH hibernation/restarts).

- **Inputs**:
  - `name` (`string`, required): `^[a-z][a-z0-9_-]{0,47}$`; reserved names `"self"` and `"research"` are immutable and rejected.
  - `description` (`string`, required, 1..512 chars).
  - `system_prompt` (`string`, required, 1..32,768 bytes): appended to `SUBAGENT_GUIDANCE`.
  - `enable_write_tools` (`boolean`, optional, default `false` — fail-closed).
  - `enable_mcp_tools` (`boolean`, optional, default `false` — fail-closed).
- **Bounds**: `MAX_DEFINED_TYPES = 32` per parent session (updating an existing custom name replaces it atomically).
- **Built-in immutable types**:
  - `self`: `enable_write_tools: true`, `enable_mcp_tools: true`.
  - `research`: `enable_write_tools: false`, `enable_mcp_tools: false` (read-only workspace tools: `ReadFile`, `ListDirectory`, `SearchFiles`).

### 3.2 `Subagent` (extended)

- **Existing args** (unchanged): `prompt`, `description`, `subagent_id`, `wait_seconds` (0..600), `model`.
- **New optional args**:
  - `type_name` (`string`, default `"self"`): `"self"`, `"research"`, or any custom type from `DefineSubagent`.
  - `role` (`string`, optional, <= 80 chars; defaults to `description` or `type_name`).
  - `workspace` (`"inherit" | "share" | "branch"`, default `"inherit"`): `"share"` and `"branch"` are advertised in `inputSchema` ONLY when `extensions.supportsSubagentWorktrees()` is `true`; requesting them otherwise fails closed.
  - `background` (`boolean`, default `false`): advertised ONLY when `extensions.supportsSubagentWorktrees()` is `true`.
    - **`background: true` strictly requires `workspace: "share"` or `"branch"`** (Tier B has no `inherit` mode because `Action::Prepare` always creates an isolated worktree; passing `background: true` with `workspace: "inherit"` or omitted `workspace` is refused with a clear message directing callers to pass `workspace: "share" | "branch"` or use `cowboy_execute calls.start` for read-only cross-turn analysis).
    - `background: true` cannot be combined with `wait_seconds > 0` or `subagent_id`.
- **Waiting (`subagent_id` without `prompt`)**:
  - Checks Tier A first, then Tier B.
  - For Tier B with `wait_seconds > 0`, `subagent-durable.mjs` loops bounded Controller `subagents.read` calls (`wait_seconds <= 30` per RPC, matching `MAX_READ_WAIT_MS`), checking `turn.abort?.signal` between polls so parent Stop aborts promptly without holding a 600 s Controller/extension request open.
  - Explicit post-terminal read withdraws pending `subagent-notice:` rows for `turn_seq <= read_turn_seq`.

### 3.3 `SendSubagentMessage`

Continues an existing direct subagent (Tier A or Tier B) with a follow-up prompt, preserving its conversation history and worktree.

- **Inputs**:
  - `subagent_id` (`string`, required)
  - `message` (`string`, required, 1..65,536 bytes)
  - `wait_seconds` (`integer`, optional, 0..600; default `600` for Tier A, `0` when `background: true`, else up to 600 via client-side 30 s polling loop for Tier B)
  - `background` (`boolean`, optional, default `false`; valid for Tier B only — refused on Tier A)
- **Semantics**:
  - **Tier A (`idle` native child)**: runs `reopen(child, parentTurn, parentFacadeTurn)` (§4.3), sends `session/prompt`, waits up to `wait_seconds`, settles back to `idle`. Refuses if `running`, `failed`, or `killed`.
  - **Tier B (durable child)**: calls Controller `subagents.send` with a fresh operation ID (recorded in `subagent_turns` with `UNIQUE(subagent_id, operation_id)`). Wakes hibernated child session if needed, submits prompt, increments `active_turn_seq`, arms `subagent-notice:<subagent_id>:<turn_seq>`, updates parent's `SUBAGENT_UPDATE` row to `running`, and either returns immediately (`background: true` / `wait_seconds === 0`) or polls via bounded `<= 30 s` `subagents.read` loops up to `wait_seconds`. Refuses with `subagent_busy` if already running, or `subagent_killed` if killed.

### 3.4 `ManageSubagents`

Inspects or kills direct subagents across both tiers.

- **Inputs**:
  - `action` (`"list" | "status" | "kill" | "kill_all"`, required)
  - `subagent_ids` (`string[]`, required for `"kill"`, single-element required for `"status"`, forbidden for `"list"` / `"kill_all"`)
- **Semantics**:
  - `list`: read-only merge of Tier A roster + Controller `cowboy.subagents.list()` (never withdraws notices). Returns `subagent_id`, `role`, `type_name`, `tier`, `state`, `workspace`, `workspace_path`, `branch`, `model`, `turns`, `last_error`.
  - `status`: returns full state + latest bounded report/error for one `subagent_id` (explicit tool call withdraws pending Tier B `subagent-notice:` for `turn_seq <= read_turn_seq`).
  - `kill`:
    - Tier A: cancels if running, calls `retire()` + `closeById()`, sets state `killed`, removes from `idleOrder`.
    - Tier B: calls `subagents.kill` — cancels active turn, stops child session, schedules durable deletion + Target Machine worktree cleanup, transitions `stopping` -> `killed` (`cleanup_state = 'confirmed'`) only once confirmed, and updates parent's `SUBAGENT_UPDATE` anchor.
  - `kill_all`: kills all live/idle Tier A and Tier B direct subagents of the parent.

### 3.5 `StopSubagent` (existing, preserved)

- Stops a currently `running` subagent (Tier A or Tier B) without destroying its reusable state or Tier B worktree (`running` -> `idle`), so the parent can inspect partial work, merge commits, send a follow-up `SendSubagentMessage`, or explicitly call `ManageSubagents({ action: "kill" })`.

---

## 4. Tier A Detailed Design (Proxy-Hosted Reusable Subagents, Per-Channel Permissions & Depth-1 Security)

### 4.1 Per-Channel Facade Tool Policy & Depth-1 Allowlist (`facade.mjs` & `extension_broker.rs`)

Each child channel binding (`runtime.bindChannel(channel, { sessionId, readOnly, allowMcp })`) enforces defense-in-depth at **both** `tools/list` and `tools/call`:

- **`readOnly: true` (`!def.enableWriteTools`)**:
  - Allows strictly read-only workspace tools: `ReadFile`, `ListDirectory`, `SearchFiles`.
  - Omits and refuses `WriteFile`, `EditFile`, `RunCommand`, `StopCommand`, `UpdatePlan`, and all subagent tools.
- **`allowMcp: false` (`!def.enableMcpTools`)**:
  - Omits all extension tools at `tools/list` and rejects any extension tool call at `tools/call`.
- **`allowMcp: true` (`def.enableMcpTools`) — STRICT ALLOWLIST (not a denylist!)**:
  - For ANY child channel (`isChild === true`), `facade.mjs` exposes and admits ONLY:
    - Read-only Cowboy inspection tools: `cowboy_status`, `cowboy_read`, `cowboy_receipt`
    - Read-only Matrix memory tools: `memory_search`, `memory_get`, `memory_read`
    - Non-Cowboy folder/user MCP tools (servers other than `"cowboy"` and `"matrix"`)
  - `cowboy_execute` and `memory_put` / `memory_forget` / `memory_execute` are **omitted and refused outright** for Tier A children — eliminating any bypass for `subagents.*`, `commands.*`, `calls.start`, `review.start`, `sessions.create/duplicate/delete`, `queue.submit`, or `documents.mutate`!
- **Worker-side second barrier (`extension_broker.rs`)**:
  - `Extensions.call` passes `channelKind: "subagent"` in `cowboy/extensionCall` params whenever invoked from a child channel (`isChild === true`).
  - `extension_broker.rs` independently rejects any `cowboy_execute` / `memory_put` / `memory_forget` / `memory_execute` tool call when `channelKind == "subagent"` before forwarding to Controller or Matrix!

### 4.2 Mode Semantics (Tier A & Tier B)

- **Parent in `plan` or unknown/switching mode**:
  - **Tier A**:
    - Write-enabled types (`enable_write_tools: true`, including `self`) and MCP-enabled types (`enable_mcp_tools: true`) are **refused** (preserving existing `subagents.mjs:668-672` behavior!).
    - Strictly read-only types (`enable_write_tools: false && enable_mcp_tools: false`, including built-in `research`) **are allowed** in `plan` mode on Tier A (zero target mutations possible).
    - If the parent switches into `plan` mode (or an incompatible mode) mid-turn, `check()` / mode-change hook stops any running write-enabled Tier A children and refuses `SendSubagentMessage` for write-enabled children while in `plan` mode.
  - **Tier B**:
    - `subagents.start` and `subagents.send` **strictly require** parent confirmed mode to be unrestricted (`default` for Antigravity; `agent-full-access` / `bypassPermissions` / `yolo` / `always-approve` for other providers; NEVER `plan`, NEVER pending mode change!).
    - At creation, the child session's mode is explicitly pinned to unrestricted (`default`) for write-enabled types (and facade-enforced read-only for `enable_write_tools: false`).
    - If the parent later switches to `plan` mode while write-enabled Tier B children are `running`, Controller's mode-change handler triggers `stop_subagent` on those running write-enabled Tier B children.

### 4.3 Tier A Idle Retention & Complete `reopen()` Reset Contract (`subagents.mjs` & `facade.mjs`)

- **Transition to `idle` (NOT retired!)**:
  - On normal `completed` or clean `cancelled` (with zero policy violation, zero uncertain effect, zero fatal backend refusal), `finishChild` transitions `child.state = "idle"`, emits `subagent_update(state: "idle", stopReason)`, keeps the child's channel bound and facade session registered (does **NOT** call `retire()` or `closeById()`), and appends `child.id` to `this.idleOrder` (per-parent LRU, `MAX_IDLE_CHILDREN = 16`).
  - On fatal failure, violation, uncertain effect, `ManageSubagents(kill)`, parent `closing`, `Clear`, or `agy` exit (`exited()`), call `retire()` + `closeById()` immediately.
  - When `idleOrder.length > MAX_IDLE_CHILDREN`, evict the oldest idle child, calling `retire()` + `closeById()` and marking it `closed`.
  - **`prune()`** skips all children with `state === "idle"` (so `MAX_KEPT = 64` never drops an open native session without closing it!).
- **Exact `reopen(child, parentTurn, parentFacadeTurn)` reset list** on `SendSubagentMessage`:
  1. Verify `child.parent === parentId`, `child.state === "idle"`, parent turn is active and not uncertain/violated, and parent mode satisfies §4.2 for `child.definition`.
  2. Remove `child.id` from `idleOrder`; increment `child.turns += 1`.
  3. Relink facade parent turn: `runtime.facade.relinkParentTurn(child.id, parentFacadeTurn)` (updates `session.parentTurn` to the NEW active parent facade turn so `isTurnClosed` checks the current turn, never the ended prior turn!).
  4. Recreate fresh promise pair `child.done = new Promise((r) => { child.settled = r; })`.
  5. Reset EVERY per-turn field: `child.state = "running"`, `child.replied = false`, `child.cancelled = false`, `child.text = ""`, `child.messageId = undefined`, `child.terminalNotice = undefined`, `child.report = ""`, `child.error = undefined`, `child.stopReason = undefined`, `clearTimeout(child.killTimer); child.killTimer = undefined`, `child.facadeCleanup = undefined`, `child.epoch = group.epoch`, `child.parentTurn = parentTurn`, `parentTurn.subagents = true`.
  6. Mark fresh evidence cursor `child.cursor = await runtime.evidence.mark()`.
  7. Register fresh `proxy.turns.set(child.id, this.childTurn(child.id, message))`, call `runtime.facade.beginTurn(child.id)`, emit `subagent_update(state: "running")` + linked `session_message`, and dispatch `session/prompt`.
- **Parent turn end (`finish(parentId)`)**:
  - Cancels and drains ONLY children in `RUNNING` (`starting` | `running`) state; `idle` children remain untouched across parent turns with zero `agy` work running.

---

## 5. Tier B Detailed Design (Controller-Owned Durable Subagents)

### 5.1 Additive Storage Schema (Paired PG `0105_subagents.sql` & SQLite `0080_subagents.sql`)

Four additive tables, all with `ON DELETE CASCADE` (preserving rollback compatibility — never `ON DELETE RESTRICT`!):

1. **`subagent_definitions`**:
   - `PRIMARY KEY (parent_session_id, name)`
   - `parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE`
   - `name`, `description`, `system_prompt`, `enable_write_tools`, `enable_mcp_tools`, `created_at_ms`, `updated_at_ms`.
2. **`subagent_sessions`**:
   - `subagent_id TEXT PRIMARY KEY` (`sub-<32hex>`)
   - `UNIQUE (parent_session_id, operation_id)` (idempotency for `subagents.start`)
   - `parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE`
   - `child_session_id TEXT NOT NULL UNIQUE` (`sess-...`, also persisted on the child via `session_subagent_parent:<child>` so a missing row is recoverable)
   - `owner_user_id TEXT NOT NULL`, `provider_account_id TEXT NOT NULL`, `runtime_machine_id TEXT NOT NULL`, `target_machine_id TEXT NOT NULL`
   - `type_name TEXT NOT NULL`, `role TEXT NOT NULL`
   - `workspace_mode TEXT NOT NULL` (`'share' | 'branch'`)
   - `workspace_path TEXT NOT NULL DEFAULT ''`, `branch_name TEXT`
   - `model TEXT`, `enable_write_tools`, `enable_mcp_tools`
   - `state TEXT NOT NULL` (`'starting' | 'running' | 'idle' | 'stopping' | 'failed' | 'killed'`)
   - `cleanup_state TEXT NOT NULL` (`'unconfirmed' | 'confirmed'` — starts `'unconfirmed'` on admission; transitions to `'confirmed'` ONLY after confirmed Machine/deletion cleanup or verified pre-dispatch abort)
   - `turn_count INTEGER NOT NULL DEFAULT 1`, `active_turn_seq BIGINT NOT NULL DEFAULT 1`, `snapshot_revision BIGINT NOT NULL DEFAULT 0`
   - `last_report TEXT`, `last_error TEXT` (NUL-stripped via `sanitize_store_text`, bounded <= 16 KiB)
   - `clear_generation BIGINT`, `operation_id TEXT NOT NULL`
   - `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `killed_at_ms BIGINT`
   - Indexes: `(parent_session_id, state)`, `(child_session_id)`, `(runtime_machine_id, state)`, `(provider_account_id, state)`.
3. **`subagent_turns`**:
   - `PRIMARY KEY (subagent_id, turn_seq)`
   - `UNIQUE (subagent_id, operation_id)` (idempotency for both Turn 1 `start` and Turn N `send`!)
   - `FOREIGN KEY (subagent_id) REFERENCES subagent_sessions(subagent_id) ON DELETE CASCADE`
   - `operation_id TEXT NOT NULL`, `prompt_preview TEXT NOT NULL`, `state TEXT NOT NULL` (`'starting' | 'running' | 'completed' | 'stopped' | 'failed'`), `report TEXT`, `error TEXT`, `created_at_ms BIGINT NOT NULL`, `finished_at_ms BIGINT`.
4. **`subagent_notices`** (mirroring `background_command_notices`!):
   - `completion_id TEXT PRIMARY KEY` (`subagent-notice:<subagent_id>:<turn_seq>`)
   - `subagent_id TEXT NOT NULL`, `turn_seq BIGINT NOT NULL`
   - `parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE`
   - `FOREIGN KEY (subagent_id, turn_seq) REFERENCES subagent_turns(subagent_id, turn_seq) ON DELETE CASCADE`
   - `state TEXT NOT NULL` (`'enqueued' | 'dispatching' | 'accepted' | 'consumed' | 'unknown'`)
   - `dispatch_started_at_ms BIGINT`, `dispatch_command_id TEXT`, `echo_seq BIGINT`, `prompt_text TEXT NOT NULL`, `clear_generation BIGINT`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`.
5. **Copy & Export**: Register all 4 tables in `components/store/src/store/copy.rs` in topological FK order after `sessions`.
6. **Hard-Delete Guard (`session_lineage/{pg,sqlite}.rs`)**:
   - Retention hard-delete SQL excludes any session `S` where:
     ```sql
     NOT EXISTS (
       SELECT 1 FROM subagent_sessions ss
       WHERE (ss.parent_session_id = S.id OR ss.child_session_id = S.id)
         AND (ss.state <> 'killed' OR ss.cleanup_state <> 'confirmed')
     )
     ```
   - Both parent AND child sides are guarded, and NO `idle` or unconfirmed child can ever be orphaned by cascading away `subagent_sessions`!

### 5.2 Dedicated Non-`system` Subagent Session Identity & OVH Reclaim Eligibility

Tier B child sessions are created with **`system: false`** and a dedicated **`subagent_parent_id: Option<String>`** field on `SessionMeta` (persisted via `session_subagent_parent:<child>` setting, plus `subagent_policy: Option<SubagentPolicy>` holding `{ enable_write_tools, enable_mcp_tools }` persisted via `session_subagent_policy:<child>`):

- **Sidebar hiding**: `SessionMeta::for_client()` includes `subagent_parent_id`; Web/iOS top-level sidebar filters out `subagent_parent_id != null` (users inspect Tier B children from their parent's `SubagentCard`).
- **OVH hibernation & reclaim**: Because `system == false`, `session_reclaim::choose` (`session_reclaim.rs:69-83`) treats idle Tier B children (`status == Idle && background_tasks == 0`) as **fully eligible** for capacity & memory reclaim — and sorts idle subagent sessions ahead of ordinary user sessions so idle children hibernate first under OVH memory pressure!
- **Capacity caps (atomic in store)**:
  - `MAX_ACTIVE_TIER_B_PER_PARENT = 4` (`state IN ('starting', 'running')`)
  - `MAX_TOTAL_TIER_B_PER_PARENT = 16` (`state <> 'killed'`)
  - `MAX_ACTIVE_TIER_B_PER_MACHINE = 8` (`state IN ('starting', 'running')`)
  - `MAX_TOTAL_TIER_B_PER_MACHINE = 32` (`state <> 'killed'`, bounding resident/worktree footprint per Machine!)
- **Explicit per-surface policy for `subagent_parent_id.is_some()`** (instead of `system: true` accidents):
  - **Allowed**: normal queue dispatch (Controller `subagents.send`), normal OVH hibernation/resume, normal provider-account revocation & 429 controls, read-only Cowboy MCP (`cowboy_status`/`cowboy_read`/`cowboy_receipt`) and user/folder MCP when `subagent_policy.enable_mcp_tools == true`.
  - **Refused**: `subagents.*`, `commands.*`, `calls.*`, `review.*`, `sessions.create/duplicate/delete`, `queue.submit`, `cowboy_execute` mutations, `wrap_up`, `rollover`, `superagent` coordination, and direct user Trash (parent Kill / Delete owns lifecycle).
  - **Facade read-only enforcement**: when `subagent_policy.enable_write_tools == false`, `agent_api::status` + `extension_broker.rs` forward `subagentReadOnly: true` (and `subagentAllowMcp: bool`) to the child's `antigravity-acp` proxy, which enforces the exact §4.1 read-only/MCP tool filter on the child's root channel!

### 5.3 Crash-Safe Creation Order (`PreparationV1` First!) & Worktree Isolation

Every Tier B `subagents.start` follows Cowboy's exact creation-intent order so a crash at ANY line leaves zero leaked worktrees or keepers:

1. **Validate parent & prerequisites**:
   - Parent is NOT itself a subagent (`subagent_parent_id.is_none()`) or managed child (`binding.managed().is_none()`).
   - Parent confirmed mode is unrestricted (§4.2), not closing/trashed, account not revoked/held.
   - Parent has a session-owned isolated Git execution worktree (`binding.workspace.isolated == true`, `workspace_id` present on `target_machine_id >= protocol 54`).
   - `workspace` is `"share"` or `"branch"` (Tier B rejects `"inherit"`).
2. **Admit durable intent FIRST (atomic SQL tx)**:
   - Check `(parent_session_id, operation_id)` idempotency; if existing, return `replayed: true`.
   - Enforce all 4 capacity caps (`4/parent active`, `16/parent total`, `8/machine active`, `32/machine total`) and account revocation lock.
   - Reserve `child_session_id` (`state.supervisor.reserve_session_id()`), allocate `subagent_id = "sub-<32hex>"`, insert `subagent_sessions(state='starting', cleanup_state='unconfirmed')` and `subagent_turns(turn_seq=1, operation_id, state='starting')`.
3. **Register child session with `PreparationV1` BEFORE calling Machine `Prepare`**:
   - Persist `session_subagent_parent:<child>` and `session_subagent_policy:<child>` settings.
   - Register `child_session_id` via `supervisor.prepare_session_on_with_id` + `provider_accounts::registration::register` carrying a **`PreparationV1`** binding and parent's exact `(provider, provider_account_id, version, digest, auth_generation, behavior, owner)` with `system: false`.
   - Now Cowboy's normal deletion & `AbandonPreparation` pipeline owns the child worktree even if Controller crashes mid-Prepare!
4. **Prepare isolated Git worktree on Target Machine (`base_session_id = Some(parent_session_id)`)**:
   - Send `Action::Prepare` with `base_session_id: Some(parent_session_id)` and `include_uncommitted: Some(workspace == "branch")`.
   - **Fail-closed on non-isolated result**: if `Prepare` returns `isolated == false` (non-Git root), immediately invoke `AbandonPreparation` + durable child deletion, confirm cleanup via Machine receipt, mark `subagent_sessions` `failed` (`workspace_not_isolated`), and refuse synchronously!
   - Commit the prepared `ExecutionBinding` (`workspace_path`, `branch_name`) onto `child_session_id` and `subagent_sessions`.
5. **Pin mode/model, emit parent `SUBAGENT_UPDATE`, & dispatch Turn 1**:
   - Apply model override (validated within parent's quota group + M2 Orchestrator grant gate if applicable).
   - Increment `snapshot_revision`, emit `SUBAGENT_UPDATE` (`incarnation: "durable-subagent-v1"`, `state: "running"`, `cancellable: true`) onto `parent_session_id`.
   - Prepend `[Cowboy Subagent Role]` guidance block (`SUBAGENT_GUIDANCE` + `system_prompt` + `workspace_mode`/`workspace_path`/`branch_name`), transition `subagent_sessions` and `subagent_turns(1)` to `'running'`, and submit Turn 1 prompt to `child_session_id`.
   - Return immediately if `background: true` or `wait_seconds == 0`; else wait up to `min(wait_seconds, 30)` s (longer waits are looped by `subagent-durable.mjs`).

### 5.4 Generalized Notice Engine (`NoticeKind`), Turn CAS & Startup Reconciler

1. **Prefix enum (`NoticeKind`)** in `components/store/src/agent_model.rs`:
   - `CALL_NOTICE_PREFIX = "call-notice:"` -> `NoticeKind::Call`
   - `BG_COMMAND_NOTICE_PREFIX = "bg-command-notice:"` -> `NoticeKind::BackgroundCommand`
   - `SUBAGENT_NOTICE_PREFIX = "subagent-notice:"` -> `NoticeKind::Subagent`
   - Update `is_tracked_notice_cmid` and refactor every prefix branch (`components/store/src/store/managed_calls/notice_delivery.rs`, `components/server-runtime/src/server/managed_calls/notice_delivery.rs`, `src/remote_runtime/notice_recovery.rs`, `components/server-runtime/src/server/prompt_origin.rs`) to exhaustively match `NoticeKind` (compiler enforces zero missed branches!).
2. **Atomic Turn Settlement (strict `turn_seq` CAS)**:
   - On child turn completion (`end_turn`, `cancelled`, `error`) or unexpected child worker exit while `state == 'running'`:
     - Execute atomic SQL CAS: `UPDATE subagent_sessions SET state = ?, last_report = ?, last_error = ?, snapshot_revision = snapshot_revision + 1, updated_at_ms = ? WHERE subagent_id = ? AND active_turn_seq = ? AND state = 'running'` (and update matching `subagent_turns` row). A stale/late event for turn N can **never** overwrite turn N+1!
     - Emit updated `SUBAGENT_UPDATE` (`incarnation: "durable-subagent-v1"`, incremented `revision`, `state: "idle" | "failed"`, `cancellable: false`, `terminalSeq`).
     - Under parent `clear_generation` check, insert `subagent_notices(completion_id = "subagent-notice:<subagent_id>:<turn_seq>", ...)` and wake `notice_delivery`.
   - Explicit post-terminal `subagents.read` withdraws `subagent_notices` strictly `WHERE subagent_id = ? AND turn_seq <= ? AND state = 'enqueued'`.
3. **UI Stop Routing (`sessions.cancel_subagent`)**:
   - Before forwarding `cancel_subagent(child_id)` to the parent's worker, check if `(session_id, child_id)` is a Tier B `subagent_sessions` row. If yes, call `subagents::stop_subagent(state, session_id, child_id)` directly (works even while the parent is hibernated!).
   - Tier B rows do NOT increment the parent's in-process `background_tasks` counter, allowing the parent's OVH `agy` worker to hibernate cleanly while Tier B children run and wake via `subagent-notice:`.
4. **Parent Clear, Close, Trash, Delete & Reconciler**:
   - **Parent `Clear`** (fast DB-only under `order_session_clear` — ZERO remote RPCs under the lock!):
     - CAS all non-killed `subagent_sessions` of `parent_session_id` to `state = 'stopping'`, record new `clear_generation`, delete `subagent_definitions` for `parent_session_id`, and mark pending `subagent_notices` as `consumed(session_cleared)`.
     - After releasing `order_session_clear`, wake the async `subagents::reconcile` loop to cancel/stop/delete each `stopping` child session and confirm worktree cleanup!
   - **Parent `Close` / `Trash` / `Delete`**:
     - Marks all non-killed children `state = 'stopping'` and drives async stop + durable child deletion/worktree cleanup; parent retention hard-delete stays fenced until every child reaches `state = 'killed' AND cleanup_state = 'confirmed'`.
   - **Startup & Periodic Reconciler (`subagents/reconcile.rs`)**:
     - On boot and every 30 s for non-terminal/stopping rows:
       - `starting`: if child session exists with `PreparationV1` or binding -> drive `AbandonPreparation` / stop + durable deletion; mark `failed` and set `cleanup_state = 'confirmed'` ONLY after Machine confirms cleanup (or if `child_session_id` was never dispatched to any Machine, verified from store).
       - `running`: if child session is now `idle`/`exited`/`missing` -> run CAS turn settlement from child's persisted transcript/status and enqueue `subagent-notice:`.
       - `stopping`: cancel active turn if still running, invoke durable child session deletion (stopping keeper & removing `share`/`branch` worktree), and transition to `state = 'killed', cleanup_state = 'confirmed'` ONLY once durable deletion confirms!

---

## 6. Agent API & Worker Capability Forwarding

### 6.1 Agent API (`components/server-agent-api/src/server/agent_api/subagent_actions.rs`)

- **Read-only (`cowboy_read`, zero side effects)**:
  - `cowboy.subagents.list()` -> `{ subagents: SubagentSummary[], definitions: SubagentDefinition[] }`
  - `cowboy.subagents.read(subagent_id)` -> `SubagentDetail`
- **Actions (`cowboy_execute`)**:
  - `subagents.define`: `{ name, description, system_prompt, enable_write_tools?, enable_mcp_tools? }`
  - `subagents.start` (requires `operation`): `{ prompt, type_name?, role?, workspace, model?, background?, wait_seconds? }` (Controller caps `wait_seconds <= 30`)
  - `subagents.send` (requires `operation`): `{ subagent_id, message, background?, wait_seconds? }` (Controller caps `wait_seconds <= 30`)
  - `subagents.read` (long-polls `wait_seconds <= 30`; withdraws pending `subagent-notice:` for `turn_seq <= read_turn_seq`): `{ subagent_id, wait_seconds? }`
  - `subagents.stop` (requires `operation`): `{ subagent_id, reason? }`
  - `subagents.kill` (requires `operation`): `{ subagent_ids?: string[], all?: boolean }`
- **Capability Advertisement**:
  - `agent_api::status` emits:
    - `"subagents": { "enabled": <bool>, "worktrees": <bool> }` (`enabled: true` iff caller is not a subagent/managed child; `worktrees: true` iff caller owns an isolated Git execution worktree on a Machine `>= protocol 54`).
    - `"subagent_policy": { "read_only": <bool>, "allow_mcp": <bool> }` (present only for Tier B child sessions!).

### 6.2 Worker Broker Forwarding (`src/worker_execution/extension_broker.rs`)

- Extract `cowboySubagents/enabled`, `cowboySubagents/worktrees`, `cowboySubagentPolicy/readOnly`, `cowboySubagentPolicy/allowMcp` (plus pass through bounded `experimental` capability map so Stage 3/4 need zero future worker-pin bumps for capability flags!).
- Enforce `channelKind == "subagent"` restriction on `cowboy/extensionCall` (§4.1).

---

## 7. Implementation Slices & Honest Rollout Sequence

### Implementation Slices (`feat/m3-complete-subagents`)
- **Slice 1 (Store, Migrations & `NoticeKind` Engine)**: Paired PG `0105_subagents.sql` + SQLite `0080_subagents.sql`, `components/store/src/store/subagents.rs`, `copy.rs`, both-sides retention hard-delete guard in `session_lineage/{pg,sqlite}.rs`, `NoticeKind` enum across store/runtime/recovery/origin + PG/SQLite tests.
- **Slice 2 (Controller Durable Subagents & Reconciler)**: `SessionMeta` `subagent_parent_id` + `subagent_policy` (`system: false`, reclaim-eligible & prioritized), `components/server-runtime/src/server/subagents.rs` + `subagents/reconcile.rs` (`PreparationV1`-first creation, `base_session_id` + `isolated: false` fail-closed, turn CAS, `SUBAGENT_UPDATE` projection + Stop interception, Clear DB-only CAS + async reconciler cleanup).
- **Slice 3 (Agent API & Worker `extension_broker.rs`)**: `subagent_actions.rs`, `cowboy.subagents.{list,read}`, `agent_api::status` capabilities & child policy, `agent_mcp.rs` + `extension_broker.rs` forwarding & `channelKind: "subagent"` barrier.
- **Slice 4 (Antigravity Proxy & Facade)**: `subagent-definitions.mjs`, `subagent-durable.mjs` (bounded `<= 30 s` polling loop), `subagents.mjs` Tier A idle LRU + complete `reopen()` + `prune()` skip, `facade.mjs` per-channel `readOnly` & strict `allowMcp` allowlist, `facade-tools.mjs` 5-tool surface, Node tests.
- **Slice 5 (Release `3.175.0`, Worker Pin Promotion & Gates)**: Bump `cowboy-antigravity-acp`, `cowboy.provider-runtime`, `antigravity` (`0.2.55`), companion Providers, component release `3.175.0`; pass `just check-compact`, `just test-postgres`, managed code review.

### Rollout Order (Explicitly Accounting for `extension_broker.rs` Worker Pin!)
1. **Step 1 — Publish & Converge `3.175.0` Plugins (`antigravity 0.2.55` + companion Providers)**: Tier A upgrades (`DefineSubagent`, `research` read-only, multi-turn `SendSubagentMessage`, `ManageSubagents`, strict child MCP allowlist) go live immediately; Tier B (`background`, `share`/`branch`) stays cleanly hidden until Steps 2–3.
2. **Step 2 — Deploy Controller (`cowboy-controller-release`) on Hawk**: Applies additive migrations `0105`/`0080`, enables `subagents.*` Agent API, `subagent_notices`, UI Stop routing, and `agent_api::status` capability reporting.
3. **Step 3 — `cowboy-workers` Pin Promotion & Machine Worker-Bundle Rollout (`extension_broker.rs`)**:
   - Verify `executorDigest` mechanical equality gate (`old_pin` vs `new_pin`) and `execution-keeper-conformance` (12/12).
   - Advance `inputs.cowboy-workers` to the pushed `origin/main` commit, build & activate **`cowboy-machine-writer-host-release`** on Hawk (and OVH Machine maintenance so OVH workers forward `durableSubagents`/`subagentWorktrees` and enforce `channelKind: "subagent"`).
   - Note: `extension_broker.rs` also forwards the bounded `experimental` capability map, eliminating worker-pin dependency for Stage 3/4 capability flags!
4. **Step 4 — Live Production Acceptance**: Verify Tier A (`DefineSubagent` + `research` read-only + multi-turn `SendSubagentMessage` across parent turns) and Tier B (`workspace: "share"` + `background: true` -> parent idle -> `[Cowboy]` durable wakeup notice -> `ManageSubagents(kill)` verified worktree cleanup).

---

## 8. Verification Matrix

| Area | Automated Verification Required |
|---|---|
| **Tier A Multi-Turn, `reopen()` & Depth-1 Allowlist** | Node tests proving: (a) `DefineSubagent` validation, bounds (`<= 32`), reserved-name refusal, built-in `research` read-only enforcement at `tools/list` & `tools/call`; (b) `allowMcp` strict allowlist blocks `cowboy_execute` / `memory_put` / `subagents.*` / `commands.*` / `calls.*` at both `facade.mjs` and `extension_broker.rs`; (c) `reopen()` relinks `session.parentTurn` to the new parent turn, recreates `done`/evidence cursor/turn state, skips `idle` in `prune()`, evicts LRU cleanly via `retire()` + `closeById()`, and closes failed/violated children immediately; (d) plan mode refuses write/MCP children while permitting strictly read-only `research`. |
| **Tier B Store, Migrations, Idempotency & Hard-Delete** | `just test-postgres` + SQLite tests proving `0105`/`0080` migrations, `copy.rs`, `subagent_turns` `UNIQUE(subagent_id, operation_id)` replay safety for both `start` and `send`, `turn_seq` CAS preventing stale turn-end clobbering, both-sides (`parent_session_id` AND `child_session_id`) retention hard-delete guard requiring `state='killed' AND cleanup_state='confirmed'`, and `NoticeKind` dispatch/dedup/withdrawal (`turn_seq <= read_turn_seq`). |
| **Tier B Lifecycle, Worktrees, Reclaim & Recovery** | Controller tests proving: (a) `PreparationV1`-first ordering prevents leaked worktrees on crash and reconciler confirms cleanup only on Machine receipt; (b) `base_session_id` + `isolated: false` fails closed with `workspace_not_isolated`; (c) non-`system` Tier B idle children are eligible and prioritized in `session_reclaim::choose`; (d) Clear performs DB-only CAS under `order_session_clear` with zero remote RPCs and async reconciler cleanup; (e) UI Stop routes Tier B IDs to `subagents::stop_subagent` even while parent is hibernated; (f) depth-1 guard refuses `subagents.*`/`commands.*`/`calls.*`/`sessions.*` from Tier B children. |
| **Capability Gating & Polling Bounds** | Tests proving `facade.mjs` hides `background` & `share`/`branch` until `durableSubagents && subagentWorktrees`, requires `share`/`branch` for `background: true`, loops bounded `<= 30 s` Controller polls honoring parent abort, and keeps legacy `Subagent`/`StopSubagent` callers 100% compatible. |
