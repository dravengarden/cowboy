# Provider-neutral calls, reviews and delegation from declared capabilities

## Context

Owner requirement (2026-12-11, Columbus `chg-ty9hns` D.14): whether another
session can call, review with, or delegate to a Provider must be a global,
data-driven property. Matrix core must not name Providers, presets or model
families for these decisions. The immediate driver is `matrix-pi-*` (official
Pi CLI runtime; OpenAI, DeepSeek, later Gemini), which today cannot be a call
target; the same hardcoding blocks every future Provider.

Scope split (owner-approved 2026-12-11 after design review r1): this change
covers calls, reviews and delegation only. Credential custody and delivery,
and the API-key spend card, are separate Matrix changes; the durable worker
execution ledger moves to the matrix-pi split-placement work.

### Hardcoded Provider knowledge on the call, review and delegation paths

| Area | Location (origin/main 2026-12-11) |
| --- | --- |
| Target lists `CALL_TARGETS`, `DEFAULT_CALL_TARGETS`, `CONTEXT_ONLY_TARGETS`; `same_family` by `claude`/`codex` prefix; `target_allowed_for_caller`; `ReviewPreferences` fixed `claude`/`gpt` families; review-schema-only and leading-`/` rules for Antigravity; settings reset on unknown target | `components/server-runtime/src/server/agent_tools.rs:25-139,388-406,703-727,764-770,838-881,956-980,1060-1074,1336-1340` |
| Wire and record validation (closed provider enum, peer-wait limit, `configuration` keys without `thought_level`) | `components/wire/src/managed_calls/protocol.rs:13-18,116-119`, `lifecycle.rs:298-319`, `components/store/src/managed_calls/cli.rs:72,397` |
| Skill Config providers and families | `components/store/src/store/preferences/skills.rs:18,46-56,233-239` |
| Review routing and selection | `managed_calls/coordinator/review_routing.rs:108,135,259,739,917`, `selection.rs:30-33,130,159-179,709-751`, `selection/routing.rs:270-293`, `selection/resolve.rs:238-239,275-276,352,392-426`, `runner.rs:888-898`, `coordinator.rs:711`, `coordinator/readiness.rs:16-17,524-545,551-650`, `astra_gate.rs:49-60` |
| Delegation | `server-agent-api/.../control/delegate.rs:123-160,182-290,374,619-645,727`, `session_api/delegation_creation.rs:35-80,127,247`, `peer_notices/goal_creation.rs:39,103`, `peer_notices/pending.rs:165,179`, `machine_broker/worker_launch.rs:1027,1033`, `src/worker.rs:564` |
| Call building and agent API types | `server-agent-api/.../actions.rs:283-287,838-854`, `server-runtime/src/agent_api.rs:960` |
| Web | `web/src/agentTools.ts:196-208,280` |

Related approved work: `chg-tn61bc` (model facts keyed by model, agent cards,
one resolver, risk classes), currently in its shadow release. This change
removes the Provider-id branches that its resolver and the legacy paths still
use, and lands after `chg-tn61bc` switches (Migration).

## Options & Trade-offs

1. **Add `matrix-pi-*` to each list.** Repeats the problem for every new
   Provider; contradicts the owner requirement. Rejected.
2. **Manifests declare capabilities, owner policy decides use, model facts
   give identity (chosen).** Every branch becomes a lookup in signed data or
   owner policy; shipped defaults reproduce today's behaviour.
3. **Owner policy only.** Policy cannot prove a runtime enforces read-only
   execution or output schemas; those are properties of the signed runtime.
   Rejected.

## Decision & Invariants

### Manifest capabilities (signed, per exact package)

1. A Provider is a call or review target only if the signature-verified
   Catalog package admitted for the session (exact version and digest) is
   published by the trusted first-party publisher and declares
   `runtime.managed_profiles.read_only_v1` (with
   `provider.managed-profiles.v1` in `runtime.required_capabilities`).
2. New optional manifest fields under `runtime.calls`:
   - `context_only: bool` — split-only keeper execution with
     proxy-enforced schemas (Antigravity today); continuation and native
     resume requirements of `readiness.rs` follow it.
   - `structured_output: "enforced" | "review_schema_only" | "none"` —
     `enforced` validates arbitrary closed JSON Schemas (matrix-pi),
     `review_schema_only` accepts only Matrix's review schema (Antigravity
     today), `none` excludes schema-bearing purposes.
   - `reject_leading_slash_prompts: bool`.
   - `delegation_options: string[]` — which delegation settings the runtime
     honours (`goal_mode`, `memory_recall`, `web_search`, `fast_mode`,
     `prompt_suggestions`), replacing the Codex/Antigravity branches; an
     unsupported requested option is refused, never dropped.
3. `delegation_profiles.executor_v1` stays optional for ordinary
   delegation (Claude Code delegates today without it). When a caller
   requests the executor profile and the pinned package lacks it, creation
   fails with a typed error; the silent fallback in `pinned_setting` is
   removed. Profile checks read the exact pinned package from the Provider
   catalog at prepare time.
4. Live ACP config options may carry `cache_impact: "preserves_cache"` in the
   manifest's option presentation (closed schema extended), which the Web
   run-configuration warning already honours.

### Model identity

5. `models/models.json` gains per-Provider native model-ID aliases
   (`offered_by.<provider>.model_ids`) for the raw ACP strings sessions
   report (after stripping context suffixes such as `[1m]`), audited by
   `score.ts --audit`. Caller identity resolves from the session's observed
   model through these aliases; an unresolvable caller model is treated as
   "unknown" and excludes nothing it cannot prove equal.
6. Per-model exclusion compares canonical `(vendor, family, id)`:
   same-model exclusion uses `id`; second-opinion "different family" uses
   `(vendor, family)`, preserving today's allowed pairs (`sol` reviewed by
   `astra`, `gemini-neon` by `gemini-hydrogen`, Antigravity-offered Claude
   models by other Providers). Provider-level `same_family` (used where no
   caller model exists) is derived: two Providers are the same family when
   every model they offer shares one `(vendor, family)`; multi-family
   Providers rely on per-model exclusion only. The resulting change for
   `codex-deepseek`/`claude-deepseek` (no longer "same family" as
   Codex/Claude) is an expected, listed shadow difference.
7. Orchestrator-only models are excluded from managed calls by a model fact
   (`behaviours: ["orchestrator_only"]`), not by Provider name.

### Owner policy and gates

8. Enablement, Auto membership, defaults and per-purpose reviewer rows are
   owner policy: the Tools policy plus the `chg-tn61bc` routing table, with
   shipped defaults as data (Codex and Claude Code enabled, Antigravity
   opt-in, every other Provider opt-in).
9. Approval gates are shipped policy rows keyed on model facts:
   `family == "astra"` at effort `max` (every Astra generation) and
   `family == "fable"` (explicit-request only), enforced through today's
   server-verified channels wherever the model is offered.
10. Approval gates, routing rows, Skill Config and Tools defaults are
    writable only by the owner through the Web UI or an owner-authenticated
    device; Matrix MCP agent callers are refused (`owner_only_preference`).
    `tools.session_set` may only narrow: `override_widens` is extended so a
    session override can never enable a target, add a reviewer, or relax a
    gate.
11. Saved Tools preferences are validated structurally (shape, known
    purposes, valid ids). Unknown or uninstalled targets are kept as saved and
    refused at execution; validation never resets a policy to built-in
    defaults.

### Validation and enforcement

12. Wire, record and CLI validation accept any structurally valid Provider id
    (`opaque_id::valid_id`); admission, not parsing, decides membership.
    `configuration` keys accept `thought_level`. The peer-wait limit is a
    manifest or policy value.
13. A repository check fails when a Provider-id string literal appears in the
    modules listed in the Context table (path list kept in the check's
    configuration). Allowed exceptions: tests and fixtures, shipped default
    policy files, and persisted-data migrations.

### matrix-pi enablement

14. `matrix-pi-*` manifests declare `read_only_v1` (launch argument
    `--matrix-pi-profile=read-only-v1`), `provider.managed-profiles.v1`,
    `calls.structured_output: "enforced"`, and
    `cache_impact: "preserves_cache"` on `reasoning_effort` for
    `matrix-pi-openai`. `executor_v1` follows when Columbus `chg-ty9hns` D.17
    is met.

## Migration / Compatibility

1. **Sequencing:** starts after `chg-tn61bc` Release N+2 (resolve) has
   switched, so `selection/resolve.rs` is the single selection path migrated
   here.
2. **Release R1 (reader floor):** Controller, Machine host, worker and
   `provider-ui` accept the new optional manifest and option fields and the
   structural Tools validation, without any package or policy emitting them.
   Deployed everywhere before R2.
3. **Release R2 (declare + shadow):** manifests and shipped policy files
   emit the new fields; every live Controller decision is computed both ways
   and mismatches are typed signals. Expected differences are listed up front
   (for example `*-deepseek` family). The switch gate is (a) zero unexpected
   mismatches over 3 days on Hawk and (b) a deterministic conformance matrix
   covering every Context-table decision for every installed Provider,
   including low-frequency paths (delegation profiles, gates, settings
   reload).
4. **Release R3 (switch):** the data-driven path decides; hardcoded lists and
   branches are deleted; the literal check is enabled. One Hawk Controller,
   Web and Machine worker deployment, batched with the worker pin advance
   pending for `matrix-pi-openai` Zion bridging.
5. Rollback from R3 to R2 is safe because R2 already accepts every R3 policy
   document; persisted Tools preferences are never rewritten by validation.

## Delta

### ADDED req-pncap1: Call targets come from declared capabilities and owner policy
- A Provider is admitted as a call, review or delegation target only when
  its exact admitted signed package declares the required capability and
  owner policy enables it; Matrix core holds no Provider, preset or
  model-family list for these decisions, and shipped defaults are data.
- Verified-by: manual:R2 shadow log shows no unexpected mismatches and the conformance matrix passes; a `matrix-pi-openai` read-only review is admitted with no code naming it

### ADDED req-pnmdn2: Exclusion and approval gates use model identity
- Same-model and different-family rules and approval gates compare model
  facts identities resolved from the session's observed model, so one model
  offered through two Providers is treated as one model and every generation
  of a gated family stays gated.
- Verified-by: manual:a Codex `gpt-6.2-sol` caller is refused a `matrix-pi-openai` `gpt-6.2-sol` review, Astra Max offered by any Provider requires approval, and Sol-to-Astra review stays allowed

### ADDED req-pnpq73: Call policy is owner-only and never reset by validation
- Approval gates, routing rows, Skill Config and Tools defaults are writable
  only by the owner; session overrides can only narrow; saved policies keep
  unknown targets and are refused at execution rather than reset.
- Verified-by: manual:an agent MCP write to a gate is refused with `owner_only_preference`, and a saved policy naming an uninstalled Provider survives Controller restart unchanged

## Verification

- Verified-by: manual:Matrix gate `just check`, the conformance matrix and the provider-id literal check pass on R3
- Verified-by: manual:Hawk acceptance: Claude Code delegates a read-only review to `matrix-pi-openai` that returns a schema-valid result and cannot write; Codex, Claude Code and Antigravity call behaviour is unchanged
