# Sol delegation: implementation plan

Status: plan, revision 2 (2026-12-05), after Neon review
`call-5bca1047ac95810d23144fc3` (7 high, 4 medium, 1 low; all applied). Design:
[`sol-delegation-preference.md`](sol-delegation-preference.md) (the source of
truth for behavior; this plan splits it into tasks).

## Goal and non-goals

Implement design D1–D11. Non-goals are those of the design. Executors do not
deploy; the planner integrates each wave, runs the full gate once and deploys
the Controller and Web at the end (`AGENTS.md` "Deploy").

## Decisions (beyond the design)

- P1. One new Controller module owns the policy:
  `components/server-runtime/src/server/sol_delegation.rs` (+ `sol_delegation/`
  submodules and tests). Everything else calls into it. API (names fixed):

  ```rust
  pub fn eligible(state: &AppState, meta: &SessionMeta) -> bool;            // D2
  pub fn setting(hub: &Hub, id: &str) -> Option<Setting>;                   // D1 raw doc
  pub fn effective(state: &AppState, meta: &SessionMeta) -> bool;           // enabled && eligible && !paused
  pub async fn set(state: &AppState, id: &str, revision: u64, enabled: bool) -> Result<Setting, SetError>; // CAS
  pub async fn snapshot_on_create(state: &AppState, id: &str, explicit: Option<bool>, caller: &RequestCaller); // D3
  pub fn source_value(hub: &Hub, from: &str) -> bool;                      // D3: explicit value fork/duplicate/continuation pass at creation
  pub fn status(state: &AppState, meta: &SessionMeta) -> Option<serde_json::Value>; // D4 cowboy_status: sync, reads the per-owner gate snapshot only
  pub mod delivery;   // D4 state machine (t2)
  pub mod gate;       // D6 pause + D7 quota + D8 slots (t3)
  ```
- P2. Settings keys (in `components/store/src/model/settings_keys.rs`, added to
  the session-state prefix lists, `is_persisted_setting_key` and
  `session_setting_id` and `settings_keys::examples()`): `session_sol_delegation:`,
  `session_sol_delegation_delivery:`, `session_sol_delegation_refusals:`.
- P2a. Crate boundary: `cowboy-server-runtime` depends on the root `cowboy`
  crate, not the reverse. The delivery-state schema and the pure helpers the
  root crate needs (`strip_claimed(content, state)`, `reset_on_boundary`,
  `confirm_on_agent_output`) live in the root crate at
  `src/sol_delegation_delivery.rs`; the server-runtime `delivery.rs` builds on
  it.
- P3. Service keys (`src/config/schema.rs`, `Scope::Service`, live):
  `delegation.codex_min_remaining_percent` (integer 0–100, default 1),
  `delegation.sol_max_active_per_parent` (integer 1–16, default 3).
  Agents cannot write them (agent-denied keys in
  `components/server-agent-api/src/server/agent_api/control.rs`); both appear
  in `config/cowboy-service.example.toml`.
- P4. Preferences scope `delegation` in
  `components/store/src/store/preferences.rs`:
  `{prefer_sol_for_new_sessions: bool}` default false; owner-only: the Agent
  API `preferences.update` (`components/server-agent-api/src/server/agent_api/actions.rs`
  and `components/server-runtime/src/server/preferences.rs`) refuses this
  scope with `owner_only_preference`.
- P5. HTTP: `GET|PUT /api/sessions/{id}/sol-delegation`
  (`{enabled, revision}` / response `{enabled, eligible, effective, revision,
  gate:{available, reason, remaining_percent?, paused_until_ms?, active, max}}`).
  Agent API: read `sessions.sol_delegation`, write
  `sessions.sol_delegation_set`, both registered in the operations catalog
  `components/server-runtime/src/agent_api/control.rs`; an agent may only
  target its own session (`session_id == parent.id`, else `not_owner`) and
  only set `false` (`true` → `tools_widening_denied`). Agent API refusals
  after admission are persisted receipts
  `{status:"rejected", error:<code>, reason}` via `finish_agent_operation`,
  not HTTP statuses.
- P6. The guidance block (D4) text is fixed here; executors copy it verbatim
  into `components/server-runtime/src/server/sol_delegation/guidance.rs`:

  ```text
  Cowboy delegation: Sol delegation is on for this session. Hand suitable tasks to Codex Sol executors with cowboy_execute({action:'control.apply', arguments:{name:'sessions.delegate', input}}) (input shape: cowboy.control.describe('sessions.delegate')) without asking the owner first, unless the owner asked to review a plan.
  Delegate: implementation, bug fixes with a reproduction, tests, refactors, migrations, build or gate fixes, bulk edits, documentation with a complete spec, and code research that returns findings, when the task is worth a hand-off (about 15 minutes of work or many files).
  Keep: visual UI/UX design, anything needing the owner, work that depends on this conversation and cannot be briefed, integration and acceptance, and security-testing work.
  Plan so Sol finishes in one go: decide every foreseeable choice, give owned paths, exact verification commands and pointers, and arrange logins or approvals with the owner before dispatch.
  Preset: codex/sol-6-2-medium by default; codex/sol-6-2-max for large multi-file or subtle concurrency, data or protocol work (say why).
  If delegation is refused (quota, paused, busy), do the work yourself. Set owner_requested:true only when the owner explicitly asked for this delegation.
  ```

  Off notice: `Cowboy delegation: Sol delegation is off for this session; do the work yourself unless the owner asks to delegate.`

  Both are sent wrapped as `<system-reminder>\n…\n</system-reminder>` in a
  separate trailing text block (design D4).

## Tasks

```text
id: t1
goal: D1, D2, D3 and P1–P5: storage, eligibility, owner default, creation snapshot with explicit source values for fork/duplicate/continuation, HTTP + Agent API read/narrow-only self write, preference scope (owner-only), Service keys.
owns: components/server-runtime/src/server/sol_delegation.rs and sol_delegation/ (except delivery.rs and gate.rs bodies); components/store/src/model/settings_keys.rs; components/store/src/store/preferences.rs; components/server-runtime/src/server/preferences.rs; components/server-agent-api/src/server/agent_api/actions.rs (preference refusal only); src/config/schema.rs; config/cowboy-service.example.toml; components/server-runtime/src/server/execution/sessions.rs (CreateRequest field); NewSessionRequest in components/server-runtime/src/server.rs and every struct-literal caller (session_api.rs, session_context.rs, automations/api.rs, external_intake.rs, experiments_api.rs); components/server-runtime/src/server/session_api.rs (snapshot_on_create in api_new_session/apply_creation_settings); components/server-runtime/src/server/session_context/fork.rs and inheritance.rs, src/session_context.rs continuation creation (pass the explicit source value only); components/server-routes/src/lib.rs (routes); components/server-agent-api/src/server/agent_api/control.rs (new ops, denied keys — extract helpers instead of growing dispatch/route, which are over the structure ratchet); components/server-runtime/src/agent_api/control.rs (catalog entries); contracts/agent-api-coverage.json; docs/configuration.md; docs/agent-api.md.
depends_on: []
context: design D1–D3; capability_exposure.rs (policy + CAS pattern); the session_context_rollover per-session GET|PUT endpoint (pattern); selection::family and is_orchestrator_model; folder_defaults::preset_values and the pinned package default_preferences; RequestCaller; tools/structure-baseline.json.
decided: P1–P5; delivery.rs and gate.rs are created with stubs (deliver nothing, admit everything) so t2/t3 fill them; snapshot_on_create runs only for owner (non-agent) root creations; agent sessions.create and sessions.delegate children get no document.
verify: nix develop -c just check-compact (exit 0). Tests: eligibility table (opus[1m], claude-opus-5-5, claude-fable-5-2[1m], gemini-4-neon, orchestrator neon, antigravity claude-opus-5-5, gpt-6.2-astra, sonnet, hydrogen, sol); default-preset resolution before the first prompt; owner vs agent creation; explicit Some(false) with owner default true; fork/continuation/duplicate of an off source stays off; CAS conflict; agent widening and cross-session writes refused; preference scope refused for agents; settings key examples round-trip.
stop_only_if: the resolved-model chain cannot determine the model for a default-preset session before the first prompt.
executor: codex/sol-6-2-max — many cross-cutting files and persistence rules.
```

```text
id: t4
goal: D11.3 server side: the parent's watch list carries each executor's pending owner inputs and updates live; owner-input push notifications for a delegated child target the parent; the parent's Sessions-list row can show a count.
owns: components/server-runtime/src/server/peer_notices.rs (observe_executor and the watch Observation), components/server-runtime/src/server/peer_notices/registry.rs, src/core/session_attention.rs (bounded metadata cache: at most 8 inputs per session, 4 KiB each, so evicted events still have tool call and options), components/server-runtime/src/server/notifications.rs (send_group/payload retarget), web/public/sw.js (validNotificationMessage, notificationUrl, notificationclick for the `input` field), components/store/src/model.rs (SessionAwaiting.inputs count) and web/src/protocol.ts + protocol fixtures (additive types only), docs/durable-session-notices.md.
depends_on: []
context: design D11; src/acp_client_requests.rs; Event::PermissionRequest/Resolved; PendingActions; Hub::broadcast_call_approval and state.managed_calls.approvals; managed_calls.rs approval route (211-262) and web/src/callApproval.ts; ElicitationFields.tsx (question payload); hub.broadcast_peer_watches_updated; DelegationWaitLine.tsx and peerWatchesApi.ts (keep existing fields).
decided: additive field on each watch `inputs: [...]`, each {kind:"permission"|"call_approval"|"question", child, request_id, title, summary (≤2 lines, ≤240 chars, from the tool title and first input field, never file contents), options:[{id,label,kind}] for permission; call_approval adds {request_ids, prompt_revision, reason, items} exactly as the child's call_approval broadcast; question adds the elicitation payload exactly as the child's event}. Observation equality includes the inputs list so any add/remove/replace calls the existing broadcast_peer_watches_updated(parent). Notifications: for any Category::Input intent (perm:, req:approval:, peer-input:) whose child has an open watch from a parent the owner can see, re-check that the child still waits, resolve seq → request_id, and send with sessionId=<parent> and input=<child>:<request_id>; otherwise unchanged. SessionAwaiting gains `inputs: u32` (count of executors' pending owner inputs) beside needs_owner.
verify: nix develop -c just check-compact. Tests: inputs appear on request, update on a second request and on call_approval, disappear on answer, cancel, turn end and child exit; only visible children; notification for a delegated child targets the parent with the fragment, others unchanged; sw.js accepts and routes the fragment; SessionAwaiting.inputs counts.
stop_only_if: watches are not pushed to the Web live through broadcast_peer_watches_updated.
executor: codex/sol-6-2-max — live state and notification routing across several modules.
```

```text
id: t2
goal: D4 delivery: state key, claim after record_dispatch_provenance, trailing reminder block, confirmation on agent output after the carrying prompt, restart-safe stripping (supervisor requeue and finish_deferred_dispatch), skip commands/compaction/steer, reset on Clear and context renewal, cowboy_status field.
owns: src/sol_delegation_delivery.rs (new, root crate: schema + strip/reset/confirm helpers); src/session_context.rs (without_preamble also strips the trailing claimed block); src/core/clear_conversation.rs (reset on Clear, via the root helper); src/core/hub_events.rs (confirm on agent output, mirroring renewal_pending); components/server-runtime/src/server/sol_delegation/delivery.rs; components/server-runtime/src/server/background_jobs/dispatch.rs (claim after provenance; strip in finish_deferred_dispatch); components/server-runtime/src/server/session_context/rollover.rs (reset on renewal only); components/server-agent-api/src/server/agent_api/manifest.rs (status field).
depends_on: [t1]
context: design D4; session_context.rs Carrier, without_preamble, renewal_pending; dispatch.rs prepare_dispatch_preflight, record_dispatch_provenance, finish_deferred_dispatch; docs/context-rollover.md "Delivery is not bound to a prompt identity".
decided: P6 text verbatim, wrapped as a trailing `<system-reminder>` text block; confirmation = first agent output (message, thought or tool call) after the carrying prompt's echo; the per-owner gate snapshot read by status() is provided by t3 (until then status reports available:null, reason:"unknown").
verify: nix develop -c just check-compact. Tests: off from the start adds zero bytes; on → block once; on→off→on deltas; image-only prompt; requeue after claim strips exactly once and re-attaches with the same cmid; Controller restart between claim and confirmation does not duplicate; Clear and renewal re-deliver; fork keeps delivered state, continuation/duplicate deliver on first prompt; model switch to sonnet emits the off notice; slash command, compaction and steer skipped.
stop_only_if: agent output cannot be attributed to the carrying prompt.
executor: codex/sol-6-2-max — subtle dispatch/requeue ordering.
```

```text
id: t3
goal: D6, D7, D8 and D10 counters: cyber_flag detection in completion notices (async, inline, recovery) before truncation; durable refusal record and 24 h pause; quota gate with the exact staleness rule and one bounded refresh; owner_requested; per-parent slots; per-owner gate snapshot for status(); counters.
owns: components/server-runtime/src/server/sol_delegation/gate.rs; components/server-runtime/src/server/managed_calls/runner/outcome.rs (make provider_refusal pub(crate) only); components/server-runtime/src/server/peer_notices.rs (notice outcome/detail fields only — t4's observation code is already merged), peer_notices/inline.rs, peer_notices/recovery.rs; components/server-agent-api/src/server/agent_api/control/delegate.rs (owner_requested field, gate call); components/server-agent-api/src/server/agent_api/control/apply.rs (gate after admit_agent_operation); components/server-runtime/src/agent_api/control.rs (owner_requested in the sessions.delegate description); telemetry counters beside the existing cowboy.call.finished events.
depends_on: [t1, t4]
context: design D6–D8, D10; provider_refusal; provider_accounts::usage::{read_one, refresh_one} and refresh_interval_ms; usage/reset/schedule.rs (bounded refresh); state.peer_watches; peer_notices::Slot; web/src/usageLimits.ts (window classification reference only).
decided: refusals are persisted receipts {status:"rejected", error:"codex_quota_unavailable"|"sol_delegation_paused"|"sol_executors_busy", reason}; notice fields outcome "refused", detail "cyber_flag"; gate only for target provider "codex" while the parent's setting is effective; owner_requested skips quota and pause, not slots; D8 counts open delegated codex watches of the parent in state.peer_watches plus in-flight reservations under one mutex, reservation released when creation fails or its watch registers (recovered watches count after restart automatically); counters: delegations by preset, refusals by code, owner_requested bypasses, executor outcomes, executor tokens per task.
verify: nix develop -c just check-compact. Tests: windows by windowDurationMins with limitName buckets ignored and rateLimits fallback; remaining 1% boundary and 0/100 settings; staleness by age, by error, missing; rate-limited refresh → refuse; no account-level window → refuse; raw guards top level and per bucket; owner_requested bypass; codex-deepseek not gated; replayed operation returns the persisted receipt; two cyber flags in 24 h pause, survive restart, expire; 4 parallel delegates with max 3 → one busy; slot freed on create failure; restart with 3 open watches still blocks a 4th.
stop_only_if: the target account cannot be resolved before session creation.
executor: codex/sol-6-2-max — concurrency and durability.
```

```text
id: t5
goal: Web UI, designed and implemented by the planner (owner decision 2026-12-05): Session Settings → Delegation toggle with gate state; Settings → Delegation owner default (desktop and mobile); create-form toggle (tri-state wire field); delegated-task input rows in the parent transcript; "N sub-tasks need your input" strip above the composer; parent badge count; `#input=<child>:<request>` focus; hide the delegation reminder block in user bubbles.
owns: web/src/transcript/DelegationWaitLine.tsx and new web/src/transcript/DelegatedInputRows.tsx; new web/src/delegation/* (strip, settings sections, useInputFocusFragment); web/src/composer/ComposerWorkspaceStack.tsx and ComposerDesktopWorkbench.tsx (mount the strip); web/src/ComposerSheet.tsx and web/src/composerSheet/*; web/src/SettingsShell.tsx, web/src/settings/DesktopSettingsPrimitives.tsx, web/src/settings/MobileSettingsRoutesView.tsx, web/src/MobileSettingsNavigation.tsx; web/src/SessionAttention.tsx, web/src/SessionRowTitle.tsx, web/src/sessionAttentionModel.ts; web/src/sessions/CreateSessionDialog.tsx, createSessionSubmit.ts, useCreateSessionStore.ts; web/src/api/peerWatchesApi.ts; web/src/promptOrigin.ts; web/src/protocol.ts (additive).
depends_on: [t1, t3, t4]
context: web/AGENTS.md; PermissionOverlay.tsx, CallApprovalOverlay.tsx, PendingPanel.tsx, ContextRolloverSettings.tsx; tools/structure-baseline.json (SettingsShell and SessionInfoSection are at their ceilings: extract, do not grow).
decided: answers reuse usePermissionResponse with the child id, the call approval POST on the child and the child's question sheet; no new server routes; useInputFocusFragment (mounted by the transcript) parses `#input=`, scrolls to and highlights the row, then clears the fragment without touching `#task=`.
verify: nix develop -c just check-compact; Bun tests for the strip/rows model, fragment handling and the create-form tri-state; browser conformance test answering a child's permission from the parent.
executor: planner (Claude) — owner rule: visual UI/UX design stays with Claude; the owner asked the planner to design and ship it directly.
```

## Planner steps

- After each wave: check each executor's evidence, merge branches in
  dependency order, run `nix develop -c just check-compact` once.
- Wave 3 (t5): the planner designs and implements the Web UI directly.
- End: full gate, deploy Controller and Web with receipts.

## Dispatch order

Wave 1: t1 and t4 in parallel (disjoint ownership). Wave 2: t2 and t3 in
parallel (t3 edits only the notice-outcome part of `peer_notices.rs`, after
t4 is merged). Wave 3: t5 by the planner.
