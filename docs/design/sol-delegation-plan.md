# Sol delegation: implementation plan

Status: plan, revision 1 (2026-12-05). Design:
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
  pub fn copy_for_continuation(hub: &Hub, from: &str, to: &str);            // D3 forks/duplicates/continuations
  pub fn status(state: &AppState, meta: &SessionMeta) -> Option<serde_json::Value>; // D4 cowboy_status, cache-only
  pub mod delivery;   // D4 state machine (t2)
  pub mod gate;       // D6 pause + D7 quota + D8 slots (t3)
  ```
- P2. Settings keys (in `components/store/src/model/settings_keys.rs`, added to
  the session-state prefix lists, `is_persisted_setting_key` and
  `session_setting_id`): `session_sol_delegation:`,
  `session_sol_delegation_delivery:`, `session_sol_delegation_refusals:`.
- P3. Service keys (`src/config/schema.rs`, `Scope::Service`, live):
  `delegation.codex_min_remaining_percent` (integer 0–100, default 1),
  `delegation.sol_max_active_per_parent` (integer 1–16, default 3).
  Agents cannot write them (add to the agent-denied keys in
  `components/server-agent-api/src/server/agent_api/control.rs`).
- P4. Preferences scope `delegation` in
  `components/store/src/store/preferences.rs`:
  `{prefer_sol_for_new_sessions: bool}` default false; owner-only (the Agent
  API `preferences.update` refuses this scope with `owner_only_preference`).
- P5. HTTP: `GET|PUT /api/sessions/{id}/sol-delegation`
  (`{enabled, revision}` / response `{enabled, eligible, effective, revision,
  gate:{available, reason, remaining_percent?, paused_until_ms?, active, max}}`).
  Agent API: read `sessions.sol_delegation`, write
  `sessions.sol_delegation_set` (agent may only set `false`;
  `true` → `tools_widening_denied`).
- P6. The guidance block (D4) text is fixed here; executors copy it verbatim
  into `components/server-runtime/src/server/sol_delegation/guidance.rs`:

  ```text
  [Cowboy] Sol delegation is on for this session. Hand suitable tasks to Codex Sol executors with control.apply sessions.delegate (see control.describe('sessions.delegate')) without asking the owner first, unless the owner asked to review a plan.
  Delegate: implementation, bug fixes with a reproduction, tests, refactors, migrations, build or gate fixes, bulk edits, documentation with a complete spec, and code research that returns findings, when the task is worth a hand-off (about 15 minutes of work or many files).
  Keep: visual UI/UX design, anything needing the owner, work that depends on this conversation and cannot be briefed, integration and acceptance, and security-testing work.
  Plan so Sol finishes in one go: decide every foreseeable choice, give owned paths, exact verification commands and pointers, and arrange logins or approvals with the owner before dispatch.
  Preset: codex/sol-6-2-medium by default; codex/sol-6-2-max for large multi-file or subtle concurrency, data or protocol work (say why).
  If delegation is refused (quota, paused, busy), do the work yourself. Set owner_requested:true only when the owner explicitly asked for this delegation.
  ```

  Off notice: `[Cowboy] Sol delegation is off for this session; do the work yourself unless the owner asks to delegate.`

## Tasks

```text
id: t1
goal: D1, D2, D3 and P1–P5: storage, eligibility, owner default, creation snapshot, continuation/fork copy, HTTP + Agent API read/narrow-only write, preference scope, Service keys.
owns: components/server-runtime/src/server/sol_delegation.rs and sol_delegation/{mod parts except delivery.rs, gate.rs}; components/store/src/model/settings_keys.rs; components/store/src/store/preferences.rs; src/config/schema.rs; components/server-runtime/src/server/execution/sessions.rs (CreateRequest field); NewSessionRequest (components/server-runtime/src/server.rs); components/server-runtime/src/server/session_context/inheritance.rs and fork.rs (copy only); new route registration; components/server-agent-api/src/server/agent_api/control.rs (new ops, denied keys, preference refusal); docs/configuration.md; docs/agent-api.md.
depends_on: []
context: design D1–D3; capability_exposure.rs (pattern for policy + CAS writes); session_context_rollover per-session endpoint (pattern for GET|PUT); selection::family; folder_defaults::preset_values; RequestCaller.
decided: P1–P5; delivery.rs and gate.rs are created as empty modules with the API stubs returning "nothing to deliver"/"admit" so t2/t3 fill them.
verify: nix develop -c just check-compact (exit 0); new tests: eligibility table (opus[1m], claude-opus-5-5, claude-fable-5-2[1m], gemini-4-neon, orchestrator neon, gpt-6.2-astra, sonnet, hydrogen, sol), default-preset resolution, owner vs agent creation, explicit Some(false), fork/duplicate copy, CAS conflict, agent widening refused, preference scope refused for agents.
stop_only_if: the resolved-model chain cannot determine the model for a default-preset session before the first prompt.
executor: codex/sol-6-2-max — many cross-cutting files and persistence rules.
```

```text
id: t2
goal: D4 delivery: state key, claim after record_dispatch_provenance, append text, confirm on echo, restart-safe stripping in without_preamble, skip commands/compaction/steer, reset on Clear and context renewal, cowboy_status field.
owns: components/server-runtime/src/server/sol_delegation/delivery.rs; components/server-runtime/src/server/background_jobs/dispatch.rs (one call site after provenance); src/session_context.rs (without_preamble strip of the claimed text); clear/renewal hook call sites (src/core/clear_conversation.rs, components/server-runtime/src/server/session_context/rollover.rs: call delivery::reset only); components/server-agent-api/src/server/agent_api/manifest.rs (status field).
depends_on: [t1]
context: design D4; session_context.rs Carrier and without_preamble; dispatch.rs prepare_dispatch_preflight and record_dispatch_provenance; context-rollover.md "Delivery is not bound to a prompt identity".
decided: P6 text verbatim; appended after the prompt text, separated by a blank line; echo confirmation uses the same signal context renewal uses to retire its preamble.
verify: nix develop -c just check-compact; tests: off-from-start adds zero bytes; on → block once; toggle on→off→on deltas; requeue after claim strips exactly once and re-attaches; Controller restart between claim and echo (persisted claim) does not duplicate; Clear and renewal re-deliver; model switch to sonnet emits off notice; slash command and compaction skipped.
stop_only_if: the echo signal cannot identify the carrying prompt.
executor: codex/sol-6-2-max — subtle dispatch/requeue ordering.
```

```text
id: t3
goal: D6, D7, D8: cyber_flag detection in completion notices (async, inline, recovery) before truncation; durable refusal record and 24 h pause; quota gate with one bounded refresh; owner_requested flag; per-parent slot reservation; refusal codes.
owns: components/server-runtime/src/server/sol_delegation/gate.rs; components/server-runtime/src/server/peer_notices.rs, peer_notices/inline.rs, peer_notices/recovery.rs (detection + notice fields); components/server-agent-api/src/server/agent_api/control/delegate.rs (owner_requested field, gate call); components/server-agent-api/src/server/agent_api/control/apply.rs (gate ordering after admit_agent_operation).
depends_on: [t1]
context: design D6–D8; managed_calls/runner/outcome.rs::provider_refusal; provider_accounts::usage::{read_one, refresh_one}; usage/reset/schedule.rs bounded refresh; peer_notices::Slot; web/src/usageLimits.ts (window classification reference).
decided: refusal codes codex_quota_unavailable, sol_delegation_paused, sol_executors_busy (HTTP 409 with {code, reason}); notice fields outcome "refused", detail "cyber_flag"; refresh timeout 5 s; gate only for target provider "codex" while the parent's setting is effective; owner_requested skips quota and pause, not slots.
verify: nix develop -c just check-compact; tests: windows by windowDurationMins with limitName buckets ignored; remaining 1% boundary; stale → one refresh; unknown → refuse; raw guards; owner_requested bypass; codex-deepseek not gated; replayed operation returns persisted receipt; two cyber flags in 24 h pause, survives restart, expires; 4 parallel delegates with max 3 → one busy; slot released on create failure and on watch settlement.
stop_only_if: the target account cannot be resolved before session creation.
executor: codex/sol-6-2-max — concurrency and durability.
```

```text
id: t4
goal: D11.3 server side: the parent's watch list carries each executor's pending owner inputs (native permission requests with request_id, tool title, two-line summary and options; managed-call approvals; questions) and is pushed live when they change; push notifications for an executor's input target the parent (`/?session=<parent>#input=<child>:<request>`), with the existing re-check before sending.
owns: components/server-runtime/src/server/peer_notices/registry.rs (watch read model + live push), components/server-runtime/src/server/peer_notices/advisories.rs (notification target), components/server-runtime/src/server/notifications.rs (payload field for the parent target), web/public/sw.js (notificationUrl accepts the new fragment), src/core/session_attention.rs (read helpers only, if needed), docs/durable-session-notices.md.
depends_on: []
context: design D11; src/acp_client_requests.rs (request shape), components/store/src/agent_model.rs Event::PermissionRequest/Resolved, src/core/session_attention.rs PendingActions, Hub::broadcast_call_approval, web/src/transcript/DelegationWaitLine.tsx and web/src/api/peerWatchesApi.ts (current consumers; keep the existing fields).
decided: additive JSON field `inputs: [{kind:"permission"|"call_approval"|"question", child, request_id, title, summary, options:[{id,label,kind}]}]` on each watch; live updates reuse the existing broadcast the Web already subscribes to for watches (if none, add one `watches_changed` session event without payload and let the Web refetch); summary is at most 2 lines / 240 chars, derived from the tool call title and first input field, never file contents.
verify: nix develop -c just check-compact; tests: inputs appear on request, disappear on answer, cancel, turn end and child exit; only the owner's visible children; notification URL for a delegated child targets the parent; non-delegated sessions unchanged.
stop_only_if: watches are not pushed to the Web live and adding an event would require a protocol version bump.
executor: codex/sol-6-2-medium — additive read model with clear spec.
```

```text
id: t5
goal: Web UI exactly per the approved drafts: Session Settings → Delegation toggle with gate state; Settings → Delegation owner default; create-form toggle (tri-state wire field); delegated-task rows with input actions in the parent transcript; "N sub-tasks need your input" strip above the composer; parent badge counts; notification fragment focuses the row.
owns: web/src/transcript/DelegationWaitLine.tsx (and new transcript/DelegatedInputRows.tsx), web/src/composer/ComposerWorkspaceStack.tsx and ComposerDesktopWorkbench.tsx (mount the strip), new web/src/delegation/*, web/src/sessionAttentionModel.ts, web/src/composerSheet/* (new section), preferences UI file for Delegation, web/src/sessions/CreateSessionDialog.tsx + createSessionSubmit.ts + useCreateSessionStore.ts, web/src/api/peerWatchesApi.ts, web/src/protocol.ts (additive types).
depends_on: [t1, t3, t4, approved UI drafts]
context: approved Storybook drafts (path given at dispatch); web/AGENTS.md; existing patterns PermissionOverlay.tsx, CallApprovalOverlay.tsx, PendingPanel.tsx, ContextRolloverSettings.tsx.
decided: answers reuse usePermissionResponse with the child id, the call approval POST on the child, and the child's question sheet; no new server routes.
verify: nix develop -c just check-compact; Bun tests for the strip/rows model and the create-form tri-state; browser conformance test for answering a child's permission from the parent.
executor: codex/sol-6-2-medium — implementing an approved design.
```

## Planner steps

- Before wave 3: UI drafts in Storybook (Drafts) for the six surfaces in
  t5, shown to the owner through Storybook Canvas; approved drafts are
  committed and their path goes into the t5 brief.
- After each wave: review the executors' evidence, merge their branches in
  dependency order, run `nix develop -c just check-compact` once.
- End: full gate, deploy Controller and Web with receipts.

## Dispatch order

Wave 1: t1 and t4 in parallel (disjoint). Wave 2: t2 and t3 in parallel. Wave 3: t5.
Planner work between waves: UI design drafts (before wave 3), integration,
full gate, final deploy (Controller + Web).
