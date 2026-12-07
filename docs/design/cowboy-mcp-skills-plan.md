# Matrix MCP Skills: Delegation Plan

Status: plan, revision 4 (2026-12-06), after three high-risk design review
rounds (`call-826dbe6cc81c172789b25001`, `call-3b1e614ca70a66905f2bbd17`,
`call-665b6db4089d15999634a360`; all findings resolved in
[`cowboy-mcp-skills.md`](cowboy-mcp-skills.md) §0).

Design source of truth: [`cowboy-mcp-skills.md`](cowboy-mcp-skills.md).

## Goal and non-goals

Implement [`cowboy-mcp-skills.md`](cowboy-mcp-skills.md) across three strictly
orthogonal waves (every task has `<= 27` `owns` entries, well under
`control/delegate.rs`'s 32-entry limit):

- **Wave 1 (parallel)**:
  - `t1a` — Backend retirement of Sol delegation toggles & new prompt injection
    with full legacy-context transition & rollback compatibility shims (D7:
    Clear/rollover retirement of legacy gate & delivery state, native-fork
    inheritance, `confirm_from_history` reconciliation without new claims or
    re-appending, legacy HTTP/preference envelope & receipt replay, core
    `sessions.delegate` & `690c2384c` parent-side inputs preserved).
  - `t1b` — Web removal of Sol delegation Settings/Session/Create toggle UI
    while preserving `DelegatedInputs*`, `DelegationWaitLine`, and parent-side
    input conformance tests.
- **Wave 2** (after `t1a` merges):
  - `t2` — Shared static `src/cowboy_skills_catalog.rs`, `preferences/skills.rs`
    (group-level cutover, fail-closed decode, complete `matrix.skills.load`
    response `<= 14_336` bytes, person-only HTTP/writer/agent auth, shared
    `resolve_skills_owner`), `GET /api/cowboy-integration/skills` (`no-store`,
    string `dataset`), `matrix.skills.*` Read API (`agent_api.rs` +
    `skills_reads.rs` + `server-runtime/src/agent_api.rs` + `blitz_sdk.js` +
    `manifest.rs`), and `skills.review` automatic priority ordering inside
    existing `selection.rs`/`review_routing.rs` (leaving `astra_gate`,
    `fable_gate`, `runner.rs`, `managed_calls/service.rs`, and `rounds.rs` hard
    guardrails untouched!).
- **Wave 3 (parallel, after `t1b` & `t2` merge)**:
  - `t3` — Web `Settings → Matrix Integration` (Desktop + Mobile, dataset-scoped
    CAS `PUT /api/preferences`), remove `ReviewPreferenceRows` +
    `ReviewRoutingTable` from `AgentToolsPanel`, Composer `/cowboy:<skill>`
    picker + centralized non-slash expansion across submit, draft activation
    (`queueActions.ts`), pending-row edits, and desktop pending buffers (D6).
  - `t4` — `src/agent_mcp.rs` descriptor-initialized startup-safe SEP-2640
    (`io.modelcontextprotocol/skills`, pinned to
    `modelcontextprotocol/ext-skills@c040fe23ec084fbb540390f994a50c8c75e72f7b`)
    + MCP Prompts + `resources/read` with full JSON-RPC fixture tests.

### Non-goals
- Signed Plugin runtime updates (`plugins/claude-code/runtime/*`,
  `plugins/codex/runtime/*`) are deferred to Milestone 3 (Plugin Maintenance).
- Executors never bump Plugin versions, sign/publish components, advance
  `cowboy-workers` pins, or deploy Controller/Web/Machine.
- Zero changes to `components/wire/src`, `managed_calls/runner.rs`,
  `managed_calls/service.rs`, `astra_gate.rs`, `fable_gate.rs`, or frozen
  `antigravity-acp`.
- Zero changes to `Settings → Code & diff` (`web/src/review/reviewSettingsModel.ts`,
  `web/src/mobile/review/ReviewSettings.tsx`).

---

## Implementation decisions & ratchet discipline

- **P1. Structure ratchets (`tools/structure-baseline.json`)**:
  Extract helper functions into dedicated modules rather than growing any
  baselined function:
  - `SessionHost::call` (287) → route `op.starts_with("skills.")` to `skills_reads::read(...)`.
  - `control.rs::dispatch` (371), `actions.rs::execute` (277), `http_policy.rs::classify_route` (293), `coordinator::start` (208).
  - `SettingsShell` (634) & `ComposerWorkspace` (655) → extract integration tab & skill-command handling into `web/src/integration/`.
  - Keep all new Rust/TS functions `<= 150` lines and new TS files `<= 800` lines.
- **P2. Clean separation of hard guardrails vs Skill Config**:
  `skills.review` Config supplies default priority order & `rounds.high_max`
  (`1..=3`) strictly **inside** existing untouched Controller hard guardrails
  (`astra_gate`, `fable_gate`, `agent_tools`, `runner.rs`, `selection/rounds.rs`).

---

## Wave 1 (Parallel)

### `t1a` — Backend retirement of Sol delegation toggles & new prompt injection (with legacy-context transition & rollback shims)

- **executor**: `codex/sol-6-2-max` — surgical multi-crate retirement preserving core MCP delegation, `690c2384c` parent-side inputs, active-session transition gate, Clear/fork delivery reconciliation, and rollback/mixed-release shims.
- **depends_on**: `[]`
- **owns** (27 entries):
  - `src/sol_delegation_delivery.rs`
  - `src/core/clear_conversation.rs`
  - `src/session_context.rs`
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
  1. Retire new Sol delegation toggle writes, `sol_delegation/guidance.rs`, new `sol_delegation::delivery::claim()` injection in `dispatch.rs`, new-session snapshotting (`snapshot_on_create`), and `src/session_context.rs:562-599` re-appending of retired claims.
  2. Preserve active-session transition & rollback/mixed-release compatibility:
     - Keep `delegation.codex_min_remaining_percent` and `delegation.sol_max_active_per_parent` in `src/config/schema.rs` as accepted deprecated keys.
     - Keep read-only `sol_delegation_delivery.rs` & `sol_delegation/delivery.rs` (`strip_claimed`, `confirm_on_agent_output`, `confirm_from_history` reconciliation on dispatch and native-fork preparation without creating new claims, Clear & rollover resets).
     - Keep `sol_delegation/gate.rs` active strictly for sessions carrying surviving legacy Sol guidance (persisted `session_sol_delegation` `enabled: true` OR surviving un-cleared legacy delivery state, inherited on native forks) and retire BOTH the delivery state AND legacy gate marker on Clear (`src/core/clear_conversation.rs`) and rollover (`session_context/rollover.rs`).
     - Keep optional ignored `sol_delegation: Option<bool>` on `NewSessionRequest` / `CreateRequest`, optional ignored `owner_requested: Option<bool>` on `sessions.delegate`, `GET /api/sessions/{id}/sol-delegation` retired read-only view (`PUT` → `410 Gone`), `GET /api/preferences/delegation` preserving the exact legacy `{ preferences: { scope, revision, values: { prefer_sol_for_new_sessions: false, retired: true } }, dataset }` envelope (`PUT` → `410 Gone` with committed receipt replay), and `sessions.sol_delegation_set` committed receipt replay (`operation_retired` for new IDs).
     - Keep `SESSION_SOL_DELEGATION_*` prefixes in `settings_keys.rs` cleanup lists.
  3. Preserve 100% of core Matrix MCP delegation (`sessions.delegate`, ordinary runtime resolution in `control/delegate.rs:163-201`, general delegation attribution & pre-truncation refusal classification in `peer_notices.rs`, watch recovery, turn facts, and `690c2384c` parent-side executor input projection).
- **decided**:
  - Add regression tests covering: deprecated TOML startup, legacy confirmed/unconfirmed/recovered claim reconciliation across restart/Clear/rollover/fork, legacy-enabled session gate transition vs new session unaffected, `CreateRequest` with `sol_delegation: true`, legacy `GET /api/preferences/delegation` envelope + `PUT` `410`, retired `sessions.sol_delegation_set` receipt replay vs new op rejection, and non-Sol `sessions.delegate` + `690c2384c` parent-side inputs.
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
- **goal**: Remove all Sol delegation Settings, Session Settings, and Create Session toggle UI (`DesktopDelegationPanel`, mobile `"delegation"` route, `SessionDelegationSection`, `CreateSolDelegationToggle`, and their hooks/API/tests), while preserving `DelegatedInputsStrip`, `DelegatedQuestionSheet`, `DelegatedInputRows`, `DelegationWaitLine`, `SessionAttention` badges, `promptOrigin.ts` legacy reminder stripping, and all parent-side executor input conformance assertions in `delegatedInputsBrowserConformance.tsx`.
- **decided**:
  - Leave `web/src/promptOrigin.ts` and `web/src/refusedMessage.ts` untouched so historical `<system-reminder>Matrix delegation:` bubbles continue rendering cleanly.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: A browser conformance check fails because it depends on `DesktopDelegationPanel` or `SessionDelegationSection`.

---

## Wave 2 (After `t1a` merges)

### `t2` — Static catalog, `skills` preferences, `matrix.skills.*` Read API, HTTP endpoint, and `skills.review` priority ordering

- **executor**: `codex/sol-6-2-max` — spans root crate static catalog, store preferences, Controller skills HTTP endpoint, `agent_api` + `blitz_sdk.js`, and `review_routing` priority ordering inside existing hard guardrails.
- **depends_on**: `["t1a"]`
- **owns** (19 entries):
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
  - `components/server-runtime/src/server/managed_calls/coordinator/review_routing.rs`
  - `components/server-runtime/src/agent_api.rs`
  - `components/server-agent-api/src/server/agent_api.rs`
  - `components/server-agent-api/src/server/agent_api/**`
  - `components/server-routes/src/lib.rs`
  - `components/server-auth/src/server/http_policy.rs`
  - `contracts/agent-api-coverage.json`
  - `docs/agent-api.md`
- **goal**: Implement design D1, D2, D3, and D4:
  1. `src/cowboy_skills_catalog.rs` + embedded `skills/{review,prepare-delegation,dispatch-plan}/SKILL.md` (deterministic SHA-256 digests, immutable `skill://<id>@<short_digest>/SKILL.md` URIs, explicit precedence banner, reuse-config-from-load rule, closed availability-fallback allowlist `quota_exhausted`/`rate_limited`/`preset_unavailable` within Auto-eligible providers only vs terminal safety refusals, in `review/SKILL.md`: explicit anti-over-review caller triage guidance warning that GPT Sol & Astra systematically over-review and inflate severity so agents verify independently, fix only concrete defects, dismiss speculative/style nitpicks with a 1-line rationale, stop instead of chasing `approve`, and fence follow-up rounds; AND in `prepare-delegation/SKILL.md` + `dispatch-plan/SKILL.md`: explicit GPT 6.2 `sol-6-2-*`/`astra-*` over-defensive safety guard — keep auth/credentials/firewall/TUN/proxy/crypto/access-control/binary-inspection tasks off GPT 6.2 unless user-requested, write GPT 6.2 briefs in plain first-party local repo engineering language without adversarial/security trigger words, and treat GPT 6.2 safety refusals as terminal rather than retrying on GPT 6.2).
  2. `SKILLS_SCOPE = "skills"` in `components/store/src/store/preferences/skills.rs` & `preferences.rs`:
     - Strict write validation (purpose-validated families including Antigravity Opus/Sonnet where valid, no `explicit_only` in auto tiers, canonical reset semantics never storing `null` verbatim, AND complete JSON-encoded `matrix.skills.load(id)` response `<= 14_336` bytes for every built-in skill).
     - Fail-closed read on storage/decode error (`preferences_unavailable`), shared `resolve_skills_owner(state, meta)` supporting `"local"` ONLY when `!product_auth_enabled`, and person-only write enforcement at HTTP ingress (`server/preferences.rs`), `update_value`, and `agent_api/actions.rs`.
     - Test both storage backends, rollback/re-upgrade, worst-case encoded load size, and auth matrix (permitted owner, local mode, agent, automation, revoked).
  3. `GET /api/cowboy-integration/skills` (`Cache-Control: no-store`, authenticated owner route in `server-routes` + `http_policy.rs`) returning `dataset: string | null`, `revision`, `migrated`, `routing_source`, `skills`, `configs`, `defaults`, `choices`.
  4. `matrix.skills.{list,get,read,config,load,prompt}` in `agent_api/skills_reads.rs`, `agent_api.rs`, `server-runtime/src/agent_api.rs` (`READ_OPERATIONS`, `HELP_TOPICS`, TS SDK), `agent_api/blitz_sdk.js`, and `manifest.rs`. Include `migrated` and `routing_source` in `skills.config` and `skills.load`.
  5. `skills.review` priority ordering inside `selection.rs` + `coordinator.rs` / `review_routing.rs` (leaving `astra_gate.rs`, `fable_gate.rs`, `runner.rs`, `managed_calls/service.rs`, and `rounds.rs` hard ceilings untouched):
     - Per-group `"review"` presence cutover (saving `delegation` alone preserves full legacy `ReviewPreferences`).
     - Cross-provider Auto ranking strictly within complete existing `agent_tools` admission policy, per-account quota-conserve substitution, routine-tier strength ceiling applied after EVERY selection path (including `tiers.design` when `risk == "routine"`), unconditional high-risk `reason`, `rounds.high_max` (`1..=3`) clamping per-task high-risk cap, `calls.capabilities()` parity, and neutral triage-aware `selection::GUIDANCE` (`<= 1024` bytes, warning callers that GPT Sol/Astra often over-review and inflate severity).
  6. Controller-side anti-over-review instruction calibration in `components/server-agent-api/src/server/agent_api/actions.rs` (zero edits to `components/wire/src` so `retained-worker-interface-files` stays untouched): append explicit zero-findings/approve permission + concrete severity bar + root-cause deduplication to fresh `review.start`/scoped review instructions, and append a follow-up scope fence (check prior blocking fixes and fix-introduced regressions only; do not re-audit untouched areas) to `calls.start` review/design_review continuations with `child_session_id`, with unit tests.
- **decided**:
  - Keep all ratcheted functions in P1 at or below `tools/structure-baseline.json` limits via helper extraction.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: A `selection.rs` / `review_routing.rs` contract conflicts with keeping `astra_gate`/`fable_gate`/`runner.rs` untouched.

---

## Wave 3 (Parallel, after `t1b` & `t2` merge)

### `t3` — Web UI: `Settings → Matrix Integration`, remove Review Settings from `Agent behavior`/Session `Tools`, Composer `/cowboy:<skill>` picker & centralized non-slash expansion

- **executor**: `codex/sol-6-2-medium` — implements §4 UI using existing Matrix Settings primitives + D6 centralized non-slash expansion across Composer, drafts, queue activation, and pending rows.
- **depends_on**: `["t1b", "t2"]`
- **owns** (20 entries):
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
  - `web/src/store/queueActions.ts`
  - `web/src/pending/**`
  - `web/src/queue/**`
  - `web/src/appSettings.test.ts`
  - `web/src/desktop/controlCenterTabs.test.ts`
  - `web/src/composer/slashCommandIntent.test.ts`
- **goal**: Implement design §4 and D6:
  1. Add `Settings → Matrix Integration` tab (Desktop `CONTROL_CENTER_TABS` shortcut `"9"`) and Mobile route (`id="integration"`).
  2. Build `web/src/integration/` (`CowboyIntegrationSettings.tsx`, `ReviewSkillConfigEditor.tsx`, `DelegationSkillConfigEditor.tsx`, `SkillCandidateListEditor.tsx`, `cowboySkillExpansion.ts`, `cowboySkillsApi.ts`, `cowboySkillsModel.ts`, `useCowboySkills.ts`, `cowboySkills.test.ts`) consuming `GET /api/cowboy-integration/skills` and saving via dataset-scoped CAS `PUT /api/preferences` (`scope: "skills"`, `operation`, `dataset`, `expected_revision`, `changes`, stable retry operation ID, distinct dataset-change vs revision-conflict handling).
  3. Remove `ReviewPreferenceRows` and `ReviewRoutingTable` from `AgentToolsEditor` (both `Settings → Agent behavior` and per-session `Tools`), leaving `Code & diff` untouched and preserving optional `CallsPolicy.review` in TS types so unrelated Tools saves keep legacy fields intact.
  4. Merge static Matrix MCP Skills (`cowboy:<id>`) into Composer `/` picker (deduplicated against `availableCommands`), exempt reserved `/cowboy:<id>` from `slashCommandIntent.ts`'s WORD JOINER (keeping literal-path guard for `/tmp/...`), and apply `expandCowboySkillCommand()` (always non-slash in Milestone 1) centrally across Composer submit, saved-draft activation (`queueActions.ts`), pending-row edits, and desktop pending buffers!
- **decided**:
  - Keep `SettingsShell` (634) and `ComposerWorkspace` (655) at or below `tools/structure-baseline.json` limits via extracted components/hooks.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: An existing browser conformance suite hardcodes `ReviewPreferenceRows` or exact `CONTROL_CENTER_TABS.length` requiring a broader decision.

### `t4` — `src/agent_mcp.rs` descriptor-initialized startup-safe SEP-2640 (`io.modelcontextprotocol/skills`) + MCP Prompts + `skill://` / config resource reads

- **executor**: `codex/sol-6-2-medium` — focused Rust MCP protocol implementation inside `src/agent_mcp.rs` backed by `crate::cowboy_skills_catalog` and validated `Action::AgentRead`.
- **depends_on**: `["t2"]`
- **owns** (2 entries):
  - `src/agent_mcp.rs`
  - `src/agent_mcp/**`
- **goal**: Implement design D5 in `cowboy mcp` (`src/agent_mcp.rs`):
  1. Initialize static skill/prompt discovery availability from trusted local launch descriptors (`CALL_CONTEXT_ENV` + `launch_profile_from_descriptors()`) without blocking `serve()` startup on `AgentStatus`; keep live `cowboy://skills/<id>/config` and `tools/call` gated on live Controller authorization.
  2. In `initialize` (`enabled == true`), advertise `"prompts": {}` and `"extensions": { "io.modelcontextprotocol/skills": {} }` in `capabilities`.
  3. Serve `skills/list` (`{ skills, ttlMs: 300000, cacheScope: "private" }`), `skills/get`, `prompts/list` (`{ prompts: [...] }`), `prompts/get` (`{ description, messages }`), and immutable `resources/read` (`skill://<id>@<short_digest>/SKILL.md`) locally from `crate::cowboy_skills_catalog` (stale/unknown digest → `-32002`).
  4. Serve live `resources/read` for `cowboy://skills/<id>/config` via existing `Action::AgentRead` (`matrix.skills.read(uri)`), strictly validating `{ uri, mimeType, text }` strings and returning `{ contents: [...], ttlMs: 0, cacheScope: "private" }` (clean `-32002` against unavailable grant or older Controller). Keep `resources/list` lean (`[cowboy://sdk/v1]`).
  5. Add exact JSON-RPC request/result/error fixture unit tests matching `modelcontextprotocol/ext-skills@c040fe23ec084fbb540390f994a50c8c75e72f7b` covering capability negotiation, `skills/list`, `skills/get`, immutable `skill://` reads, stale-digest `-32002`, live config read + unavailable/rolled-back error, `prompts/list`, `prompts/get`, invalid args, disabled-surface behavior, and actual startup with pending grant / unavailable Controller.
- **decided**:
  - Zero changes to `components/wire/src` or `Action` enum.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: `src/agent_mcp.rs` cannot import `crate::cowboy_skills_catalog` cleanly.
