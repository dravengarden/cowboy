# Cowboy MCP Skills: Delegation Plan

Status: plan, revision 1 (2026-12-06).
Design source of truth: [`cowboy-mcp-skills.md`](cowboy-mcp-skills.md).

## Goal and non-goals

Implement [`cowboy-mcp-skills.md`](cowboy-mcp-skills.md) across three clean
waves with strictly disjoint file ownership inside each wave:

- **Wave 1 (parallel)**: `t1` (remove Sol delegation toggle/delta/gate while
  preserving core MCP delegation & parent-side inputs) + `t5` (clean up legacy
  auto-review fallback prompts in `claude-code` & `codex` plugin runtimes).
- **Wave 2**: `t2` (Controller `cowboy_skills` registry, `skills` preference
  scope, `cowboy.skills.*` Read API, `GET /api/cowboy-integration/skills`,
  `review_routing` integration, and stateless `/cowboy:<skill>` dispatch
  bridge).
- **Wave 3 (parallel)**: `t3` (Web `Settings → Cowboy Integration`, remove
  Review Settings from `Agent behavior`/Session `Tools`, Composer
  `/cowboy:<skill>` picker & bubble cleanup) + `t4` (`src/agent_mcp.rs`
  SEP-2640 `io.modelcontextprotocol/skills` + MCP Prompts + `resources/read`
  for `skill://` URIs).

### Non-goals
- Executors never bump Plugin versions, sign/publish components, advance
  `cowboy-workers` pins, or deploy Controller/Web/Machine. The planner
  integrates waves, runs the complete verification gate, and deploys Controller
  + Web after Wave 3.
- Do not modify `components/wire/src` (keeps worker-interface compatibility
  clean).
- Do not modify frozen `antigravity-acp` remote proxy code.
- Do not touch `Settings → Code & diff` (`web/src/review/reviewSettingsModel.ts`,
  `web/src/mobile/review/ReviewSettings.tsx`).

---

## Implementation decisions (beyond the design doc)

- **P1. Structure ratchets (`tools/structure-baseline.json`)**:
  - Keep `SessionHost::call` (limit 287 lines), `control.rs::dispatch` (371),
    `actions.rs::execute` (277), `http_policy.rs::classify_route` (293), and
    all new Rust/TS functions under 150 lines by placing logic in dedicated
    submodules (`server/cowboy_skills/`, `server/agent_api/skills_reads.rs`,
    `web/src/integration/`).
- **P2. Crate boundaries**:
  - `components/store/` defines `SKILLS_SCOPE = "skills"` and delegates raw
    JSON validation to a pure validator module `components/store/src/store/preferences/skills.rs`
    (so `cowboy-store` does not depend on `cowboy-server-runtime`, and both
    store validation and `cowboy-server-runtime` share the exact same typed
    `SkillsConfig`, `ReviewSkillConfig`, `DelegationSkillConfig` structs).
- **P3. Session cleanup hygiene**:
  - Keep `SESSION_SOL_DELEGATION_PREFIX`,
    `SESSION_SOL_DELEGATION_DELIVERY_PREFIX`, and
    `SESSION_SOL_DELEGATION_REFUSALS_PREFIX` in `settings_keys.rs` session
    cleanup lists so any existing rows from `85028fe8c` are still deleted when
    sessions are purged.
- **P4. Built-in `SKILL.md` texts**:
  - Live as static Markdown files under
    `components/server-runtime/src/server/cowboy_skills/skills/`:
    - `review/SKILL.md`
    - `prepare-delegation/SKILL.md`
    - `dispatch-plan/SKILL.md`
  - Embedded via `include_str!`; SHA-256 digests are computed at startup via
    `sha2` (already in workspace) over the exact UTF-8 bytes.
  - `prepare-delegation/SKILL.md` and `dispatch-plan/SKILL.md` preserve the
    operational discipline of the existing Hawk skills while reading live
    defaults from `cowboy.skills.config("delegation")` and obeying the
    precedence rule ("user prompt always wins").
  - `review/SKILL.md` teaches on-demand code review / design review / analysis
    using `cowboy.skills.config("review")`, `review.start` / `calls.start`,
    neutral engineering wording, `notify: true`, and refusal fallback order.
- **P5. Stateless `/cowboy:<skill>` bridge marker**:
  - Exact deterministic marker appended ONLY on owner turns starting with
    `/cowboy:<id>` when the session's latest `availableCommands` does not
    contain `cowboy:<id>`:
    ```text
    <cowboy-skill id="{id}">
    Invoke Cowboy MCP skill "{id}": call cowboy_read({code:'return await cowboy.skills.load("{id}")'}) once, then follow its skill_md and config. Any explicit instruction in the user's message above always overrides skill defaults.
    </cowboy-skill>
    ```
  - Track the latest session `availableCommands` names in `Hub` (lightweight
    `HashSet<String>` updated on `available_commands_update` events in
    `hub_events.rs`) so `dispatch.rs` checks native support in O(1) without
    scanning transcript logs.
- **P6. Desktop & Mobile UI**:
  - Reuse Cowboy's existing Settings primitives (`DesktopPanel`,
    `DesktopSettingsRow`, `DesktopSettingsChoice`, `MobileSettingsRoute`, MUI
    `Stack`, `Chip`, `Select`, `Switch`, `Button`, `Collapse`) so visual styling
    stays 100% consistent with the rest of Cowboy Settings.

---

## Wave 1 (Parallel)

### `t1` — Remove Sol delegation toggle, delta delivery, and Sol-only gate (keep core delegation & parent-side inputs)

- **executor**: `codex/sol-6-2-max` — touches 40+ Rust and Web files cleanly across commits `beec6df28`..`319c531f2` while surgically preserving `690c2384c` and `DelegatedInputs*` without breaking structure ratchets or rollback safety.
- **depends_on**: `[]`
- **owns**:
  - `src/sol_delegation_delivery.rs` (delete)
  - `src/lib.rs`, `src/core.rs`, `src/core/clear_conversation.rs`, `src/core/hub_dispatch_origin.rs`, `src/core/hub_events.rs`, `src/core/hub_queue/retry.rs`, `src/core/hub_peer_notice.rs`, `src/session_context.rs`, `src/config/schema.rs`
  - `config/cowboy-service.example.toml`
  - `components/store/src/store/preferences.rs`, `components/store/src/store/agent_api_operations/prompt_evidence.rs`
  - `components/server-routes/src/lib.rs`
  - `components/server-runtime/src/server/sol_delegation.rs` and `components/server-runtime/src/server/sol_delegation/**` (delete)
  - `components/server-runtime/src/server.rs`, `state.rs`, `preferences.rs`, `session_api.rs`, `session_api/creation_workspace.rs`, `session_context.rs`, `session_context/fork.rs`, `session_context/fork/copy_creation.rs`, `session_context/inheritance.rs`, `session_context/rollover.rs`, `execution/sessions.rs`, `automations/api.rs`, `external_intake.rs`, `managed_calls.rs`, `managed_calls/runner/outcome.rs`, `peer_notices.rs`, `peer_notices/inline.rs`, `peer_notices/recovery.rs`, `peer_notices/registry.rs`, `background_jobs/dispatch.rs`
  - `components/server-runtime/src/agent_api/control.rs`
  - `components/server-agent-api/src/server/agent_api/control/sol_delegation.rs` (delete)
  - `components/server-agent-api/src/server/agent_api/{actions.rs,control.rs,control/apply.rs,control/delegate.rs,manifest.rs}`
  - `contracts/agent-api-coverage.json`
  - `docs/agent-api.md`, `docs/configuration.md`
  - `web/src/delegation/{CreateSolDelegationToggle.tsx,DelegationSettings.tsx,SessionDelegationSection.tsx,solDelegation.test.ts,solDelegationApi.ts,solDelegationModel.ts,useCreateSolDelegation.ts,useDelegationPreferences.ts,useSessionSolDelegation.ts}` (delete)
  - `web/src/composerSheet/SessionBehaviorSections.tsx`, `web/src/ComposerSheet.tsx`, `web/src/MobileSettingsNavigation.tsx`, `web/src/desktop/RunConfigurationDialog.tsx`, `web/src/sessions/{CreateSessionDialog.tsx,createSessionSubmit.ts}`, `web/src/settings/{DesktopSettingsPrimitives.tsx,MobileSettingsRoutesView.tsx}`, `web/src/promptOrigin.ts`, `web/src/refusedMessage.ts`, `web/src/delegatedInputsBrowserConformance.tsx`, `web/src/delegationBrowserConformance.tsx`
- **goal**: Remove the Sol delegation Settings/Session/Create toggles, `session_sol_delegation` preference/delivery/gate modules, and `<system-reminder>` delegation delta injection, while preserving 100% of core Cowboy MCP delegation (`sessions.delegate`, `delegation_task:<child>`, `share_calls`, watches) and parent-side executor input projection (`690c2384c` + `DelegatedInputsStrip`, `DelegatedQuestionSheet`, `DelegatedInputRows`, `DelegationWaitLine`, `SessionAttention` input counts, and `delegatedInputsBrowserConformance.tsx` tests for parent-side inputs).
- **decided**:
  - Keep `SESSION_SOL_DELEGATION_PREFIX`, `SESSION_SOL_DELEGATION_DELIVERY_PREFIX`, and `SESSION_SOL_DELEGATION_REFUSALS_PREFIX` in `components/store/src/model/settings_keys.rs` session cleanup lists (do not delete them from `settings_keys.rs`).
  - Keep `session_api/creation_workspace.rs` and `session_context/fork/copy_creation.rs` helper modules so `create_machine_session` and `fork` remain under `structure-baseline.json` line limits; just remove their `sol_delegation` calls.
  - Keep `provider_refusal` / `cyber_flag` classification in `managed_calls/runner/outcome.rs` (that is general managed-call health, not Sol-toggle-specific); remove only the Sol delegation refusal-pause hook.
  - In `web/src/delegatedInputsBrowserConformance.tsx`, remove `SessionDelegationSectionView` test block while keeping all parent-side executor input tests intact.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: A core `690c2384c` parent-side executor input test fails due to an unexpected coupling to `sol_delegation`.

### `t5` — Remove legacy auto-review fallback prompts in `claude-code` & `codex` plugin runtimes

- **executor**: `codex/sol-6-2-medium` — small, self-contained edits inside `plugins/claude-code/runtime/` and `plugins/codex/runtime/`.
- **depends_on**: `[]`
- **owns**:
  - `plugins/claude-code/runtime/agent-calls.mjs`
  - `plugins/claude-code/runtime/agent-calls.test.mjs`
  - `plugins/claude-code/runtime/launch.test.mjs`
  - `plugins/codex/runtime/launch.mjs`
  - `plugins/codex/runtime/launch.test.mjs`
- **goal**: Replace the legacy multi-sentence auto-review `AGENT_CALLS_PROMPT` fallback in `claude-code` and `codex` runtimes with the neutral 1-line MCP pointer matching `plugins/review/contract.json` (no auto-review nudge), and add a unit test in `plugins/claude-code/runtime/launch.test.mjs` proving `exposedCommand("cowboy:review", skills)` and `nativeCommand("/cowboy:review ...", skills)` pass namespaced MCP skill commands cleanly.
- **decided**:
  - Neutral fallback text (exact):
    - Claude Code (`plugins/claude-code/runtime/agent-calls.mjs`): `"Cross-provider asks, reviews and delegation: use Cowboy MCP calls (help:'calls'; CLI fallback \`cowboy codex --help\`). Never run hidden \`codex exec\`, \`codex review\` or \`claude -p\`."`
    - Codex (`plugins/codex/runtime/launch.mjs`): `"Cross-provider asks, reviews and delegation: use Cowboy MCP calls (help:'calls'; CLI fallback \`cowboy claude --help\`). Never run hidden \`codex exec\`, \`codex review\` or \`claude -p\`."`
  - Do NOT bump `plugins/*/plugin.json` or `provider.json` versions or touch `components/registry.json` (plugin release is handled separately).
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: `plugins/claude-code/runtime/launch.mjs` rejects `/cowboy:<skill>` commands (if so, report the exact line so it can be decided).

---

## Wave 2 (After `t1` merges)

### `t2` — Controller Cowboy MCP Skills registry, `skills` preferences, `cowboy.skills.*` Read API, `review_routing` integration, and stateless `/cowboy:<skill>` bridge

- **executor**: `codex/sol-6-2-max` — spans `components/store`, `components/server-runtime`, `components/server-agent-api`, `components/server-routes`, `components/server-auth`, and `src/core/hub_events.rs`.
- **depends_on**: `["t1"]`
- **owns**:
  - `components/store/src/store/preferences.rs`
  - `components/store/src/store/preferences/skills.rs` (new)
  - `components/server-runtime/src/server/cowboy_skills.rs` and `components/server-runtime/src/server/cowboy_skills/**` (new: registry, `skills/{review,prepare-delegation,dispatch-plan}/SKILL.md`, `http.rs`, `bridge.rs`, `tests.rs`)
  - `components/server-runtime/src/server.rs`, `components/server-runtime/src/server/preferences.rs`, `components/server-runtime/src/server/background_jobs/dispatch.rs`
  - `components/server-runtime/src/server/managed_calls/selection.rs`, `selection/routing.rs`, `selection/rounds.rs`, `coordinator.rs`, `coordinator/review_routing.rs`, `coordinator/astra_gate.rs`, `coordinator/fable_gate.rs`
  - `components/server-agent-api/src/server/agent_api.rs`, `agent_api/skills_reads.rs` (new), `agent_api/actions.rs`, `agent_api/manifest.rs`, `agent_api/tests.rs`
  - `components/server-routes/src/lib.rs`
  - `components/server-auth/src/server/http_policy.rs`
  - `src/core.rs`, `src/core/hub_events.rs` (lightweight `available_commands` name tracking per session)
  - `contracts/agent-api-coverage.json`, `docs/agent-api.md`
- **goal**: Implement design D1, D2, D3, D4, and D6 (Controller side):
  1. Typed `SkillsConfig` (`ReviewSkillConfig`, `DelegationSkillConfig`) and `SKILLS_SCOPE = "skills"` in `components/store/src/store/preferences/` with strict validation, partial group update, `null` group reset, and forward-compatible defaults; enforce `owner_only_preference` for agent writes in `preferences.rs` & `actions.rs`.
  2. Built-in Cowboy MCP Skills registry (`review`, `prepare-delegation`, `dispatch-plan`) with static embedded `SKILL.md` files, deterministic SHA-256 digests, and `GET /api/cowboy-integration/skills` (authenticated owner route in `server-routes` + `http_policy.rs`).
  3. Agent Read API `cowboy.skills.{list,get,read,config,load,prompt}` in `agent_api/skills_reads.rs` + Blitz manifest + `"skills"` help topic.
  4. Wire `managed_calls/selection.rs`, `coordinator/review_routing.rs`, `astra_gate.rs`, and `fable_gate.rs` to read the owner's `skills.review` config (while preserving backward-compatible deserialization of legacy `CallsPolicyWire.review` and `CallsOverride.review`). Rewrite `selection::GUIDANCE` to be neutral with zero auto-review nudge.
  5. Track latest session `availableCommands` names in `Hub` on `available_commands_update`, and add the stateless owner-only `/cowboy:<skill>` dispatch bridge (`cowboy_skills::bridge`) in `dispatch.rs` (active only when `availableCommands` does not already list `cowboy:<id>`).
- **decided**:
  - Keep `CallsPolicyWire.review` and `CallsOverride.review` accepted on deserialize in `agent_tools.rs` (do not break existing SQLite rows).
  - `skills.review` config takes precedence over legacy `ReviewPreferences` for automatic routing, round caps, and `explicit_only` gate checks; fallback to `models/routing.json` if a configured tier has no runnable match on the target provider.
  - Keep `SessionHost::call` and `classify_route` within `tools/structure-baseline.json` limits by routing `"skills.*"` to `skills_reads::read(...)`.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: `tools/structure-baseline.json` blocks a required hook without a clean helper extraction, or an existing `astra_gate`/`fable_gate` test contract conflicts with the `explicit_only` semantics.

---

## Wave 3 (Parallel, after `t2` merges)

### `t3` — Web UI: `Settings → Cowboy Integration`, remove Review Settings from `Agent behavior`/Session `Tools`, and Composer `/cowboy:<skill>` picker

- **executor**: `codex/sol-6-2-medium` — implements the fully specified UI layout using existing Cowboy Settings primitives (`DesktopPanel`, `DesktopSettingsRow`, `MobileSettingsRoute`) and standard Web hooks/tests.
- **depends_on**: `["t2"]`
- **owns**:
  - `web/src/integration/**` (new: `CowboyIntegrationSettings.tsx`, `ReviewSkillConfigEditor.tsx`, `DelegationSkillConfigEditor.tsx`, `SkillCandidateListEditor.tsx`, `cowboySkillsApi.ts`, `cowboySkillsModel.ts`, `useCowboySkills.ts`, `cowboySkills.test.ts`)
  - `web/src/desktop/controlCenterTabs.ts`
  - `web/src/SettingsShell.tsx`
  - `web/src/settings/DesktopSettingsPrimitives.tsx`, `web/src/settings/MobileSettingsRoutesView.tsx`, `web/src/MobileSettingsNavigation.tsx`
  - `web/src/AgentToolsPanel.tsx`, `web/src/agentTools/AgentToolsPrimitives.tsx`, `web/src/ReviewRoutingTable.tsx` (remove or stop rendering from Settings), `web/src/agentTools.ts`
  - `web/src/Composer.tsx`, `web/src/promptOrigin.ts`, `web/src/refusedMessage.ts`
  - Affected Web tests under `web/src/` (`appSettings.test.ts`, `desktop/controlCenterTabs*`, `agentTools*`, `promptOrigin*`)
- **goal**: Implement design §4 and D6 (Web side):
  1. Add `Settings → Cowboy Integration` tab (Desktop `CONTROL_CENTER_TABS` shortcut `"9"`) and Mobile route (`id="integration"`).
  2. Display all Cowboy MCP Skills (`/cowboy:review`, `/cowboy:prepare-delegation`, `/cowboy:dispatch-plan`), expandable read-only `SKILL.md` preview with URI/digest, and full structured Config editors for `review` and `delegation` backed by `GET /api/cowboy-integration/skills` + CAS `PUT /api/preferences` (`scope: "skills"`), with per-group Reset to defaults and conflict reload handling.
  3. Remove `ReviewPreferenceRows` and `ReviewRoutingTable` from `AgentToolsEditor` (both global `Agent behavior` and per-session `Tools`) while leaving `Code & diff` (`ReviewSettingsContent`) untouched and keeping `CallsPolicy.review` optional in TS types for wire compatibility.
  4. Merge Cowboy MCP Skills (`cowboy:<id>`) into the Composer `/` picker in `Composer.tsx`, deduplicating against provider-advertised `availableCommands`.
  5. Strip the deterministic trailing `<cowboy-skill id="...">...</cowboy-skill>` block in `promptOrigin.ts` and `refusedMessage.ts` so user chat bubbles show only `/cowboy:<id> ...`.
- **decided**:
  - Keep existing `CONTROL_CENTER_TABS` shortcuts `1`–`8` unchanged; `"integration"` uses `"9"`.
  - Use Cowboy's existing MUI primitives and spacing tokens; zero new npm dependencies.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: Any existing browser conformance suite hardcodes `ReviewPreferenceRows` or exact `CONTROL_CENTER_TABS.length` in a way that needs an architectural call.

### `t4` — `src/agent_mcp.rs` SEP-2640 (`io.modelcontextprotocol/skills`) + MCP Prompts + `skill://` resource reads

- **executor**: `codex/sol-6-2-medium` — focused, self-contained Rust MCP protocol extension inside `src/agent_mcp.rs` with unit tests.
- **depends_on**: `["t2"]`
- **owns**:
  - `src/agent_mcp.rs`
  - `src/agent_mcp/skills.rs` (optional new submodule if needed to keep functions under 150 lines)
- **goal**: Implement design D5 in `cowboy mcp` (`src/agent_mcp.rs`):
  1. In `initialize` (when `enabled == true`), advertise `"prompts": {}` and `"extensions": { "io.modelcontextprotocol/skills": {} }` in `capabilities`.
  2. Handle `skills/list` → calls Controller `cowboy.skills.list()` via existing `Action::AgentRead`, returning `{ skills, ttlMs, cacheScope }` (empty `skills: []` when disabled).
  3. Handle `skills/get` → validates `params.uri`, calls `cowboy.skills.get(uri)`, returning `{ skill, ttlMs, cacheScope }` or JSON-RPC `-32002` if not found.
  4. Extend `resources/read` to serve `skill://<id>/SKILL.md`, `skill://<id>/config.json`, and `cowboy://skills/<id>/config` via `cowboy.skills.read(uri)`, keeping `resources/list` lean (`[cowboy://sdk/v1]`).
  5. Handle `prompts/list` and `prompts/get` via `cowboy.skills.list()` and `cowboy.skills.prompt(name, arguments)`.
  6. Add unit tests covering `initialize` capabilities, `skills/list`, `skills/get`, `resources/read` (`skill://` + `cowboy://sdk/v1`), `prompts/list`, `prompts/get`, and disabled-surface behavior.
- **decided**:
  - Do NOT modify `components/wire/src` or `Action` enum; use `Action::AgentRead` with `cowboy.skills.*` JS snippets (same pattern as `discover()` for `cowboy://sdk/v1`).
  - Pass `uri` / `name` / `arguments` serialized via `serde_json::to_string` so no injection is possible.
- **verify**:
  - `nix develop -c just check-compact`
- **stop_only_if**: `src/agent_mcp.rs` requires a wire change to reach `cowboy.skills.*`.
