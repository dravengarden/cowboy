# Cowboy MCP Skills: Delegation Plan

Status: plan, revision 2 (2026-12-06), after high-risk design review
`call-826dbe6cc81c172789b25001` (all 27 findings resolved; see
[`cowboy-mcp-skills.md`](cowboy-mcp-skills.md) §0).

Design source of truth: [`cowboy-mcp-skills.md`](cowboy-mcp-skills.md).

## Goal and non-goals

Implement [`cowboy-mcp-skills.md`](cowboy-mcp-skills.md) across three strictly
orthogonal waves (each task has `<= 28` `owns` entries, well under
`control/delegate.rs`'s 32-entry limit):

- **Wave 1 (parallel)**:
  - `t1a` — Backend removal of Sol delegation toggle/injection/gate with full
    compatibility shims (R1, R2, R13, R15) while preserving core
    `sessions.delegate` and commit `690c2384c` parent-side executor inputs.
  - `t1b` — Web removal of Sol delegation settings/session/create UI while
    preserving `DelegatedInputs*`, `DelegationWaitLine`, and parent-side input
    conformance tests.
- **Wave 2** (after `t1a` merges):
  - `t2` — Shared static `src/cowboy_skills_catalog.rs` (R10, R20, R21),
    `preferences/skills.rs` (R4, R5, R25), Controller `cowboy_skills/` registry
    & `GET /api/cowboy-integration/skills` (R5), `cowboy.skills.*` Read API +
    `agent_api.rs` + `blitz_sdk.js` (R26), unified cross-provider
    `review_routing` + `runner.rs` + `astra_gate`/`fable_gate` eligibility
    (R6, R7, R8, R23, R24), incarnation-bound `availableCommands` tracking &
    backend-sanitized `/cowboy:<skill>` dispatch bridge (R9, R11, R17).
- **Wave 3 (parallel, after `t1b` & `t2` merge)**:
  - `t3` — Web `Settings → Cowboy Integration` (Desktop + Mobile, dataset-scoped
    CAS writes R5), remove `ReviewPreferenceRows` + `ReviewRoutingTable` from
    `AgentToolsPanel`, Composer `/cowboy:<skill>` picker & `slashCommandIntent.ts`
    reserved-command intent (R18), bubble stripping (`promptOrigin.ts`).
  - `t4` — `src/agent_mcp.rs` startup-safe SEP-2640 (`io.modelcontextprotocol/skills`,
    served locally from `cowboy_skills_catalog.rs` R10/R19/R20) + MCP Prompts
    (`prompts/list` returning `{ prompts }`, `prompts/get`) + `resources/read`
    (immutable `skill://<id>@<digest>/SKILL.md` locally, live
    `cowboy://skills/<id>/config` via `Action::AgentRead`).

### Non-goals
- Signed Plugin runtime updates (`plugins/claude-code/runtime/*`,
  `plugins/codex/runtime/*`) are **excluded** from Waves 1–3 so
  `tools/check-plugin-components.ts` passes cleanly (R12, R16); they will be
  handled in a separate Plugin Maintenance release with signed version bumps and
  registry closure.
- Executors never bump Plugin versions, sign/publish components, advance
  `cowboy-workers` pins, or deploy Controller/Web/Machine.
- Zero changes to `components/wire/src` or frozen `antigravity-acp` remote proxy.
- Zero changes to `Settings → Code & diff` (`web/src/review/reviewSettingsModel.ts`,
  `web/src/mobile/review/ReviewSettings.tsx`).

---

## Implementation decisions & ratchet discipline

- **P1. Structure ratchets (`tools/structure-baseline.json`)**:
  Respect every existing baselined function — extract helper functions into
  dedicated modules rather than inflating baseline line counts:
  - `SessionHost::call` (287) → route `op.starts_with("skills.")` to `skills_reads::read(...)`.
  - `control.rs::dispatch` (371), `actions.rs::execute` (277), `http_policy.rs::classify_route` (293).
  - `coordinator::start` (208) → place cross-provider ranking in `review_routing.rs` helper.
  - `Hub::restore_impl` (234) → reset incarnation command cache via small helper.
  - `SettingsShell` (634) & `ComposerWorkspace` (655) → extract integration tab & skill-command merging into dedicated hooks/components under `web/src/integration/`.
  - Keep all new Rust/TS functions `<= 150` lines and new TS files `<= 800` lines.
- **P2. Crate boundaries**:
  - Root `cowboy` crate: `src/cowboy_skills_catalog.rs` (static built-in skill
    catalog, embedded `SKILL.md` files `<= 6 KiB`, deterministic SHA-256 digests,
    immutable `skill://<id>@<short_digest>/SKILL.md` URIs, `strip_cowboy_skill_block`
    pure helper) — shared by `src/agent_mcp.rs`, `src/core.rs`,
    `src/session_context.rs`, and `cowboy-server-runtime`.
  - `components/store/`: `SKILLS_SCOPE = "skills"` and pure typed schema +
    validator/decoder in `components/store/src/store/preferences/skills.rs`
    (shared by store validation and `cowboy-server-runtime`).
- **P3. Compatibility shims retained in `t1a`**:
  - `src/config/schema.rs`: keep `delegation.codex_min_remaining_percent` and
    `delegation.sol_max_active_per_parent` as accepted, ignored deprecated keys.
  - `src/sol_delegation_delivery.rs`: keep compact read-only decoding,
    `strip_claimed`, `confirm_on_agent_output`, and Clear/rollover resets so
    in-flight prompts from `85028fe8c` strip cleanly across upgrade/recovery/rollback;
    delete all new-injection code (`guidance.rs`, `delivery::claim`).
  - `NewSessionRequest` / `CreateRequest` (`sol_delegation: Option<bool>`) and
    `sessions.delegate` (`owner_requested: Option<bool>`): keep as accepted,
    ignored compatibility inputs.
  - `GET /api/sessions/{id}/sol-delegation`: return retired read-only JSON;
    `PUT`: return `410 Gone`.
  - `components/store/src/model/settings_keys.rs`: keep `SESSION_SOL_DELEGATION_*`
    prefixes in session cleanup lists.
  - `control/delegate.rs:163-201`: retain ordinary runtime resolution; extract
    general delegation attribution (`gate.rs:210-230`) into `peer_notices` so
    `peer_notices.rs:1108-1189` and pre-truncation refusal classification keep
    working identically.

---

## Wave 1 (Parallel)

### `t1a` — Backend removal of Sol delegation toggles/injection/gate (with compatibility shims & core delegation preserved)

- **executor**: `codex/sol-6-2-max` — surgical multi-crate removal with strict rollback/recovery compatibility shims (R1, R2, R13, R15) across Rust crates.
- **depends_on**: `[]`
- **owns** (27 entries):
  - `src/sol_delegation_delivery.rs`
  - `src/config/schema.rs`
  - `config/cowboy-service.example.toml`
  - `components/store/src/store/preferences.rs`
  - `components/store/src/store/agent_api_operations/prompt_evidence.rs`
  - `components/server-routes/src/lib.rs`
  - `components/server-runtime/src/server/sol_delegation.rs`
  - `components/server-runtime/src/server/sol_delegation/**`
  - `components/server-runtime/src/server.rs`
  - `components/server-runtime/src/server/state.rs`
  - `components/server-runtime/src/server/preferences.rs`
  - `components/server-runtime/src/server/session_api.rs`
  - `components/server-runtime/src/server/session_api/creation_workspace.rs`
  - `components/server-runtime/src/server/session_context.rs`
  - `components/server-runtime/src/server/session_context/**`
  - `components/server-runtime/src/server/execution/sessions.rs`
  - `components/server-runtime/src/server/automations/api.rs`
  - `components/server-runtime/src/server/external_intake.rs`
  - `components/server-runtime/src/server/managed_calls.rs`
  - `components/server-runtime/src/server/peer_notices.rs`
  - `components/server-runtime/src/server/peer_notices/**`
  - `components/server-runtime/src/server/background_jobs/dispatch.rs`
  - `components/server-runtime/src/agent_api/control.rs`
  - `components/server-agent-api/src/server/agent_api/**`
  - `contracts/agent-api-coverage.json`
  - `docs/agent-api.md`
  - `docs/configuration.md`
- **goal**: Retire Sol delegation toggles, `DELEGATION_SCOPE` new-session default, Sol prompt-bound delta injection, and Sol-only quota/slot/refusal-pause gates while preserving:
  1. All core Cowboy MCP delegation & linkage (`sessions.delegate`, `delegation_task:<child>`, `share_calls`, ordinary runtime resolution in `control/delegate.rs`, general delegation attribution & pre-truncation refusal classification in `peer_notices.rs`, and all of `690c2384c` parent-side executor input projection).
  2. All compatibility shims in P3 (deprecated Service TOML keys, read-only `sol_delegation_delivery.rs` claim stripping & Clear/rollover resets, optional ignored `sol_delegation` / `owner_requested` fields, retired `GET` / `410` `PUT` on `/api/sessions/{id}/sol-delegation`, and `settings_keys.rs` cleanup prefixes).
- **decided**:
  - Add regression tests proving: (a) Controller config loads base release TOML containing deprecated `delegation.*` keys; (b) pending legacy Sol delivery claim strips cleanly on returned prompt, Retry, Clear, and rollover; (c) `CreateRequest` with `sol_delegation: true` succeeds with retired semantics; (d) non-Sol `sessions.delegate` placement, initial/recovered watches, refusal classification, turn facts, and `690c2384c` parent-side approvals/questions continue passing.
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
- **goal**: Remove all Sol delegation Settings, Session Settings, and Create Session toggle UI (`DesktopDelegationPanel`, mobile `"delegation"` route, `SessionDelegationSection`, `CreateSolDelegationToggle`, and their hooks/API/tests), while keeping `DelegatedInputsStrip`, `DelegatedQuestionSheet`, `DelegatedInputRows`, `DelegationWaitLine`, `SessionAttention` badges, `promptOrigin.ts` legacy reminder stripping (for historical transcripts from `85028fe8c`), and all parent-side executor input conformance assertions in `delegatedInputsBrowserConformance.tsx`.
- **decided**:
  - Keep `web/src/promptOrigin.ts` and `web/src/refusedMessage.ts` untouched in `t1b` so historical `<system-reminder>Cowboy delegation:` bubbles from `85028fe8c` continue rendering cleanly (and `t3` owns adding `<cowboy-skill>` stripping to them).
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: A browser conformance check fails because it depends on `DesktopDelegationPanel` or `SessionDelegationSection`.

---

## Wave 2 (After `t1a` merges)

### `t2` — Static catalog, `skills` preferences, `cowboy.skills.*` Read API, unified cross-provider `review_routing`, and backend-sanitized `/cowboy:<skill>` bridge

- **executor**: `codex/sol-6-2-max` — spans root crate catalog, store preferences, Controller skills HTTP/bridge, `agent_api` + `blitz_sdk.js`, and `managed_calls` routing/runner/gates.
- **depends_on**: `["t1a"]`
- **owns** (26 entries):
  - `src/lib.rs`
  - `src/cowboy_skills_catalog.rs`
  - `src/cowboy_skills_catalog/**`
  - `src/core.rs`
  - `src/core/hub_events.rs`
  - `src/core/hub_queue.rs`
  - `src/core/clear_conversation.rs`
  - `src/session_context.rs`
  - `components/store/src/store/preferences.rs`
  - `components/store/src/store/preferences/skills.rs`
  - `components/server-runtime/src/server.rs`
  - `components/server-runtime/src/server/preferences.rs`
  - `components/server-runtime/src/server/cowboy_skills.rs`
  - `components/server-runtime/src/server/cowboy_skills/**`
  - `components/server-runtime/src/server/background_jobs/dispatch.rs`
  - `components/server-runtime/src/server/managed_calls/selection.rs`
  - `components/server-runtime/src/server/managed_calls/selection/**`
  - `components/server-runtime/src/server/managed_calls/coordinator.rs`
  - `components/server-runtime/src/server/managed_calls/coordinator/**`
  - `components/server-runtime/src/server/managed_calls/runner.rs`
  - `components/server-runtime/src/agent_api.rs`
  - `components/server-agent-api/src/server/agent_api/**`
  - `components/server-routes/src/lib.rs`
  - `components/server-auth/src/server/http_policy.rs`
  - `contracts/agent-api-coverage.json`
  - `docs/agent-api.md`
- **goal**: Implement design D1, D2, D3, D4, and D6 (Controller/Core side):
  1. `src/cowboy_skills_catalog.rs` + embedded `skills/{review,prepare-delegation,dispatch-plan}/SKILL.md` (`<= 6 KiB` each, SHA-256 digests, immutable `skill://<id>@<short_digest>/SKILL.md` URIs, `strip_cowboy_skill_block` pure helper).
  2. `SKILLS_SCOPE = "skills"` in `components/store/src/store/preferences/skills.rs` & `preferences.rs`: strict write validation (purpose-validated families, no `explicit_only` in auto tiers, `null` removes group key canonically), forgiving persisted decode, person-only write enforcement at HTTP ingress (`server/preferences.rs`), shared writer, and Agent API (`actions.rs`). Test both store backends + rollback/re-upgrade + auth matrix (owner/agent/automation/revoked).
  3. `GET /api/cowboy-integration/skills` (authenticated owner route in `server-routes` + `http_policy.rs`) returning `dataset` descriptor, `revision`, static `skills`, resolved `configs`, `defaults`, and `choices`.
  4. `cowboy.skills.{list,get,read,config,load,prompt}` in `agent_api/skills_reads.rs`, `server-runtime/src/agent_api.rs` (`READ_OPERATIONS`, `HELP_TOPICS`, TS SDK), `agent_api/blitz_sdk.js`, and `manifest.rs`. Assert `cowboy.skills.load(id)` encoded size stays well under 16 KiB.
  5. Unified cross-provider `review_routing` + `runner.rs` claim + `astra_gate`/`fable_gate` wired to `skills.review` config (preserving `CallsPolicyWire.review` / `CallsOverride.review` / `effort_store.rs` backward compatibility and legacy `Astra only`/`Fable first` when `skills` revision is `0`, single `is_explicit_only` predicate across admission/claim/fallback, hard server ceilings retained in `rounds.rs`, neutral `selection::GUIDANCE`).
  6. Worker-incarnation-bound `live_commands` tracking in `Hub` (cleared on disconnect, restore, Clear, rollover) + owner-only `/cowboy:<skill>` bridge in `dispatch.rs` (classifying authored text before bridge attachment, keeping Claude Code & Antigravity Remote on bridge, stripping `<cowboy-skill>` in `without_preamble`, `last_user_prompt`, and `strip_injected_wrappers`).
- **decided**:
  - Keep all ratcheted functions in P1 at or below their `tools/structure-baseline.json` limits by extracting helpers.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: An existing `astra_gate` / `fable_gate` / `runner.rs` test asserts behavior incompatible with the unified `skills.review` contract in D3.

---

## Wave 3 (Parallel, after `t1b` & `t2` merge)

### `t3` — Web UI: `Settings → Cowboy Integration`, remove Review Settings from `Agent behavior`/Session `Tools`, Composer `/cowboy:<skill>` picker & intent

- **executor**: `codex/sol-6-2-medium` — implements the fully specified §4 UI using existing Cowboy Settings primitives + Composer slash intent & bubble cleanup.
- **depends_on**: `["t1b", "t2"]`
- **owns** (18 entries):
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
  - `web/src/promptOrigin.ts`
  - `web/src/refusedMessage.ts`
  - `web/src/appSettings.test.ts`
  - `web/src/desktop/controlCenterTabs.test.ts`
  - `web/src/promptOrigin.test.ts`
- **goal**: Implement design §4 and D6 (Web side):
  1. Add `Settings → Cowboy Integration` tab (Desktop `CONTROL_CENTER_TABS` shortcut `"9"`) and Mobile route (`id="integration"`).
  2. Build `web/src/integration/` (`CowboyIntegrationSettings.tsx`, `ReviewSkillConfigEditor.tsx`, `DelegationSkillConfigEditor.tsx`, `SkillCandidateListEditor.tsx`, `cowboySkillsApi.ts`, `cowboySkillsModel.ts`, `useCowboySkills.ts`, `cowboySkills.test.ts`) using `GET /api/cowboy-integration/skills` + dataset-scoped CAS `PUT /api/preferences` (`scope: "skills"`, stable `operation` retry ID, distinct dataset-mismatch vs revision-conflict handling).
  3. Remove `ReviewPreferenceRows` and `ReviewRoutingTable` from `AgentToolsEditor` (both global `Agent behavior` and per-session `Tools`), keeping `Code & diff` untouched and preserving `CallsPolicy.review` optional in TS types so unrelated Tools writes preserve legacy fields cleanly.
  4. Merge static Cowboy MCP Skills (`cowboy:<id>`) into Composer `/` picker (deduplicated against `availableCommands`), and update `slashCommandIntent.ts` / `useComposerDraftController.ts` so reserved `/cowboy:<id>` commands acquire explicit invocation intent across typing, completion, draft edits, and refusal restoration (preserving WORD JOINER literal-path guard for non-skill paths).
  5. Strip the deterministic trailing `<cowboy-skill id="...">...</cowboy-skill>` block in `promptOrigin.ts` and `refusedMessage.ts`.
- **decided**:
  - Keep `SettingsShell` (634) and `ComposerWorkspace` (655) at or below `tools/structure-baseline.json` limits via extracted components/hooks.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: An existing browser conformance suite hardcodes `ReviewPreferenceRows` or exact `CONTROL_CENTER_TABS.length` in a way requiring a broader decision.

### `t4` — `src/agent_mcp.rs` startup-safe SEP-2640 (`io.modelcontextprotocol/skills`) + MCP Prompts + `skill://` / config resource reads

- **executor**: `codex/sol-6-2-medium` — focused Rust MCP protocol implementation inside `src/agent_mcp.rs` backed by `crate::cowboy_skills_catalog` and existing `Action::AgentRead`.
- **depends_on**: `["t2"]`
- **owns** (2 entries):
  - `src/agent_mcp.rs`
  - `src/agent_mcp/**`
- **goal**: Implement design D5 in `cowboy mcp` (`src/agent_mcp.rs`):
  1. In `initialize` (when `enabled == true`), advertise `"prompts": {}` and `"extensions": { "io.modelcontextprotocol/skills": {} }` in `capabilities`.
  2. Serve `skills/list`, `skills/get`, `prompts/list` (`{ "prompts": [...] }`), `prompts/get`, and immutable `resources/read` (`skill://<id>@<short_digest>/SKILL.md`) **locally** from `crate::cowboy_skills_catalog` (zero startup grant deadlock; digest mismatch returns `-32002`).
  3. Serve live `resources/read` for `cowboy://skills/<id>/config` via existing `Action::AgentRead` (`cowboy.skills.read(uri)`), validating the translated value strictly and returning `{ "contents": [...], "ttlMs": 0, "cacheScope": "private" }`. Keep `resources/list` lean (`[cowboy://sdk/v1]`).
  4. Add exact JSON-RPC fixture unit tests covering capability negotiation, `skills/list`, `skills/get`, immutable `skill://` reads, stale-digest `-32002`, live config read + unavailable grant error, `prompts/list`, `prompts/get`, and disabled-surface behavior.
- **decided**:
  - Zero changes to `components/wire/src` or `Action` enum.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: `src/agent_mcp.rs` cannot import `crate::cowboy_skills_catalog` cleanly.
