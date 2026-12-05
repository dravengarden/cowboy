# Native-First Capability Exposure, Code Intelligence, and Cross-Provider Delegation Plan

**Status:** Decision-complete implementation plan (2026-12-05). Do not implement until the owner approves this plan and the marked high-risk design review gates pass.

---

## 1. Goal and Non-Goals

### Hard Standard (Non-Negotiable)

Cowboy may offer capabilities, but **by default it must not affect the agent**: zero wasted tokens, zero added latency, zero degraded agent performance. Whenever a Provider has a native capability, Cowboy's counterpart must default **OFF** and stay **silent** (omitted from `cowboy_status`, omitted from `help("index")` / `help("read")` / `help("actions")`, zero resident prompt text, and refused with a pointer to the native tool if called anyway).

### Goals

1. **Single capability-exposure decision point (`Provider × RunMode` + per-session override)**: Replace scattered, inconsistent checks across `command_actions.rs`, `subagent_actions.rs`, `swarms.rs`, `workflows.rs`, `code_reads.rs`, `agent_api.rs`, and `antigravity-acp` with one computed `CapabilityExposure` shared by `cowboy_status`, dynamic `help()`, `cowboy mcp initialize`, read/action dispatch, and adapters.
2. **Native-first defaults and silent deactivation**:
   - Keep Cowboy background commands (`commands.*`) and subagents (`subagents.*` plus Antigravity proxy's in-turn `Subagent`) default **ON only** for `antigravity × remote`. Default **OFF and silent** for `codex`, `claude-code`, `claude-deepseek`, `antigravity × native`, and all other native-capable providers.
   - Keep Swarm (`swarm.*`) and Workflows (`workflows.*`) code intact, but default **OFF and silent for ALL providers** including `antigravity × remote`.
   - Freeze Antigravity remote mode (no new compensating features; document the freeze).
3. **Verify and close Codex native capability gaps**: Prove whether Codex `0.172.0` `unified_exec` survives hibernation and whether Codex native multi-agent (`multi_agent v2`) runs on the target via `exec-server` in remote mode; block hibernation while live Codex `unified_exec` sessions exist.
4. **Cost-effective `code.*` intelligence**: Measure post-edit diagnostics in **shadow mode** first (compute + record effectiveness without injecting and with `postEditInlineWaitMs: 0` on Antigravity); keep high-value on-demand warm-LSP reads (`code.diagnostics`, `code.hover`, `code.summary`) at zero default cost; silence redundant/unused operations (`code.search`, `code.outline`, `code.symbols`, `code.checks`, `code.check`) by default; fix `mcp.call` telemetry bucketing.
5. **Cross-provider delegation reliability, low-overhead prompts, two-verb surface, and delivery semantics**:
   - Eliminate the two largest token-burning failure modes (`structured_output_invalid` via single cached repair turn; `review_incomplete` via tightened prompt + preserved partial findings) and catch pre-execution input errors at submit time (`PreflightManagedRound`).
   - Compress ~1 KB resident review rules to a single-line pointer (~130 bytes) and shrink `calls.capabilities().review_selection`.
   - Present two model-facing verbs (`calls.start` = ask, `sessions.delegate` = delegate) while keeping all existing actions/CLI for compatibility.
   - Record per-call token/duration telemetry across all managed-call purposes (record-only).
   - Define and implement principled delegation delivery modes, including auto-fallback `steer` and bounded drain-time notice coalescing to eliminate repeated ~200k-context wake-ups.

### Non-Goals

- Implementing Antigravity native mode (being built in a separate session; this plan ensures native Antigravity sessions automatically inherit native-first silent defaults as soon as they launch with `execution_binding: None`).
- Extending or redesigning Swarm (`swarm.*`) or Workflows (`workflows.*`) for multi-provider use (deferred).
- Adding new compensating tools to Antigravity remote mode (frozen).
- Enforcing per-call token caps or auto-truncating long reviews (this plan adds record-only telemetry first).
- Designing new Web/Desktop visual UI for per-session capability overrides (operators use `cowboy-service.toml` and `PUT /api/sessions/{id}/tools`; visual UI design is out of scope here and would require Antigravity Neon rather than GPT models).
- Building/signing final Provider Plugin packages or activating production releases during task execution (left to the explicit release phase after all task commits pass `just check-compact`).

---

## 2. Capability Matrix (`Provider × RunMode × Capability`)

`RunMode` is derived deterministically from `SessionMeta` with zero new wire or DB columns:
- **`remote`**: `meta.execution_binding.is_some()` (split execution / sandboxed runtime routing tools to a target Machine).
- **`native`**: `meta.execution_binding.is_none()` (agent process runs directly on the target Machine).

| Capability | `codex*` (`remote` & `native`) | `claude-code` / `claude-deepseek` (`remote` & `native`) | `antigravity` (`remote`) | `antigravity` (`native`) | Default Mechanism & Refusal When Off |
|---|---|---|---|---|---|
| **`commands.*`** (`start`, `stop`, `list`, `read`) | **OFF (silent)** | **OFF (silent)** | **ON** (Protocol 57 target) | **OFF (silent)** | Native `exec_command`/`write_stdin` (Codex), `Bash run_in_background` (Claude), native `run_command`/`manage_task` (agy native). Refusal: `native_background_preferred` + native tool pointer (`capability_disabled` if policy-off). |
| **`subagents.*`** + proxy `Subagent` | **OFF (silent)** *(pending T2 remote probe)* | **OFF (silent)** | **ON** (Tier B / proxy) | **OFF (silent)** | Native multi-agent v2 (Codex), native `Agent`/`Task` (Claude), native `invoke_subagent` (agy native). Refusal: `native_subagents_preferred` + native tool pointer (`capability_disabled` if policy-off). |
| **`swarm.*`** + proxy `Swarm`/`SwarmBoard` | **OFF (silent)** | **OFF (silent)** | **OFF (silent)** | **OFF (silent)** | Code retained; gated by `capabilities.swarm = "off"`. Omitted from `cowboy_status`, `help`, and `antigravity-acp` `tools/list`. Refusal: `capability_disabled`. |
| **`workflows.*`** + proxy `RunWorkflow`/`StopWorkflow` | **OFF (silent)** | **OFF (silent)** | **OFF (silent)** | **OFF (silent)** | Code retained; gated by `capabilities.workflows = "off"`. Omitted from `cowboy_status`, `help`, and `antigravity-acp` `tools/list`; stops 5-min refresh polling. Refusal: `capability_disabled`. |
| **`code.post_edit`** (Codex push, Claude Mod, agy inspect) | **Shadow** (compute + record, **no inject**) | **Shadow** (compute + record, **no inject**) | **Shadow** (`postEditInlineWaitMs: 0`, **no inject**) | **Shadow** (compute + record, **no inject**) | Controlled by `capabilities.code_post_edit = "shadow"`. Adapters receive `deliver: false`; zero model tokens and zero synchronous edit latency. Promoted to `"inject"` only after shadow vs A/B effectiveness data proves value. |
| **`code.diagnostics` / `code.hover` / `code.summary`** | **ON on-demand** (if LSP allowed) | **ON on-demand** (if LSP allowed) | **ON on-demand** (if LSP allowed) | **ON on-demand** (if LSP allowed) | Zero resident prompt text and zero latency unless explicitly called; backed by Cowboy's shared warm Zed LSP (`docs/architecture/20-agent-code-intelligence.md` Principle 1). Switchable off via `capabilities.code_diagnostics = "off"`. |
| **`code.search` / `code.outline` / `code.symbols`** | **OFF (silent)** | **OFF (silent)** | **OFF (silent)** | **OFF (silent)** | Duplicates native `rg`/`grep`/`Grep`/`Read`; unused in telemetry. Gated by `capabilities.code_extras = false`. Refusal: `native_search_preferred`. |
| **`code.checks` / `code.check`** | **OFF (silent)** | **OFF (silent)** | **OFF (silent)** | **OFF (silent)** | Zero registered projects declare `.cowboy/checks.json`. Gated by `capabilities.code_extras = false`. Refusal: `capability_disabled`. |
| **Delegation: `calls.start` (`review.start` alias) & `sessions.delegate`** | **ON** (per Tools policy) | **ON** (per Tools policy) | **ON** (per Tools policy) | **ON** (per Tools policy) | No native cross-provider equivalent. Resident guidance compressed to 1 line (~130 B; empty when `calls.enabled == false`). Model-facing help shows only two verbs: `calls.start` (ask) and `sessions.delegate` (delegate). |

*(Note: Any other legacy/portable provider without native background commands, e.g., `grok`/`xai` if `PermissionBehavior != PortableV1`, defaults to `commands: OFF` unless explicitly matched by policy; `"auto"` restricts fallback orchestration strictly to `antigravity × remote`.)*

---

## 3. Design Decisions

### 3.1 Single Computed Exposure & Configuration Schema

- **D1 — RunMode derivation**: `RunMode::from_session(meta)` returns `RunMode::Remote` when `meta.execution_binding.is_some()` and `RunMode::Native` when `None` (`components/store/src/model.rs:285-292`, `components/machine/src/machine_broker/worker_launch.rs:247`).
  - *Reason:* Matches Cowboy's actual split-execution vs runtime-local boundary with zero new wire fields or migrations.
- **D2 — Single exposure module (`components/server-runtime/src/server/capability_exposure.rs`)**: Compute one `CapabilityExposure` struct per `(state: &AppState, meta: &SessionMeta)` combining: (a) hard session/lifecycle invariants (system/closing/trashed/managed-child/orchestrated-child always refuse orchestration), (b) Service TOML defaults (`cowboy-service.toml`), (c) per-session DB override (`SessionTools.capabilities`), (d) `Provider × RunMode` native-capability table, and (e) live Machine protocol/readiness prerequisites (`background_commands_ready`, `parent_supports_subagent_worktrees`, `FORK_WORKSPACE_MODE_PROTOCOL_VERSION`, `SWARM_LAUNCH_POLICY_PROTOCOL_VERSION`, `workflows_ready`, `language_servers_allowed`).
  - *Reason:* Eliminates the scattered ad-hoc checks that let Codex/Claude remote sessions see `swarm.enabled: true` and `subagents.enabled: true`.
- **D3 — Service configuration keys (`src/config/schema.rs`, `Scope::Service`, `Reload::Live`)**: Add eight live-reloadable settings to `SERVICE_FIELDS` (and regenerate `config/cowboy-service.example.toml` via `cowboy config init --scope service --print`):
  1. `capabilities.commands`: `Choice(&["auto", "off", "all"])`, default `"auto"` (`antigravity × remote` only).
  2. `capabilities.subagents`: `Choice(&["auto", "off", "all"])`, default `"auto"` (`antigravity × remote` only).
  3. `capabilities.swarm`: `Choice(&["off", "antigravity_remote", "all"])`, default `"off"`.
  4. `capabilities.workflows`: `Choice(&["off", "antigravity_remote", "all"])`, default `"off"`.
  5. `capabilities.code_post_edit`: `Choice(&["off", "shadow", "inject"])`, default `"shadow"`.
  6. `capabilities.code_diagnostics`: `Choice(&["auto", "off"])`, default `"auto"`.
  7. `capabilities.code_extras`: `Bool`, default `false`.
  8. `notifications.notice_coalesce_window`: `Duration { min: 0s, max: 15s }`, default `2s` (added in `t8`).
  - *Reason:* Per `docs/configuration.md`, fleet-wide operator switches enforced by the Controller belong in `cowboy-service.toml`, require no DB migration, hot-reload live, and default safely when the file is absent.
- **D4 — Per-session override (`components/server-runtime/src/server/agent_tools.rs`)**: Extend `SessionTools` (keeping `schema: 1`) with `#[serde(default, skip_serializing_if = "Option::is_none")] pub capabilities: Option<SessionCapabilitiesOverride>` holding optional overrides for `commands`, `subagents`, `swarm`, `workflows`, `code_post_edit`, `code_diagnostics`, `code_extras`. Update `agent_tools::override_widens` so enabling any disabled capability (or raising `code_post_edit` to `inject`) counts as widening and is refused when initiated by the session itself; only owner-authenticated HTTP/UI/CLI writes may widen.
  - *Reason:* Reuses the existing durable `session_tools:<id>` setting, `PUT /api/sessions/{id}/tools`, `configuration.read("tools")`, and `override_widens` security boundary with zero schema break.
- **D5 — Silent `cowboy_status` & `cowboy mcp initialize`**: In `components/server-agent-api/src/server/agent_api.rs::status`, **omit** `commands`, `subagents`, `swarm`, `workflows`, and `orchestrator_accepted` JSON keys whenever their resolved exposure is `enabled == false` (emit them only when `enabled == true`). In `src/agent_mcp.rs::handle("initialize")`, omit disabled `cowboyCommands` / `cowboySubagents` / `cowboySwarm` / `cowboyWorkflows` / `cowboyOrchestrator` entries from `capabilities.experimental`.
  - *Reason:* Both `src/agent_mcp.rs:233-238` (`reply["swarm"]["enabled"] == true`) and `antigravity-acp/extensions.mjs:160-175` (`status.swarm?.enabled === true`) already treat absent keys as `false`, so omitting disabled sections achieves full model silence with 100% backward compatibility across older shims and proxies.
- **D6 — Dynamic exposure-filtered `help()` and `SDK`**: Pass `&CapabilityExposure` into `agent_api::help(args, profile, &exposure)` (`components/server-agent-api/src/server/agent_api.rs:333`) and `crate::agent_api::help_for_session(topic, profile, &exposure)` (`components/server-runtime/src/agent_api.rs`).
  - `help("index")`: Omit `"commands"`, `"subagents"`, `"swarm"`, `"workflows"` when disabled; omit `"code"` when both `code.diagnostics_pull` and `code.extras` are false.
  - `help("read")` / `cowboy://sdk/v1`: Compose TypeScript declarations from enabled slices only; split `CODE_SDK` into `CODE_DIAGNOSTICS_SDK` (`diagnostics`, `hover`, `summary`) and `CODE_EXTRAS_SDK` (`search`, `outline`, `symbols`, `checks`) so `code_extras == false` never mentions search/outline/symbols/checks.
  - `help("actions")`: Omit disabled action sections (`commands.*`, `subagents.*`, `swarm.*`, `workflows.*`, `code.check`, `code.post_edit`).
  - Explicit `help("<disabled>")`: Return `capability_disabled` with native pointer for `commands`/`subagents`, and `invalid_help` for `swarm`/`workflows` (completely silent).
  - *Reason:* Keeps disabled features invisible in discovery while preserving existing `the_resident_surface_stays_small` byte bounds.
- **D7 — Closed Refusal Code Table (enforced in both `SessionHost::call` and `actions::invoke`)**:

| Disabled Surface | Refusal `code` | Fixed `message` (echoes zero caller input) |
|---|---|---|
| `commands.*` (provider has native background) | `native_background_preferred` | Codex: `"Use native exec_command and write_stdin for background shell commands."` / Claude: `"Use native Bash with run_in_background: true for background shell commands."` / agy native: `"Use native Antigravity run_command/manage_task for background shell commands."` |
| `subagents.*` (provider has native subagents) | `native_subagents_preferred` | Codex: `"Use native Codex multi-agent subagents."` / Claude: `"Use the native Agent/Task tool for subagents."` / agy native: `"Use native Antigravity invoke_subagent."` |
| `code.search` / `code.outline` / `code.symbols` | `native_search_preferred` | `"Use native file search/read tools (rg, grep, Grep, Read) instead of cowboy.code search/outline/symbols."` |
| `swarm.*`, `workflows.*`, `code.checks`/`check`, `code.diagnostics`/`hover`/`summary`, or policy-disabled `commands`/`subagents` | `capability_disabled` | `"<Surface> is disabled for this session."` |

- **D8 — Antigravity remote mode freeze**: Create `docs/antigravity-remote-freeze.md` (linked in `docs/INDEX.md`) recording that Antigravity remote mode (`execution_binding.is_some()` on OVH) is frozen: retain existing `commands.*` and `subagents.*` fallback until Antigravity native mode replaces it permanently; accept bug/security fixes only; add no new compensating capabilities; revisit only if upstream Antigravity ships native remote execution equivalent to Claude Mods or Codex `exec-server`.
  - *Reason:* Prevents future sessions from investing in dead-end OVH proxy shims.

### 3.2 Codex Native Capabilities Verification & Hibernation Guard

- **D9 — Verify Codex `unified_exec` & remote `multi_agent v2` before closing the book**: Add `tools/codex_native_capabilities_probe.py` exercising pinned `codex 0.172.0` + `codex-acp 2.13.0` + `exec-server` to prove:
  1. Whether `unified_exec` background sessions survive worker hibernation (expected: **no**, killing `codex app-server` loses in-memory `UnifiedExecProcessManager` handles).
  2. Whether `multi_agent v2` subagents spawned by a remote bound Codex session execute on the target `exec-server` rather than OVH local disk (also check `components/provider-runtime/packages/codex-acp/launch.mjs:45-59`, which currently binds `environments` on `thread/start` and `turn/start` but not `thread/resume` or `thread/fork`).
  - *Reason:* Eliminates unverified assumptions before turning off Cowboy `commands.*`/`subagents.*` permanently for Codex.
- **D10 — Reuse `cowboy_background_tasks` for live Codex `unified_exec` processes**: Track active non-MCP `unified_exec` processes and report the count through the existing `AgentSink::set_background_tasks` -> `cowboy_background_tasks` (`components/wire/src/runtime_wire.rs:213`) -> `SessionMeta.background_tasks` path.
  - *Primary mechanism (native + remote)*: Add a narrow `third_party/codex-acp` delta patch (via `tools/third-party.ts`) observing active `unified_exec` / background terminal lifecycle events from `codex app-server` and emitting a Codex-scoped background-task count update, consumed in `src/acp.rs` beside Claude's `handle_native_background_tasks`.
  - *Remote backup mechanism (if `codex app-server 0.172` lacks an idle process-count notification)*: Track non-MCP `process/start` vs `process/exited` frames on the `exec-server` WebSocket in `plugins/codex/runtime/execution-mcp.mjs` and surface the live count via a private sideband frame/notification to the adapter.
  - *Effect*: Zero new wire variants or Controller changes — `supervisor::hibernate_session` (409), `session_reclaim::choose`, `memory_reclaim`, and `machine_broker::account_unit::hibernation_refusal` automatically protect Codex sessions with live background exec processes.
  - *Reason:* Reuses Claude's proven hibernation-refusal contract (`docs/claude-autonomous-activity.md`) for Codex at zero protocol cost.

### 3.3 `code.*` Cost-Effectiveness, Shadow Mode, and Telemetry

- **D11 — Post-edit diagnostics default to `shadow` mode**:
  - In `codex_push.rs`, `code_reads.rs::post_edit`, and `post_edit_inspect.rs`: check `exposure.code.post_edit`.
  - `Off`: return immediately (`{"deliver": false, "files": [], "truncated": false}`), opening no Zed buffers and acquiring no target permits.
  - `Shadow` (default): run existing debounced/async observation, update baselines, record effectiveness telemetry, and **do NOT inject** (Codex skips `send_delivery::begin`; `code.post_edit` and `post_edit_inspect` return `deliver: false` with `"shadow": true`).
  - `Inject`: existing delivery path (enabled per-session via override or A/B experiment once shadow data justifies it).
  - *Reason:* Zero wasted tokens on unverified diagnostic noise while preserving the exact measurement pipeline needed to evaluate injection value.
- **D12 — Remove Antigravity 350 ms inline edit wait**: Change `postEditInlineWaitMs: 350` to **`postEditInlineWaitMs: 0`** in `components/provider-runtime/packages/antigravity-acp/launch.mjs:776`.
  - *Reason:* Every edit previously stalled up to 350 ms waiting on LSP round trips; setting `0` enforces zero added edit latency in both `shadow` and future `inject` modes (using the already-tested deferred path in `post-edit.test.mjs:3860`).
- **D13 — Post-edit effectiveness tracker (`components/server-agent-api/src/server/agent_api/code_reads/effectiveness.rs`)**: Maintain a bounded in-memory ring (max 64 sessions × 32 diagnostic fingerprints `{path_hash, severity, code, source}`) tracking diagnostics observed at edit `N` and re-checked on subsequent edits `N+1..` or turn completion. Emit structured OTel/tracing events (zero source text or paths):
  - `cowboy.code.post_edit_observation`: `{provider, run_mode, mode, file_ext, introduced_errors, introduced_warnings, escalated, suppressed, compute_ms, injected}`.
  - `cowboy.code.post_edit_followup`: `{provider, run_mode, mode, resolved_count, persisted_count, edits_until_resolved, elapsed_ms}`.
  - *Reason:* Directly answers "did the model fix pushed diagnostics faster than it would have on its own?" via shadow vs A/B `inject` comparison.
- **D14 — Fix `mcp.call` inner-op bucketing**: Expand `normalize_inner_op` and `normalize_help_topic` in `components/store/src/store/experiments/telemetry_types.rs:196-253` to recognize `code.diagnostics`, `code.hover`, `code.summary`, `code.post_edit`, `code.search`, `code.outline`, `code.symbols`, `code.checks`, `code.check`, `sessions.delegate`, `commands.start`, `commands.read`, `subagents.start`, and help topic `"code"`.
  - *Reason:* Stops bucketing all `code.*` and `sessions.delegate` usage into `inner_op="other"`.

### 3.4 Cross-Provider Delegation Improvements (`calls.*`, `review.start`, `sessions.delegate`)

- **D15 — Structured-output repair (`structured_output_invalid`)**:
  1. In `components/server-runtime/src/server/managed_calls/runner.rs:1251`, strip optional Markdown JSON fences (```` ```json ... ``` ````) before `serde_json::from_str` and validate required fields/types against `output_schema()`, producing a concise field-only error (echoing zero raw model text).
  2. Add `#[serde(default, skip_serializing_if = "is_zero")] pub repair_attempts: u8` to `managed_calls::lifecycle::Record` (`components/wire/src/managed_calls/lifecycle.rs:98`). When `wants_schema && code == "completed"` fails validation and `record.repair_attempts == 0` and `!stopping && !cancel_requested`, keep the warm `child` alive, CAS `repair_attempts = 1` + update `child_cursor`, and send ONE bounded repair prompt:
     `"Your previous response did not match the required JSON schema (<field error>). Do not re-read files or run tools; re-emit your already-completed conclusions strictly as one raw JSON object matching the schema."`
  3. Only fail `structured_output_invalid` if the repair turn also fails validation; retain raw text in `result.text`.
  - *Reason:* Recovers ~46.5M tokens of already-completed review work for ~1k cached-context output tokens instead of throwing it away.
- **D16 — Preserve partial findings on `review_incomplete` & tighten contract**:
  1. Update `components/wire/src/managed_calls/review.rs:87-91` (`input_contract`) to state explicitly: set `review_complete=true` whenever changed code was readable, even if tests/builds could not run or optional external context was absent (note gaps in `summary`); set `review_complete=false` + `verdict="incomplete"` **only** when the base commit is missing or required changed files cannot be read, and still include all findings already identified in `findings[]`.
  2. Keep `State::Failed` + `error.code = "review_incomplete"` + `review::complete() == false` (so an incomplete review is **never** reused as a clean approval), **and** surface `partial_findings: Option<u64>` in `CallSummary`, `CallView`, and `call_notice` (`components/store/src/managed_calls/notice.rs:49`), e.g.:
     `"... finished: failed, error review_incomplete (4 partial findings preserved; inspect with calls.result before deciding whether to continue child_session_id)."`
  3. Guarantee `result_window.rs` returns `structured` (including `findings[]` and `summary`) intact for `State::Failed` calls with `review_incomplete`.
  - *Reason:* Stops callers from discarding up to 17M-token partial reviews while keeping clean-review safety invariants strict.
- **D17 — Submit-time preflight (`PreflightManagedRound`)**:
  - Add read-only `Action::PreflightManagedRound` + `Response::ManagedRoundPreflight { ok: bool, detail: Option<String> }` on the Machine execution protocol (bump `MACHINE_PROTOCOL_VERSION`; skip preflight automatically when target Machine protocol is older, falling back to `PrepareManagedRound`).
  - Implement fast read-only `snapshot::preflight()` (`components/store/src/managed_calls/snapshot.rs`): verify `root` exists and is a Git worktree top-level (`git rev-parse --show-toplevel`), `HEAD` is born, `base^{commit}` exists via `git cat-file -e` (new detail `base_not_found`), every `files[]` path exists as a regular file inside `root`, and no escaping symlinks exist in explicit files or dirty worktree entries — no object cloning or worktree creation.
  - Run with a 3 s timeout inside `coordinator::start` **before** inserting a `Queued` ledger row or charging a turn-budget slot. Refuse immediately with `invalid_input` + `detail` + `notice::input_hint(detail)`. Keep `PrepareManagedRound`'s full double-capture verification unchanged as the authoritative TOCTOU boundary.
  - *Reason:* Eliminates wasted parent turns waiting on `snapshot_unavailable` (13) and `unsupported_input` (4) failures.
- **D18 — One-line resident call guidance & compact `review_selection`**:
  - Replace the ~920 B `guidance` in `plugins/review/contract.json:27` and ~650 B `AGENT_CALLS_PROMPT` fallbacks in `plugins/codex/runtime/launch.mjs:40-47` and `plugins/claude-code/runtime/agent-calls.mjs:9-16` with one ~130 B line:
    `"For cross-provider asks/reviews or delegating code edits to another session, use Cowboy MCP (help:'calls' or calls.capabilities); never run hidden codex exec/codex review/claude -p."`
  - When `calls.enabled == false` in `agent_tools`, emit empty guidance (`""`) so non-delegating sessions pay 0 resident tokens.
  - Shrink `components/server-runtime/src/server/managed_calls/selection.rs:12` (`GUIDANCE`) from ~2.1 KB to ~450 B and expose structured `round_budgets` + `fable_requires_user_request: true` in `calls.capabilities()`. Move verbose prose to on-demand `help("review")` and `docs/review-routing.md`.
  - *Reason:* Satisfies the hard standard (near-zero resident prompt impact on every session) while keeping the anti-hidden-CLI guardrail intact.
- **D19 — Two-verb model-facing surface (`ask` / `delegate`)**:
  - In `components/server-agent-api/src/server/agent_api/actions.rs:312-340`, permit `focus`, `design`, `task`, `base`, and `fresh` on `calls.start` when `purpose` is `"review" | "design_review"` (eliminating the refusal that forces models to split between `calls.start` and `review.start`). Keep `review.start` as a silent backward-compatible alias.
  - Update `help("actions")` and `help("calls")` (`components/server-runtime/src/agent_api.rs`) to present strictly two delegation verbs:
    1. **Ask (read-only → result)**: `calls.start` (`purpose`: `analysis` | `review` | `design_review` | `image_generate` | `image_edit`).
    2. **Delegate (code edits → isolated worktree session)**: `control.apply` `sessions.delegate` (with `wait_ms_before_async` + `notify: true`).
  - Remove `review.start`, `sessions.create + notify`, and CLI `cowboy codex/claude/review` from primary model-facing action help (all remain functional for compatibility and documented in `control.describe` / CLI `--help`).
  - Fix `EXECUTOR_CONTRACT_V1` (`components/server-agent-api/src/server/agent_api/control/delegate.rs:9`): replace `"wait for any background command in this turn (commands.read)"` with `"wait for any background command you started in this turn instead of ending the turn"`.
  - *Reason:* Cuts model tool-selection cognitive load and stops advertising disabled `commands.read` to Codex/Claude executors.
- **D20 — Record-only all-purpose call telemetry**: In `components/server-runtime/src/server/managed_calls/runner/outcome.rs`, retain `cowboy.review.finished` and emit `cowboy.call.finished` for **every** terminal managed call (`review`, `design_review`, `analysis`, `image_generate`, `image_edit`, context asks) carrying `call_id`, `parent_session_id`, `provider`, `purpose`, `preset`, `model`, `effort`, `state`, `error`, `error_detail`, `reused`, `repair_attempts`, `repaired`, `partial_findings`, `queue_wait_ms`, `duration_ms`, and full token breakdown (`total_tokens`, `input_tokens`, `cached_input_tokens`, `uncached_input_tokens`, `cache_write_tokens`, `output_tokens`, `reasoning_tokens`).
  - *Reason:* Gives objective cost/latency visibility across all purposes and presets before considering future call budgets.

### 3.5 Delegation Delivery Mode (Owner's Open Question — Decided)

#### Verified Provider Native Delivery Capabilities

| Provider | `current_turn` (steer now) | `next_checkpoint` (steer after foreground tools) | `wrap_up_steering` (front-of-queue + hint) | `interrupt` (cancel + resend) | `next_turn` (queue) |
|---|---|---|---|---|---|
| **Claude Code / `claude-deepseek`** (`plugins/claude-code/runtime/launch.mjs:149-151`, `steering.mjs`) | Yes (`priority: "now"`, `promptRequired`, compaction-safe) | Yes (`priority: "next"`, `promptRequired`) | N/A | Yes | Yes |
| **Codex / `codex-*`** (`third_party/codex-acp/patches/0003-steer-prompt-required.patch`) | Yes (`promptRequired`) | No (falls back to `current_turn`) | N/A | Yes | Yes |
| **Antigravity (`remote`)** (`src/acp_wrap_up.rs:249-263`) | Clamped OFF | Clamped OFF | Yes (opt-in `providers.antigravity.wrap_up_steering`) | Yes | Yes |
| **Antigravity (`native`)** | Clamped OFF (until upstream ships `promptRequired`) | Clamped OFF | N/A | Yes | Yes |

#### Scenario-by-Scenario Delivery Decisions

| Scenario | Direction | Decided Mode | Fallback & Watch Rule | Reasoning |
|---|---|---|---|---|
| **1. Initial task** (`sessions.delegate`) | Planner → new Executor | **`next_turn` (`initial_prompt`) + forced `notify: true` + optional `wait_ms_before_async`** | If task completes inside `wait_ms_before_async` (Protocol 63, up to server `peer_wait_limit_ms`), returns `delivered_inline`; otherwise returns async so planner ends its turn. | New sessions have no active turn to steer; ending the planner's turn protects prompt cache during multi-minute coding runs, while inline wait catches fast tasks without a wake-up turn. |
| **2. Planner answers executor question** (`STATUS: needs_context` / `blocked`) | Planner → idle Executor | **`next_turn` (`front: true`, `notify: true`)** | Never steer; if executor somehow started another turn, stays at front of queue for the next turn with its own watch. | When an executor stops with `needs_context`, its turn has already ended (`promptRequired` would reject steer). `front: true` + `notify: true` resumes immediately and arms a completion watch for the unblocked work. (Native tool-approval/interactive questions continue routing to the human owner per `docs/sessions-delegate.md` v1 §3.) |
| **3. Planner mid-run correction / redirect** ("Stop doing X, switch to Y") | Planner → busy Executor | **New logical `delivery: "steer"` on `queue.submit`**: resolves to `next_checkpoint` (Claude) → `current_turn` (Codex) → `wrap_up` + `front: true` (Antigravity remote) → `next_turn` (`front: true`). Reserve **`interrupt`** strictly for explicit hard abort/destructive-work stop. | **Atomic auto-fallback inside the same operation**: if the target turn ended (`promptRequired` / `noRunningTurn`) or the provider lacks native steer, automatically enqueue as `next_turn` (`front: true`) and arm a `notify: true` watch (when `notify: true` was passed). If steer **succeeds** into an active turn, return `{status: "injected", delivery: "steer", watch: "existing_turn"}` without creating a duplicate watch (the original turn's watch already reports completion). | Mid-run corrections prevent wasted tool calls and keep the executor's KV cache hot. `next_checkpoint` on Claude avoids disrupting an in-flight tool call. Auto-fallback eliminates the planner round trip wasted when a target finishes 100 ms before steer arrives. |
| **4. Scope addition / follow-up task** ("Also do task B") | Planner → busy or idle Executor | **`next_turn` (FIFO tail, `front: false`, `notify: true`)** | Always `next_turn`. | Injecting new scope mid-turn corrupts the executor's active commit boundary and `STATUS`/`EVIDENCE` reporting. FIFO queueing finishes task 1 cleanly and tracks task 2 with its own completion watch. |
| **5. Completion / failure notices** (executors, calls, bg commands, subagents) | Worker → Planner (busy or idle) | **Coalesced `next_turn` batching (NEVER steer into a busy planner!) + 2 s multi-watch debounce + stale-notice suppression** | See D21–D22 below. | Steering completion notices into a busy planner interrupts coherent reasoning; uncoalesced single-row draining (`src/core/hub_queue.rs:396`) caused 3 consecutive ~200k-context wake-up turns for 3 queued notices. |

- **D21 — Bounded drain-time notice coalescing (`src/core/hub_queue.rs` + Phase 2A ledger preservation)**:
  - Define closed predicate `is_coalesceable_notice(row: &QueuedMessage)`: true **only** for automatic Cowboy notices whose `cmid` starts with `call-notice:`, `bg-command-notice:`, `subagent-notice:`, or `session-notice:` (`components/store/src/agent_model.rs:88-172`), with no rich `content`/attachments, not `explicit`, not scheduled, not editing, and not withdrawing. Never coalesces human messages or drafts.
  - When `drain_head_inner` pops a coalesceable head, scan contiguous following coalesceable rows up to `MAX_COALESCED_NOTICES = 8` and `MAX_COALESCED_BYTES = 16 KiB` and format one combined turn:
    `[Cowboy] N notices arrived:\n1. <notice 1>\n2. <notice 2>...`
  - **Durable ledger invariant (HIGH-RISK)**: Carry `coalesced_cmids: Vec<String>` on the dispatched prompt and echoed `Event::User` metadata. `before_notice_dispatch` claims every tracked `cmid` (`is_tracked_notice_cmid`) in the batch (dropping `DropDuplicate` members silently; stopping the batch before any `Requeue` member). On worker rejection/non-delivery, release all claimed tokens and requeue constituent rows individually. In `upsert_event_batch_with_anchors` (`components/store/src/store/managed_calls/notice_delivery/projection.rs`), atomically mark **all** `coalesced_cmids` as `Accepted`/`Consumed` in one SQL transaction (SQLite + Postgres parity).
  - **Multi-watch idle debounce**: When an idle session has **>1** active async waits (open peer watches + running calls + running bg commands + running subagents), delay auto-drain of a newly queued coalesceable notice by `notifications.notice_coalesce_window` (default `2s`). When only 1 async wait is open (or a manual send arrives), drain immediately (`0 ms` delay — zero added latency).
  - *Reason:* Collapses burst completions (e.g., 3 parallel executors or 3 background commands) into ONE ~200k-context wake-up turn without losing Phase 2A crash/restart delivery guarantees.
- **D22 — Stale-notice suppression**:
  - Reading a terminal background command via `commands.read` withdraws any queued `bg-command-notice:<command_id>` (mirroring `calls.result` withdrawing `call-notice:<call_id>`).
  - Reading a terminal subagent via `subagents.read` withdraws any queued `subagent-notice:<id>:<turn_seq>`.
  - Enqueuing a terminal `session-notice:<watch_key>` automatically removes any queued advisory peer reminders (`session-notice:<watch_key>:r1|r2|r3`) for that same watch.
  - *Reason:* Prevents stale notices for already-read or superseded events from re-waking idle sessions.

---

## 4. Migration, Rollback, and Mixed-Version Compatibility

1. **Existing sessions & live queues**:
   - No SQL schema migration is required for `t1`–`t7` (`cowboy-service.toml` keys default to the new policy; `SessionTools.capabilities` defaults to `None`; `Record.repair_attempts` uses `#[serde(default, skip_serializing_if = "is_zero")]`).
   - Existing Antigravity remote sessions keep `commands.*` and `subagents.*` ON automatically (`execution_binding.is_some()`). Existing Codex and Claude sessions immediately see `commands.*`, `subagents.*`, `swarm.*`, `workflows.*`, and `code_extras` silenced on their next `cowboy_status` / `help()` / action call without restarting workers.
   - Any already-running Swarm or Workflow started before rollout: `swarm.read`/`swarm.close`/`workflows.get`/`workflows.stop` remain permitted for an already-existing active record owned by the session (or operator override) while `swarm.add`/`workflows.start` fail closed with `capability_disabled` when off — avoiding orphaned live workers on upgrade.
2. **Older `cowboy mcp` shims & older `antigravity-acp` proxies**:
   - Verified in `src/agent_mcp.rs:233-238` and `antigravity-acp/extensions.mjs:160-175`: omitting disabled keys from `cowboy_status` evaluates cleanly to `false`.
   - Older `antigravity-acp` proxies keep working until the Antigravity Plugin updates `postEditInlineWaitMs: 0` and stops workflow refresh polling; Controller `post_edit_inspect` immediately returns `deliver: false` in `shadow` mode even for older proxies.
3. **Older Target Machines (`t7` `PreflightManagedRound`)**:
   - Controller checks `machine_control.machine_supports(target, MANAGED_PREFLIGHT_PROTOCOL_VERSION)` before sending `Action::PreflightManagedRound`. Older Machines skip preflight and use existing `PrepareManagedRound`, so Controller can safely deploy before or after Machine upgrades.
4. **Rollback safety**:
   - `cowboy-service.toml`: Per `docs/configuration.md#rolling-back-a-binary`, if an operator explicitly wrote new `capabilities.*` keys to `cowboy-service.toml`, validate with `<predecessor>/bin/cowboy config check` and remove new keys (or restore from `config/history/`) before rolling back the Controller binary. Leaving defaults unconfigured in `cowboy-service.toml` requires zero rollback steps.
   - `Record.repair_attempts`: `skip_serializing_if = "is_zero"` guarantees un-repaired call records stay byte-compatible with predecessor Controllers (`#[serde(deny_unknown_fields)]`). Note that any call record persisted with `repair_attempts == 1` cannot be decoded by a predecessor Controller until rolled forward; document this in the release note.
   - `coalesced_cmids` (`t8`): Stored additively on `Event::User` metadata (ignored by older readers); if `t8` requires a SQL column/index for batched echo projection, follow the immutable-migration rule (new migration file, SQLite + Postgres parity, fold only unreleased migrations before deploy).
5. **Structure & Module-Layering Ratchets**:
   - `agent_api.rs` (1,495 lines) and `actions.rs` (1,943 lines) sit at/near the 1,500-line Rust structure baseline (`tools/structure-baseline.json`). New logic **must** live in new sibling modules (`capability_exposure.rs`, `code_reads/effectiveness.rs`, `managed_calls/runner/repair.rs`, `hub_queue/coalesce.rs`) and extract rather than grow offenders. Never raise `tools/structure-baseline.json` or add cycle edges to `tools/module-edges-baseline.json`.

---

## 5. Telemetry Inventory

| Event / Metric | Producer File | Fields (zero raw source/prompts/paths) | Purpose |
|---|---|---|---|
| `cowboy.code.post_edit_observation` | `code_reads/effectiveness.rs` | `provider`, `run_mode`, `mode` (`shadow`/`inject`), `file_ext`, `introduced_errors`, `introduced_warnings`, `escalated`, `suppressed`, `compute_ms`, `injected` | Measure post-edit trigger rate and LSP cost across providers. |
| `cowboy.code.post_edit_followup` | `code_reads/effectiveness.rs` | `provider`, `run_mode`, `mode`, `resolved_count`, `persisted_count`, `edits_until_resolved`, `elapsed_ms` | Prove whether injection actually raises fix rate vs shadow baseline. |
| `cowboy.mcp.call` (`inner_op`, `help_topic`) | `store/experiments/telemetry_types.rs` | Expanded closed enum covering `code.*`, `sessions.delegate`, `commands.*`, `subagents.*` | Stop bucketing `code.*` and `sessions.delegate` into `"other"`. |
| `cowboy.call.finished` | `managed_calls/runner/outcome.rs` | `call_id`, `parent_session_id`, `provider`, `purpose`, `preset`, `model`, `effort`, `state`, `error`, `error_detail`, `reused`, `repair_attempts`, `repaired`, `partial_findings`, `queue_wait_ms`, `duration_ms`, token counts | Per-call cost/duration visibility across all purposes & presets (record-only). |
| `cowboy.notice.coalesced` | `src/core/hub_queue/coalesce.rs` | `session_id`, `batch_size`, `notice_kinds`, `debounced_ms`, `bytes` | Measure eliminated redundant wake-up turns. |

---

## 6. High-Risk Design Review Gates (Before Coding)

Per `AGENTS.md` ("Review risk"), run `review.start` with `design: true`, `risk: "high"`, and a concrete `reason` **before** dispatching the high-risk tasks below:

1. **Gate DR-1 (gates `t1` and `t7`)**:
   - *Scope*: `CapabilityExposure` + `SessionCapabilitiesOverride` widening guard (`override_widens`), `cowboy-service.toml` schema & rollback behavior, and `PreflightManagedRound` Machine protocol + symlink/root containment security.
   - *Reason (`high`)*: Touches permission/capability widening boundaries, Service config schema compatibility, and target-side filesystem/symlink containment checks.
2. **Gate DR-2 (gates `t8`)**:
   - *Scope*: Auto-fallback `delivery: "steer"` idempotency/watch fencing, drain-time notice coalescing (`coalesced_cmids`), multi-claim `before_notice_dispatch` / non-delivery release, and atomic SQL echo projection across SQLite + PostgreSQL (`managed_call_notices`, `background_command_notices`, `subagent_notices`).
   - *Reason (`high`)*: Touches durable notice ledger CAS, crash-recovery echo projection, and concurrent queue draining where bugs can lose or duplicate completion wake-ups.

`t2`, `t3`, `t4`, `t5`, and `t6` are routine implementation/verification tasks (scoped to probes, adapter fixes, telemetry, prompt convergence, and single-retry managed-call state handling without durable permission or SQL ledger schema changes).

---

## 7. Implementation Tasks

### Execution Waves (Dependency Graph)

- **Wave 1 (parallel, after DR-1 for `t1`)**: `t1`, `t2`, `t3`, `t6` (completely disjoint file ownership).
- **Wave 2 (parallel, after merging Wave 1 SHAs)**:
  - `t4` (depends on `t1`)
  - `t5` (depends on `t1`)
  - `t8` (depends on `t1`; gated by DR-2)
- **Wave 3 (after merging `t5` and `t6` SHAs)**:
  - `t7` (depends on `t5`, `t6`; gated by DR-1 — serialized after `t5` on `coordinator.rs` and `t6` on `notice.rs`)
- **Release Phase (after all tasks merge to `main` and pass full `just check-compact`)**: Package & sign updated Plugins (`review`, `codex`, `claude-code`, `antigravity`), build `.#cowboy-controller-release` and `.#cowboy-machine-release`, activate in order (Machine → Controller → Plugins), and verify live receipts. Executors **never** sign plugins or deploy.

---

```text
id: t1
goal: Implement unified CapabilityExposure (Provider x RunMode + Service config + per-session override), wire status/help/actions/read gating with silent defaults and native-pointer refusals, and record the Antigravity remote freeze.
owns:
  - components/server-runtime/src/server/capability_exposure.rs (new)
  - components/server-runtime/src/server.rs (register module)
  - src/config/schema.rs (capabilities.* keys)
  - config/cowboy-service.example.toml (regenerated)
  - components/server-runtime/src/server/agent_tools.rs (SessionCapabilitiesOverride + override_widens)
  - components/server-runtime/src/agent_api.rs (exposure-filtered help_for_session & split CODE_DIAGNOSTICS_SDK/CODE_EXTRAS_SDK)
  - components/server-agent-api/src/server/agent_api.rs (status omission, filtered help(), SessionHost gating)
  - components/server-agent-api/src/server/agent_api/command_actions.rs
  - components/server-agent-api/src/server/agent_api/subagent_actions.rs
  - components/server-agent-api/src/server/agent_api/swarm_actions.rs
  - components/server-agent-api/src/server/agent_api/workflow_actions.rs
  - components/server-runtime/src/server/swarms.rs (session_supports_swarm delegates to capability_exposure; active swarm read/close preservation)
  - components/server-runtime/src/server/workflows.rs (session_supports_workflows delegates to capability_exposure; active workflow get/stop preservation)
  - src/agent_mcp.rs (omit disabled experimental flags on initialize; verify omitted status keys)
  - docs/antigravity-remote-freeze.md (new)
  - docs/INDEX.md (add antigravity-remote-freeze.md)
depends_on: [] (requires DR-1 design review approval before dispatch)
context:
  - Read docs/design/native-first-capability-exposure-plan.md (§2, §3.1 D1-D8, §4)
  - Read docs/configuration.md and src/config/schema.rs
  - Read components/server-agent-api/src/server/agent_api.rs, command_actions.rs, subagent_actions.rs, swarms.rs, workflows.rs
decided:
  - RunMode::Remote iff meta.execution_binding.is_some(); RunMode::Native iff None.
  - Default Service keys: capabilities.commands="auto", capabilities.subagents="auto", capabilities.swarm="off", capabilities.workflows="off", capabilities.code_post_edit="shadow", capabilities.code_diagnostics="auto", capabilities.code_extras=false (all Reload::Live).
  - Regenerate config/cowboy-service.example.toml with `cowboy config init --scope service --print`.
  - Omit disabled optional sections (commands, subagents, swarm, workflows, orchestrator_accepted) from cowboy_status JSON and capabilities.experimental.
  - Refusal codes: native_background_preferred, native_subagents_preferred, native_search_preferred, capability_disabled (fixed provider-specific native pointers; never echo caller input).
  - Existing active Swarm/Workflow sessions keep read/get/stop/close access even when creation (swarm.add/workflows.start) is disabled.
  - Keep agent_api.rs under its structure baseline (extract exposure/gating helpers into capability_exposure.rs; never raise tools/structure-baseline.json or add module cycle edges).
  - Leave plugin packaging and production deployment for the release phase.
verify:
  - nix develop -c just test-rust-filter capability_exposure
  - nix develop -c just test-rust-filter agent_api
  - nix develop -c just test-rust-filter agent_tools
  - nix develop -c just test-rust-filter agent_mcp
  - nix develop -c just test-rust-filter config
  - nix develop -c just structure-check docs-index-check
  - nix develop -c just check-compact
stop_only_if:
  - A module-layering cycle prevents server-runtime::capability_exposure from reading a prerequisite owned by server-agent-api (extract the prerequisite trait/snapshot into a contract module instead; stop only if that forces breaking crate boundaries).
  - Existing integration tests assert explicit `"enabled": false` keys in cowboy_status for a downstream protocol client that cannot tolerate omitted keys.
executor: codex/sol-6-2-max — spans Service config schema, security override_widens guard, dynamic SDK help filtering, 5 domain action dispatchers, and structure/module-layering ratchets where subtle cross-crate coupling could trip medium.
```

---

```text
id: t2
goal: Verify Codex 0.172 unified_exec hibernation survival and remote multi_agent v2 exec-server execution via an automated probe, and block Cowboy hibernation whenever a Codex session holds live unified_exec processes.
owns:
  - tools/codex_native_capabilities_probe.py (new)
  - third_party/codex-acp/patches/* (only if an upstream adapter delta is needed, managed strictly via tools/third-party.ts)
  - plugins/codex/runtime/execution-mcp.mjs
  - plugins/codex/runtime/execution-mcp.test.mjs
  - components/provider-runtime/packages/codex-acp/launch.mjs
  - src/acp.rs (map Codex live background-exec count to AgentSink::set_background_tasks)
  - src/acp_session_conformance_tests.rs (Codex background_tasks conformance tests)
depends_on: []
context:
  - Read docs/design/native-first-capability-exposure-plan.md (§3.2 D9-D10)
  - Read docs/claude-autonomous-activity.md (proven cowboy_background_tasks contract)
  - Read docs/third-party.md before touching third_party/codex-acp
  - Read plugins/codex/runtime/execution-mcp.mjs, components/provider-runtime/packages/codex-acp/launch.mjs, src/acp.rs:3840-3870, src/supervisor.rs:1143-1163
decided:
  - Probe 1 (hibernation): run pinned codex 0.172 + exec-server, start a long-running unified_exec process, confirm session_id loss on worker stop and verify whether codex app-server emits an active-exec notification.
  - Probe 2 (remote multi-agent): run bound remote session with COWBOY_EXECUTION_DESCRIPTOR targeting a temp exec-server directory holding a sentinel file not present in runtime cwd; verify whether native multi_agent v2 subagent reads the target sentinel via exec-server. Also ensure bindExecutionRequest in components/provider-runtime/packages/codex-acp/launch.mjs binds `environments` on thread/resume and thread/fork (matching line 221 readiness checks) if upstream accepts it.
  - Hibernation guard: emit live non-MCP unified_exec count into AgentSink::set_background_tasks -> existing cowboy_background_tasks update (zero new RuntimeEvent variants), so supervisor::hibernate_session (409), session_reclaim::choose, memory_reclaim, and machine_broker::account_unit::hibernation_refusal automatically refuse hibernation while Codex background exec sessions are running.
  - Prefer adapter-level observation in third_party/codex-acp (covers native + remote); use execution-mcp.mjs non-MCP process/start..process/exited tracking as remote backup if app-server emits no idle count.
  - Do NOT build/sign the Codex Plugin or update provider.json payload digests; leave plugin packaging/signing for the release phase.
verify:
  - python3 tools/codex_native_capabilities_probe.py (using pinned codex from installed plugin or nix shell; record exact JSON receipt in commit message/evidence)
  - node --test plugins/codex/runtime/execution-mcp.test.mjs
  - nix develop -c just test-rust-filter acp_session_conformance
  - nix develop -c just test-rust-filter session_reclaim
  - nix develop -c just check-compact
stop_only_if:
  - Probe 2 proves Codex 0.172 native multi_agent v2 subagents do NOT inherit `environments` over exec-server in remote mode and cannot be configured to do so cleanly (return exact trace as needs_context so owner decides whether to enable Cowboy subagents.* for codex x remote temporarily or direct Codex to sessions.delegate).
  - Pinned codex 0.172 binary is unavailable in the test environment to run the live probe.
executor: codex/sol-6-2-max — crosses third_party/codex-acp delta workflow, Node exec-server WebSocket proxy, and Rust ACP event loop concurrency.
```

---

```text
id: t3
goal: Align Antigravity proxy with native-first defaults: remove the 350 ms synchronous post-edit inline wait, handle omitted cowboy_status capability keys silently, and stop periodic workflow capability polling when disabled.
owns:
  - components/provider-runtime/packages/antigravity-acp/launch.mjs
  - components/provider-runtime/packages/antigravity-acp/extensions.mjs
  - components/provider-runtime/packages/antigravity-acp/facade.mjs
  - components/provider-runtime/packages/antigravity-acp/post-edit.test.mjs
  - components/provider-runtime/packages/antigravity-acp/stage3-swarm.test.mjs
  - components/provider-runtime/packages/antigravity-acp/stage4-run-workflow.test.mjs
  - components/provider-runtime/packages/antigravity-acp/m3-complete-subagents.test.mjs
  - components/provider-runtime/packages/antigravity-acp/extensions.test.mjs
depends_on: []
context:
  - Read docs/design/native-first-capability-exposure-plan.md (§2, §3.1 D5, §3.3 D12)
  - Read components/provider-runtime/packages/antigravity-acp/{launch.mjs,extensions.mjs,facade.mjs}
decided:
  - Set default `postEditInlineWaitMs` in launch.mjs:776 from `350` to `0` (preserving explicit test override parameter so post-edit.test.mjs can test both 0 and >0).
  - In extensions.mjs::syncCapabilities, treat omitted `commands`/`subagents`/`swarm`/`workflows`/`orchestrator_accepted` keys in cowboy_status cleanly as `false`.
  - In extensions.mjs::needsWorkflowCapabilityRefresh, once live cowboy_status has confirmed `workflows` is disabled (absent or enabled:false), stop re-polling every 5 minutes (only refresh when force:true or not yet synced).
  - Verify facade.mjs never exposes Swarm/SwarmBoard or RunWorkflow/StopWorkflow when disabled, and respects `post_edit` shadow replies (`deliver: false`) without injecting tool notes.
  - Leave Antigravity Plugin packaging/signing and deployment for the release phase.
verify:
  - node --test components/provider-runtime/packages/antigravity-acp/*.test.mjs
  - nix develop -c just check-compact
stop_only_if:
  - A test in antigravity-acp relies on an undocumented runtime-Machine protocol assumption that conflicts with stopping periodic workflow polling.
executor: codex/sol-6-2-medium — cleanly scoped JS/MJS changes and unit tests inside one package with complete spec.
```

---

```text
id: t4
goal: Implement code.* shadow mode across Codex/Claude/Antigravity, add the post-edit effectiveness tracker, gate redundant/unused code operations on CapabilityExposure, and fix mcp.call inner_op telemetry bucketing.
owns:
  - components/server-agent-api/src/server/agent_api/code_reads.rs
  - components/server-agent-api/src/server/agent_api/code_reads/codex_push.rs
  - components/server-agent-api/src/server/agent_api/code_reads/post_edit_inspect.rs
  - components/server-agent-api/src/server/agent_api/code_reads/effectiveness.rs (new)
  - components/store/src/store/experiments/telemetry_types.rs
  - components/store/src/store/experiments/tests.rs
depends_on: [t1]
context:
  - First step: `git merge --no-edit <t1-SHA>` to obtain CapabilityExposure and CodePostEditMode.
  - Read docs/design/native-first-capability-exposure-plan.md (§2, §3.3 D11-D14, §5)
  - Read components/server-agent-api/src/server/agent_api/code_reads.rs, code_reads/codex_push.rs, code_reads/post_edit.rs, code_reads/post_edit_inspect.rs
  - Read components/store/src/store/experiments/telemetry_types.rs:190-260
decided:
  - Enforce exposure.code in code_reads.rs: code.search/outline/symbols refuse with `native_search_preferred` when !code.extras; code.checks/check refuse with `capability_disabled` when !code.extras; code.diagnostics/hover/summary refuse with `capability_disabled` when !code.diagnostics_pull.
  - Post-edit modes:
    - Off: short-circuit before Zed/target work, return `{"deliver":false,"files":[],"truncated":false}`.
    - Shadow (default): compute diagnostics & update baselines, record effectiveness telemetry in effectiveness.rs, skip Codex send_delivery::begin, return `deliver: false` (+ `"shadow": true`) on code.post_edit and post_edit_inspect.
    - Inject: preserve existing delivery behavior + record effectiveness telemetry with `mode="inject"`.
  - PostEditTracker in effectiveness.rs: bounded in-memory map (max 64 sessions x 32 fingerprints `{path_hash, severity, code, source}` — zero raw paths or message strings in telemetry); emit `cowboy.code.post_edit_observation` and `cowboy.code.post_edit_followup` (resolved vs persisted counts, edits_until_resolved, elapsed_ms).
  - Add code.diagnostics, code.hover, code.summary, code.post_edit, code.search, code.outline, code.symbols, code.checks, code.check, sessions.delegate, commands.start, commands.read, subagents.start to normalize_inner_op, and "code" to normalize_help_topic.
  - Keep post_edit_inspect.rs and code_reads.rs under structure baselines.
verify:
  - nix develop -c just test-rust-filter code_reads
  - nix develop -c just test-rust-filter codex_push
  - nix develop -c just test-rust-filter post_edit
  - nix develop -c just test-rust-filter telemetry_types
  - nix develop -c just structure-check
  - nix develop -c just check-compact
stop_only_if:
  - Claude plugin context-mod.js or an older proxy rejects the additive `"shadow": true` field beside `"deliver": false` (verified in context-mod.js:1551 it checks only `value?.deliver !== true`; omit `"shadow"` from wire reply if any strict schema check exists).
executor: codex/sol-6-2-medium — localized module changes with clear telemetry schema and deterministic unit tests.
```

---

```text
id: t5
goal: Replace ~1 KB resident review instructions with a one-line pointer (empty when calls disabled), compress calls.capabilities().review_selection, converge model-facing help to two verbs (calls.start + sessions.delegate), and remove commands.read from EXECUTOR_CONTRACT_V1.
owns:
  - plugins/review/contract.json
  - plugins/codex/runtime/launch.mjs
  - plugins/codex/runtime/launch.test.mjs
  - plugins/claude-code/runtime/agent-calls.mjs
  - plugins/claude-code/runtime/agent-calls.test.mjs
  - components/server-runtime/src/server/managed_calls/selection.rs
  - components/server-runtime/src/server/managed_calls/coordinator.rs (add structured round_budgets / fable_requires_user_request to capabilities JSON)
  - components/server-agent-api/src/server/agent_api/actions.rs (allow focus/design/task/base/fresh on calls.start for review/design_review)
  - components/server-agent-api/src/server/agent_api/control/delegate.rs (provider-agnostic EXECUTOR_CONTRACT_V1)
  - components/server-runtime/src/agent_api.rs (two-verb help("actions")/help("calls") copy + full on-demand help("review"))
depends_on: [t1]
context:
  - First step: `git merge --no-edit <t1-SHA>` so edits to components/server-runtime/src/agent_api.rs build cleanly on t1's filtered help.
  - Read docs/design/native-first-capability-exposure-plan.md (§3.4 D18-D19)
  - Read plugins/review/contract.json, plugins/codex/runtime/launch.mjs:36-68, plugins/claude-code/runtime/agent-calls.mjs, selection.rs:1-40, actions.rs:305-360, control/delegate.rs:1-20
decided:
  - Resident guidance text (~130 B): `"For cross-provider asks/reviews or delegating code edits to another session, use Cowboy MCP (help:'calls' or calls.capabilities); never run hidden codex exec/codex review/claude -p."`
  - When calls.enabled == false for a session, emit empty guidance string (`""`).
  - Compress selection::GUIDANCE to <=500 B summarizing routing + explicit Fable rule; add structured `round_budgets: {routine_task:1, routine_turn:2, high_task:3, high_turn:6}` and `fable_requires_user_request: true` to calls.capabilities().
  - Permit `focus`, `design`, `task`, `base`, `fresh` on `calls.start` when `purpose` is `"review" | "design_review"` (when both `focus` and `instruction` are absent, keep existing default/validation; if both present, refuse with invalid_argument). Keep `review.start` working identically as an alias, omitted from primary help("actions").
  - Primary model-facing help("actions") and help("calls") show ONLY `calls.start` (ask) and `control.apply sessions.delegate` (delegate). Keep `sessions.create`, `queue.submit`, and CLI untouched for compatibility.
  - Update EXECUTOR_CONTRACT_V1 line 9 to: `"Finish within your turn: wait for any background command you started in this turn instead of ending the turn. Do not start reviews (review.start / calls.start): the task is complete as specified."`
  - Update existing unit tests asserting old resident guidance text (`launch.test.mjs`, `agent-calls.test.mjs`, `actions.rs` tests) to assert the new compact pointer and two-verb contract.
  - Do NOT bump plugin versions or sign plugin archives; leave plugin releases for the release phase.
verify:
  - node --test plugins/codex/runtime/launch.test.mjs plugins/claude-code/runtime/agent-calls.test.mjs
  - nix develop -c just test-rust-filter agent_api
  - nix develop -c just test-rust-filter managed_calls::selection
  - nix develop -c just test-rust-filter control::delegate
  - nix develop -c just structure-check
  - nix develop -c just check-compact
stop_only_if:
  - Changing `calls.start` to accept review fields breaks a persisted replay digest invariant in `managed_calls/actions.rs` or `managed_calls/review.rs` (canonical Request serialization must stay identical for equivalent review.start vs calls.start inputs).
executor: codex/sol-6-2-medium — straightforward prompt/schema convergence and test updates with complete specification.
```

---

```text
id: t6
goal: Eliminate token-wasting managed call failures via structured-output fence-stripping + single cached repair turn, tighten review_incomplete contract while preserving/surfacing partial findings, and add record-only all-purpose call telemetry.
owns:
  - components/wire/src/managed_calls/lifecycle.rs (Record.repair_attempts)
  - components/wire/src/managed_calls/review.rs (tightened input_contract + schema validation helper)
  - components/store/src/managed_calls/notice.rs (partial_findings count helper + call_notice formatting)
  - components/server-runtime/src/server/managed_calls/runner.rs
  - components/server-runtime/src/server/managed_calls/runner/repair.rs (new — keeps runner.rs under structure baseline)
  - components/server-runtime/src/server/managed_calls/runner/outcome.rs (cowboy.call.finished for all purposes)
  - components/server-agent-api/src/server/agent_api/result_window.rs (ensure structured findings preserved on review_incomplete Failed results)
depends_on: []
context:
  - Read docs/design/native-first-capability-exposure-plan.md (§3.4 D15-D16, D20, §4)
  - Read components/wire/src/managed_calls/{lifecycle.rs,review.rs}, components/store/src/managed_calls/notice.rs
  - Read components/server-runtime/src/server/managed_calls/runner.rs:1198-1360 and runner/outcome.rs
decided:
  - Do NOT edit components/server-agent-api/src/server/agent_api.rs in Wave 1 (owned by t1); expose `pub fn partial_findings(record: &Record) -> Option<u64>` in `managed_calls/notice.rs` and include `partial_findings` inside `result_window` / `call_notice` (and let Wave 2 or a 2-line post-t1 integration add `partial_findings` to `CallSummary` if projected in `agent_api.rs`).
  - JSON extraction in runner/repair.rs: strip leading/trailing whitespace and optional ```json ... ``` / ``` ... ``` fence before parsing, then validate against output_schema() returning a fixed field-only error string (no raw text echoed).
  - Add `#[serde(default, skip_serializing_if = "is_zero")] pub repair_attempts: u8` to Record. On first schema failure (`wants_schema && code == "completed" && record.repair_attempts == 0 && !stopping && !cancel_requested`), keep child alive, CAS `repair_attempts = 1` + advance `child_cursor`, send ONE cached repair prompt forbidding tool calls/file re-reads. On second failure, transition to State::Failed (`structured_output_invalid`) and preserve raw text.
  - On `review_incomplete`: keep State::Failed + error `review_incomplete` + `review::complete() == false`, retain full `structured` (findings + summary) in `record.result`, and include `(N partial findings preserved; inspect with calls.result before deciding whether to continue child_session_id)` in `call_notice` when N > 0.
  - Emit `cowboy.call.finished` in outcome.rs for EVERY terminal call across all purposes (`review`, `design_review`, `analysis`, `image_generate`, `image_edit`, context asks) with token breakdown, duration_ms, queue_wait_ms, repair_attempts, repaired, partial_findings. Keep `cowboy.review.finished` unchanged.
verify:
  - nix develop -c just test-rust-filter managed_calls::runner
  - nix develop -c just test-rust-filter managed_calls::review
  - nix develop -c just test-rust-filter managed_calls::notice
  - nix develop -c just test-rust-filter result_window
  - nix develop -c just structure-check
  - nix develop -c just check-compact
stop_only_if:
  - Persisting `repair_attempts = 1` triggers a strict checksum/identity check in `store/managed_calls.rs::matches_request` that rejects mutable fields on `Record` (verify `matches_request` checks only immutable request fields; verified at lines 61-74).
executor: codex/sol-6-2-max — touches managed-call state machine transitions, child turn cursor recovery across restarts, and Record serde backward/rollback compatibility.
```

---

```text
id: t7
goal: Add fast submit-time managed-call input preflight (PreflightManagedRound) to reject missing base SHAs, nonexistent/non-regular context files, and escaping symlinks before creating a Queued call or charging turn budget.
owns:
  - components/wire/src/machine_protocol/execution.rs (Action::PreflightManagedRound, Response::ManagedRoundPreflight)
  - components/wire/src/machine_protocol.rs (protocol version bump + contract tests)
  - components/wire/src/machine_command_protocol.rs
  - components/store/src/managed_calls/snapshot.rs (read-only preflight() validator)
  - components/store/src/managed_calls/notice.rs (add base_not_found to input_hint)
  - components/machine/src/machine_cli/execution.rs (handle PreflightManagedRound)
  - components/server-runtime/src/server/managed_calls/coordinator.rs (invoke preflight with <=3s timeout before admission when target Machine supports protocol)
  - src/protocol_contract.rs (protocol contract fixtures)
depends_on: [t5, t6] (requires DR-1 design review approval before dispatch)
context:
  - First step: `git merge --no-edit <t5-SHA> <t6-SHA>` so coordinator.rs and notice.rs are cleanly serialized.
  - Read docs/design/native-first-capability-exposure-plan.md (§3.4 D17, §4)
  - Read components/store/src/managed_calls/snapshot.rs, components/wire/src/machine_protocol/execution.rs, components/machine/src/machine_cli/execution.rs:545-580
decided:
  - Preflight checks (read-only, zero repo cloning, zero worktree writes):
    1. `root` exists, is a directory inside an allowed workspace, and equals `git rev-parse --show-toplevel` (`source_unavailable` / `not_a_repository` / `subdirectory_unsupported`).
    2. `HEAD` resolves (`unborn_head`).
    3. If `base` is present: `git cat-file -e <base>^{commit}` succeeds (`base_not_found`).
    4. Every entry in `files[]` resolves inside `root` without escaping symlinks and is a regular file (`context_unreadable` / `context_unsupported` / `symlink_unsupported`).
    5. Dirty/untracked entries in `root` contain no escaping symlinks (`symlink_unsupported`).
  - Timeout: 3 seconds in coordinator::start. If the target Machine is below the new protocol version, or preflight times out/disconnects transiently, fall back to existing async PrepareManagedRound rather than falsely blocking valid calls.
  - Refusal response on definite preflight failure: code `invalid_input`, `detail: <code_str>`, `message: input_hint(detail)` — no Queued record written, no turn budget consumed.
  - Leave Machine/Controller deployment for the release phase.
verify:
  - nix develop -c just protocol-contract-check
  - nix develop -c just test-rust-filter managed_calls::snapshot
  - nix develop -c just test-rust-filter managed_calls::coordinator
  - nix develop -c just test-rust-filter execution
  - nix develop -c just check-compact
stop_only_if:
  - Bumping MACHINE_PROTOCOL_VERSION affects an unrelated golden test outside owned paths that requires architectural discussion (ordinary protocol-contract fixture updates are in scope).
executor: codex/sol-6-2-max — Machine protocol bump, protocol-contract-check, and security-critical symlink/root containment validation across Machine and Controller.
```

---

```text
id: t8
goal: Implement delegation delivery semantics: auto-fallback `delivery: "steer"` on queue.submit, bounded drain-time notice coalescing preserving Phase 2A durable ledger CAS + atomic SQL echo projection, 2 s multi-watch debounce, and stale-notice withdrawal.
owns:
  - src/core/hub_queue.rs
  - src/core/hub_queue/coalesce.rs (new — keeps hub_queue.rs under structure baseline)
  - src/core/hub_queue/submit.rs
  - src/core/hub_peer_notice.rs
  - src/core/hub_managed_calls/withdrawals.rs
  - components/store/src/store/managed_calls/notice_delivery.rs
  - components/store/src/store/managed_calls/notice_delivery/projection.rs
  - components/server-runtime/src/server/managed_calls/notice_delivery.rs
  - components/server-runtime/src/server/send_delivery.rs
  - components/server-runtime/src/server/peer_notices.rs
  - components/server-agent-api/src/server/agent_api/control/apply.rs
  - components/server-runtime/src/agent_api/control.rs (document delivery:'steer' in queue.submit schema)
  - components/server-agent-api/src/server/agent_api/command_actions.rs (withdraw bg-command-notice on terminal commands.read)
  - components/server-agent-api/src/server/agent_api/subagent_actions.rs (withdraw subagent-notice on terminal subagents.read)
  - src/config/schema.rs (add notifications.notice_coalesce_window)
  - config/cowboy-service.example.toml (regenerated)
depends_on: [t1] (requires DR-2 design review approval before dispatch)
context:
  - First step: `git merge --no-edit <t1-SHA>` so schema.rs, command_actions.rs, and subagent_actions.rs are cleanly serialized.
  - Read docs/design/native-first-capability-exposure-plan.md (§3.5, D21-D22, §4, §5)
  - Read src/core/hub_queue.rs:320-450, components/store/src/agent_model.rs:85-185, components/server-runtime/src/server/managed_calls/notice_delivery.rs, components/server-runtime/src/server/send_delivery.rs, components/server-runtime/src/server/peer_notices.rs
decided:
  - Logical `delivery: "steer"` on `queue.submit`:
    - Check target live capabilities (`next_checkpoint` -> `current_turn` -> Antigravity `wrap_up` front-of-queue).
    - If target is busy and supports native steer, inject via next_checkpoint (Claude) or current_turn (Codex). If injection succeeds into an active turn, do NOT create a duplicate peer watch (return `watch: "existing_turn"`).
    - If target is idle (`promptRequired`/`noRunningTurn`) or lacks native steer (Antigravity without wrap-up), atomically fall back inside the same operation id to `next_turn` (`front: true`) and arm a `notify: true` peer watch if requested.
  - Notice coalescing in hub_queue/coalesce.rs:
    - Coalesce ONLY contiguous automatic Cowboy notices (`call-notice:`, `bg-command-notice:`, `subagent-notice:`, `session-notice:`) with no rich content, not explicit, not scheduled, not editing, not withdrawing. Cap at MAX_COALESCED_NOTICES=8 and MAX_COALESCED_BYTES=16 KiB.
    - Carry `coalesced_cmids: Vec<String>` through multi-claim `before_notice_dispatch`, non-delivery release (requeue constituent rows intact on failure), and atomic SQL echo projection in `projection.rs` (both SQLite and PostgreSQL) so one echoed batched turn settles every tracked notice in the batch.
    - Add live Service setting `notifications.notice_coalesce_window` (Duration 0s..=15s, default 2s); apply debounce ONLY when an idle session has >1 open async waits (0 ms when <=1). Emit `cowboy.notice.coalesced`.
  - Stale-notice withdrawal:
    - Terminal `commands.read` withdraws queued `bg-command-notice:<command_id>`.
    - Terminal `subagents.read` withdraws queued `subagent-notice:<id>:<turn_seq>`.
    - Terminal `session-notice:<watch_key>` removes queued reminders `session-notice:<watch_key>:r1|r2|r3` for the same watch.
  - Verify both SQLite AND PostgreSQL notice projection conformance tests pass.
verify:
  - nix develop -c just test-rust-filter hub_queue
  - nix develop -c just test-rust-filter notice_delivery
  - nix develop -c just test-rust-filter send_delivery
  - nix develop -c just test-rust-filter peer_notices
  - nix develop -c just test-postgres
  - nix develop -c just structure-check
  - nix develop -c just check-compact
stop_only_if:
  - Atomic multi-cmid echo projection in SQLite/Postgres requires a schema migration rather than extending event metadata JSON (stop and confirm migration layout before adding a new numbered migration pair).
executor: codex/sol-6-2-max — highest-risk concurrency and durable-ledger task (multi-claim CAS, non-delivery requeue, SQLite + Postgres echo projection parity).
```

---

## 8. Release and Rollout Sequence (Post-Implementation, Not Done by Task Executors)

After all approved tasks merge onto `main` and `nix develop -c just check-compact` passes on the merged commit:

1. **Machine release** (`.#cowboy-machine-release` — required because `t2` updates worker ACP `cowboy_background_tasks` and `t7` bumps `MACHINE_PROTOCOL_VERSION` for `PreflightManagedRound`): activate on Hawk and OVH per `AGENTS.md` maintenance boundaries.
2. **Controller release** (`.#cowboy-controller-release`): preflight existing `/var/lib/cowboy/config/cowboy-service.toml` with `<candidate>/bin/cowboy config check --scope service`, activate via the machine-owned Cowboy component activator, and verify `/healthz`, `/version`, and Machine presence.
3. **Signed Provider Plugins** (follow `.agents/skills/release-cowboy-plugin/`):
   - `review` plugin (1-line resident guidance).
   - `codex` plugin (updated fallback guidance + `unified_exec` tracking + `launch.mjs` bridge).
   - `claude-code` plugin (updated fallback guidance).
   - `antigravity` plugin (`postEditInlineWaitMs: 0`, omitted-capability sync, stop disabled workflow polling).
4. **Shadow-mode evaluation window (2–7 days)**: Query VictoriaLogs/Clio for `cowboy.code.post_edit_observation`, `cowboy.code.post_edit_followup`, `cowboy.call.finished`, `cowboy.notice.coalesced`, and `cowboy.mcp.call` (`inner_op`). Decide via `cowboy-experiments` A/B (`shadow` vs `inject`) whether post-edit injection merits default-on for any provider.
