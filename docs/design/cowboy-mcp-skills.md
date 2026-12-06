# Cowboy MCP Skills and Universal Skills over MCP

Status: design, revision 3 (2026-12-06), after high-risk design reviews
`call-826dbe6cc81c172789b25001` (Rev 1 → 2, 27 findings) and
`call-3b1e614ca70a66905f2bbd17` (Rev 2 → 3, 22 findings; all resolved in §0).

Supersedes [`sol-delegation-preference.md`](sol-delegation-preference.md) and
replaces per-agent Review Settings in `Agent behavior` / Session `Tools` with
configurable Cowboy MCP Skills surfaced under `Settings → Cowboy Integration`.

---

## 0. Review Record

### Round 2 → Revision 3 (`call-3b1e614ca70a66905f2bbd17`, Codex Sol Max, 13 high, 9 medium)

| # | Severity | Finding summary | Resolution |
| --- | --- | --- | --- |
| R2-1 | high | Removing admission gates while legacy Sol guidance remains in active contexts | D7: retain `sol_delegation/gate` enforcement exclusively for sessions whose persisted `session_sol_delegation:<id>` was `enabled: true` until Clear/rollover; no new session can ever enable it |
| R2-2 | high | Existing model gates cannot authorize arbitrary `explicit_only` entries | D3: add one general verified-owner-intent check `owner_explicitly_requested_candidate()` reusing `fable_gate`'s prompt-text/negation scanner for ANY configured `explicit_only` entry; preserve `astra_gate`'s `Allow once` UI path for `codex/astra:max` |
| R2-3 | high | Falling back to built-in defaults on DB read error is not fail-closed | D2/D3: distinguish confirmed absent preference (`Ok(None)`) from storage/decode error (`Err`); storage or decode errors on owner restrictions fail closed (`preferences_unavailable`) rather than substituting less-restrictive built-in defaults |
| R2-4 | high | Scope-wide revision cutover discards legacy review settings when editing delegation | D2/D3: cutover is keyed to the `"review"` group key presence (`values.get("review").is_some()`), NOT scope revision; saving `delegation` leaves `"review"` absent and preserves the full legacy `ReviewPreferences` (`claude`, `gpt`, `claude_effort`, `gpt_effort`) verbatim until the owner explicitly saves `review` |
| R2-5 | high | Named non-`explicit_only` preset bypassed routine-tier strength & high-risk reason rules | D3: preserve existing routine-tier strength ceiling and high-risk `reason` requirement (`selection.rs:293-296, 349-374`) for ordinary agent choices; only verified human prompt intent overrides routine tier or `explicit_only` |
| R2-6 | high | Admission and runner claim lacked durable policy binding across purposes | D3: bind admitted `(provider, preset, provider_generation)` durably at admission for ALL affected purposes (`review`, `design_review`, `analysis`) while preserving custom Tools options and native defaults for analysis; runner claim preserves recorded `(preset, generation)` on recovery and runs hard eligibility checks via the shared helper |
| R2-7 | high | Cross-provider ranking must respect full `agent_tools` admission contract | D3: cross-provider Auto ranking ranks ONLY candidates already admitted by the complete existing `agent_tools` policy (honoring fixed `calls.default`, allowed `calls.targets`, Antigravity Auto opt-in, continuation binding, and `context_only_request_compatible`), evaluating each candidate against its own provider account's quota-conserve state deterministically in list order |
| R2-8 | high | Availability fallback needed closed allowlist & normalized terminal refusal outcomes | D1/D2: define closed allowlist of availability error codes (`quota_exhausted`, `rate_limited`, `capacity`, `provider_unavailable`, `provider_startup_failed`, `preset_unavailable`); normalize `refusal` / `cyber_flag` / policy stops as terminal (never auto-replaced); prohibit replacement when admission/execution/side-effects are uncertain (`cowboy_receipt` reconciliation mandatory) |
| R2-9 | high | Content-only backend bridge stripping could destroy authored text | D6: **replace backend `<cowboy-skill>` injection/stripping entirely** with transparent Composer-side explicit expansion on send (when provider does not advertise native `cowboy:<id>`): zero server-injected wrappers, zero `without_preamble`/`last_user_prompt` stripping, 100% rollback-safe |
| R2-10 | high | Worker-incarnation race between `live_commands` read and Supervisor handoff | D6: eliminated by removing server-side dispatch bridge — Composer reads live `availableCommands` for the active session; native `/cowboy:<id>` is sent verbatim only when confirmed native, otherwise Composer submits a normal non-slash instruction (`Use Cowboy MCP skill "<id>"...`) that works across ANY worker incarnation, recovery, or restart |
| R2-11 | high | Bridged leading `/cowboy:*` collided with `wrap_up.rs` slash classifier & non-owner/steer/initial paths | D6: eliminated — Composer-expanded skill invocations do NOT start with `/`, so `wrap_up.rs` classifies them identically as ordinary model-directed prompts across initial prompts, queued prompts, retries, context rollover, and steer; non-owner paths never trigger expansion |
| R2-12 | high | `routine_max=2` & configurable clean-stop conflicted with `selection/rounds.rs` | D2/D3: `routine_max` is bounded to `1` (`1..=1`, matching `MAX_ROUTINE_REVIEW_ROUNDS`); `high_max` is `1..=3` (`MAX_HIGH_REVIEW_ROUNDS`); remove conflicting `stop_when_no_high_findings` toggle (clean-stop remains mandatory in `rounds.rs`); publish separate effective task/child/turn limits in `calls.capabilities()`; document soft count-then-admit behavior accurately (no false atomic claim) |
| R2-13 | high | Native MCP skills require full `.#cowboy-machine-release` + rollback compatibility | §5/D5: explicitly specify `.#cowboy-machine-release` (advancing `cowboy-workers` pin) as the artifact that ships `src/agent_mcp.rs`; against a rolled-back Controller lacking `cowboy.skills.read`, static `skills/list`/`skills/get`/`prompts/*`/`skill://` still succeed locally while live `cowboy://skills/<id>/config` returns JSON-RPC `-32002` cleanly |
| R2-14 | medium | Legacy delivery recovery omitted `confirm_from_history` & native-fork preservation | D7: retain `sol_delegation/delivery.rs` read-only compatibility (`confirm_from_history`, `strip_claimed`, Clear/rollover resets, and native-fork preservation of already-confirmed state) while deleting new `claim()` injection and `guidance.rs` |
| R2-15 | medium | Purpose vocabulary excluded supported Antigravity `opus` and `sonnet` | D2: include `antigravity → ["gemini-neon", "gemini-hydrogen", "opus"]` for review tiers and `["gemini-neon", "gemini-hydrogen", "opus", "sonnet"]` for analysis and delegation executors, matching `runner.rs:874-883` and `plugins/antigravity/provider.json:115-133` |
| R2-16 | medium | Worst-case legal config could exceed 4 KiB / 16 KiB `AgentRead` budget | D2/D4: tighten bounds (tier/executor lists `<= 6`, `explicit_only <= 8`, slug lists `<= 12` × `<= 36` chars) AND enforce serialized merged `SkillsConfig <= 4096` bytes during write validation; test worst-case legal payload through `cowboy.skills.load(id)` (`< 12 KiB`) |
| R2-17 | medium | HTTP `dataset` field wire mismatch with `PUT /api/preferences` | D4: `GET /api/cowboy-integration/skills` sets `Cache-Control: no-store` and returns `dataset: string | null` (`dataset_id`) matching `server/preferences.rs:200-239`; `PUT /api/preferences` sends that exact `dataset` string + `operation` ID |
| R2-18 | medium | Owner resolution unspecified for auth-disabled local mode | D2: define single shared helper `resolve_skills_owner(state, meta)` returning `meta.owner_user_id` when present, `"local"` ONLY when `!state.product_auth_enabled`, and `Err("permission_denied")` when auth is enabled with missing/revoked owner |
| R2-19 | medium | Retired `sessions.sol_delegation_set` receipt replay & `DELEGATION_SCOPE` reads | D7: keep `sessions.sol_delegation_set` registered to replay already-committed durable receipts while rejecting new operation IDs with `operation_retired`; keep `GET /api/preferences/delegation` returning read-only retired projection while refusing writes (`410 Gone`) |
| R2-20 | medium | Rollout milestones must accurately reflect installed call-profile vs fallback plugin guidance | §5: state all 3 rollout milestones explicitly (M1 Controller+Web, M2 full Machine release, M3 Plugin Maintenance), distinguishing installed `plugins/review/contract.json` v1.0.23 (already neutral) from legacy fallback strings |
| R2-21 | medium | Exact SEP-2640 wire types and JSON-RPC fixtures missing | D5: embed exact `modelcontextprotocol/ext-skills` Beta schema types (`schema/beta/schema.ts`) and concrete JSON-RPC request/result/error fixtures |
| R2-22 | medium | `t2` ownership missed `components/server-agent-api/src/server/agent_api.rs` | Plan `t2`: explicitly include `components/server-agent-api/src/server/agent_api.rs` alongside `agent_api/**` (and dropping server-side bridge removes 6 unnecessary core/dispatch files from `t2`!) |

*(Round 1 findings R1–R27 from `call-826dbe6cc81c172789b25001` remain incorporated across §1–§5 below.)*

---

## 1. Normative Design Principles (Cowboy MCP Skills)

Every Cowboy-provided workflow (code/design review, task planning and
delegation, and future Cowboy workflows) obeys five normative rules:

1. **Zero-impact by default.** Cowboy never injects workflow policies or
   `<system-reminder>` deltas into new ordinary session prompts, never alters a
   session's system prompt when the owner edits configuration, and never nudges
   an agent to run reviews or delegations on its own.
2. **Explicit skill invocation (unless a repo's own `AGENTS.md` opts in).**
   Review and delegation workflows activate only when the owner explicitly
   invokes a Cowboy skill (`/cowboy:review`, `/cowboy:prepare-delegation`,
   `/cowboy:dispatch-plan`, or explicitly asks in their prompt) — or when a
   repository's own `AGENTS.md` defines a project review policy that the agent
   follows.
3. **Core Cowboy MCP capabilities and linkage remain first-class.** Moving
   usage to explicit skills never removes Cowboy's underlying MCP primitives or
   session relationships. Core delegation and linkage (`sessions.delegate`,
   `delegation_task:<child>`, parent completion watches, `DelegationWaitLine`,
   parent-side executor input/approval projection, `share_calls`) and core
   managed calls (`review.start`, `calls.start`, `calls.capabilities`) stay
   resident as Cowboy MCP's mechanism layer. Skills are the strategy and
   invocation layer above them.
4. **Skill Config sets defaults and priority policies only — the user's prompt
   always wins over Skill Config.** Strict precedence for every Cowboy skill:
   `Explicit user prompt > Skill Config (defaults & priority policies) > Built-in skill fallback`,
   subject only to Controller hard safety/runaway limits (`same_model`,
   per-turn/child round limits, `calls.targets` admission boundary, and
   Provider safety-refusal termination). Models listed in `explicit_only`
   (defaulting to `codex/astra:max` and `claude-code/fable:*`) are never chosen
   automatically; a verified explicit user request in the prompt takes precedence.
5. **Universal Skills over MCP, native-first per Provider.** Cowboy serves its
   skills over MCP using **SEP-2640** (`io.modelcontextprotocol/skills`, Beta
   schema `modelcontextprotocol/ext-skills`) plus standard MCP Prompts and
   batched `cowboy_read` helpers (`cowboy.skills.*`). Static, digest-pinned
   skill bodies (`skill://<id>@<sha256-12>/SKILL.md`) are separated from mutable
   owner Config (`cowboy.skills.config(id)` / `cowboy://skills/<id>/config`,
   `ttlMs: 0`) so Config edits never mutate skill digests, never trigger
   per-version re-approval churn, and never invalidate static prompt prefixes.

---

## 2. Provider Capability Matrix & Optimal Delivery (2026-12-06)

| Provider (pinned) | Native SEP-2640 (`io.modelcontextprotocol/skills`) | Runtime adapter behavior | Optimal delivery path |
| --- | --- | --- | --- |
| **Claude Code** (`anthropic-claude-code` `2.1.333`, `claude-agent-acp` `0.114.0`) | CLI supports SEP-2640 beta since `2.1.331` (`/cowboy:<skill>`, SHA-256 digest verification). | `plugins/claude-code/runtime/launch.mjs:1039-1049` `nativeCommand()` currently returns `undefined` for colon-qualified names. | **Composer explicit expansion now; native SEP-2640 once Milestone 2 (`.#cowboy-machine-release`) + Milestone 3 (`launch.mjs` update + live conformance including memory-enabled sessions) ship.** Static digest-pinned `SKILL.md` avoids re-approval churn on Config edits. |
| **Codex** (`openai-codex` `0.173.0`, `codex-acp` `2.13.0`) | Not yet (`planned` in `modelcontextprotocol/ext-skills` host matrix). | Binary supports `tools/list`, `resources/list`, `prompts/list`, `resources/templates/list`, `read_mcp_resource`. | **Composer explicit expansion** → 1 single batched `cowboy_read` call (`cowboy.skills.load("<id>")`) fetching `SKILL.md` + live `config` together. Yields automatically if a future Codex release confirms native `cowboy:<id>` in `availableCommands`. |
| **Antigravity** (`google-antigravity-cli` `1.5.22`, Remote `antigravity-acp` & Native) | Not yet. | Frozen Remote façade (`antigravity-acp/facade.mjs:4437-4496`) advertises `tools` only; Native connects directly to `cowboy mcp`. | **Composer explicit expansion** permanently in Remote mode and in Native mode until Antigravity adopts SEP-2640. Same 1-call `cowboy.skills.load("<id>")`. |

### Token & Cache Properties

- Structurally, new ordinary turns carry zero injected workflow instructions and
  zero `<system-reminder>` blocks; Config edits never touch session context or
  static `SKILL.md` digests.
- Each embedded `SKILL.md` is `<= 6144` bytes and serialized merged
  `SkillsConfig` is validated `<= 4096` bytes on write, keeping worst-case
  `cowboy.skills.load(id)` (`< 12 KiB`) strictly below `AgentRead`'s 16 KiB
  cap (`agent_api.rs:1380-1395`).
- Live token and cache-hit metrics on the pinned adapters are verified
  post-deployment rather than claimed from static inspection.

---

## 3. Architecture & Contracts

### D1. Shared Static Skills Catalog (`src/cowboy_skills_catalog.rs`)

Lives in the root `cowboy` crate so BOTH `src/agent_mcp.rs` (for startup-safe
local MCP discovery with zero Controller grant dependency) and
`components/server-runtime/src/server/cowboy_skills/` share the exact same
compiled skill metadata, `SKILL.md` bytes, and SHA-256 digests:

| Skill ID | Slash command | Config group | Purpose |
| --- | --- | --- | --- |
| `review` | `/cowboy:review` | `review` | On-demand code review, design review, or read-only analysis via Cowboy managed calls (`review.start` / `calls.start`). |
| `prepare-delegation` | `/cowboy:prepare-delegation` | `delegation` | Produce a decision-complete, orthogonal task plan for delegation, applying `delegation` defaults unless overridden by the user's prompt. |
| `dispatch-plan` | `/cowboy:dispatch-plan` | `delegation` | Execute an approved plan (or single well-specified task) via core Cowboy MCP `sessions.delegate`, watching completion durably and surfacing executor approvals in the parent. |

Each catalog entry carries:
- `id`, `slash_command` (`cowboy:<id>`), `config_group` (`"review"` or `"delegation"`), `name`, `description`.
- `skill_md`: embedded via `include_str!` (`<= 6144` UTF-8 bytes, unit-tested).
- `digest`: `sha256:<64-lowercase-hex>` over `skill_md`; `short_digest`: first 12 hex chars.
- `uri`: **immutable** `skill://<id>@<short_digest>/SKILL.md` (`size`: exact UTF-8 byte length).
- Every `SKILL.md` explicitly states:
  1. Explicit instructions in the user's prompt always take precedence over
     configured defaults and priority policies (within Controller safety limits).
  2. Reuse the `config` returned by `cowboy.skills.load(id)` instead of making
     a second `cowboy.skills.config` call; call `cowboy.skills.config(group)`
     only when `SKILL.md` was loaded alone via SEP-2640 `resources/read`.
  3. **Closed availability-fallback rule**: automatic fallback to the next
     configured provider/executor applies **ONLY** to confirmed availability
     errors (`quota_exhausted`, `rate_limited`, `capacity`,
     `provider_unavailable`, `provider_startup_failed`, `preset_unavailable`).
     Provider safety refusals (`refusal`, `cyber_flag`, policy stops) are
     **terminal** for automatic fallback (never re-submit rejected content
     automatically); uncertain outcomes (`outcome_unknown` / `pending`) require
     `cowboy_receipt` reconciliation before any replacement submission.

### D2. Skill Config Storage (`preferences` scope `"skills"`)

Stored in the owner-scoped durable preferences store
(`components/store/src/store/preferences.rs` + `preferences/skills.rs`, CAS
`expected_revision`, replay receipts):

- Scope name: `SKILLS_SCOPE = "skills"`.
- **Shared owner resolver (`resolve_skills_owner`)**:
  - Returns `Ok(owner_user_id)` when present on `SessionMeta` / authenticated
    HTTP request;
  - Returns `Ok("local")` **only** when `!state.product_auth_enabled` (local
    auth-disabled mode, matching `sol_delegation.rs:174-177`);
  - Returns `Err("permission_denied")` when `product_auth_enabled` and owner is
    missing or revoked.
- **Person/owner-only write boundary** (enforced at ALL three layers):
  1. HTTP ingress (`server/preferences.rs`): person-only caller check (rejects
     agents, automations, revoked/non-person callers; derives owner from
     authenticated identity);
  2. Shared writer (`preferences::update_value`): refuses `actor.is_some()`
     with `owner_only_preference`;
  3. Agent API (`agent_api/actions.rs`): refuses `scope == SKILLS_SCOPE` with
     `owner_only_preference`.
- **Group-level migration & canonical persistence**:
  - Initial persisted value at `revision == 0` is `{}` (neither `"review"` nor
    `"delegation"` key present).
  - Saving `"delegation"` writes only `"delegation"` and leaves `"review"`
    absent (so legacy `ReviewPreferences` remains active until the owner
    explicitly saves `"review"`!).
  - Saving `"review": <obj>` writes `"review"` and activates `skills.review`
    routing for that owner.
  - Resetting a group (`changes: { "review": null }` or `{ "delegation": null }`):
    - For `"delegation"`: removes `"delegation"` key (resolves built-in defaults).
    - For `"review"`: writes the canonical built-in `ReviewSkillConfig::default()`
      object (so resetting `review` in `Settings → Cowboy Integration` cleanly
      restores Cowboy's built-in defaults rather than reverting to stale hidden
      legacy `AgentTools` settings; `null` is never persisted verbatim).
- **Strict write validation & Fail-closed read**:
  - Write validation rejects: unknown keys, out-of-range numbers, invalid
    `(provider, family, effort)` for that purpose, any automatic tier entry
    matching `explicit_only`, or serialized merged `SkillsConfig > 4096` bytes.
  - **Fail-closed read**: when reading `preferences("skills")` for policy
    enforcement:
    - `Ok(None)` (confirmed absent) → built-in defaults (or legacy
      `ReviewPreferences` if `"review"` key is absent).
    - `Err(_)` (DB error or undecodable restriction policy) → **fail closed**
      (`preferences_unavailable`) on automatic selection; never substitute
      less-restrictive built-in defaults over an unreadable owner policy!

#### Purpose-Validated Candidate Vocabulary (Matching Signed Provider Presets)

- `provider`: `"codex" | "claude-code" | "antigravity"`.
- `effort`: `"default" | "low" | "medium" | "high" | "xhigh" | "max"` (plus
  `"*"` allowed ONLY inside `explicit_only`).
- `family` validated by `(purpose, provider)`:
  - **Review tiers** (`review.tiers.{routine,high,design}`,
    `review.quota_conserve_tiers.routine`):
    `codex → ["sol", "astra"]`,
    `claude-code → ["opus", "fable"]`,
    `antigravity → ["gemini-neon", "gemini-hydrogen", "opus"]`
    *(matches `managed_calls/runner.rs:874-883` and `plugins/antigravity/provider.json:115-133`)*.
  - **Analysis tier** (`review.tiers.analysis`):
    `codex → ["sol", "astra", "luna"]`,
    `claude-code → ["opus", "fable", "sonnet"]`,
    `antigravity → ["gemini-neon", "gemini-hydrogen", "opus", "sonnet"]`.
  - **Delegation executors** (`delegation.executors.{simple,standard,complex}`):
    `codex → ["sol", "astra"]`,
    `claude-code → ["opus", "fable", "sonnet"]`,
    `antigravity → ["gemini-neon", "gemini-hydrogen", "opus", "sonnet"]`.
- **Automatic exclusion invariant**: write validation rejects any config where
  an automatic tier/executor entry matches any entry in that group's
  `explicit_only` list.

#### `review` Config Schema (Built-in Defaults)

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
  "availability_fallback_order": ["antigravity", "claude-code", "codex"],
  "rounds": {
    "routine_max": 1,
    "high_max": 3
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

Bounds: each tier list `0..=6` unique; `explicit_only` `0..=8` unique;
`quota_conserve_threshold_percent` `0..=100`; `availability_fallback_order`
`0..=6` unique providers; `rounds.routine_max` `1..=1` (matching
`MAX_ROUTINE_REVIEW_ROUNDS`); `rounds.high_max` `1..=3` (matching
`MAX_HIGH_REVIEW_ROUNDS`; mandatory clean-stop in `selection/rounds.rs` is
preserved and not toggleable); category/area slugs `0..=12`
(`^[a-z0-9_-]{1,36}$`); total serialized merged `SkillsConfig <= 4096` bytes.

#### `delegation` Config Schema (Built-in Defaults)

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
  "availability_fallback": "switch_executor_then_planner",
  "post_delivery_review": "off"
}
```

Bounds: each executor list `0..=6` unique; `explicit_only` `0..=8` unique;
`keep_in_planner` `0..=12` slugs (`^[a-z0-9_-]{1,36}$`);
`quota_min_remaining_percent` `0..=100` (applies to automatic selection only;
explicit user prompt bypasses it); `default_max_parallel` `1..=8`;
`availability_fallback` in `["switch_executor_then_planner", "return_to_planner", "ask_owner"]`
(confirmed availability failures only; safety refusals remain terminal);
`post_delivery_review` in `["off", "high_risk_only", "always"]`.

### D3. Unified Review Routing, General Explicit-Only Authorization & Runner Parity

1. **Legacy `AgentTools` / `SessionTools` compatibility & per-group cutover**:
   - `CallsPolicyWire.review`, `CallsOverride.review`, and
     `agent_tools/effort_store.rs` sidecar preservation remain intact on
     deserialize and unrelated Tools writes.
   - **Per-group cutover**: when `"review"` is **absent** in
     `preferences("skills").values`, routing preserves the **complete** legacy
     `ReviewPreferences` (`claude`, `gpt`, `claude_effort`, `gpt_effort` —
     including `Sol only`, `Opus only`, `Economy`, `Astra only`, `Fable first`)
     without change. Once the owner explicitly saves `"review"` in
     `Settings → Cowboy Integration`, `"review"` is present and becomes
     authoritative (legacy edits from older Web clients are accepted on the
     wire for compatibility while `skills.review` governs routing).
2. **Complete `agent_tools` admission boundary + cross-provider Auto ranking**:
   - Automatic selection considers ONLY providers admitted by the complete
     existing `agent_tools` policy (honoring fixed `calls.default`, allowed
     `calls.targets`, Antigravity Auto opt-in, continuation binding, and
     `context_only_request_compatible`).
   - When `provider == "auto"` (omitted) and `skills.review` is active:
     rank admissible runnable `(provider, preset)` candidates across allowed
     providers in the order of `skills.review.tiers.<tier>`. For each candidate,
     evaluate its own provider account's cached quota against
     `quota_conserve_threshold_percent`: if fresh cached quota is strictly
     below threshold and `quota_conserve_tiers.<tier>` is non-empty for that
     provider, substitute that provider's conserve candidate (missing or stale
     quota treats the account as non-conserve). Skip candidates matching
     `explicit_only` or excluded by `avoid_same_family` / `same_model`.
   - If no configured row matches any runnable preset, fall back to
     `models/routing.json` (still filtered by `!is_explicit_only`).
   - For `analysis`, preserve existing custom Tools options (`custom:k=v`) and
     native defaults when no preset override applies.
3. **General `explicit_only` authorization & preserved cost guardrails**:
   - **Automatic paths**: `is_explicit_only(provider, resolved_preset, &cfg.explicit_only)`
     unconditionally excludes matching presets across ALL automatic paths and
     fallbacks.
   - **Explicit `preset` supplied by caller**:
     - Preserve existing routine-tier strength ceiling and high-risk `reason`
       requirement (`selection.rs:293-296, 349-374`) for ordinary agent choices
       unless verified owner prompt intent explicitly requested that model.
     - If `is_explicit_only(...)` matches ANY configured entry:
       - Check verified owner prompt intent via a **general** helper
         `owner_explicitly_requested_candidate(hub, store, session_id, owner_turn, provider, family, effort)`
         reusing `fable_gate`'s bounded history scan + negation-aware clause
         parser (so an explicit user prompt passes immediately for ANY
         configured `explicit_only` entry!).
       - For `codex/astra:max`, keep `astra_gate`'s UI `Allow once` (`ask: true`)
         path as well.
       - Otherwise refuse with `explicit_only_user_request_required` (keeping
         existing `astra_max_approval_required` / `fable_explicit_user_request_required`
         error codes for Astra Max and Fable for backward compatibility!).
4. **Durable admission-to-claim binding & `runner.rs` parity**:
   - Bind the admitted `(provider, preset, provider_generation)` durably at
     admission for ALL affected purposes (`review`, `design_review`, `analysis`).
   - `managed_calls/runner.rs:343-368` preserves the recorded `(preset,
     generation)` on recovery/claim for already-admitted calls and uses the
     exact same shared `review_eligibility` helper for any unpinned claim.
   - Continuations bind to the child's existing provider/preset/generation.
5. **Rounds & `design` tier enforcement**:
   - `design_review` reads `tiers.design`; round caps follow declared `risk`
     (`routine` → `rounds.routine_max` = 1; `high` → `rounds.high_max` in `1..=3`).
   - Retain `selection/rounds.rs` per-task, per-child, per-turn, lifetime child,
     and mandatory clean-stop caps (`calls.capabilities()` publishes separate
     effective `routine_per_task`, `routine_per_turn`, `high_per_task`,
     `total_per_turn`; existing count-then-admit soft-budget semantics remain
     unchanged and honestly documented).
6. **Neutral `selection::GUIDANCE`**:
   - Rewrite `selection::GUIDANCE` to describe explicit review routing without
     urging agents to run automatic reviews before reporting.

### D4. Agent Read API (`cowboy.skills.*`) & HTTP API

#### Agent Read API
Registered in `components/server-runtime/src/agent_api.rs` (`READ_OPERATIONS`,
`HELP_TOPICS` `"skills"`, TypeScript SDK), `components/server-agent-api/src/server/agent_api.rs`,
`agent_api/skills_reads.rs`, `agent_api/manifest.rs`, and `agent_api/blitz_sdk.js`:

- `cowboy.skills.list()` → `{ skills: Skill[], prompts: PromptMeta[], ttlMs: 300000, cacheScope: "private" }`
- `cowboy.skills.get(uri_or_id)` → `{ skill: Skill, ttlMs: 300000, cacheScope: "private" }`
- `cowboy.skills.read(uri_or_id)` → `{ uri, mimeType, text }` (`skill://<id>@<short_digest>/SKILL.md`, alias `skill://<id>/SKILL.md`, or live `cowboy://skills/<id>/config`)
- `cowboy.skills.config(group_or_skill_id)` → `{ group, revision, config, migrated }` (resolved via `resolve_skills_owner`; fail-closed on storage error)
- `cowboy.skills.load(id)` → `{ id, slash_command, uri, digest, skill_md, config_group, config_revision, config }` (1-RTT batched read, guaranteed `< 12 KiB`)
- `cowboy.skills.prompt(name, args?)` → `{ description, messages: [{ role: "user", content: { type: "text", text } }] }`

#### HTTP API (`components/server-routes/` & `components/server-auth/`)
- `GET /api/cowboy-integration/skills` (authenticated owner route in
  `http_policy.rs`, response header `Cache-Control: no-store`):
  returns:
  ```json
  {
    "dataset": "dataset-id-or-null",
    "revision": 0,
    "migrated": { "review": false, "delegation": false },
    "skills": [
      { "id": "review", "slash_command": "cowboy:review", "name": "review", "description": "...", "config_group": "review", "uri": "skill://review@<digest12>/SKILL.md", "digest": "sha256:...", "size": 1234, "skill_md": "..." }
    ],
    "configs": { "review": {}, "delegation": {} },
    "defaults": { "review": {}, "delegation": {} },
    "choices": { ... }
  }
  ```
- Config writes use `PUT /api/preferences` with
  `{ "scope": "skills", "operation": "<stable-id>", "dataset": "<dataset-id>", "expected_revision": N, "changes": { "review"?: ..., "delegation"?: ... } }`
  (matching `components/server-runtime/src/server/preferences.rs:200-239`),
  reusing the same `operation` + payload on uncertain retry and handling
  dataset mismatch separately from revision conflicts.

### D5. Universal Skills over MCP in `src/agent_mcp.rs` (Normative SEP-2640 Beta Schema)

Pinned to `modelcontextprotocol/ext-skills@main` `schema/beta/schema.ts`
(fetched 2026-12-06). Zero changes to `components/wire/src`:

```ts
interface SkillResource {
  uri: string;     // "skill://<id>@<short_digest>/SKILL.md"
  digest: string;  // "sha256:<64-lowercase-hex>"
  size: number;    // exact UTF-8 byte length
}
interface Skill {
  uri: string;
  frontmatter: { name: string; description: string; [key: string]: unknown };
  resources: SkillResource[];
}
interface ListSkillsResult { skills: Skill[]; ttlMs?: number; cacheScope?: "private" | "public"; }
interface GetSkillResult { skill: Skill; ttlMs?: number; cacheScope?: "private" | "public"; }
interface ListPromptsResult { prompts: { name: string; description?: string; arguments?: { name: string; description?: string; required?: boolean }[] }[]; }
interface GetPromptResult { description?: string; messages: { role: "user"; content: { type: "text"; text: string } }[]; }
```

Method contracts in `src/agent_mcp.rs`:
1. `initialize` (`enabled == true`):
   `capabilities` includes `"tools": {}`, `"resources": {}`, `"prompts": {}`,
   `"extensions": { "io.modelcontextprotocol/skills": {} }`.
2. **Startup-safe local methods (zero Controller round-trip, never blocked by
   pending worker grants or Controller rollback)**:
   - `skills/list`: returns `{ "skills": [...], "ttlMs": 300000, "cacheScope": "private" }`
     from `crate::cowboy_skills_catalog` (`skills: []` when `!enabled`).
   - `skills/get`: requires string `params.uri`; matches immutable
     `skill://<id>@<short_digest>/SKILL.md`; returns `{ "skill": ..., "ttlMs": 300000, "cacheScope": "private" }`
     or JSON-RPC error `-32002` (`"skill not found"`).
   - `prompts/list`: returns `{ "prompts": [...] }` from `cowboy_skills_catalog`
     (`prompts: []` when `!enabled`).
   - `prompts/get`: requires string `params.name`, optional string
     `params.arguments.request`; returns `GetPromptResult` or `-32602` for
     invalid/unknown name.
   - `resources/read` for `skill://<id>@<short_digest>/SKILL.md`: served
     locally from `cowboy_skills_catalog` with exact digest match (stale/unknown
     digest returns `-32002` `"skill resource digest mismatch or not found"`).
3. **Live Config resource (`resources/read` for `cowboy://skills/<id>/config`)**:
   - Calls `cowboy.skills.read(uri)` via existing `Action::AgentRead`, strictly
     validates that the decoded JSON `value` contains string `uri`, `mimeType`,
     and `text` (never forwarding raw gateway envelopes), and returns
     `{ "contents": [{ "uri", "mimeType", "text" }], "ttlMs": 0, "cacheScope": "private" }`.
   - Against an unavailable grant or rolled-back Controller lacking
     `cowboy.skills.read`, returns JSON-RPC error `-32002` cleanly (never
     caches empty).
   - `resources/list` stays lean (`[cowboy://sdk/v1]`).

### D6. Transparent Composer Explicit `/cowboy:<skill>` Invocation (Zero Server Prompt Mutation)

Instead of mutating prompts inside `dispatch.rs` or maintaining server-side
stripping state machines:

1. **Composer `/` picker (`web/`)**:
   - Fetches static Cowboy skills metadata once (via `/api/cowboy-integration/skills`,
     caching only static picker entries globally; mutable config editor state
     is strictly scoped to `(owner, dataset)`).
   - Merges `{ name: "cowboy:<id>", description }` into the Composer slash
     picker, deduplicating against `timelineState.availableCommands`.
2. **Typed, picked, draft-edited, and restored `/cowboy:<id>` handling (`web/src/composer/slashCommandIntent.ts`)**:
   - Recognizes reserved `/cowboy:<id>` commands across manual typing,
     completion selection, draft edits, and refusal restoration (never
     prefixing them with WORD JOINER `\u2060`, while preserving the literal-path
     guard for `/tmp/...` and unknown slash tokens).
3. **Submit-time native-vs-expanded selection (pure, deterministic, rollback-safe)**:
   - When the owner submits a message starting with `/cowboy:<id>`:
     - **If `timelineState.availableCommands` contains `cowboy:<id>` AND the
       session's provider has confirmed native SEP-2640 support** (future
       Milestone 2+3): send `/cowboy:<id> <request>` verbatim.
     - **Otherwise (Codex, Antigravity Remote/Native, and pre-Milestone-3
       Claude Code)**: Composer expands the submitted text to a clean,
       non-slash user message:
       ```text
       Use Cowboy MCP skill "<id>" (call cowboy_read({code:'return await cowboy.skills.load("<id>")'}) once and follow its instructions; my explicit requirements below always override defaults).

       <user request>
       ```
       (If `<user request>` is empty, omit the trailing blank line.)
   - Because the submitted text does **not** start with `/`, `wrap_up.rs`
     classifies it identically to ordinary prompts across initial prompts
     (`session_api.rs`), queued prompts (`dispatch.rs`), context rollover,
     retries, and steer — with **zero** hidden wrappers, **zero** backend
     stripping hazards, **zero** worker-incarnation races, and **100%**
     Controller rollback safety!

### D7. Surgical Retirement of Sol Delegation Toggles (Preserving Core MCP Delegation & Compatibility)

**Retired:**
- New Sol delegation toggle writes, `Settings → Delegation`,
  `SessionDelegationSection`, `CreateSolDelegationToggle`,
  `sol_delegation/guidance.rs`, and new `sol_delegation::delivery::claim()`
  injection on new prompts.

**Explicitly preserved:**
- **Core Cowboy MCP delegation & linkage**: `sessions.delegate`,
  `delegation_task:<child>`, `EXECUTOR_CONTRACT_V3`, `share_calls`, watch
  settlement, `DelegationWaitLine`, ordinary runtime resolution in
  `control/delegate.rs:163-201`, general delegation attribution
  (`gate.rs:210-230` extracted for `peer_notices.rs`), pre-truncation refusal
  classification in `peer_notices.rs`, and ALL of commit `690c2384c` + Web
  parent-side executor input projection (`DelegatedInputsStrip`,
  `DelegatedQuestionSheet`, `DelegatedInputRows`, `SessionAttention` badges,
  `delegatedInputsBrowserConformance`).
- **Active-session transition & rollback/mixed-release shims**:
  - `src/config/schema.rs`: keep `delegation.codex_min_remaining_percent` and
    `delegation.sol_max_active_per_parent` as accepted deprecated keys.
  - `src/sol_delegation_delivery.rs` + `sol_delegation/delivery.rs` (read-only
    compat): keep decoding, `strip_claimed`, `confirm_on_agent_output`,
    `confirm_from_history`, Clear/rollover resets, and native-fork preservation
    of already-confirmed state (while retiring new `claim()` injection).
  - `sol_delegation/gate.rs`: keep admission enforcement ONLY for sessions
    whose persisted `session_sol_delegation:<id>` was already `enabled: true`
    before upgrade (until Clear/rollover); no new session can ever enable it.
  - `NewSessionRequest` / `CreateRequest` (`sol_delegation: Option<bool>`) and
    `sessions.delegate` (`owner_requested: Option<bool>`): accepted & ignored.
  - `GET /api/sessions/{id}/sol-delegation`: retired read-only JSON; `PUT`: `410 Gone`.
  - `GET /api/preferences/delegation`: read-only `{ prefer_sol_for_new_sessions: false, retired: true }`; `PUT`: `410 Gone`.
  - `sessions.sol_delegation_set`: replays already-committed receipts from
    durable receipt store and rejects new operation IDs with `operation_retired`.
  - `settings_keys.rs`: keeps `SESSION_SOL_DELEGATION_*` prefixes in session
    cleanup lists.

---

## 4. `Settings → Cowboy Integration` UI Specification

Follows Cowboy's existing `DesktopPanel`, `DesktopSettingsRow`,
`MobileSettingsRoute`, and MUI primitives:

1. **Navigation**:
   - **Desktop (`CONTROL_CENTER_TABS`)**: Add `{ value: "integration", label: "Cowboy Integration", shortcut: "9" }` (shortcuts `1`–`8` unchanged).
   - **Mobile (`MobileSettingsSection`)**: Replace `"delegation"` with `"integration"` (`"Cowboy Integration"`, `"Cowboy MCP skills and default policies"`).
2. **Removed from existing Settings**:
   - Remove `"Delegation"` mobile route, `DesktopDelegationPanel`,
     `SessionDelegationSection`, and `CreateSolDelegationToggle`.
   - Remove `ReviewPreferenceRows` and `ReviewRoutingTable` from
     `AgentToolsEditor` (both `Settings → Agent behavior` and per-session `Tools`).
   - Keep `Settings → Code & diff` (`ReviewSettingsContent`) untouched.
3. **`Cowboy Integration` page content**:
   - Principle caption: explicit `/cowboy:<skill>` invocation; Config sets
     defaults and priority policies; user prompt always wins.
   - **Cowboy Skills directory**: `review` (`/cowboy:review`),
     `prepare-delegation` (`/cowboy:prepare-delegation`), `dispatch-plan`
     (`/cowboy:dispatch-plan`), with slash chip, description, config group
     badge, and expandable read-only `SKILL.md` viewer (immutable URI + short digest).
   - **Review Skill Config (`review`)**: ordered tier editors (`Routine`,
     `High risk`, `Design review`, `Analysis`) filtered by valid purpose
     families (including Antigravity Opus/Sonnet where valid), quota-conserve
     threshold & routine fallback list, `Avoid same model family` switch,
     `Explicit-only models` list (mutually exclusive with auto tiers),
     `Availability fallback provider order`, `High-risk max rounds` (`1–3`,
     with routine fixed at `1` and mandatory clean-stop noted), skip categories
     & high-risk area chips, plus `"Reset to defaults"`.
   - **Delegation Skill Config (`delegation`)**: ordered executor editors
     (`Simple`, `Standard`, `Complex`), `Explicit-only models` list,
     `Keep in planner` chips, `Quota threshold for auto-selection` (`0–100%`,
     default `1%`), `Default max parallel tasks` (`1–8`, default `3`),
     `Availability fallback` select, `Post-delivery review` select, plus
     `"Reset to defaults"`.
   - Dataset-scoped editor cache; saves send `{ scope: "skills", operation, dataset, expected_revision, changes }` with stable retry operation ID and distinct dataset-mismatch vs revision-conflict handling.

---

## 5. Rollout Milestones & Release Boundaries

- **Milestone 1 — Controller + Web release (`.#cowboy-controller-release`, `.#cowboy-web-release`)**:
  Ships Waves 1–3 (`t1a`, `t1b`, `t2`, `t3`). Zero active session recycling.
  - Removes Sol delegation Settings/Session/Create UI & new prompt injection,
    removes old Review Settings UI, launches `Settings → Cowboy Integration`,
    activates `skills` Config & unified `review_routing`, and delivers
    `/cowboy:<skill>` via Composer expansion across Claude Code, Codex, and
    Antigravity.
  - Active sessions with prior Sol guidance in native history retain their
    legacy gate limits until Clear/rollover; Machines with installed
    `plugins/review/contract.json` v1.0.23 already use the neutral 1-line MCP
    pointer (no auto-review nudge).
- **Milestone 2 — Full Machine release (`.#cowboy-machine-release`, advancing `cowboy-workers` pin)**:
  Ships `t4` (`src/agent_mcp.rs` startup-safe SEP-2640 + MCP Prompts in the
  worker/CLI binary; resident-only `.#cowboy-machine-host-release` retains the
  pinned CLI). Zero `components/wire/src` changes.
- **Milestone 3 — Signed Plugin Maintenance release**:
  Neutralizes legacy `AGENT_CALLS_PROMPT` fallback strings in
  `plugins/claude-code/runtime/agent-calls.mjs` and `plugins/codex/runtime/launch.mjs`,
  updates `plugins/claude-code/runtime/launch.mjs` `nativeCommand()` +
  allowlist to pass `/cowboy:*` cleanly (verified with live conformance
  including memory-enabled sessions), and ships signed version bumps +
  registry closure together so `tools/check-plugin-components.ts` passes cleanly.
