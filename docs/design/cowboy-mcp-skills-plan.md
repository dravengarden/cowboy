# Cowboy MCP Skills: Delegation Plan

Status: plan, revision 3 (2026-12-06), after high-risk design reviews
`call-826dbe6cc81c172789b25001` (Rev 1 → 2) and `call-3b1e614ca70a66905f2bbd17`
(Rev 2 → 3; all 22 findings resolved in
[`cowboy-mcp-skills.md`](cowboy-mcp-skills.md) §0).

Design source of truth: [`cowboy-mcp-skills.md`](cowboy-mcp-skills.md).

## Goal and non-goals

Implement [`cowboy-mcp-skills.md`](cowboy-mcp-skills.md) across three strictly
orthogonal waves (every task has `<= 25` `owns` entries, well under
`control/delegate.rs`'s 32-entry limit):

- **Wave 1 (parallel)**:
  - `t1a` — Backend retirement of Sol delegation toggles & new prompt injection
    with full compatibility/transition shims (D7: deprecated TOML keys,
    read-only legacy delivery recovery/fork compat, legacy-enabled session gate
    transition, retired HTTP/preference/operation replay shims, core
    `sessions.delegate` & `690c2384c` parent-side inputs preserved).
  - `t1b` — Web removal of Sol delegation Settings/Session/Create toggle UI
    while preserving `DelegatedInputs*`, `DelegationWaitLine`, and parent-side
    input conformance tests.
- **Wave 2** (after `t1a` merges):
  - `t2` — Shared static `src/cowboy_skills_catalog.rs` (`SKILL.md <= 6 KiB`,
    immutable `@<digest12>` URIs), `preferences/skills.rs` (group-level cutover,
    fail-closed decode, `<= 4 KiB` merged budget, person-only HTTP/writer/agent
    auth, shared `resolve_skills_owner` with local-mode parity),
    `GET /api/cowboy-integration/skills` (`Cache-Control: no-store`, string
    `dataset`), `cowboy.skills.*` Read API (`agent_api.rs` + `skills_reads.rs`
    + `server-runtime/src/agent_api.rs` + `blitz_sdk.js` + `manifest.rs`), and
    unified cross-provider `review_routing` + general `explicit_only` owner
    intent + `runner.rs` admission/claim parity + neutral `selection::GUIDANCE`.
- **Wave 3 (parallel, after `t1b` & `t2` merge)**:
  - `t3` — Web `Settings → Cowboy Integration` (Desktop + Mobile, dataset-scoped
    CAS `PUT /api/preferences`), remove `ReviewPreferenceRows` +
    `ReviewRoutingTable` from `AgentToolsPanel`, Composer `/cowboy:<skill>`
    picker + `slashCommandIntent.ts` reserved-command intent + transparent
    submit-time expansion (D6).
  - `t4` — `src/agent_mcp.rs` startup-safe SEP-2640 (`io.modelcontextprotocol/skills`,
    served locally from `crate::cowboy_skills_catalog`) + MCP Prompts
    (`prompts/list` returning `{ prompts }`, `prompts/get`) + `resources/read`
    (immutable `skill://<id>@<digest12>/SKILL.md` locally, live
    `cowboy://skills/<id>/config` via validated `Action::AgentRead`).

### Non-goals
- Signed Plugin runtime updates (`plugins/claude-code/runtime/*`,
  `plugins/codex/runtime/*`) are deferred to Milestone 3 (Plugin Maintenance)
  so `tools/check-plugin-components.ts` passes cleanly on Waves 1–3.
- Executors never bump Plugin versions, sign/publish components, advance
  `cowboy-workers` pins, or deploy Controller/Web/Machine.
- Zero changes to `components/wire/src` or frozen `antigravity-acp` remote proxy.
- Zero changes to `Settings → Code & diff` (`web/src/review/reviewSettingsModel.ts`,
  `web/src/mobile/review/ReviewSettings.tsx`).

---

## Implementation decisions & ratchet discipline

- **P1. Structure ratchets (`tools/structure-baseline.json`)**:
  Extract helper functions into dedicated modules rather than growing any
  baselined function:
  - `SessionHost::call` (287) → route `op.starts_with("skills.")` to `skills_reads::read(...)`.
  - `control.rs::dispatch` (371), `actions.rs::execute` (277), `http_policy.rs::classify_route` (293).
  - `coordinator::start` (208) → keep cross-provider ranking in `review_routing.rs`.
  - `SettingsShell` (634) & `ComposerWorkspace` (655) → extract integration tab & skill-command handling into `web/src/integration/`.
  - Keep all new Rust/TS functions `<= 150` lines and new TS files `<= 800` lines.
- **P2. Crate boundaries**:
  - Root `cowboy` crate: `src/cowboy_skills_catalog.rs` (static built-in skills,
    embedded `SKILL.md <= 6144` bytes, SHA-256 digests, immutable URIs) shared
    by `src/agent_mcp.rs` and `cowboy-server-runtime`.
  - `components/store/`: `SKILLS_SCOPE = "skills"` and pure typed schema +
    validator/decoder in `components/store/src/store/preferences/skills.rs`.
- **P3. Zero server-side `/cowboy:<skill>` dispatch bridge**:
  Because D6 expands `/cowboy:<id>` transparently in the Composer (when native
  SEP-2640 is not confirmed), Wave 2 (`t2`) needs ZERO changes to `dispatch.rs`,
  `src/core.rs`, `hub_events.rs`, `hub_queue.rs`, `clear_conversation.rs`, or
  `session_context.rs`!

---

## Wave 1 (Parallel)

### `t1a` — Backend retirement of Sol delegation toggles & new prompt injection (with compatibility & transition shims)

- **executor**: `codex/sol-6-2-max` — surgical multi-crate retirement preserving core MCP delegation, `690c2384c` parent-side inputs, active-session transition gate, and rollback/mixed-release compatibility shims.
- **depends_on**: `[]`
- **owns** (24 entries):
  - `src/sol_delegation_delivery.rs`
  - `src/config/schema.rs`
  - `config/cowboy-service.example.toml`
  - `components/store/src/store/preferences.rs`
  - `components/server-routes/src/lib.rs`
  - `components/server-runtime/src/server/sol_delegation.rs`
  - `components/server-runtime/src/server/sol_delegation/**`
  - `components/server-runtime/src/server/preferences.rs`
  - `components/server-runtime/src/server/session_api.rs`
  - `components/server-runtime/src/server/session_api/creation_workspace.rs`
  - `components/server-runtime/src/server/session_context.rs`
  - `components/server-runtime/src/server/session_context/**`
  - `components/server-runtime/src/server/execution/sessions.rs`
  - `components/server-runtime/src/server/automations/api.rs`
  - `components/server-runtime/src/server/external_intake.rs`
  - `components/server-runtime/src/server/peer_notices.rs`
  - `components/server-runtime/src/server/peer_notices/**`
  - `components/server-runtime/src/server/background_jobs/dispatch.rs`
  - `components/server-runtime/src/agent_api/control.rs`
  - `components/server-agent-api/src/server/agent_api/actions.rs`
  - `components/server-agent-api/src/server/agent_api/control.rs`
  - `components/server-agent-api/src/server/agent_api/control/**`
  - `contracts/agent-api-coverage.json`
  - `docs/agent-api.md`
  - `docs/configuration.md`
- **goal**: Implement design D7:
  1. Retire new Sol delegation toggle writes, `DELEGATION_SCOPE` writes (`GET` returns read-only retired projection, `PUT` returns `410 Gone`), `PUT /api/sessions/{id}/sol-delegation` (`410 Gone`, `GET` returns retired read-only view), `sol_delegation/guidance.rs`, and new `sol_delegation::delivery::claim()` injection in `dispatch.rs` (stop snapshotting `session_sol_delegation` on new sessions).
  2. Preserve active-session & rollback compatibility shims:
     - Keep `delegation.codex_min_remaining_percent` and `delegation.sol_max_active_per_parent` in `src/config/schema.rs` as accepted deprecated keys.
     - Keep read-only compatibility in `src/sol_delegation_delivery.rs` & `sol_delegation/delivery.rs` (`strip_claimed`, `confirm_on_agent_output`, `confirm_from_history`, Clear/rollover resets, and native-fork preservation of already-confirmed state).
     - Keep `sol_delegation/gate.rs` enforcement strictly for legacy sessions whose existing `session_sol_delegation:<id>` row has `enabled: true` until Clear/rollover (no new session can enable it).
     - Keep optional ignored `sol_delegation: Option<bool>` on `NewSessionRequest` / `CreateRequest`, optional ignored `owner_requested: Option<bool>` on `sessions.delegate`, and `sessions.sol_delegation_set` durable receipt replay (rejecting new operation IDs with `operation_retired`).
     - Keep `SESSION_SOL_DELEGATION_*` prefixes in `settings_keys.rs` cleanup lists.
  3. Preserve 100% of core Cowboy MCP delegation (`sessions.delegate`, ordinary runtime resolution in `control/delegate.rs:163-201`, general delegation attribution & pre-truncation refusal classification in `peer_notices.rs`, watch recovery, turn facts, and `690c2384c` parent-side executor input projection).
- **decided**:
  - Add regression tests covering: deprecated TOML startup, legacy pending claim strip/Clear/rollover/fork compat, legacy-enabled session gate transition vs new session unaffected, `CreateRequest` with `sol_delegation: true`, retired `sessions.sol_delegation_set` receipt replay vs new op rejection, and non-Sol `sessions.delegate` + `690c2384c` parent-side inputs.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: A `690c2384c` parent-side executor input test fails due to unexpected coupling to `sol_delegation`.

### `t1b` — Web removal of Sol delegation settings/session/create UI (preserve parent-side executor inputs)

- **executor**: `codex/sol-6-2-medium` — clean Web-only removal of Sol toggle UI components and tests while preserving all `DelegatedInputs*` and `DelegationWaitLine` code.
- **depends_on**: `[]`
- **owns** (19 entries):
  - `web/src/delegation/CreateSolDelegationToggle.tsx`
  - `web/src/delegation/DelegationSettings.tsx`
  - `web/src/delegation/SessionDelegationSection.tsx`
  - `web/src/delegation/solDelegation.test.ts`
  - `web/src/delegation/solDelegationApi.ts`
  - `web/src/delegation/solDelegationModel.ts`
  - `web/src/delegation/useCreateSolDelegation.ts`
  - `web/src/delegation/useDelegationPreferences.ts`
  - `web/src/delegation/useSessionSolDelegation.ts`
  - `web/src/composerSheet/SessionBehaviorSections.tsx`
  - `web/src/ComposerSheet.tsx`
  - `web/src/MobileSettingsNavigation.tsx`
  - `web/src/desktop/RunConfigurationDialog.tsx`
  - `web/src/sessions/CreateSessionDialog.tsx`
  - `web/src/sessions/createSessionSubmit.ts`
  - `web/src/settings/DesktopSettingsPrimitives.tsx`
  - `web/src/settings/MobileSettingsRoutesView.tsx`
  - `web/src/delegatedInputsBrowserConformance.tsx`
  - `web/src/delegationBrowserConformance.tsx`
- **goal**: Remove all Sol delegation Settings, Session Settings, and Create Session toggle UI (`DesktopDelegationPanel`, mobile `"delegation"` route, `SessionDelegationSection`, `CreateSolDelegationToggle`, and their hooks/API/tests), while preserving `DelegatedInputsStrip`, `DelegatedQuestionSheet`, `DelegatedInputRows`, `DelegationWaitLine`, `SessionAttention` badges, `promptOrigin.ts` legacy reminder stripping (for historical transcripts), and all parent-side executor input conformance assertions in `delegatedInputsBrowserConformance.tsx`.
- **decided**:
  - Leave `web/src/promptOrigin.ts` and `web/src/refusedMessage.ts` untouched so historical `<system-reminder>Cowboy delegation:` bubbles continue rendering cleanly.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: A browser conformance check fails because it depends on `DesktopDelegationPanel` or `SessionDelegationSection`.

---

## Wave 2 (After `t1a` merges)

### `t2` — Static catalog, `skills` preferences, `cowboy.skills.*` Read API, HTTP endpoint, and unified cross-provider `review_routing`

- **executor**: `codex/sol-6-2-max` — spans root crate static catalog, store preferences, Controller skills HTTP endpoint, `agent_api` + `blitz_sdk.js`, and unified `managed_calls` routing/runner/gates.
- **depends_on**: `["t1a"]`
- **owns** (20 entries):
  - `src/lib.rs`
  - `src/cowboy_skills_catalog.rs`
  - `src/cowboy_skills_catalog/**`
  - `components/store/src/store/preferences.rs`
  - `components/store/src/store/preferences/skills.rs`
  - `components/server-runtime/src/server.rs`
  - `components/server-runtime/src/server/preferences.rs`
  - `components/server-runtime/src/server/cowboy_skills.rs`
  - `components/server-runtime/src/server/cowboy_skills/**`
  - `components/server-runtime/src/server/managed_calls/selection.rs`
  - `components/server-runtime/src/server/managed_calls/selection/**`
  - `components/server-runtime/src/server/managed_calls/coordinator.rs`
  - `components/server-runtime/src/server/managed_calls/coordinator/**`
  - `components/server-runtime/src/server/managed_calls/runner.rs`
  - `components/server-runtime/src/agent_api.rs`
  - `components/server-agent-api/src/server/agent_api.rs`
  - `components/server-agent-api/src/server/agent_api/**`
  - `components/server-routes/src/lib.rs`
  - `components/server-auth/src/server/http_policy.rs`
  - `contracts/agent-api-coverage.json`
  - `docs/agent-api.md`
- **goal**: Implement design D1, D2, D3, and D4:
  1. `src/cowboy_skills_catalog.rs` + embedded `skills/{review,prepare-delegation,dispatch-plan}/SKILL.md` (`<= 6144` bytes each, deterministic SHA-256 digests, immutable `skill://<id>@<short_digest>/SKILL.md` URIs, explicit precedence banner, reuse-config-from-load instruction, and closed availability-fallback allowlist vs terminal safety refusals).
  2. `SKILLS_SCOPE = "skills"` in `components/store/src/store/preferences/skills.rs` & `preferences.rs`:
     - Strict write validation (purpose-validated families including Antigravity Opus/Sonnet where valid, no `explicit_only` in auto tiers, canonical reset semantics never storing `null` verbatim, merged serialized `SkillsConfig <= 4096` bytes).
     - Forgiving persisted decode + fail-closed read on storage/decode errors.
     - Shared `resolve_skills_owner(state, meta)` (supporting `"local"` ONLY when `!product_auth_enabled`) + person-only write enforcement at HTTP ingress (`server/preferences.rs`), `update_value`, and `agent_api/actions.rs`.
     - Test both storage backends, rollback/re-upgrade, worst-case legal payload size, and auth matrix (permitted owner, local mode, agent, automation, revoked).
  3. `GET /api/cowboy-integration/skills` (`Cache-Control: no-store`, authenticated owner route in `server-routes` + `http_policy.rs`) returning `dataset: string | null`, `revision`, `migrated`, `skills`, `configs`, `defaults`, `choices`.
  4. `cowboy.skills.{list,get,read,config,load,prompt}` in `agent_api/skills_reads.rs`, `agent_api.rs`, `server-runtime/src/agent_api.rs` (`READ_OPERATIONS`, `HELP_TOPICS`, TS SDK), `agent_api/blitz_sdk.js`, and `manifest.rs`. Assert worst-case `cowboy.skills.load(id)` stays `< 12 KiB`.
  5. Unified cross-provider `review_routing` + `runner.rs` claim + general `explicit_only` owner-intent authorization (`owner_explicitly_requested_candidate` reusing `fable_gate`'s scanner, keeping `astra_gate` UI `Allow once` for `codex/astra:max`):
     - Per-group `"review"` presence cutover (saving `delegation` alone preserves full legacy `ReviewPreferences`).
     - Cross-provider Auto ranking strictly within complete `agent_tools` admission boundary, per-account quota-conserve evaluation, durable `(provider, preset, provider_generation)` binding across all purposes, preserved routine-tier strength & high-risk reason rules, `routine_max=1` & `high_max in 1..=3` with mandatory clean-stop, and neutral `selection::GUIDANCE`.
- **decided**:
  - Keep all ratcheted functions in P1 at or below `tools/structure-baseline.json` limits via helper extraction.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: An existing `astra_gate` / `fable_gate` / `runner.rs` test asserts behavior incompatible with D3.

---

## Wave 3 (Parallel, after `t1b` & `t2` merge)

### `t3` — Web UI: `Settings → Cowboy Integration`, remove Review Settings from `Agent behavior`/Session `Tools`, Composer `/cowboy:<skill>` picker & transparent expansion

- **executor**: `codex/sol-6-2-medium` — implements §4 UI using existing Cowboy Settings primitives + D6 Composer picker & submit-time expansion.
- **depends_on**: `["t1b", "t2"]`
- **owns** (16 entries):
  - `web/src/integration/**`
  - `web/src/desktop/controlCenterTabs.ts`
  - `web/src/SettingsShell.tsx`
  - `web/src/settings/DesktopSettingsPrimitives.tsx`
  - `web/src/settings/MobileSettingsRoutesView.tsx`
  - `web/src/MobileSettingsNavigation.tsx`
  - `web/src/AgentToolsPanel.tsx`
  - `web/src/agentTools/AgentToolsPrimitives.tsx`
  - `web/src/ReviewRoutingTable.tsx`
  - `web/src/agentTools.ts`
  - `web/src/Composer.tsx`
  - `web/src/composer/slashCommandIntent.ts`
  - `web/src/composer/useComposerDraftController.ts`
  - `web/src/appSettings.test.ts`
  - `web/src/desktop/controlCenterTabs.test.ts`
  - `web/src/composer/slashCommandIntent.test.ts`
- **goal**: Implement design §4 and D6:
  1. Add `Settings → Cowboy Integration` tab (Desktop `CONTROL_CENTER_TABS` shortcut `"9"`) and Mobile route (`id="integration"`).
  2. Build `web/src/integration/` (`CowboyIntegrationSettings.tsx`, `ReviewSkillConfigEditor.tsx`, `DelegationSkillConfigEditor.tsx`, `SkillCandidateListEditor.tsx`, `cowboySkillsApi.ts`, `cowboySkillsModel.ts`, `useCowboySkills.ts`, `cowboySkills.test.ts`) consuming `GET /api/cowboy-integration/skills` and saving via dataset-scoped CAS `PUT /api/preferences` (`scope: "skills"`, `operation`, `dataset`, `expected_revision`, `changes`, stable retry operation ID, distinct dataset-change vs revision-conflict handling).
  3. Remove `ReviewPreferenceRows` and `ReviewRoutingTable` from `AgentToolsEditor` (both `Settings → Agent behavior` and per-session `Tools`), leaving `Code & diff` untouched and preserving optional `CallsPolicy.review` in TS types so unrelated Tools saves keep legacy fields intact.
  4. Merge static Cowboy MCP Skills (`cowboy:<id>`) into Composer `/` picker (deduplicated against `availableCommands`), recognize reserved `/cowboy:<id>` commands across typing, picker selection, draft edits, and refusal restoration in `slashCommandIntent.ts` / `useComposerDraftController.ts`, and expand `/cowboy:<id>` at submit time into the clean non-slash `Use Cowboy MCP skill "<id>"...` prompt whenever native `cowboy:<id>` is not confirmed in `availableCommands` (preserving WORD JOINER literal-path guard for `/tmp/...` and unknown slash tokens).
- **decided**:
  - Keep `SettingsShell` (634) and `ComposerWorkspace` (655) at or below `tools/structure-baseline.json` limits via extracted components/hooks.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: An existing browser conformance suite hardcodes `ReviewPreferenceRows` or exact `CONTROL_CENTER_TABS.length` requiring a broader decision.

### `t4` — `src/agent_mcp.rs` startup-safe SEP-2640 (`io.modelcontextprotocol/skills`) + MCP Prompts + `skill://` / config resource reads

- **executor**: `codex/sol-6-2-medium` — focused Rust MCP protocol implementation inside `src/agent_mcp.rs` backed by `crate::cowboy_skills_catalog` and validated `Action::AgentRead`.
- **depends_on**: `["t2"]`
- **owns** (2 entries):
  - `src/agent_mcp.rs`
  - `src/agent_mcp/**`
- **goal**: Implement design D5 in `cowboy mcp` (`src/agent_mcp.rs`):
  1. In `initialize` (`enabled == true`), advertise `"prompts": {}` and `"extensions": { "io.modelcontextprotocol/skills": {} }` in `capabilities`.
  2. Serve `skills/list` (`{ skills, ttlMs: 300000, cacheScope: "private" }`), `skills/get`, `prompts/list` (`{ prompts: [...] }`), `prompts/get` (`{ description, messages }`), and immutable `resources/read` (`skill://<id>@<short_digest>/SKILL.md`) **locally** from `crate::cowboy_skills_catalog` (zero startup grant deadlock; stale/unknown digest returns `-32002`).
  3. Serve live `resources/read` for `cowboy://skills/<id>/config` via existing `Action::AgentRead` (`cowboy.skills.read(uri)`), validating the translated value strictly and returning `{ contents: [...], ttlMs: 0, cacheScope: "private" }` (clean `-32002` against an unavailable grant or rolled-back Controller). Keep `resources/list` lean (`[cowboy://sdk/v1]`).
  4. Add exact JSON-RPC request/result/error fixture unit tests matching `modelcontextprotocol/ext-skills` Beta schema covering capability negotiation, `skills/list`, `skills/get`, immutable `skill://` reads, stale-digest `-32002`, live config read + unavailable/rolled-back error, `prompts/list`, `prompts/get`, invalid args, and disabled-surface behavior.
- **decided**:
  - Zero changes to `components/wire/src` or `Action` enum.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: `src/agent_mcp.rs` cannot import `crate::cowboy_skills_catalog` cleanly.
