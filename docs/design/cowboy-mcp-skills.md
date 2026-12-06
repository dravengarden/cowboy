# Cowboy MCP Skills and Universal Skills over MCP

Status: design, revision 1 (2026-12-06).

Supersedes [`sol-delegation-preference.md`](sol-delegation-preference.md) and
replaces per-agent Review Settings in `Agent behavior` / Session `Tools` with
configurable Cowboy MCP Skills surfaced under `Settings → Cowboy Integration`.

---

## 1. Normative Design Principles (Cowboy MCP Skills)

Every Cowboy-provided workflow (code/design review, task planning and
delegation, and future Cowboy workflows) obeys five normative rules:

1. **Zero-impact by default.** Cowboy never injects workflow policies or
   `<system-reminder>` deltas into ordinary session prompts, never alters a
   session's system prompt when the owner edits configuration, and never nudges
   an agent to run reviews or delegations on its own. An ordinary session pays
   zero extra prompt tokens and suffers zero prompt-cache misses.
2. **Explicit skill invocation (unless a repo's own `AGENTS.md` opts in).**
   Review and delegation workflows activate only when the owner explicitly
   invokes a Cowboy skill (for example `/cowboy:review`,
   `/cowboy:prepare-delegation`, `/cowboy:dispatch-plan`, or explicitly asks in
   their prompt) — or when a repository's own `AGENTS.md` defines a project
   review policy that the agent follows.
3. **Core Cowboy MCP capabilities and linkage remain first-class.** Moving
   usage to explicit skills never removes Cowboy's underlying MCP primitives or
   session relationships. Core delegation and linkage (`sessions.delegate`,
   `delegation_task:<child>`, parent completion watches, `DelegationWaitLine`,
   parent-side executor input/approval projection, `share_calls`) and core
   managed calls (`review.start`, `calls.start`, `calls.capabilities`) stay
   resident as Cowboy MCP's mechanism layer. Skills are the strategy and
   invocation layer above them.
4. **Skill Config sets defaults and priority policies only — the user's prompt
   always wins.** Strict precedence for every Cowboy skill:
   `Explicit user prompt > Skill Config (defaults & priority policies) > Built-in skill fallback`.
   Config never overrides an explicit user requirement in the prompt (model,
   effort, provider, reviewer, executor, round count, quota override, or scope).
   Models excluded from automatic selection (such as `codex/astra:max` or
   `claude-code/fable:*`) are declared in `explicit_only`: automatic routing
   skips them, and an explicit user request in the prompt takes precedence.
5. **Universal Skills over MCP, native-first per Provider.** Cowboy serves its
   skills over MCP using the accepted MCP Skills Extension **SEP-2640**
   (`io.modelcontextprotocol/skills`) plus standard MCP Prompts and batched
   `cowboy_read` helpers (`cowboy.skills.*`). Static skill bodies (`SKILL.md`)
   are separated from mutable user Config (`cowboy.skills.config(id)` /
   `skill://<id>/config.json`) so Config edits never change `SKILL.md`'s
   SHA-256 digest, never trigger per-version re-approval churn, and never
   invalidate prompt caches.

---

## 2. Empirical Provider Capability Matrix (Measured 2026-12-06)

Pinned Cowboy Provider packages and live binary probes on Hawk/OVH:

| Provider (pinned) | Native SEP-2640 (`io.modelcontextprotocol/skills`) | Native MCP `prompts/list` & `resources/read` | Optimal delivery & token efficiency |
| --- | --- | --- | --- |
| **Claude Code** (`anthropic-claude-code` `2.1.333`, `claude-agent-acp` `0.114.0`) | **Supported (beta since `2.1.331`)**. Exposes server skills as `/<server>:<skill>` (`/cowboy:<skill>`) with lazy `resources/read` and per-version SHA-256 digest verification. | Supported (`prompts/list`, `resources/read`). | **Native SEP-2640** once the Machine binary carries `agent_mcp.rs` SEP-2640 support. Keeping `SKILL.md` static guarantees a constant SHA-256 digest (zero re-approval prompts on Config edit). Prior to Machine activation, the stateless Composer/Controller `/cowboy:<skill>` bridge provides identical UX. |
| **Codex** (`openai-codex` `0.173.0`, `codex-acp` `2.13.0`) | **Not yet** (`planned` in `modelcontextprotocol/ext-skills` host matrix; `skill://` strings in `0.173.0` are Codex's internal cloud/executor skill packages). | Binary calls `tools/list`, `resources/list`, `prompts/list`, `resources/templates/list`; exposes `list_mcp_resources` and `read_mcp_resource`. | **Stateless explicit `/cowboy:<skill>` bridge** on owner turns starting with `/cowboy:<skill>` → instructs one single batched `cowboy_read` call (`cowboy.skills.load("<id>")`) that returns both `SKILL.md` and resolved live `config` in 1 round-trip (~0 tokens on ordinary turns). Automatically yields to native SEP-2640 once Codex advertises `cowboy:<skill>` in `availableCommands`. |
| **Antigravity** (`google-antigravity-cli` `1.5.22`, Remote `antigravity-acp` & Native mode) | **Not yet**. | Binary has `prompts/list`, `prompts/get`, `resources/list`, `resources/read` (`list_resources` / `read_resource` built-in). | **Same stateless explicit `/cowboy:<skill>` bridge** → 1 single `cowboy_read` call (`cowboy.skills.load("<id>")`). Works identically in frozen Remote mode (zero changes to `antigravity-acp`) and upcoming Native mode. Automatically yields if Antigravity adopts SEP-2640. |

### Why this is optimal for every Provider

- **Ordinary turns**: **0 tokens** added to system prompt, **0** `<system-reminder>` blocks, **0** extra MCP calls.
- **Explicit skill turn (Claude Code native SEP-2640)**: Native `/cowboy:<skill>` loads static `skill://<id>/SKILL.md` via `resources/read`, then reads live defaults with one tiny `cowboy_read` (`cowboy.skills.config("<id>")`).
- **Explicit skill turn (Codex / Antigravity / pre-Machine Claude)**: Composer offers the exact same `/cowboy:<skill>` slash commands; Controller appends a stateless 2-line `<cowboy-skill id="...">` pointer block ONLY on that owner turn, and the agent fetches `SKILL.md` + live `config` together in **1 single `cowboy_read` call** (`cowboy.skills.load("<id>")`).
- **Config edits**: Mutate only Controller's durable `preferences` scope `"skills"`. Zero filesystem sync across Hawk/OVH/Falcon, zero `SKILL.md` digest churn, zero prompt-cache miss.

---

## 3. Architecture & Contracts

### D1. Cowboy MCP Skills Registry (Controller-owned)

A new Controller module `components/server-runtime/src/server/cowboy_skills/`
owns the built-in Cowboy MCP skills registry, static `SKILL.md` documents,
SHA-256 digests, config schemas, and config validation/resolution.

Initial built-in skills (namespaced `/cowboy:<id>`):

| Skill ID | Slash command | Config group | Purpose |
| --- | --- | --- | --- |
| `review` | `/cowboy:review` | `review` | On-demand code review, design review, or read-only analysis via Cowboy managed calls (`review.start` / `calls.start`). |
| `prepare-delegation` | `/cowboy:prepare-delegation` | `delegation` | Produce a decision-complete, orthogonal task plan for delegation, applying `delegation` defaults & priority policies unless overridden by the user's prompt. |
| `dispatch-plan` | `/cowboy:dispatch-plan` | `delegation` | Execute an approved plan (or single well-specified task) via core Cowboy MCP `sessions.delegate`, watching completion durably and surfacing executor approvals in the parent. |

Each built-in skill definition has:
- `id`: kebab-case identifier (`review`, `prepare-delegation`, `dispatch-plan`).
- `slash_command`: `cowboy:<id>` (displayed as `/cowboy:<id>`).
- `config_group`: `"review"` or `"delegation"` (so `prepare-delegation` and `dispatch-plan` share one `delegation` config without duplication).
- `name`, `description`: frontmatter fields (short, static).
- `skill_md`: static Markdown body (embedded via `include_str!`, never mutated by user config).
- `uri`: `skill://<id>/SKILL.md`.
- `digest`: `sha256:<64-hex>` computed deterministically over `skill_md` UTF-8 bytes.
- `size`: exact byte length of `skill_md`.

Every built-in `SKILL.md` begins with the normative precedence banner:
> Any explicit instruction in the user's prompt (model, effort, provider,
> reviewer, executor, scope, round limit, or quota override) **always takes
> precedence** over the skill's configured defaults and priority policies.

### D2. Skill Config Storage (`preferences` scope `"skills"`)

Stored in the existing owner-scoped durable preferences store
(`components/store/src/store/preferences.rs`, CAS `expected_revision`, replay
receipts):

- Scope name: `SKILLS_SCOPE = "skills"`.
- Write boundary: **owner-only**. Agent API `preferences.update` refuses
  `scope == "skills"` with `owner_only_preference`. Agents may read it freely
  via `cowboy.skills.config(id)` or `cowboy.preferences.get("skills")`.
- Partial update semantics: `changes` is an object whose keys are valid config
  groups (`"review"` and/or `"delegation"`). Omitted groups retain their stored
  value; passing `null` for a group resets that group to built-in defaults.
- Forward-compatible decode: missing fields in stored JSON fill from built-in
  defaults so adding future config fields never breaks older stored rows.

#### `review` Config Schema (Defaults & Priority Policies)

```json
{
  "tiers": {
    "routine": [
      { "provider": "codex", "family": "sol", "effort": "max" },
      { "provider": "claude-code", "family": "opus", "effort": "high" },
      { "provider": "antigravity", "family": "gemini-neon", "effort": "high" }
    ],
    "high": [
      { "provider": "codex", "family": "sol", "effort": "max" },
      { "provider": "claude-code", "family": "opus", "effort": "max" },
      { "provider": "antigravity", "family": "gemini-neon", "effort": "xhigh" }
    ],
    "design": [
      { "provider": "codex", "family": "sol", "effort": "max" },
      { "provider": "claude-code", "family": "opus", "effort": "max" },
      { "provider": "antigravity", "family": "gemini-neon", "effort": "xhigh" }
    ],
    "analysis": [
      { "provider": "codex", "family": "sol", "effort": "medium" },
      { "provider": "claude-code", "family": "sonnet", "effort": "medium" },
      { "provider": "antigravity", "family": "gemini-hydrogen", "effort": "high" }
    ]
  },
  "quota_conserve_threshold_percent": 20,
  "quota_conserve_tiers": {
    "routine": [
      { "provider": "codex", "family": "sol", "effort": "medium" },
      { "provider": "claude-code", "family": "opus", "effort": "default" },
      { "provider": "antigravity", "family": "gemini-hydrogen", "effort": "high" }
    ]
  },
  "avoid_same_family": true,
  "explicit_only": [
    { "provider": "codex", "family": "astra", "effort": "max" },
    { "provider": "claude-code", "family": "fable", "effort": "*" }
  ],
  "refusal_fallback_order": ["antigravity", "claude-code", "codex"],
  "rounds": {
    "routine_max": 1,
    "high_max": 3,
    "stop_when_no_high_findings": true
  },
  "default_skip_categories": [
    "docs",
    "copy_or_minor_ui",
    "test_only",
    "exploratory"
  ],
  "default_high_risk_areas": [
    "networking_routing",
    "deploy_activation_rollback",
    "auth_access_credentials",
    "schema_storage_migrations",
    "destructive_deletion"
  ]
}
```

Validation bounds:
- Candidate entry: `provider` in `["codex", "claude-code", "antigravity"]`,
  `family` in `["sol", "astra", "luna", "opus", "fable", "sonnet", "gemini-neon", "gemini-hydrogen"]`,
  `effort` in `["default", "low", "medium", "high", "xhigh", "max", "*"]` (`"*"` allowed only in `explicit_only`).
- Each tier list: 0..=12 unique entries; `explicit_only`: 0..=16 unique entries.
- `quota_conserve_threshold_percent`: integer `0..=100` (`0` disables quota-conserve downgrade).
- `refusal_fallback_order`: 0..=6 unique provider IDs.
- `rounds.routine_max`: `1..=6`; `rounds.high_max`: `1..=6`.
- `default_skip_categories`, `default_high_risk_areas`: 0..=16 bounded slugs (`^[a-z0-9_-]{1,48}$`).

#### `delegation` Config Schema (Defaults & Priority Policies)

```json
{
  "executors": {
    "simple": [
      { "provider": "codex", "family": "sol", "effort": "medium" }
    ],
    "standard": [
      { "provider": "codex", "family": "sol", "effort": "medium" },
      { "provider": "antigravity", "family": "gemini-neon", "effort": "high" }
    ],
    "complex": [
      { "provider": "codex", "family": "sol", "effort": "max" },
      { "provider": "antigravity", "family": "gemini-neon", "effort": "xhigh" }
    ]
  },
  "explicit_only": [
    { "provider": "codex", "family": "astra", "effort": "*" },
    { "provider": "claude-code", "family": "fable", "effort": "*" }
  ],
  "keep_in_planner": [
    "visual_ui_ux_design",
    "product_and_scope_decisions",
    "human_in_the_loop_approvals_or_logins",
    "final_integration_and_acceptance"
  ],
  "quota_min_remaining_percent": 1,
  "default_max_parallel": 3,
  "refusal_fallback": "switch_executor_then_planner",
  "post_delivery_review": "off"
}
```

Validation bounds:
- `executors.{simple,standard,complex}`: 0..=12 unique candidate entries (same vocabulary as `review`, no `"*"` effort).
- `explicit_only`: 0..=16 unique candidate entries (`"*"` effort allowed).
- `keep_in_planner`: 0..=16 bounded slugs (`^[a-z0-9_-]{1,48}$`).
- `quota_min_remaining_percent`: integer `0..=100` (applies only to automatic executor selection; bypassed when the user's prompt explicitly names that executor).
- `default_max_parallel`: integer `1..=8`.
- `refusal_fallback`: `"switch_executor_then_planner" | "return_to_planner" | "ask_owner"`.
- `post_delivery_review`: `"off" | "high_risk_only" | "always"`.

### D3. Controller Review Routing Integration & Backward Compatibility

- **Legacy `AgentTools` / `SessionTools` deserialization preserved**:
  `CallsPolicyWire.review` and `CallsOverride.review` remain accepted by serde
  (`#[serde(deny_unknown_fields)]` stays rollback-safe for all existing SQLite
  rows and older Web clients).
- **Authoritative review preference source**:
  `managed_calls/coordinator/review_routing.rs` and `selection.rs` load the
  owner's `preferences("skills").review` config (falling back to built-in
  defaults when unset):
  - When `review.start` / `calls.start` **omits `preset`**: Controller ranks
    runnable presets for the target provider using the configured tier list
    (`routine`, `high`, `design`, `analysis`), applying `quota_conserve_tiers`
    when the target account's cached minimum remaining window is strictly below
    `quota_conserve_threshold_percent`, skipping entries matching
    `explicit_only`, and excluding the caller's own model family when
    `avoid_same_family` is true (still enforcing the existing `same_model`
    safety rule). If no configured row matches the provider's runnable presets,
    it falls back to `models/routing.json`.
  - When `review.start` / `calls.start` passes an **explicit `preset`**:
    - `astra_gate` and `fable_gate` check `skills.review.explicit_only` first:
      if the owner removed `codex/astra:max` or `claude-code/fable:*` from
      `explicit_only` (or placed it in their automatic tier priority), it is
      admitted without prompting. If it remains in `explicit_only`, the
      existing chat-intent check (`owner_explicitly_requested_*`) lets an
      explicit user prompt pass immediately while still guarding against
      unrequested agent escalations.
  - Round caps (`rounds.routine_max`, `rounds.high_max`) come from
    `skills.review.rounds` (still clamped to safe server bounds `1..=6`).
- **Remove auto-review nudges**:
  - `selection::GUIDANCE` (`calls.capabilities().review_selection`) is rewritten
    so it describes review invocation and routing rules neutrally WITHOUT
    telling agents to automatically run reviews before reporting.
  - `plugins/claude-code/runtime/agent-calls.mjs` and
    `plugins/codex/runtime/launch.mjs` replace their legacy multi-sentence
    auto-review `AGENT_CALLS_PROMPT` fallback with the neutral 1-line MCP
    pointer already used in `plugins/review/contract.json`.

### D4. Agent Read API (`cowboy.skills.*`) & HTTP API

#### Agent Read API (`components/server-agent-api/`)
Exposed under `cowboy.skills` in `SessionHost::call` and registered in
`manifest.rs` (new help topic `"skills"`):

- `cowboy.skills.list()` → SEP-2640 compliant catalog `{ skills: Skill[], prompts: PromptMeta[], ttlMs: 300000, cacheScope: "private" }` (static `uri`, `frontmatter`, `resources: [{ uri, digest, size }]`).
- `cowboy.skills.get(uri_or_id)` → `{ skill: Skill, ttlMs: 300000, cacheScope: "private" }`.
- `cowboy.skills.read(uri_or_id)` → `{ uri, mimeType, text }` for `skill://<id>/SKILL.md` (exact static bytes matching `digest`) or `skill://<id>/config.json` / `cowboy://skills/<id>/config` (live resolved JSON for the skill's `config_group`).
- `cowboy.skills.config(group_or_skill_id)` → `{ group, revision, config, defaults_applied }` (live resolved config JSON for `"review"` or `"delegation"`).
- `cowboy.skills.load(id)` → `{ id, slash_command, uri, digest, skill_md, config_group, config_revision, config }` — **1-round-trip batched read** optimized for Codex and Antigravity.
- `cowboy.skills.prompt(name, args?)` → standard MCP `prompts/get` payload `{ description, messages: [{ role: "user", content: { type: "text", text } }] }`.

#### HTTP API (`components/server-routes/` & `components/server-auth/`)
- `GET /api/cowboy-integration/skills` (authenticated product owner route,
  classified alongside `/api/preferences` in `http_policy.rs`):
  returns `{ revision, skills: [{ id, slash_command, name, description, config_group, uri, digest, size, skill_md }], configs: { review, delegation }, defaults: { review, delegation }, choices: { providers, families, efforts, skip_categories, high_risk_areas, keep_in_planner, refusal_fallbacks, post_delivery_reviews } }`.
- Config mutations reuse the existing durable CAS endpoint:
  `PUT /api/preferences` with `{ scope: "skills", expected_revision, changes: { review?: ..., delegation?: ... } }` (and `GET /api/preferences/skills`).

### D5. Universal Skills over MCP in `src/agent_mcp.rs` (Zero Wire Churn)

`src/agent_mcp.rs` implements SEP-2640 + MCP Prompts by calling Controller's
`cowboy.skills.*` read operations through the existing `Action::AgentRead`
gateway path (no new `components/wire/src` variants):

1. `initialize` (when `enabled == true`):
   ```json
   "capabilities": {
     "tools": {},
     "resources": {},
     "prompts": {},
     "extensions": {
       "io.modelcontextprotocol/skills": {}
     },
     "experimental": { ... }
   }
   ```
2. `skills/list` → calls `cowboy.skills.list()`, returns `{ skills, ttlMs, cacheScope }`.
3. `skills/get` → validates `params.uri`, calls `cowboy.skills.get(uri)`, returns `{ skill, ttlMs, cacheScope }` (JSON-RPC `-32002` when unknown).
4. `resources/read`:
   - `cowboy://sdk/v1` → unchanged.
   - `skill://<id>/SKILL.md`, `skill://<id>/config.json`, `cowboy://skills/<id>/config` → calls `cowboy.skills.read(uri)`, returns `{ contents: [{ uri, mimeType, text }] }`.
   - `resources/list` remains lean (`[cowboy://sdk/v1]`) so MCP clients that dump `resources/list` into context incur zero extra tokens.
5. `prompts/list` → returns MCP `Prompt[]` from `cowboy.skills.list().prompts` (`name: "<id>"`, `description`, optional `arguments: [{ name: "request", description: "Explicit instructions (always override defaults)", required: false }]`).
6. `prompts/get` → calls `cowboy.skills.prompt(name, arguments)`.

### D6. Stateless Explicit `/cowboy:<skill>` Composer & Controller Bridge

Provides identical `/cowboy:<skill>` UX on Codex, Antigravity (Remote + Native),
and pre-Machine Claude Code with **zero per-session state machine**:

1. **Composer `/` picker (`web/`)**:
   - Fetches `/api/cowboy-integration/skills` once (cached in a lightweight
     module store).
   - Merges built-in Cowboy skills as `{ name: "cowboy:<id>", description }`
     into the Composer's slash completion list, **deduplicating** any entry
     whose `name` is already present in `timelineState.availableCommands` (so
     native SEP-2640 Claude Code never shows duplicate items).
2. **Controller dispatch (`components/server-runtime/src/server/background_jobs/dispatch.rs`)**:
   - Pure stateless helper `cowboy_skills::bridge::expand_owner_prompt(...)`:
   - Runs ONLY when:
     - `dispatch_origin == DeliveryOrigin::Owner` (never on notices, executors,
       or system prompts);
     - The first text block starts with `/cowboy:<id>` (followed by end-of-text
       or whitespace) matching a registered built-in skill;
     - The session's latest observed `availableCommands` does **NOT** already
       contain `cowboy:<id>` (so once Claude Code / Codex / Antigravity
       advertises native SEP-2640 `cowboy:<id>`, the bridge is a no-op!).
   - Leaves block 0 (the user's verbatim `/cowboy:<id> ...` message) untouched
     and appends one deterministic trailing text block:
     ```text
     <cowboy-skill id="review">
     Invoke Cowboy MCP skill "review": call cowboy_read({code:'return await cowboy.skills.load("review")'}) once, then follow its skill_md and config. Any explicit instruction in the user's message above always overrides skill defaults.
     </cowboy-skill>
     ```
   - `web/src/promptOrigin.ts` strips only that exact trailing
     `<cowboy-skill id="...">...</cowboy-skill>` block when rendering user
     bubbles or restoring refused prompts, so the user always sees their clean
     `/cowboy:<id> ...` text.

### D7. Removal of Sol Delegation Settings/Delta (Preserving Core MCP Delegation)

Removed cleanly (commits `beec6df28`–`319c531f2` Sol-preference layer):
- `src/sol_delegation_delivery.rs` and its hooks in `src/core.rs`,
  `src/core/clear_conversation.rs`, `src/core/hub_events.rs`,
  `src/core/hub_queue/retry.rs`, `src/session_context.rs`, `dispatch.rs`,
  `rollover.rs`.
- `components/server-runtime/src/server/sol_delegation.rs` and `sol_delegation/*`.
- `components/server-agent-api/src/server/agent_api/control/sol_delegation.rs`,
  `sessions.sol_delegation` / `sessions.sol_delegation_set`, `sol_delegation`
  request field on session creation, and Sol gate calls inside
  `control/delegate.rs`.
- `GET|PUT /api/sessions/{id}/sol-delegation` route and `DELEGATION_SCOPE`
  (`prefer_sol_for_new_sessions`) preference scope.
- `delegation.codex_min_remaining_percent` and
  `delegation.sol_max_active_per_parent` Service config keys (those defaults now
  live in `skills.delegation` Config).
- Web Sol delegation settings/session/create UI (`DelegationSettings.tsx`,
  `SessionDelegationSection.tsx`, `CreateSolDelegationToggle.tsx`,
  `solDelegation*.ts`, `useCreateSolDelegation.ts`,
  `useDelegationPreferences.ts`, `useSessionSolDelegation.ts`).

**Explicitly preserved (core Cowboy MCP delegation & linkage):**
- `sessions.delegate`, `delegation_task:<child>`, `EXECUTOR_CONTRACT_V3`,
  `share_calls`, delegation watch settlement, `DelegationWaitLine`.
- All of commit `690c2384c` + parent-side executor inputs UI
  (`DelegatedInputsStrip.tsx`, `DelegatedQuestionSheet.tsx`,
  `DelegatedInputRows.tsx`, `delegatedInputsModel.ts`,
  `inputFocusFragment.ts`, `useDelegatedInputs.ts`, `useInputFocusFragment.ts`,
  `delegatedInputsBrowserConformance.tsx`, `SessionAttention` input counts).
- `SESSION_SOL_DELEGATION_*` key prefixes remain in `settings_keys.rs`
  cleanup lists so any existing rows written under `85028fe8c` are garbage-collected
  when those sessions are deleted.

---

## 4. `Settings → Cowboy Integration` UI Specification

Follows Cowboy's existing `DesktopPanel`, `DesktopSettingsRow`,
`MobileSettingsRoute`, and MUI primitives — high density, keyboard-accessible,
and consistent on Desktop and Mobile:

1. **Navigation entry**:
   - **Desktop (`CONTROL_CENTER_TABS`)**: Add `{ value: "integration", label: "Cowboy Integration", shortcut: "9" }` (keeps shortcuts `1`–`8` unchanged).
   - **Mobile (`MobileSettingsSection`)**: Add route `id="integration"`, title `"Cowboy Integration"`, description `"Cowboy MCP skills and default policies"`, placed right under `"Agent behavior"` (replacing `"Delegation"`).
2. **Removed from existing Settings**:
   - Remove `"Delegation"` mobile route and `DesktopDelegationPanel`.
   - Remove `SessionDelegationSection` from Session Settings / Desktop Tools.
   - Remove `CreateSolDelegationToggle` from `CreateSessionDialog`.
   - Remove `ReviewPreferenceRows` and `ReviewRoutingTable` from `AgentToolsEditor`
     (both `Settings → Agent behavior` and per-session `Tools`).
   - Keep `Settings → Code & diff` (`ReviewSettingsContent`) untouched.
3. **`Cowboy Integration` page layout**:
   - **Principle banner** (compact `caption` text):
     `Cowboy MCP skills run only when explicitly invoked (/cowboy:<skill>). Config sets defaults and priority policies — explicit requirements in your prompt always win.`
   - **Cowboy Skills directory**:
     - Cards/rows for each registered skill (`review`, `prepare-delegation`, `dispatch-plan`):
       - Title, `/cowboy:<id>` monospace `Chip`, short description, config group badge (`review` / `delegation`), and a `"View SKILL.md"` toggle showing the read-only Markdown body + `uri` / short SHA-256 digest.
   - **Skill Config panels** (two clean sections, each with its own `"Reset to defaults"` button and optimistic/CAS save feedback):
     - **Review Skill Config (`review`)**:
       - Tier priority editors (`Routine`, `High risk`, `Design review`, `Analysis`): ordered list of `Provider / Family / Effort` chips/rows with Move Up, Move Down, Remove, and Add candidate controls.
       - Quota-conserve threshold (`0–100%` numeric/select) + Routine quota-conserve fallback list.
       - `Avoid same model family` switch.
       - `Explicit-only models` list (models skipped during automatic selection, honored when explicitly named in the user's prompt).
       - `Refusal fallback provider order` reorderable list.
       - Default round limits (`Routine max rounds`, `High-risk max rounds`, `Stop when no critical/high findings` switch).
       - Default skip categories & high-risk areas multi-select chips.
     - **Delegation Skill Config (`delegation`, shared by `prepare-delegation` & `dispatch-plan`)**:
       - Executor priority editors by complexity (`Simple`, `Standard`, `Complex`): ordered `Provider / Family / Effort` lists.
       - `Explicit-only models` list.
       - `Keep in planner by default` category chips (visual UI/UX design, product decisions, approvals/logins, integration/acceptance).
       - `Quota threshold for auto-selection` (`0–100%`, default `1%`, caption noting explicit prompt requests bypass it).
       - `Default max parallel tasks` (`1–8`, default `3`).
       - `Refusal fallback` select (`Switch executor, then planner` / `Return to planner` / `Ask owner`).
       - `Post-delivery review` select (`Off` / `High-risk only` / `Always`).

---

## 5. Rollout & Release Boundary

- **Controller + Web release (`.#cowboy-controller-release`, `.#cowboy-web-release`)**:
  Ships Wave 1–3 (`t1`, `t2`, `t3`). Immediately removes Sol delegation toggles
  & old Review Settings, launches `Settings → Cowboy Integration`, activates
  `review` & `delegation` Skill Configs, wires `review_routing`, and delivers
  `/cowboy:<skill>` across Claude Code, Codex, and Antigravity with **zero
  active session recycling**.
- **Machine / Plugin release (separate explicit maintenance boundary)**:
  `t4` (`src/agent_mcp.rs` SEP-2640 + MCP Prompts) and `t5` (neutralized
  fallback guidance in `claude-code` & `codex` plugin runtimes) merge clean on
  `main` with zero `components/wire/src` changes and take effect at the next
  scheduled Machine / Plugin release.
