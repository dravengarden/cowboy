# Cowboy MCP Skills and Universal Skills over MCP

Status: design, revision 2 (2026-12-06), after high-risk design review
`call-826dbe6cc81c172789b25001` (16 high, 11 medium; all 27 resolved in §0).

Supersedes [`sol-delegation-preference.md`](sol-delegation-preference.md) and
replaces per-agent Review Settings in `Agent behavior` / Session `Tools` with
configurable Cowboy MCP Skills surfaced under `Settings → Cowboy Integration`.

---

## 0. Review Record (Revision 1 → Revision 2)

Design review: Codex Sol Max, call `call-826dbe6cc81c172789b25001`, verdict
`needs-attention` (27 findings).

| # | Severity | Finding summary | Resolution |
| --- | --- | --- | --- |
| R1 | high | Deleting Service config keys breaks startup on existing TOML | D7: retain `delegation.codex_min_remaining_percent` and `delegation.sol_max_active_per_parent` in `src/config/schema.rs` as accepted, ignored deprecated keys; test startup & rollback with base TOML |
| R2 | high | Deleting legacy delivery readers breaks recovery, Retry, Clear, rollback | D7: retain read-only compatibility decoding, `strip_claimed`, and Clear/rollover resets in `src/sol_delegation_delivery.rs` while retiring all new injection |
| R3 | high | Active sessions retain previously injected Sol guidance in native history | §5: document transition explicitly; keep `sessions.delegate` concurrency/admission guardrails intact; distinguish existing-context vs new-session behavior |
| R4 | high | Owner-only preference check must cover HTTP ingress too | D2: enforce person-only check for `SKILLS_SCOPE` at HTTP ingress (`server/preferences.rs`), shared writer `update_value`, and Agent API `actions.rs`; derive owner from authenticated identity |
| R5 | high | HTTP CAS contract requires `operation` and `dataset` descriptor | D4: `GET /api/cowboy-integration/skills` returns authenticated `dataset` descriptor; Web `PUT /api/preferences` sends `{scope, operation, dataset, expected_revision, changes}` with stable retry ID and dataset-scoped cache |
| R6 | high | Legacy Review preferences behavioral & serialization compatibility | D3: preserve `CallsPolicyWire.review`, `CallsOverride.review`, and `effort_store.rs` sidecars on unrelated edits; honor legacy `Astra only`/`Fable first` until owner saves `skills` (`revision > 0`) |
| R7 | high | `explicit_only` contradicted admitting restricted model if placed in auto tier | D2/D3: single eligibility predicate excludes `explicit_only` from ALL automatic paths and fallbacks; write validation rejects putting an `explicit_only` match into an auto tier; failed config reads fail closed onto built-in defaults |
| R8 | high | `managed_calls/runner.rs` rechecked legacy `ReviewPreferences` and rejected non-reviewer families | D2/D3: validate candidate families strictly by purpose (no `luna`/`sonnet` in review tiers); share one eligibility predicate between admission and `runner.rs` claim; preserve recorded preset/generation for already-admitted calls |
| R9 | high | Bridge marker not stripped on backend requeue, Retry, or intent classification | D6: keep canonical authored content untouched; strip deterministic `<cowboy-skill>` block in backend `without_preamble`, `last_user_prompt` (Retry), and `strip_injected_wrappers` (intent classification), not only Web rendering |
| R10 | high | Eager `skills/list` via `AgentRead` reintroduces startup grant deadlock | D1/D5: place static built-in catalog (`SKILL.md`, digests, sizes, frontmatter) in root crate `src/cowboy_skills_catalog.rs`; `agent_mcp.rs` serves `skills/list`, `skills/get`, `prompts/list`, and immutable `skill://` reads locally with zero startup grant dependency; defer live Config reads to invocation |
| R11 | high | Session-level `HashSet` of commands goes stale across worker/context lifecycle | D6: bind observed `availableCommands` in `Hub` to live worker/context incarnation; invalidate on disconnect/restore/Clear/rollover; treat absent snapshot as unconfirmed (use bridge) |
| R12 | high | Wave 1 Plugin task (`t5`) fails `check-plugin-components.ts` without version bump | Plan §Goal / §5: move signed Plugin fallback & `launch.mjs` changes out of Controller+Web waves into a separate Plugin Maintenance release boundary |
| R13 | high | Removing `sol_delegation` / `owner_requested` breaks mixed-release clients | D7: keep optional `sol_delegation` on `NewSessionRequest` / `CreateRequest` and `owner_requested` on `sessions.delegate` as accepted, ignored compatibility fields; keep retired read-only response on `GET /api/sessions/{id}/sol-delegation` and `410 Gone` on `PUT` |
| R14 | high | Refusal fallback must not auto-retry Provider safety refusals | D2: rename to `availability_fallback_order` / `availability_fallback` (capacity/quota/outage only); Provider safety refusals (`refusal`/`cyber_flag`) are terminal for automatic fallback; preserve pre-truncation refusal classification in `peer_notices.rs`; require `cowboy_receipt` reconciliation before replacement |
| R15 | high | `sol_delegation` / `delegate.rs` contain general delegation logic | D7/Plan `t1a`: retain ordinary runtime resolution in `control/delegate.rs` and extract general delegation attribution (`gate.rs:210-230`) for `peer_notices.rs` with regression tests |
| R16 | high | `claude-code/runtime/launch.mjs` `nativeCommand` returns `undefined` for `cowboy:*` | §2 & §5: keep current `claude-code` plugin generation on the bridge until Plugin Maintenance ships `nativeCommand` + allowlist conformance (including memory-enabled sessions) |
| R17 | medium | Bridged slash command preflight classification, steering, and initial prompts | D6: classify owner request text before bridge block attachment (`wrap_up.rs`); apply bridge only to dispatched owner prompts (not mid-turn steer or non-owner dispatches) |
| R18 | medium | `slashCommandIntent.ts` prefixes manually typed/restored `/cowboy:*` with WORD JOINER | D6/Plan `t3`: recognize reserved `/cowboy:<id>` commands as explicit skill invocations across typing, completion, draft edits, and refusal restoration while keeping the literal-path guard |
| R19 | medium | Pin exact SEP-2640 and MCP Prompts wire contract & validate `AgentRead` values | D5: embed exact `modelcontextprotocol/ext-skills` beta types (`ListSkillsResult`, `GetSkillResult`, `ListPromptsResult = { prompts }`), validate translated `AgentRead` values strictly, and add JSON-RPC fixtures |
| R20 | medium | Mutable content under reused `skill://<id>/SKILL.md` breaks 5-min client caches | D1/D5: advertise digest-pinned immutable URIs `skill://<id>@<sha256-12>/SKILL.md` in `skills/list` & `skills/get`; mismatched digest returns `-32002`; keep live Config outside `Skill.resources` (`ttlMs: 0`) |
| R21 | medium | `AgentRead` 16 KiB budget, avoid double config read, honest efficiency claims | D1/D4/§2: enforce `SKILL.md <= 6 KiB` and encoded `SkillsConfig <= 4 KiB` in unit tests so `cowboy.skills.load(id)` stays safely under 16 KiB; `SKILL.md` reuses config returned by `load(id)`; distinguish structural properties from post-deploy empirical measurements |
| R22 | medium | Antigravity Remote façade (`facade.mjs`) advertises tools only | §2/D6: explicitly keep Antigravity Remote on the bridge; condition native SEP-2640 bypass on verified live runtime capability |
| R23 | medium | Cross-provider priority lists did not drive `coordinator.rs` Auto target selection | D3: when `provider` is `"auto"`, rank admissible runnable `(provider, preset)` candidates across allowed `calls.targets` in `skills.review.tiers.<tier>` order before picking a Provider; define missing/stale quota and empty conserve-tier fallbacks |
| R24 | medium | Rounds & `design` tier enforcement vs hard server ceilings | D2/D3: `design_review` uses `tiers.design` with `rounds.routine_max` (routine) or `rounds.high_max` (high); retain hard server runaway caps in `selection/rounds.rs` (`MAX_ROUTINE_REVIEWS_PER_TURN`, `MAX_TOTAL_REVIEWS_PER_TURN`, lifetime child cap, clean-stop); publish effective limits in `calls.capabilities()` |
| R25 | medium | Persisted `skills` preference decoding & `null` reset canonical representation | D2: strict write validation separate from forgiving persisted decoding; writing `null` for a group removes that key from stored JSON (never stores `null` verbatim); read path always merges defaults over missing/unknown fields; test both store backends + rollback/re-upgrade |
| R26 | medium | `t2` missed `server-runtime/src/agent_api.rs` and `agent_api/blitz_sdk.js` | Plan `t2`: add both files and contract tests to `t2` ownership |
| R27 | medium | `t1` exceeded 32-entry `owns` cap; ratcheted functions missed | Plan §Decisions & Wave 1: split `t1` into parallel `t1a` (Rust) and `t1b` (Web), each well under 32 `owns` entries; document every ratcheted function (`ComposerWorkspace`, `SettingsShell`, `coordinator::start`, `Hub::restore_impl`, etc.) and extract helpers instead of growing baselines |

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
   subject only to Controller hard runaway/safety ceilings (such as per-turn
   call caps, `same_model` exclusion, and Provider safety-refusal termination).
   Models excluded from automatic selection (`explicit_only`, defaulting to
   `codex/astra:max` and `claude-code/fable:*`) are never chosen automatically;
   an explicit user request in the prompt takes precedence.
5. **Universal Skills over MCP, native-first per Provider.** Cowboy serves its
   skills over MCP using **SEP-2640** (`io.modelcontextprotocol/skills`, Beta
   schema `modelcontextprotocol/ext-skills`) plus standard MCP Prompts and
   batched `cowboy_read` helpers (`cowboy.skills.*`). Static, digest-pinned
   skill bodies (`skill://<id>@<sha256-12>/SKILL.md`) are separated from mutable
   owner Config (`cowboy.skills.config(id)` / `cowboy://skills/<id>/config`,
   `ttlMs: 0`) so Config edits never mutate skill digests, never trigger
   per-version re-approval churn, and never invalidate static prompt prefixes.

---

## 2. Empirical Provider Capability Matrix (Measured 2026-12-06)

Pinned Cowboy Provider packages and observed runtime constraints:

| Provider (pinned) | Native SEP-2640 (`io.modelcontextprotocol/skills`) | Runtime adapter constraint | Optimal delivery path |
| --- | --- | --- | --- |
| **Claude Code** (`anthropic-claude-code` `2.1.333`, `claude-agent-acp` `0.114.0`) | CLI supports SEP-2640 beta since `2.1.331` (`/cowboy:<skill>`, SHA-256 digest verification). | `plugins/claude-code/runtime/launch.mjs:1039-1049` `nativeCommand()` currently returns `undefined` for colon-qualified names (allowing memory prepending on `:1306-1314`). | **Bridge now; native SEP-2640 once Plugin Maintenance updates `launch.mjs` and live conformance confirms `/cowboy:<id>` (including memory-enabled sessions) plus Machine ships `agent_mcp.rs`.** Static digest-pinned `SKILL.md` prevents re-approval churn on Config edits. |
| **Codex** (`openai-codex` `0.173.0`, `codex-acp` `2.13.0`) | Not yet (`planned` in `modelcontextprotocol/ext-skills` host matrix). | Binary supports `tools/list`, `resources/list`, `prompts/list`, `resources/templates/list`, `read_mcp_resource`. | **Explicit `/cowboy:<skill>` bridge** → 1 single batched `cowboy_read` call (`cowboy.skills.load("<id>")`) fetching `SKILL.md` + resolved `config` together. Yields automatically once a future Codex release confirms native `cowboy:<id>` in current-incarnation `availableCommands`. |
| **Antigravity** (`google-antigravity-cli` `1.5.22`, Remote `antigravity-acp` & Native mode) | Not yet. | Frozen Remote façade (`antigravity-acp/facade.mjs:4437-4496`) advertises `tools` only and refuses non-tool MCP methods; Native mode connects directly to `cowboy mcp`. | **Explicit `/cowboy:<skill>` bridge** in Remote mode (permanently, since Remote is frozen) and in Native mode until Antigravity natively adopts SEP-2640. Same 1-call `cowboy.skills.load("<id>")`. |

### Token & Cache Properties

- Structurally, new ordinary turns carry zero injected workflow instructions and
  zero `<system-reminder>` blocks; Config edits never touch session context or
  static `SKILL.md` digests.
- Each embedded `SKILL.md` is bounded at `<= 6 KiB` and encoded `SkillsConfig`
  at `<= 4 KiB` (enforced by unit tests), keeping `cowboy.skills.load(id)`
  comfortably under `AgentRead`'s hard 16 KiB limit (`agent_api.rs:1380-1395`).
- End-to-end token and cache-hit telemetry on the pinned adapters will be
  verified empirically after deployment rather than assumed from static design.

---

## 3. Architecture & Contracts

### D1. Shared Static Skills Catalog (`src/cowboy_skills_catalog.rs`)

Because `src/agent_mcp.rs` runs in the `cowboy` binary and must serve startup
MCP discovery (`skills/list`, `prompts/list`) without waiting on a potentially
unavailable Controller grant (`agent_mcp.rs:196-250`), the static skill catalog
lives in the root crate `src/cowboy_skills_catalog.rs` and is shared by BOTH
`src/agent_mcp.rs` and `components/server-runtime/src/server/cowboy_skills/`.

Initial built-in skills (namespaced `cowboy:<id>`):

| Skill ID | Slash command | Config group | Purpose |
| --- | --- | --- | --- |
| `review` | `/cowboy:review` | `review` | On-demand code review, design review, or read-only analysis via Cowboy managed calls (`review.start` / `calls.start`). |
| `prepare-delegation` | `/cowboy:prepare-delegation` | `delegation` | Produce a decision-complete, orthogonal task plan for delegation, reading live `delegation` defaults unless overridden by the user's prompt. |
| `dispatch-plan` | `/cowboy:dispatch-plan` | `delegation` | Execute an approved plan (or single well-specified task) via core Cowboy MCP `sessions.delegate`, watching completion durably and surfacing executor approvals in the parent. |

Properties of each static skill entry:
- `id`: kebab-case identifier (`review`, `prepare-delegation`, `dispatch-plan`).
- `slash_command`: `cowboy:<id>`.
- `config_group`: `"review"` or `"delegation"`.
- `name`, `description`: static frontmatter strings.
- `skill_md`: static Markdown embedded via `include_str!` (`<= 6 KiB`, asserted
  in unit tests).
- `digest`: `sha256:<64-lowercase-hex>` computed deterministically over
  `skill_md` UTF-8 bytes; `short_digest` = first 12 hex chars.
- `uri` (advertised in SEP-2640 `skills/list` & `skills/get`): **immutable**
  `skill://<id>@<short_digest>/SKILL.md` (prevents 5-minute client caches from
  fetching mismatched bytes after a Controller/Machine upgrade; requesting an
  unknown or stale `@<digest>` returns `-32002`).
- `size`: exact UTF-8 byte length of `skill_md`.
- Every `SKILL.md` states:
  1. Explicit instructions in the user's prompt always override configured
     defaults and priority policies (within Controller runaway/safety ceilings).
  2. If the agent loaded the skill via `cowboy.skills.load(id)`, reuse the
     `config` object already returned instead of calling `cowboy.skills.config`
     a second time; call `cowboy.skills.config(group)` only when reading
     `SKILL.md` directly via SEP-2640 `resources/read`.
  3. Provider safety refusals (`refusal` / `cyber_flag`) are terminal for
     automatic fallback (never automatically re-submit flagged content to
     another provider); uncertain outcomes (`outcome_unknown`) require
     `cowboy_receipt` reconciliation before any replacement submission.

### D2. Skill Config Storage (`preferences` scope `"skills"`)

Stored in the owner-scoped durable preferences store
(`components/store/src/store/preferences.rs` + `preferences/skills.rs`, CAS
`expected_revision`, replay receipts):

- Scope name: `SKILLS_SCOPE = "skills"`.
- **Person/owner-only write boundary** (enforced at ALL three layers):
  1. HTTP ingress (`components/server-runtime/src/server/preferences.rs`):
     explicit person-only caller check (rejecting agents, automations, and
     non-person callers, deriving owner exclusively from authenticated
     identity);
  2. Shared writer (`preferences::update_value`): refuses `actor.is_some()`
     with `owner_only_preference`;
  3. Agent API (`components/server-agent-api/src/server/agent_api/actions.rs`):
     refuses `scope == SKILLS_SCOPE` with `owner_only_preference`.
- **Canonical persistence vs forgiving decode**:
  - **Write validation (strict)**: `changes` must be a non-empty JSON object
    with keys in `["review", "delegation"]`.
    - For a group value of `null`: **remove** that group key from the persisted
      JSON object (canonical reset — never store `null` verbatim), so reading
      back resolves built-in defaults cleanly.
    - For an object value: validate every field strictly against the typed
      schema below; reject unknown keys, out-of-range numbers, invalid
      provider/family/effort combinations for that purpose, or any automatic
      tier entry matching `explicit_only`.
  - **Read decode (forgiving & forward-compatible)**: `decode_skills_config(&raw)`
    merges built-in defaults for any missing group, missing field, or
    unrecognized future field, ensuring zero breakage on rollback or re-upgrade.
    If the preference store read itself fails, callers fail closed onto built-in
    defaults (never relaxing `explicit_only` or safety caps).

#### Purpose-Validated Candidate Vocabulary

- `provider`: `"codex" | "claude-code" | "antigravity"`.
- `effort`: `"default" | "low" | "medium" | "high" | "xhigh" | "max"` (plus
  `"*"` allowed ONLY inside `explicit_only`).
- `family` validated strictly by purpose & provider compatibility:
  - **Review tiers** (`review.tiers.{routine,high,design}`,
    `review.quota_conserve_tiers.routine`): ONLY reviewer families accepted by
    `selection::family` and `managed_calls/runner.rs`:
    `codex → ["sol", "astra"]`,
    `claude-code → ["opus", "fable"]`,
    `antigravity → ["gemini-neon", "gemini-hydrogen"]`.
  - **Analysis tier** (`review.tiers.analysis`): reviewer families plus
    `codex → ["luna"]`, `claude-code → ["sonnet"]`.
  - **Delegation executors** (`delegation.executors.{simple,standard,complex}`):
    `codex → ["sol", "astra"]`,
    `claude-code → ["opus", "fable", "sonnet"]`,
    `antigravity → ["gemini-neon", "gemini-hydrogen"]`.
- **Automatic exclusion invariant**: write validation rejects any config where
  an entry in an automatic tier (`review.tiers.*`, `quota_conserve_tiers.*`,
  `delegation.executors.*`) matches any entry in that group's `explicit_only`
  list.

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

Bounds: tier lists `0..=12` unique; `explicit_only` `0..=16` unique;
`quota_conserve_threshold_percent` `0..=100`; `availability_fallback_order`
`0..=6` unique providers; `rounds.routine_max` `1..=2` (clamped by server
`MAX_ROUTINE_REVIEWS_PER_TURN`), `rounds.high_max` `1..=3` (clamped by server
`MAX_HIGH_REVIEW_ROUNDS`); category/area slugs `0..=16` (`^[a-z0-9_-]{1,48}$`).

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

Bounds: executor lists `0..=12` unique; `explicit_only` `0..=16` unique;
`keep_in_planner` `0..=16` slugs; `quota_min_remaining_percent` `0..=100`
(applies to automatic executor selection only; explicit prompt requests bypass
it); `default_max_parallel` `1..=8`; `availability_fallback` in
`["switch_executor_then_planner", "return_to_planner", "ask_owner"]` (for
capacity/quota/unavailability ONLY — Provider safety refusals remain terminal);
`post_delivery_review` in `["off", "high_risk_only", "always"]`.

### D3. Unified Review Routing, Runner Claim, and Legacy Compatibility

1. **Legacy `AgentTools` / `SessionTools` compatibility**:
   - `CallsPolicyWire.review`, `CallsOverride.review`, and
     `agent_tools/effort_store.rs` sidecar preservation remain intact on read
     and unrelated Tools writes so older Web clients and rollback never fail
     decoding or drop disabled Tools flags.
   - Cutover rule: once the owner saves `preferences("skills")` (`revision > 0`),
     `skills.review` is strictly authoritative. When `preferences("skills")` is
     at `revision == 0`, built-in `skills.review` defaults apply while still
     honoring any legacy `Astra only` / `Fable first` override stored in
     `ReviewPreferences` so existing owner overrides are not silently dropped
     before first migration.
2. **Single eligibility predicate (`review_eligibility`) shared by admission and
   `managed_calls/runner.rs` claim**:
   - One pure helper evaluates whether a signed runnable preset is eligible
     automatically or explicitly under `(skills.review, caller_family, purpose,
     risk, quota)`.
   - `is_explicit_only(provider, resolved_preset, &cfg.explicit_only)` excludes
     matching presets from **every** automatic selection path (including
     `models/routing.json` fallback and Tools target pins).
   - `managed_calls/runner.rs:343-368` uses this exact same helper for fresh
     claims; already-admitted calls preserve their recorded `preset` and
     generation on recovery instead of rerouting.
3. **Cross-provider Auto ranking in `coordinator.rs`**:
   - When `provider` is `"auto"` (omitted) on a review/design_review/analysis
     call, `coordinator.rs` ranks admissible runnable `(provider, preset)`
     candidates in the order declared by `skills.review.tiers.<tier>` (filtered
     by allowed `calls.targets`, account readiness, Antigravity
     `context_only_request_compatible`, `avoid_same_family` / `same_model`, and
     `!is_explicit_only`). A ready provider with no eligible preset is skipped
     rather than blocking later eligible providers.
   - When `provider` is explicitly named, filter the tier list to that provider.
   - Quota-conserve check: if cached quota for the candidate's account is
     present, fresh, and has `min_remaining_percent < quota_conserve_threshold_percent`,
     consult `quota_conserve_tiers.<tier>` (falling back to `tiers.<tier>` if
     empty or unconfigured). Missing or stale quota evidence treats the account
     as non-conserve (uses primary `tiers.<tier>`).
   - If no configured row matches any runnable preset on the target provider,
     fall back to `models/routing.json` (still filtered by `!is_explicit_only`).
4. **Explicit preset & `astra_gate` / `fable_gate`**:
   - If the caller supplies an explicit `preset`:
     - If `!is_explicit_only(...)` → admitted (subject to `same_model` and
       purpose-valid family).
     - If `is_explicit_only(...)` → existing `astra_gate` / `fable_gate` checks
       verified owner intent in the current owner prompt (explicit user prompt
       passes immediately!) or UI `Allow once` approval.
5. **Rounds & `design` tier enforcement**:
   - `design_review` selects candidates from `tiers.design`; round limits follow
     declared `risk` (`routine` → `rounds.routine_max`, `high` →
     `rounds.high_max`).
   - Hard server runaway ceilings in `selection/rounds.rs`
     (`MAX_ROUTINE_REVIEWS_PER_TURN`, `MAX_TOTAL_REVIEWS_PER_TURN`, lifetime
     child cap, and structured-clean stop) remain enforced as upper bounds;
     `calls.capabilities()` publishes effective limits (`min(configured, server_max)`).
6. **Remove auto-review nudge**:
   - Rewrite `selection::GUIDANCE` (`calls.capabilities().review_selection`) to
     neutrally describe explicit review invocation and routing without urging
     agents to automatically run reviews before reporting.

### D4. Agent Read API (`cowboy.skills.*`) & HTTP API

#### Agent Read API (`components/server-agent-api/` + `components/server-runtime/src/agent_api.rs` + `blitz_sdk.js`)
Registered in `READ_OPERATIONS`, `HELP_TOPICS` (`"skills"`), `manifest.rs`, and
the closed SDK namespace in `blitz_sdk.js`:

- `cowboy.skills.list()` → `{ skills: Skill[], prompts: PromptMeta[], ttlMs: 300000, cacheScope: "private" }`
- `cowboy.skills.get(uri_or_id)` → `{ skill: Skill, ttlMs: 300000, cacheScope: "private" }`
- `cowboy.skills.read(uri_or_id)` → `{ uri, mimeType, text }` (static `skill://<id>@<short_digest>/SKILL.md` or alias `skill://<id>/SKILL.md`, or live `cowboy://skills/<id>/config`)
- `cowboy.skills.config(group_or_skill_id)` → `{ group, revision, config }` (live owner-scoped config merged with defaults)
- `cowboy.skills.load(id)` → `{ id, slash_command, uri, digest, skill_md, config_group, config_revision, config }` (1-RTT batched load; unit-tested well under 16 KiB)
- `cowboy.skills.prompt(name, args?)` → `{ description, messages: [{ role: "user", content: { type: "text", text } }] }`

#### HTTP API (`components/server-routes/` & `components/server-auth/`)
- `GET /api/cowboy-integration/skills` (classified under owner product auth in
  `http_policy.rs` alongside `/api/preferences`):
  returns:
  ```json
  {
    "dataset": { "...authenticated dataset descriptor matching /api/preferences..." },
    "revision": 0,
    "skills": [
      { "id": "review", "slash_command": "cowboy:review", "name": "review", "description": "...", "config_group": "review", "uri": "skill://review@<digest>/SKILL.md", "digest": "sha256:...", "size": 1234, "skill_md": "..." }
    ],
    "configs": { "review": {}, "delegation": {} },
    "defaults": { "review": {}, "delegation": {} },
    "choices": { ... }
  }
  ```
- Config writes use `PUT /api/preferences` with `{ scope: "skills", operation, dataset, expected_revision, changes }` (retaining exact `operation` + payload on uncertain retry, handling `dataset` mismatch separately from `expected_revision` conflict).

### D5. Universal Skills over MCP in `src/agent_mcp.rs` (Startup-Safe, Zero Wire Churn)

Implements `modelcontextprotocol/ext-skills` Beta schema (`schema/beta/schema.ts`,
fetched 2026-12-06) + MCP Prompts in `src/agent_mcp.rs` with zero changes to
`components/wire/src`:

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
2. **Startup-safe local discovery (no gateway/Controller call needed)**:
   - `skills/list` → served directly from `crate::cowboy_skills_catalog` when
     `enabled == true`, returning `{ "skills": [...], "ttlMs": 300000, "cacheScope": "private" }`
     (empty `"skills": []` when disabled). Never blocks on worker grant
     reconciliation and never caches transient unavailability.
   - `skills/get` → validates `params.uri`, matches immutable
     `skill://<id>@<short_digest>/SKILL.md` in `cowboy_skills_catalog`, returns
     `{ "skill": ..., "ttlMs": 300000, "cacheScope": "private" }` or `-32002`.
   - `prompts/list` → served directly from `cowboy_skills_catalog`, returning
     the MCP list-result object `{ "prompts": [ { "name": "<id>", "description": "...", "arguments": [{ "name": "request", "description": "Explicit instructions (always override skill defaults)", "required": false }] } ] }`.
   - `prompts/get` → served from `cowboy_skills_catalog` (renders the crisp
     invocation prompt referencing the skill + user's `request` argument).
3. **`resources/read`**:
   - `cowboy://sdk/v1` → unchanged.
   - `skill://<id>@<short_digest>/SKILL.md` → served locally from
     `cowboy_skills_catalog` (exact digest match; mismatched digest returns
     `-32002` refresh-required).
   - `cowboy://skills/<id>/config` → dynamically reads live owner config via
     existing `Action::AgentRead` (`cowboy.skills.read(uri)`), validating the
     translated `value` object strictly (never forwarding raw gateway envelopes)
     and returning `{ "contents": [{ "uri", "mimeType": "application/json", "text" }], "ttlMs": 0, "cacheScope": "private" }`.
   - `resources/list` stays lean (`[cowboy://sdk/v1]`).

### D6. Explicit `/cowboy:<skill>` Bridge (Incarnation-Safe & Backend-Sanitized)

1. **Worker-incarnation-bound native command tracking (`src/core.rs`, `hub_events.rs`)**:
   - Store `live_commands: Option<HashSet<String>>` in `Hub` per session,
     cleared on worker disconnect/exit, session restore before live runtime
     update, Clear, and rollover, and populated only from live
     `available_commands_update` events of the current worker incarnation.
   - Native bypass activates ONLY when `live_commands` confirms `cowboy:<id>`
     for the current worker incarnation AND the session's provider runtime is
     known to handle colon-qualified native commands (`provider != "claude-code"`
     until the Plugin Maintenance `launch.mjs` fix ships, or gated by a
     manifest/capability flag; Antigravity Remote always stays on bridge).
2. **Typed, picked, draft-edited, and restored `/cowboy:<id>` intent (`web/`)**:
   - Composer `/` picker merges `cowboy:<id>` skills (cached static metadata)
     deduplicated against `timelineState.availableCommands`.
   - `web/src/composer/slashCommandIntent.ts` recognizes registered reserved
     `/cowboy:<id>` commands as explicit skill invocations across manual typing,
     completion selection, draft editing, and refusal restoration (never
     prefixing them with WORD JOINER `\u2060`, while preserving the WORD JOINER
     literal-path guard for `/tmp/...` and unknown slash tokens).
3. **Dispatch-time bridge & full backend sanitization**:
   - Pure helper `cowboy_skills::bridge::expand_owner_blocks(...)` runs in
     `dispatch.rs` (and initial owner prompt dispatch if applicable; never on
     mid-turn steer or non-owner dispatches) ONLY when:
     - `dispatch_origin == DeliveryOrigin::Owner`;
     - Leading text matches `/cowboy:<id>` for a registered skill;
     - Native bypass is NOT confirmed for this live incarnation.
   - `wrap_up.rs` classifies the authored user text **before** bridge block
     attachment so bare `/cowboy:review` and `/cowboy:review focus` classify
     consistently as ordinary model-directed prompts.
   - Canonical authored `text`/`content` stays untouched; outbound `blocks`
     appends one deterministic trailing block:
     ```text
     <cowboy-skill id="{id}">
     Invoke Cowboy MCP skill "{id}": call cowboy_read({code:'return await cowboy.skills.load("{id}")'}) once, then follow its skill_md and config. Any explicit instruction in the user's message above always overrides skill defaults.
     </cowboy-skill>
     ```
   - **Backend sanitization (mandatory)**: `strip_cowboy_skill_block` strips that
     exact trailing `<cowboy-skill id="...">...</cowboy-skill>` block in:
     1. `without_preamble()` (`src/core/hub_queue.rs`, `src/session_context.rs`)
        for returned/requeued prompts;
     2. `last_user_prompt()` (`src/core.rs`) for Retry reconstruction;
     3. `strip_injected_wrappers()` (`fable_gate.rs` / `astra_gate.rs`) for
        owner intent classification;
     4. `web/src/promptOrigin.ts` & `refusedMessage.ts` for UI display & restore.

### D7. Surgical Removal of Sol Delegation Toggles/Delta (With Full Compatibility)

**Removed:**
- New Sol delegation prompt injection (`sol_delegation/guidance.rs`,
  `sol_delegation::delivery::claim` call in `dispatch.rs`).
- Sol delegation preference scope writes, `Settings → Delegation`,
  `SessionDelegationSection`, `CreateSolDelegationToggle`,
  `sessions.sol_delegation_set`, and Sol-only quota/refusal pause gate.

**Explicitly retained for core MCP delegation, rollback & mixed-release safety:**
- **Core Cowboy MCP delegation & linkage**: `sessions.delegate`,
  `delegation_task:<child>`, `EXECUTOR_CONTRACT_V3`, `share_calls`, watch
  settlement, `DelegationWaitLine`, ordinary runtime resolution in
  `control/delegate.rs:163-201`, general delegation attribution (`gate.rs:210-230`
  extracted for `peer_notices.rs`), pre-truncation refusal classification in
  `peer_notices.rs`, and ALL of commit `690c2384c` + Web parent-side executor
  input projection (`DelegatedInputsStrip`, `DelegatedQuestionSheet`,
  `DelegatedInputRows`, `SessionAttention` badges, `delegatedInputsBrowserConformance`).
- **Rollback & mixed-release shims**:
  - `src/config/schema.rs`: keep `delegation.codex_min_remaining_percent` and
    `delegation.sol_max_active_per_parent` as accepted, ignored deprecated keys.
  - `src/sol_delegation_delivery.rs`: keep compact read-only decoding,
    `strip_claimed`, `confirm_on_agent_output`, and Clear/rollover resets so
    in-flight prompts from `85028fe8c` strip cleanly across upgrade/recovery/rollback.
  - `NewSessionRequest` / `execution::sessions::CreateRequest`: keep optional
    `sol_delegation: Option<bool>` accepted and ignored.
  - `sessions.delegate`: keep optional `owner_requested: Option<bool>` accepted
    and ignored.
  - `GET /api/sessions/{id}/sol-delegation`: return retired read-only view
    (`enabled: false, eligible: false, effective: false, revision: 0, gate: { available: false, reason: "retired", active: 0, max: 0 }`);
    `PUT` returns `410 Gone`.
  - `settings_keys.rs`: keep `SESSION_SOL_DELEGATION_*` prefixes in session
    cleanup lists so historical rows are purged on session delete.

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
   - **Cowboy Skills list**: `review` (`/cowboy:review`), `prepare-delegation`
     (`/cowboy:prepare-delegation`), `dispatch-plan` (`/cowboy:dispatch-plan`),
     each with slash-command chip, description, config group badge, and
     expandable read-only `SKILL.md` viewer (showing immutable URI + short digest).
   - **Review Skill Config (`review`)**: ordered tier priority editors
     (`Routine`, `High risk`, `Design review`, `Analysis`) filtered by valid
     purpose families, quota-conserve threshold & routine fallback list,
     `Avoid same model family` switch, `Explicit-only models` list (mutually
     exclusive with auto tiers), `Availability fallback provider order`, round
     limits (showing effective server upper bounds), skip categories &
     high-risk area chips, plus `"Reset to defaults"`.
   - **Delegation Skill Config (`delegation`)**: ordered executor priority
     editors (`Simple`, `Standard`, `Complex`), `Explicit-only models` list,
     `Keep in planner` category chips, `Quota threshold for auto-selection`
     (`0–100%`, default `1%`), `Default max parallel tasks` (`1–8`, default `3`),
     `Availability fallback` select, `Post-delivery review` select, plus
     `"Reset to defaults"`.
   - All saves send `{ scope: "skills", operation, dataset, expected_revision, changes }`
     with stable retry operation ID and distinct dataset-change vs revision-conflict
     handling.

---

## 5. Rollout, Transition & Release Boundaries

- **Controller + Web release (`.#cowboy-controller-release`, `.#cowboy-web-release`)**:
  Ships Waves 1–3 (`t1a`, `t1b`, `t2`, `t3`). Zero active session recycling.
  - **Active-session transition**: Existing sessions that already received Sol
    delegation guidance or legacy plugin launch prompts keep that historical
    text in their current native context until Clear, rollover, or a new
    session; new sessions receive zero workflow nudges.
- **Machine release (separate explicit maintenance boundary)**:
  Ships `t4` (`src/agent_mcp.rs` startup-safe SEP-2640 + MCP Prompts). Zero
  `components/wire/src` changes.
- **Plugin Maintenance release (separate signed Plugin boundary)**:
  Neutralizes legacy `AGENT_CALLS_PROMPT` fallback in `plugins/claude-code/runtime/agent-calls.mjs`
  and `plugins/codex/runtime/launch.mjs`, updates `plugins/claude-code/runtime/launch.mjs`
  `nativeCommand()` + allowlist to pass `/cowboy:*` cleanly (including
  memory-enabled sessions), and bumps signed plugin versions & registry closure
  together so `tools/check-plugin-components.ts` passes cleanly.
