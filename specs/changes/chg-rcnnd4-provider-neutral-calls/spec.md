# Provider-neutral calls, reviews and delegation from declared capabilities

## Context

Owner requirement (2026-12-11, Columbus `chg-ty9hns` D.14): whether another
session can call, review with, or delegate to a Provider must be a global,
data-driven property. Matrix core must not name Providers, presets or model
families for these decisions. The immediate driver is `matrix-pi-*` (official
Pi CLI runtime; OpenAI, DeepSeek, later Gemini), which today cannot be a call
target; the same hardcoding blocks every future Provider.

Scope split (owner-approved 2026-12-11 after design review r1): this change
covers calls, reviews and delegation, including model identity, routing
eligibility, owner-only policy and delegation options. Separate Matrix
changes own credential custody, portable credential delivery and named-only
accounts; the API-key spend card; and the durable worker execution ledger
(matrix-pi split placement). This change adds no field under
`manifest.authentication`, so `auth_contract_fingerprint` and existing native
logins are unaffected.

### Hardcoded Provider knowledge on the call, review and delegation paths

Paths at `4d19f5fba`. `SR` = `components/server-runtime/src/server`,
`MC` = `SR/managed_calls`,
`AA` = `components/server-agent-api/src/server/agent_api`.

| Area | Sites | Decision |
| --- | --- | --- |
| Target lists and Provider relations | `SR/agent_tools.rs:25-39` (`CALL_TARGETS`, `DEFAULT_CALL_TARGETS`, `CONTEXT_ONLY_TARGETS`), `:46-111` (context-only compatibility), `:114-139` (`same_family`, `target_allowed_for_caller`, `callable`), `:703-727` (`valid_targets`), `:737-764` (`builtin`), `:859-880` (reset to built-ins), `:1043-1074` (`own_family`, `image_refusal`), `:1099-1118` (`widen`), `:1152-1200` (`choose`), `:1336-1341`, `:1359-1385` (`GET /api/tools`, caller `None`) | A, D, E |
| Review preferences and gates | `SR/agent_tools.rs:332-406` (`ReviewPreferences` `claude`/`gpt`), `MC/selection.rs:120-157,709-760` (`ranked`, `reviewer_families`, `legacy`), `MC/coordinator/astra_gate.rs:47-66`, `MC/coordinator/fable_gate.rs:45-60`, `MC/selection/skills.rs:68-82`, `MC/selection/resolve.rs:236-280` (`owner_allows`, `automatic_allowed`) | E |
| Model family from model strings, routing lookup | `MC/selection.rs:30-57,159-196` (`managed_call_model_allowed`, `family`, `caller_family`, `same_model`, `runs_now`), `MC/selection/routing.rs:88-93,270-300,547-560` (compile-time table, `analysis_family`, orchestrator rows, `shadow_rows` by Provider), `MC/selection/resolve.rs:208-232,388-428,500-556`, `AA/control/delegate.rs:623-647` (`candidate_matches`) | D, E |
| Context-only, readiness and discovery | `MC/coordinator/readiness.rs:9-17,130,228-345,535-690`, `MC/coordinator/context_only.rs:17-160`, `MC/coordinator.rs:630-632,711,739-847,962-980`, `MC/coordinator/review_routing.rs:78,89,663,876,953-958,1108`, `MC/selection/resolve.rs:352-364`, `MC/runner.rs:360-366,883-898` | A, B |
| Skill Config | `components/store/src/store/preferences/skills.rs:18,46-72,117-150,179-215,233-316,371-404`, `MC/coordinator/review_routing.rs:108,135,259,739,917`, `components/server-runtime/src/agent_api.rs:960-962` | C, E |
| Wire, records, CLI | `components/wire/src/managed_calls/protocol.rs:13-18,116-119`, `components/wire/src/managed_calls/lifecycle.rs:298-319` (read by `components/store/src/store/managed_calls.rs:45-50`), `components/store/src/managed_calls/cli.rs:72,397,463-466,565-568`, `components/store/src/managed_calls/notice.rs:87` | B, F |
| Call building | `AA/actions.rs:264-308,829-863` | B |
| Delegation | `AA/control/delegate.rs:28-56,123-185,186-292,298-325,365-403,724-735`, `SR/session_api/delegation_creation.rs:35-85,127-160,243-268`, `SR/peer_notices/goal_creation.rs:39,103`, `SR/peer_notices/pending.rs:165,179`, `components/provider-sdk/src/delegation_profiles.rs:96-165`, `components/wire/src/runtime_wire.rs:543-547`, `components/machine/src/machine_broker/worker_launch.rs:1020-1045`, `src/worker.rs:556-575`, `src/worker/execution_launch.rs:92-119` | C |
| Web | `web/src/agentTools.ts:182-216,265-285`, `web/src/agentTools/AgentToolsPrimitives.tsx:73-149` | D, E |
| Already data-driven, kept | `components/machine/src/machine_plugins/launch_context.rs:268-296` (managed-continue flag), `components/wire/src/execution_environment/colocated.rs:17-33` (`supports_direct_native`) | A, C |

### Persisted and signed formats these decisions read

| Format | Reader today | Constraint |
| --- | --- | --- |
| Signed Provider package | Controller Catalog, Machine install, and the worker (`src/provider/mod.rs:996-1001` → `components/provider-sdk/src/lib.rs:1498`), all `deny_unknown_fields` | A new manifest field fails launch on an older worker. SDK source changes need a worker pin advance (req-4p2k7g). |
| Managed-call record | `Record::validate` on every store read | Rejects other Providers and `thought_level`. |
| Skill Config (`skills` scope) | `SkillsPreferences::decode` on every read | Closed Provider and family lists; a failure is `preferences_unavailable` for calls and delegations. |
| Tools documents and effort sidecars | `hub_agent_defaults`, `hub_session_override` | An unknown target resets the policy to built-ins, re-enabling calls. |
| `CallsPolicy.review` | `ReviewPreferences` (`deny_unknown_fields`) | req-g10008 round-trip compatibility; read by the Astra and Fable gates. |
| Delegation task setting and launch | `DelegationLaunchSpec` on Controller, Machine and worker | Codex-typed `codex` field. |

Related approved work: `chg-tn61bc` (model facts keyed by model, agent cards,
one resolver, risk classes), currently in its shadow release. This change
builds on its model facts, routing table and resolver and amends none of its
invariants. It lands after `chg-tn61bc` switches (Migration).

## Options & Trade-offs

1. **Add `matrix-pi-*` to each list.** Repeats the problem for every new
   Provider; contradicts the owner requirement. Rejected.
2. **Manifests declare capabilities, owner policy decides use, model facts
   give identity (chosen).** Every branch becomes a lookup in signed data or
   owner policy; shipped defaults reproduce today's behaviour.
3. **Owner policy only.** Policy cannot prove a runtime enforces read-only
   execution or output schemas; those are properties of the signed runtime.
   Rejected.

Within option 2:

4. **Where capabilities are read.** A Provider-level view taken before
   placement can disagree with the generation that runs, so it never admits
   anything. Admission reads the exact generation readiness would launch;
   delegation preparation uses the Catalog only to refuse early what no
   generation honours.
5. **Packages without declarations.** Failing closed would break retained
   Antigravity children and every review on a Codex or Claude Code
   generation published before the declarations; any default value is wrong
   for one of them. A frozen legacy table for first-party packages authored
   before the new SDK reproduces today exactly and expires with the last
   retained generation.
6. **Release ordering.** Holding manifest declarations until a worker
   deployment at the switch would shadow-compare data no signed package
   carries. The single worker pin advance therefore moves to the reader
   floor (R1); the switch needs no Machine release.

## Decision & Invariants

### A. Signed capability declarations (per exact package)

1. A Provider is a call or review target only if the signature-verified
   package that would run the call (exact version and digest) is published by
   the trusted first-party publisher and declares
   `runtime.managed_profiles.read_only_v1` with `provider.managed-profiles.v1`
   in `runtime.required_capabilities`; image calls also need `image_v1`.
2. New optional, closed `runtime.calls`:

   | Field | Values (absent) | Meaning |
   | --- | --- | --- |
   | `context_only` | bool (`false`) | Split-only keeper execution: never launched on the execution Machine; only fresh text context asks and fresh or continued workspace analyses and reviews; no image calls (today's Antigravity rules). |
   | `structured_output` | `enforced`, `review_schema_only`, `none` (required) | `enforced` validates any closed JSON Schema; `review_schema_only` accepts only Matrix's review schema; `none` accepts text only. |
   | `continuation` | `native`, `bound_session`, `none` (required) | `native` resumes natively (Codex, Claude Code). `bound_session` reopens the `managed_session_id` bound in the trusted execution descriptor and needs a resumable native ID and a runtime Machine with managed resume (today's managed-continue capability). |
   | `reject_leading_slash_prompts` | bool (`false`) | Refuse prompts the runtime would read as a native slash command. |
   | `caller_wait_ms` | 0–60000 (`0`) | Longest synchronous Matrix MCP wait the runtime tolerates as a caller (the peer-wait limit). |

   SDK validation keeps the declarations and the signed launch arguments
   consistent: a `context_only` runtime declares `structured_output` other
   than `none` only if its read-only profile carries
   `--cowboy-output-contract=v1`; `continuation: bound_session` holds if and
   only if that profile carries `--cowboy-managed-continue=v1`, which the
   Machine already reads (`launch_context.rs:268-296`). A package authored at
   SDK 3.10 or later that declares `read_only_v1` must declare
   `runtime.calls`.
3. New optional, closed `runtime.delegation`, what a delegated session of the
   package honours:
   - `goal: {default: bool}`: the runtime implements Matrix's delegation goal
     protocol (bounded objective with token budget and goal watch);
     `default` applies when the caller omits `goal_mode` (Codex: `true`).
     `goal_token_budget` is honoured exactly when `goal` is declared.
   - `options`: a subset of the closed Matrix vocabulary `memory_recall`
     (bool), `web_search` (`disabled`, `cached`, `live`), `service_tier`
     (`default`, `fast`, `flex`) and `fast_mode` (bool). Each option declares
     one application channel: `environment` (a signed variable set to `1`),
     `arguments` (a signed argument list per value, collected into the JSON
     list carried by the variable named in `argument_variable`) or `config`
     (an ACP config option ID and value set before the first turn).
     Channel variables are never inherited: the worker removes them from
     its environment before applying the admitted options, as today.
   - `conflicts`: value pairs refused together (Codex: `fast_mode: true` with
     `service_tier: flex`).

   The Codex package declares today's channels verbatim
   (`COWBOY_CODEX_DELEGATION_MEMORY_RECALL`; `argument_variable`
   `COWBOY_CODEX_DELEGATION_CONFIG_ARGS` with `-c web_search=…` and
   `-c service_tier=…`; config `fast-mode`), so its launcher is unchanged.
4. New optional `runtime.agent_spawn.config`: ACP config option values applied
   before the first turn of every session an agent spawns, delegated or not.
   Codex declares `prompt-suggestions: off`, replacing the Provider check and
   the `COWBOY_CODEX_PROMPT_SUGGESTIONS` literal test.
5. Configuration option presentation gains the closed field
   `cache_impact: "preserves_cache"`, which the Web run-configuration warning
   already reads.
6. **Packages without declarations.** One SDK accessor, used by Controller,
   Machine and worker alike, returns the declared values; for a first-party
   package authored before SDK 3.10 it returns the entry for its Provider ID
   in a frozen table embedded in the SDK
   (`components/provider-sdk/legacy-call-capabilities.json`); otherwise it
   returns no capability. The table holds exactly today's decisions for
   `codex`, `claude-code` and `antigravity`: Antigravity's structured output
   and continuation still follow its signed flags; the peer wait is 60 s; and
   the Codex entry carries its delegation channels, goal default and the
   prompt-suggestions flag. Every other pre-3.10 package has no call
   capability, as today. The table is never extended and is deleted when no
   retained generation predates SDK 3.10.

### B. Where capabilities are read

7. Wire, record and CLI validation is structural (§F). Tools policy
   (enablement, targets, default, Auto order, approvals) needs no capability;
   it names Providers as data. One policy rule keeps today's dependency on a
   capability: an explicit request to a Provider outside the Tools targets is
   admitted without an approval question when calls are enabled and the
   generation readiness would launch is `context_only` (today's Antigravity
   rule); otherwise it is `policy_denied`, as today.
8. Capability checks run per candidate on the exact generation readiness
   would launch. For each runtime Machine candidate, readiness resolves the
   installed generation and applies the accessor: managed profile,
   `context_only` (such a generation is never launched on the execution
   Machine; the existing account-admission refusal from the local probe is
   kept), request compatibility, structured output, and continuation
   (`bound_session` also needs Machine managed resume). A failing candidate
   is skipped with its reason; Auto tries the next one; an explicit target
   returns the reason (`unsupported_capability`). Split-only placement is
   thus a property of the generation, not of the Provider ID.
9. Continuations read the child's pinned generation before quiescing it, and
   the runner rechecks the pinned generation before launch, as today.
10. **Effective review output.** A review or design review submitted with text
    output runs with Matrix's review schema exactly when the admitted
    generation declares `review_schema_only`; the call record stores the
    effective output. Request builders (`actions.rs`, `cowboy review`) stop
    attaching the schema by Provider. Bound reviews keep carrying it, and
    replays of operations admitted before the switch keep their recorded
    output.
11. Discovery (`calls.capabilities()`, `GET /api/tools`, Skill Config choices)
    projects the generation readiness would launch, else the newest trusted
    Catalog generation, so discovery and admission agree (req-g10007).
12. Host runtime policy (`runtime_allowed`, project placement) stays
    authoritative for every candidate; declarations never widen placement, so
    Claude Code remains OVH-only through its host restriction.

### C. Delegation

13. **Preparation** keeps `chg-tn61bc`'s synchronous boundary. It validates
    the request shape and the closed option vocabulary and, with a read-only
    snapshot of the requested Provider's trusted Catalog generations, refuses
    an option or goal request no generation declares
    (`delegation_option_unsupported`). It fixes `goal_mode` (the explicit
    value, else the newest generation's declared default) and with it the
    executor contract variant.
14. **Admission** (`delegate::admit`, after `resolve_runtime`) reads the exact
    generation installed on the chosen runtime Machine. It refuses a
    requested option or goal decision that generation does not honour
    (`delegation_option_unsupported`). It merges the owner's per-Provider
    option defaults with today's rules (a configured goal budget is both the
    default and the ceiling), applying only declared options and recording
    skipped defaults in the route receipt. It selects `executor_v1` exactly
    when the generation declares it and the runtime protocol supports
    delegation launches; otherwise the ordinary profile runs and any
    requested option is refused. It records the admitted version and digest.
    Callers never name a profile.
15. **Creation** pins the generation under the preparation hold and refuses
    with `provider_generation_changed` (retryable, nothing launched) when the
    pinned digest or the runtime protocol differs from admission.
    `pinned_setting` no longer drops a launch silently.
16. Neutral types:

    | Today | Replacement |
    | --- | --- |
    | `CodexDelegationConfig` (SDK) | `DelegationOptions`, serde-identical fields; the Codex translation (`to_codex_config_args`) is replaced by the declared channels (§A.3). |
    | `DelegationLaunchSpec.codex` (wire, delegation task setting) | `options`; readers accept `codex` as an alias. |
    | `DelegationSkillConfig.codex`, `merge_codex_defaults` | `options: {<provider>: DelegationOptions}`, merged at admission (§C.14); a stored `codex` member reads as `options.codex`. |
    | `Delegate::launch`, `matches`, `pinned_setting` (profile and options by Provider ID) | Selection and validation at admission and creation (§C.14-15). |
    | `apply_delegation_config` and the Machine's Codex check | Each set option is applied through the exact package's declared channel; an undeclared set option fails the launch. |
    | `Delegate::goal`, `goal_creation.rs`, `pending.rs` (`provider == codex`) | Declared `goal`; the persisted task's `goal_mode`, and for a legacy task without it the pinned generation's declared default. |
    | `apply_agent_spawn_preferences` | `runtime.agent_spawn.config`. |

17. **Colocated delegation.** `mcp_runtime_allowed` and the Machine's
    colocated launch check accept a colocated binding exactly when the pinned
    package declares direct-native support (the existing signed
    `supports_direct_native` contract), replacing `provider == antigravity`.

### D. Model identity

18. `models/models.json` gains per-Provider native model-ID aliases
    (`offered_by.<provider>.model_ids`) for the raw ACP strings sessions
    report, matched after stripping context suffixes such as `[1m]`, and
    audited by `score.ts --audit`. Floating aliases (`opus`) move with the
    Provider's current mapping in the upgrade flow. A caller model that
    cannot be resolved this way is "unknown".
19. Second-opinion exclusion compares the canonical `(vendor, family)` of the
    caller and candidate models. This preserves today's allowed pairs (`sol`
    reviewed by `astra`, `gemini-neon` by `gemini-hydrogen`, a Gemini
    Antigravity session by Claude Code) and today's exclusions (Opus offered
    by Antigravity and by Claude Code is one family).
20. **Provider relations.** `V(p)` is the set of vendors of the
    non-orchestrator models `p` offers. Two Providers are own-vendor when they
    are the same Provider or both offer exactly one vendor and it is the same.
    - Own-vendor replaces `same_family` wherever it is used: `self_images`
      and `image_refusal`, built-in targets, Tools target configurability,
      own-family context asks, the unknown-model fallback and the
      continuation check in `runs_now`. A Provider is always own-vendor with
      itself, so Codex and Claude Code still never default to calling
      themselves and still need `self_images`.
    - A Provider offering more than one vendor may be configured as its own
      target (explicit opt-in, never a built-in default), guarded by
      per-model exclusion: today's Antigravity rule.
    - An unknown caller model fails closed against every own-vendor
      candidate, as today's `same_vendor` fallback does. A caller offering
      several vendors excludes only itself, as today.
    - `codex-deepseek` and `claude-deepseek` (vendor `deepseek`) are no longer
      own-vendor with Codex and Claude Code: a listed expected difference.
    - `GET /api/tools` projects each agent kind's allowed targets, so the Web
      stops mirroring `sameFamily` and `targetAllowedForCaller`.
21. Orchestrator-only models carry an evidence-referenced behaviour object
    `{"id": "orchestrator_only", "summary", "evidence", "verified_at"}` in the
    `chg-tn61bc` behaviour shape (on `gemini-pro-orchestrator-neon`). Managed
    calls, `facts_allow`, routing rows and preset projections exclude models
    whose `behaviours[].id` contains it, replacing
    `provider == "antigravity" && is_orchestrator_model`.
22. A model is a reviewer on Provider `p` when a review row of `p`'s effective
    routing table (§E.24) matches its family, or an approval gate (§E.25)
    names its family; this replaces `reviewer_family_allowed`,
    `reviewer_families` and `selection::family`. Today's rows and gates give
    exactly today's sets: Codex `sol`/`astra`, Claude Code `opus`/`fable`,
    Antigravity `gemini-neon`/`gemini-hydrogen`/`opus`.

### E. Owner policy, routing and gates

23. Shipped defaults are hand-reviewed data in new, additive
    `models/routing.json` sections (schema 1), audited by `score.ts --audit`:
    `default_targets` (`codex`, `claude-code`; Antigravity and every other
    Provider opt-in), `review_groups` (`anthropic`: `opus`, `fable`;
    `openai`: `sol`, `astra`; effort `max`) and `gates`.
24. **Effective routing table.** It is the shipped table with owner cells from
    the `call_policy` scope overlaid; each owner cell replaces one shipped
    (Provider, tier) cell and uses the shipped row schema. A Provider without
    an effective row for a role and class is never chosen automatically; a
    named preset then needs owner authorization (Tools pin, Skill Config row
    or owner cell), else `preset_outside_class`. `score.ts --audit` requires
    an entry, possibly empty, for every first-party Provider declaring
    `read_only_v1`. Owner cells are server-verified owner authorization in
    `chg-tn61bc`'s sense.
25. **Approval gates** are rows `{vendor, family, effort?, mode,
    owner_preference?}`. Shipped rows: `openai`/`astra`/`max`, mode
    `approval` (owner prompt or `ask:true`), owner preference `only`; and
    `anthropic`/`fable`, mode `explicit_request` (owner prompt only),
    owner preference `first`. A preference satisfies a gate when the
    vendor's review group is exactly the gated family (`only`) or starts
    with it (`first`). Gates apply to every generation and every Provider
    offering the family, are enforced through today's server-verified
    channels, and gated bindings are never chosen automatically. Owner rows
    in `call_policy.gates` replace the shipped list.
26. **Review preference groups** are keyed by vendor: `{families, effort}`.
    Legacy `claude`/`gpt` and their efforts are the stored form of the
    `anthropic`/`openai` groups; other vendors use an optional `groups` field.
    A Provider's reviewer families are filtered and ordered by the group of
    each model's vendor; vendors without a group keep every reviewer family
    in routing order (Antigravity's Gemini families today). The effort policy
    follows each model's vendor group. The Web renders preference rows from a
    Controller projection labelled with optional model-facts display names
    (`vendors`, `families`).
27. **Owner-only writes.** Gates and routing cells (`call_policy`), Skill
    Config (`skills`) and Tools defaults (`tools.defaults_set`) are writable
    only by the owner through the Web UI or an owner-authenticated device.
    Matrix MCP agent callers get typed read-only discovery and are refused
    (`owner_only_preference`, `tools_widening_denied`); this is the
    documented exception to agent control. `override_widens` also treats an
    agent-written session override as widening when it adds a target, adds a
    family to a review group, or makes a gate's owner-preference predicate
    true.
28. **Structural validation never resets.** Tools documents, Skill Config,
    `call_policy` and review groups are validated for shape, closed
    enumerations, valid IDs and bounds. Unknown or uninstalled Providers and
    families are kept, then inert or refused at execution
    (`unsupported_capability`, `provider_unavailable`), never a reason to fall
    back to built-in defaults.
29. Skill Config applies to every call-capable Provider. Its editor
    vocabulary (`choices()`) is computed by the Controller from discovery and
    model facts; the store validates structurally. A Provider without a Skill
    Config row or priority ranks after configured Providers, in Tools order.

### F. Validation and enforcement

30. Wire, record and CLI validation accepts any structurally valid Provider ID
    (`opaque_id::valid_id`) or `auto`; admission, not parsing, decides
    membership. `configuration` keys accept `thought_level`. The CLI passes
    the agent ID through; the Controller resolves the legacy alias `claude`
    and projects `alias` from one compatibility table. The peer-wait limit is
    the caller generation's `caller_wait_ms`. Completion notices name no
    Provider.
31. `tools/check-provider-literals.ts`, part of `just check`, fails when a
    Provider ID or a model-family name from the shipped data appears as a
    string literal in the files of the Context inventory (file list in its
    configuration). Exceptions: tests and fixtures; shipped data
    (`models/*.json`, `plugins/*`, the SDK legacy table); persisted-format
    compatibility mappings (legacy review fields, the CLI alias); and named,
    time-boxed entries owned by another change (the execution-ledger branches
    in `worker_launch.rs` and `execution_launch.rs`, owned by the
    split-placement ledger change).

### G. matrix-pi enablement

32. `matrix-pi-*` manifests declare `read_only_v1` (launch argument
    `--matrix-pi-profile=read-only-v1`), `provider.managed-profiles.v1`, and
    `runtime.calls` with `context_only: false`, `structured_output:
    "enforced"` and `continuation: "native"`, plus
    `cache_impact: "preserves_cache"` on `reasoning_effort` for
    `matrix-pi-openai`. `caller_wait_ms` stays absent until Pi's MCP timeout
    is measured. `executor_v1` and `runtime.delegation` follow when Columbus
    `chg-ty9hns` D.17 is met.
33. Data shipped with them: `offered_by.matrix-pi-*.model_ids`
    (`openai/gpt-6.2-sol`, `openai/gpt-6-luna`, `deepseek/deepseek-flash`);
    `matrix-pi-deepseek` added to `deepseek-v4.1-flash.offered_by`; and
    routing entries (for owner approval with this change) `matrix-pi-openai`
    review routine `sol:high`, elevated `sol:high` (no `xhigh` preset),
    critical `sol:max`, analysis `sol:medium`, context ask `luna:high`, and
    `matrix-pi-deepseek` analysis and context ask `flash:high` with no review
    rows. Both stay opt-in in Tools.

## Migration / Compatibility

1. **Sequencing.** Starts after `chg-tn61bc` Release N+2 (resolve) has
   switched, so `selection/resolve.rs` is the single selection path migrated
   here. `chg-tn61bc` closes before this change closes, because its Living
   Spec is a target here.
2. **Release R1 (reader floor).** One batched Hawk deployment of Controller,
   Web and a Machine release that advances the `cowboy-workers` pin, needed
   because SDK sources change (req-4p2k7g) and workers parse packages
   strictly. It needs explicit Machine maintenance acceptance and is batched
   with the pending `matrix-pi-openai` Zion-bridging pin advance if that is
   still pending. Other Machines take the same Machine release before they
   install an R2 package. R1 contains:
   - Provider SDK 3.10: the optional fields of §A, the legacy table and the
     accessor, in Rust and in `provider-ui`.
   - Controller readers: `Record::validate` (any valid Provider ID,
     `thought_level`); structural `SkillsPreferences::decode` with
     `delegation.options`; structural Tools validation that keeps unknown
     targets; the optional review `groups` field; `DelegationLaunchSpec`
     `options` with the `codex` alias; the `call_policy` scope readable with
     shipped defaults, and stored owner gate rows enforced on the existing
     path.
   - Machine and worker: §C.16-17 behaviour (option channels, alias,
     colocated check) through the accessor, identical for every existing
     package.
   - Web: accepts the new manifest fields; uses the projected allowed targets
     and review groups when the Controller provides them.

   R1 writes nothing new: new shapes are refused on write until R3. Rollback
   from R1 to the previous release is safe.
3. **Release R2 (declare + shadow).** Signed releases authored at SDK 3.10
   declare §A for `codex`, `claude-code` and `antigravity`, equal to their
   legacy-table entries, and for `matrix-pi-*` (§G). A Machine without R1
   refuses them before install (`ProviderSdkUnsupported`), never at launch.
   Shipped data: model IDs, the orchestrator behaviour, display names,
   routing sections and matrix-pi rows. The Controller computes every
   Context-table decision both ways and records mismatches as typed signals.
   Expected differences, listed up front:
   - `*-deepseek` own-vendor relation (§D.20);
   - Antigravity Gemini reviews take the effort of their own vendor group
     (default Max) rather than the Claude group's;
   - the serving generation alone decides an unbound review's output
     (§B.10): a CLI Auto review can select an opted-in `review_schema_only`
     target, and with such a target opted in, unbound reviews served by
     another Provider return text instead of the review schema;
   - unsupported delegation options are refused with
     `delegation_option_unsupported` instead of a Codex-only message, and
     options are refused rather than dropped on a runtime too old for
     delegation launches;
   - the Web shows signed display names (Claude Code instead of Claude), and
     completion notices name no Provider.

   Switch gate: (a) zero unexpected mismatches over 3 days on Hawk;
   (b) a deterministic conformance matrix covering every Context-table
   decision for every installed Provider and caller, with known, unknown and
   multi-vendor caller models, legacy and declared generations, old and new
   runtime protocols, gates, delegation options and settings reload;
   (c) every enrolled Machine on R1.
4. **Release R3 (switch).** Controller and Web only; the Machine and worker
   halves shipped in R1. The data-driven path decides; hardcoded lists and
   branches are deleted; the literal check is enabled; owner editors for
   `call_policy`, review groups and per-Provider delegation options open.
5. **Rollback.** R3 to R2 and R2 to R1 are safe: R1 reads every R3 write and
   its existing path enforces stored owner gate rows, so no owner gate is
   lost. Owner routing cells and non-legacy review groups stay stored
   unchanged and inactive until roll-forward; meanwhile the shipped rows and
   legacy review preferences apply. Releases before R1 are no rollback target
   once an R2 package exists.
6. This moves the single worker pin advance of the earlier draft from the
   switch to R1; the switch is a Controller and Web deployment.
7. `req-6m3v9e`'s SDK version moves with R1 through `Vasco-Sync`.

## Delta

Placement: `req-pncap1`, `req-pnev75`, `req-pndg74`, `req-pnmdn2` and
`req-pnpq73` go to `specs/domains/execution/managed-calls-and-delegation.md`;
`req-pnmf76` to `specs/domains/provider-contracts.md`; `req-pnrt77` to
`specs/architecture/model-routing.md`.

### ADDED req-pncap1: Call targets come from declared capabilities and owner policy

A Provider is a call, review or delegation target only when the exact signed
first-party package that would run declares the required capability and owner
policy enables it. Matrix core holds no Provider, preset or model-family list
for these decisions, and shipped defaults are data that reproduce today's
targets.

- Verified-by: manual:the R2 shadow shows no unexpected mismatches, the conformance matrix passes, and a `matrix-pi-openai` read-only review is admitted with no code naming it

### ADDED req-pnev75: Capabilities are read from the generation that runs

Capability checks for calls (managed profile, context-only placement, request
compatibility, structured output, continuation) use the exact generation
readiness would launch on each candidate Machine or the child's pinned
generation; a failing candidate is skipped with its reason. A text review on
a `review_schema_only` generation runs with Matrix's review schema, and host
runtime policy is never widened.

- Verified-by: manual:a Machine pair with different Antigravity generations selects the one that enforces the output contract, and Claude Code children still run only on OVH

### ADDED req-pndg74: Delegation honours only what the admitted package declares

Delegation options, goal mode and the executor profile are validated against
the exact generation on the chosen runtime Machine and re-verified when
creation pins it; an unsupported request is refused with a typed error, never
dropped. Option application, agent-spawn configuration and colocated
delegation come from signed declarations.

- Verified-by: manual:a Codex delegation with `web_search` and `fast_mode` launches with the same arguments and config as today, and the same options on Claude Code are refused with `delegation_option_unsupported`

### ADDED req-pnmdn2: Exclusion and approval gates use model identity

Second-opinion exclusion compares the `(vendor, family)` of model facts
resolved from the session's observed model; an unknown caller model excludes
every own-vendor candidate. A Provider is always own-vendor with itself for
self-target and image rules. Approval gates key on vendor, family and effort,
so one model offered by two Providers is one model and every generation of a
gated family stays gated.

- Verified-by: manual:a Codex `gpt-6.2-sol` caller is refused a `matrix-pi-openai` Sol review, Astra Max offered by any Provider requires approval, Sol-to-Astra review stays allowed, and a Codex image call to Codex still needs `self_images`

### ADDED req-pnpq73: Call policy is owner-only and never reset by validation

Approval gates, routing cells, Skill Config and Tools defaults are writable
only by the owner; agents read them through typed discovery. Session
overrides only narrow. Saved policies keep unknown Providers and families and
are refused at execution rather than reset.

- Verified-by: manual:an agent MCP write to `call_policy` is refused with `owner_only_preference`, and a saved policy naming an uninstalled Provider survives Controller restart unchanged

### ADDED req-pnmf76: Call and delegation capabilities are signed declarations

Provider packages declare call capabilities (`runtime.calls`), delegation
options and goal support (`runtime.delegation`), agent-spawn configuration and
option cache impact in closed signed fields that the SDK keeps consistent
with the signed launch arguments. First-party packages authored before these
fields take their capabilities from a frozen SDK table that reproduces the
previous behaviour; any other package without them has no call capability.

- Verified-by: manual:every first-party R2 package's declarations equal its legacy-table entry, and a package that declares `continuation: bound_session` without the managed-continue argument fails validation

### ADDED req-pnrt77: Routing eligibility comes from the effective routing table

The effective routing table is the shipped table with the owner's cells
overlaid. A Provider without an effective row for a role and class is never
chosen automatically, and a named preset outside the rows needs owner
authorization. Reviewer families and gates are data: a model reviews on a
Provider only when a review row matches its family or a gate names it, and
orchestrator-only models never run managed calls.

- Verified-by: manual:`matrix-pi-openai` resolves through its shipped rows after the owner opts it in, and an owner cell removing a Codex row stops Auto from choosing it

### MODIFIED req-g10008 @ sha256:60eb1520f8de: Agent tools may narrow but not self-widen

Agent policy respects the parent lineage and admitted call targets. A
partial session override preserves unrelated settings; null restores
defaults. Agents cannot increase their per-turn limit or shed inherited
restrictions by defaults or continuation. An agent-written override cannot
add a call target, add a family to a review preference group, or satisfy an
approval gate's owner-preference predicate.

Review preferences are vendor groups. Keep optional legacy
`CallsPolicy.review` (`claude`, `gpt` and their efforts, the stored form of
the `anthropic` and `openai` groups) and per-session partial review fields
round-trip compatible; other vendors use an optional `groups` field. Saving
unrelated Tools fields must preserve legacy review preferences and groups
(including for unmigrated users); do not use absence of the retired review
editor or of `groups` to erase stored policy. Stored Tools documents are
validated structurally: a target or family naming an unknown or uninstalled
Provider is kept and refused at execution, never a reason to restore
built-in defaults.

Source: `components/server-runtime/src/server/agent_tools.rs`,
`components/server-agent-api/src/server/agent_api/control.rs`.

- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::sessions_override_only_what_they_name_and_policy_limits_hold`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/control_tests.rs::an_agent_may_lower_but_never_raise_its_calls_per_turn_limit`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/control_tests.rs::agents_cannot_shed_tools_through_defaults_or_continuations`
- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::a_stale_client_still_saves_through_the_legacy_field`
- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::continuation_keeps_memory_and_review_choices_without_widening_call_targets`
- Verified-by: manual:an agent override setting its OpenAI review group to `astra` only is refused as widening, and a stored target naming an uninstalled Provider is kept

### MODIFIED req-a8k4ma @ sha256:8b47c0923082: Closed typed preference scopes

- Preferences are stored per user and scope. Writable scopes: `about`,
  `trash`, `doc_translation`, `superagent`, `context_rollover`, `skills`,
  `call_policy`; `delegation` is read-only.
- A scope without defaults is `unknown_scope` on read and
  `invalid_preferences` on write. Unknown fields, including `owner`, are
  rejected.
- `about` accepts only `usage_order`, `machine_order` and
  `usage_top_bar_hidden`; order lists hold at most 256 unique IDs of 1–128
  `[A-Za-z0-9_.:-]` characters, and an empty list restores the default.
- `trash.retention_days` is 1–365 (default 30). Discovery is the static
  `schema()`.
- `call_policy` holds owner routing cells (`routing`: Provider, routing-table
  tier and rows in the `models/routing.json` row schema) and approval gates
  (`gates`: vendor, family, optional effort, mode and optional
  owner-preference predicate); an absent group means the shipped defaults.
  Validation is structural, and rows naming unknown Providers or families
  are kept.

Source: `components/store/src/store/preferences.rs`,
`components/server-runtime/src/server/preferences.rs`.

- Verified-by: `test:components/store/src/store/preferences.rs::closed_schema_rejects_unknown_fields_duplicate_ids_and_unbounded_input`
- Verified-by: `test:components/server-runtime/src/server/preferences.rs::preferences_http_input_rejects_authority_and_unknown_fields`
- Verified-by: manual:a `call_policy` write with an unknown field is refused, and one naming an uninstalled Provider is stored unchanged

### MODIFIED req-a8k4mc @ sha256:bd086d4c0332: Person-only scopes and session-keyed agent writes

- `delegation`, `skills` and `call_policy` are person-only: the Agent API
  refuses them with `owner_only_preference`; HTTP refuses non-person callers
  with 403. Agents may read `call_policy` through typed discovery.
- Agent operation IDs become `agent-sha256(parent_session, operation)`, and
  the owner is re-checked from the live parent session.
- HTTP writes must carry a `dataset` (body or `x-cowboy-dataset`) matching the
  authenticated account, else 409 `dataset_changed`.
- Commits announce scope and revision only to the affected user.

Source: `components/server-agent-api/src/server/agent_api/actions.rs`,
`components/server-runtime/src/server/preferences.rs`.

- Verified-by: `test:components/server-agent-api/src/server/agent_api/actions.rs::skills_scope_refuses_agents_at_both_write_layers`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/actions.rs::document_operation_identity_is_parent_scoped_and_stable`
- Verified-by: `test:components/server-runtime/src/server/preferences.rs::skills_http_is_dataset_bound_person_only_and_migrates_by_group`
- Verified-by: manual:an agent write to `call_policy` is refused at both the Agent API and HTTP layers

## Verification

- Verified-by: manual:Matrix gate `just check`, the conformance matrix and the provider-ID literal check pass on R3
- Verified-by: manual:a rollback rehearsal from R3 to R2 keeps an owner-added gate enforced and every stored policy byte-identical
- Verified-by: manual:Hawk acceptance: Claude Code starts a read-only review on `matrix-pi-openai` that returns a schema-valid result and cannot write; Codex, Claude Code and Antigravity call and delegation behaviour is unchanged apart from the listed expected differences

## Status: deferred (owner decision 2026-12-12)

Not approved; work paused after the third Gemini Neon design review
(`call-nge5mtd7`, verdict needs-attention, 7 high findings) so the team can
focus on matrix-pi split placement (Columbus `chg-ty9hns` E/F). Round-1..3
review findings are kept next to this spec in `reviews/`.

Remaining high findings at r3 (259c971):

1. `own_vendor` replacing `same_family` everywhere makes distinct Providers of
   one vendor (Codex and `matrix-pi-openai`) equivalent, bypassing opt-in Tools
   policy and blocking cross-Provider Tools/image calls.
2. The effective review output stored on `Record` is not in the R1 reader
   floor (`deny_unknown_fields`), breaking pre-switch replays.
3. Generic `call_policy.gates` cannot be enforced after an R3 -> R2 rollback
   and lack a data-driven prompt/refusal contract.
4. R1 write refusal and partial `delegation.options` wiring break Tools saves,
   delegation creation and Codex budget ceilings on rollback.
5. `Delegate::prepare` fixes an omitted `goal_mode` from the newest Catalog
   generation, breaking Machines that run older generations.
6. Validation order for `context_only` with `structured_output: none` versus
   `review_schema_only` conflicts with the text-to-schema promotion (§B.10).
7. The inventory cites non-existent `managed_calls/{cli,notice}.rs` paths and
   omits `colocated_preparation.rs` and other hardcoded sites.

Proposed restart plan (not yet decided by the owner): split into A1 (call
targets and review eligibility from data, model-ID aliases, matrix-pi routing
rows, same-model/same-family exclusion, family-keyed Astra/Fable gates on the
existing enforcement path), A2 (provider-neutral delegation options across
generations) and A3 (generic owner gates and `call_policy` overrides); and
relax rollback from "any release pair" to "each switch behind a flag that can
be turned off".
