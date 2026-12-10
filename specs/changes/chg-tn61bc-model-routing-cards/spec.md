# Model routing: provider cards, agent cards, risk classes and a single resolver

## Context

Model choice for managed calls and delegated sessions is spread over five
sources with different shapes, and agents reconcile them by reading prose:

| Source | Content | Shape |
| --- | --- | --- |
| `help:"models"` (`models/summary.md`) | tiers, effective routing, evidence | generated Markdown |
| `models/routing.json` via `calls.capabilities().review_selection` | review/analysis tiers and allow rows | structured |
| Skill Config (`skills` preference scope) | review/delegation defaults, quota policy | structured |
| `prepare-delegation` / `dispatch-plan` skill bodies | "default Sol Medium", "no GPT 6.2 for security topics", "no GPT for UI design", "no Astra/Fable" | prose |
| Repository guidance (`AGENTS.md`/`CLAUDE.md`) | which paths are high risk | prose |

Observed consequences (Hawk Controller ledger, `models/field/2026-11-23.json`,
`docs/review-routing.md`):

1. **Over-provisioning.** 511 of 538 GPT reviews in 14 days ran `astra-max`
   (~93% of GPT managed-call tokens). After the 2026-11-21 fix, Codex
   `routine` and `high` still both resolve to `gpt-6.2-sol:max` (median 3.7M
   tokens/review) while `astra-medium` reviews median 0.3M. The paired pilot
   (4 inputs, 14 serious defects) found Sol Max 12/14 at 12.9M tokens versus
   Sol Medium 9/14 at 4.0M: max effort buys recall, but nothing scopes it to
   the reviews that need it.
2. **Evidence gaps default upward.** `models/catalog.json` cannot rank most
   providers ("candidates do not share enough scored tasks"), and there is no
   Claude Opus High vs Max reviewer arm; the current tables fill the gap with
   the strong tier.
3. **Model facts live in prose.** Behavioural facts such as GPT 6.2
   interrupting security-adjacent tasks are written into skill bodies, so a
   model upgrade silently stales them and the upgrade flow never revisits them.
4. **Risk is not machine-readable.** Project risk paths exist only in prose,
   so the Controller cannot enforce or audit them, and every planner re-derives
   them at token cost.

External practice points the same way: routing on (model × reasoning
strategy) pairs with a cost/quality table (RTR, WWW '26), reasoning effort as
a dated model-specific contract whose omission semantics differ per model
("The Price of Thinking", 2026), diminishing and sometimes negative returns
from maximal thinking (ACL 2026 Findings "When More Thinking Hurts"), adaptive
thinking where effort is a soft ceiling and the model already scales thinking
per step (Claude adaptive thinking; Opus 5.5 defaults to `medium`), A2A 1.0
AgentCard/AgentSkill as the role-description shape, OpenRouter/models.dev as
the model-fact catalogue shape (`supported_efforts`, `default_effort`,
pricing), and route receipts recording how much compute a route received.

## Options & Trade-offs

1. **Keep per-skill prose, tune the numbers.** Cheapest change, but every
   planner still re-derives routing, facts still stale on upgrade, and nothing
   is enforced. Rejected.
2. **Let agents read cards and decide.** Cards alone move the facts into data,
   but each agent still spends context reading them and reaches different
   answers. Rejected as the primary path; cards remain readable on demand.
3. **Cards as facts + one Controller resolver + repository risk profile
   (chosen).** Agents declare intent (role, risk, paths, traits); the
   Controller resolves a binding from versioned data and returns a ~200-byte
   answer with its reasons and escalation path. Costs: a new resolver module,
   one new file format, ledger receipt rows. Gains: deterministic choice,
   enforcement, auditability, near-zero agent tokens, and a feedback loop.
4. **Learned/online router (RouteLLM/RTR-style classifier).** Premature: the
   ledger does not yet record outcome quality per route. Receipts from option
   3 are the prerequisite dataset; revisit later.

## Decision & Invariants

### Data layers

| Layer | Location | Owner | Contains |
| --- | --- | --- | --- |
| Provider manifest | `models/providers/<provider>.json` | `model-intel` refresh (upgrade flow) | facts only |
| Agent card | `models/agents/<role>.json` | reviewed by hand | role contract |
| Evidence + routing table | `models/catalog.json`, `models/routing.json` (existing) | `model-intel` | judgements |
| Project risk profile | `.matrix/risk.toml` in the target repository | the project | risk classes and traits by path |

"Provider manifest" avoids colliding with the existing UI `ProviderManagementCards`.

**Provider manifest** fields per model: `id`, `family`, `released`,
`context_window`, `efforts[]`, `default_effort` and the observed semantics of
omitting effort, `adaptive_thinking`, `effort_change_keeps_prefix_cache`
(with evidence reference), `billing` (`subscription_quota` | `api`),
`behaviours[]` (named, evidence-referenced facts such as
`security_topic_interruptions`), `verified_at`, `source` (native catalogue,
ACP config options, vendor docs). Generated from native catalogues and
validated against `plugins/<provider>/provider.json` `configuration_presets`;
it never contains tiers or recommendations.

**Agent card** (A2A 1.0 `AgentSkill`-shaped so it can later be published):
`id`, `description`, `version`, `purposes` (call purposes or `delegate`),
`skills[]` (`id`, `name`, `description`, `tags`, `examples`), `requires`
(capabilities/traits), `avoid` (manifest behaviours or traits that disqualify
a binding, e.g. `ui_design` avoids vendor `openai`; `security` avoids models
with `security_topic_interruptions`), `default_class`, `escalation`, and the
output contract reference. Initial roles: `reviewer`, `design-reviewer`,
`analyst`, `context-asker`, `implementer`, `explorer`, `ui-designer`.

### Risk classes

| Class | Meaning | Effort policy |
| --- | --- | --- |
| `routine` | default for everything not below | evidence sweet spot per role (never `max`) |
| `elevated` | hard or sensitive work that is recoverable | same model family one step up (e.g. `high`/`xhigh`), never `max` |
| `critical` | exactly three categories, each needing a concrete `reason` | `max` permitted |

Critical categories: `security_compromise` (a defect could let the system be
taken over: credentials, authn/authz, isolation, firewall/TUN/proxy, crypto,
sandbox enforcement); `irreversible_destruction` (data loss or corruption that
backups cannot undo, destructive migrations, deletion); `blast_radius` (one
change that can take down many hosts, services or users at once with severe
harm: fleet-wide deployment transactions, rollback/health gates, shared
schemas or registries consumed by every machine). An explicit user choice of
model or effort always wins and is recorded as such.

### Resolver

One Controller function `selection::resolve(intent) -> Resolution` serves
three entry points: `calls.start` when no preset is named, `sessions.delegate`
when no preset is named (it takes `role`), and a read-only SDK preview
`matrix.models.resolve(intent)` for planners.

`intent`: `role`, optional `risk` + `category` + `reason`, optional `paths`
(repository-relative), optional `traits`, optional `provider` preference,
optional explicit `preset` with `user_explicit`.

`Resolution`: `binding` (`provider/preset` plus resolved model and effort),
`class`, `why[]` (matched rules, short), `escalate_to`, `escalate_when[]`,
`estimate` (median tokens/minutes when measured), `receipt` id, and the
revisions of every input table.

Resolution order: explicit user choice → class = max(declared risk, profile
match) → filter candidates by agent-card `requires`/`avoid` against manifest
facts and availability/fresh quota → pick the routing-table row for
(role, class) → Skill Config defaults/priorities may reorder within the row,
never above the class ceiling.

### Refresh through the upgrade flow

`/matrix:upgrade` owns manifest refresh; `model-intel` owns evidence and the
summary. A Provider upgrade (or the daily audit reporting drift) runs:

1. **Inventory:** read the native model catalogue and ACP config options of the
   new runtime; regenerate `models/providers/<id>.json` and diff it.
2. **Evidence:** collect only for current models (the curated set below plus
   newly offered candidates). Benchmarks need at least two independent
   lineages (existing `methodology.toml`). Community and user reports
   (forums, issue trackers, practitioner write-ups) are a separate qualitative
   axis: a claim becomes a manifest `behaviour` only when at least three
   independent sources agree, or one source agrees with Matrix's own ledger or
   receipts; it is never scored. Disagreements stay in `models/report.md`.
3. **Guide for agents:** `models/summary.md` becomes a decision guide, not a
   score dump: per role and class the sweet-spot binding, the escalation
   target and triggers, `avoid` facts, confidence and evidence age, within a
   fixed byte budget (target ≤2 KiB) so it is cheap to load. Scores and
   sources stay in `catalog.json`/`report.md`.
4. **Prune:** propose the curated set (below) and remove everything else.

### Curated preset set

A Provider exposes only presets that earn their place, to cut picker and
routing noise. A preset stays when at least one holds:

- it is the Provider default;
- a routing-table row (any role or class) or an agent-card escalation targets it;
- it was used by Matrix sessions or calls in the last 30 days above a small
  threshold (from receipts and the ledger);
- the user pinned it (`keep` list in the delegation Skill Config).

Prune candidates also include, regardless of the rules above: models absent
from the native catalogue or announced as retired; a generation superseded by a
successor that has left its provisional window; effort levels no routing row
uses (keep default, routine, elevated and critical steps only); and
cross-vendor models resold inside another vendor's subscription with lower
quota than the vendor's own Provider (for example Claude or GPT models inside
the Antigravity/Gemini Ultra subscription while `claude-code`/`codex` exist).

The upgrade presents the prune list with its evidence (usage counts, quota,
routing references) and removes presets only in a signed plugin release after
the user approves. Pruning never deletes Catalog history, never breaks a
running session (session drift handling keeps its pinned preset until it
ends), drops pruned targets from scoring and the summary, and a check fails
when routing rows, agent cards, Skill Config or skill bodies still name a
removed preset or model.

### Invariants

1. Agents never need to read cards to choose a model; cards are on-demand
   reading (`help:"providers.<id>"`, `help:"agents.<role>"`) keyed by revision.
2. `max` effort (and any preset already gated: Astra Max, Fable) is reachable
   only through `critical` with a category and reason, or an explicit user
   choice confirmed through the existing `ask:true` path; otherwise the call is
   refused with `preset_outside_class`. Existing Astra/Fable gates remain and
   are stricter.
3. Missing or undecided evidence resolves to the role's sweet-spot row, not
   the strong tier.
4. The project risk profile is read from the workspace's committed base
   revision; when the change under review or delegation edits the profile, the
   stricter of base and head applies. A profile can raise a class or add
   traits; it can never lower a caller-declared class.
5. Profiles and agent cards never name models or presets; only the routing
   table and manifests do, so a model generation change touches one place.
6. Escalation is cascade-shaped: raise effort within the family first, then
   change model; triggers are recorded signals (`verify_failed` twice,
   `blocked`, reviewer disagreement, executor-reported low confidence), never
   the planner's anticipation.
7. Every resolution writes a route receipt (intent, matched rules, binding,
   class, input revisions, later escalations and outcome) to the ledger;
   `model-intel` aggregates receipts into field data (sweet-spot success and
   escalation rates) as cost/outcome evidence, separate from benchmark scores.

## Migration / Compatibility

1. **Phase 1, no behaviour change:** manifests, agent cards, profile parser,
   resolver in preview only (`models.resolve`), receipts written in shadow
   mode next to the existing selection; skills begin to call the preview.
2. **Phase 2:** `calls.start` and `sessions.delegate` use the resolver when no
   preset is named; `prepare-delegation`/`dispatch-plan`/review guidance
   shrink to "declare role/risk/paths, use the resolution, state why".
3. **Phase 3:** enforce class ceilings. Wire value `risk:"high"` stays
   accepted: with a critical `category` it maps to `critical`, without one to
   `elevated` (and a deprecation note in the response).
4. **Table values** (e.g. moving Codex routine review from `sol:max` to a lower
   effort, Claude routine/critical rows) change only after paired pilots: P1
   Claude reviewer Opus High vs Opus Max; P2 Sol Medium vs Sol High on
   delegated implementation; P3 Sol High vs Sol Max on routine review, using
   `matrix-experiments` and the existing blind adjudication.
5. Controller rollback: new wire fields are optional and ignored by earlier
   Controllers; receipts live in a new table; no existing stored field changes
   meaning.
6. The first curated-set pass runs with Phase 1 and prunes only after user
   approval; the expected first candidates are the Antigravity
   `claude-opus-high`/`claude-sonnet-high` presets and unused effort steps.
7. Follow-up outside Matrix: Columbus `CLAUDE.md` review policy and the Hawk
   global guidance adopt the three classes and a Columbus `.matrix/risk.toml`.

## Delta

### ADDED req-mr7pqd: Provider manifests hold verified model facts only

Each provider with executable presets has a generated manifest under
`models/providers/` whose models list efforts, default-effort and omission
semantics, adaptive thinking, billing kind, evidence-referenced behaviours,
`verified_at` and source; every manifest model/effort matches a signed
`configuration_presets` entry, and manifests contain no tiers or
recommendations.

- Verified-by: check:provider-runtime-scripts

### ADDED req-kc4rzt: Agent cards describe fixed roles without naming models

Agent cards under `models/agents/` use the A2A `AgentSkill` shape, declare
purposes, requirements, avoided behaviours/traits, default class and
escalation, and never name a model or preset.

- Verified-by: check:provider-runtime-scripts

### ADDED req-rk3cqs: Three risk classes gate reasoning effort

Resolution assigns `routine`, `elevated` or `critical`; `max` effort and
already-gated presets are reachable only for `critical` with one of
`security_compromise`, `irreversible_destruction` or `blast_radius` and a
reason, or an explicit user choice confirmed by the user; otherwise the
request is refused with `preset_outside_class`.

- Verified-by: test:components/server-runtime/src/server/managed_calls/selection/resolve.rs::max_effort_requires_critical_or_user

### ADDED req-rs7dtm: One resolver chooses bindings for calls and delegation

Calls and delegated sessions without a named preset, and the read-only
`models.resolve` preview, use the same resolver, which returns the binding,
class, short reasons, escalation target and triggers, a cost estimate when
measured, a receipt id and input revisions; undecided evidence resolves to the
role's sweet-spot row.

- Verified-by: test:components/server-runtime/src/server/managed_calls/selection/resolve.rs::preview_matches_call_resolution

### ADDED req-pf2rsk: Project risk profiles can only raise risk

A repository's `.matrix/risk.toml` maps path globs to classes and traits, is
read from the committed base revision (the stricter of base and head when the
change edits it), never names models, and never lowers a caller-declared class.

- Verified-by: test:components/server-runtime/src/server/managed_calls/selection/resolve.rs::profile_edit_in_change_uses_stricter

### ADDED req-rc9rcp: Every resolution leaves a route receipt

Each resolution records intent, matched rules, binding, class, input revisions,
subsequent escalations and outcome in the ledger, and `model-intel` reports
sweet-spot success and escalation rates from receipts separately from
benchmark evidence.

- Verified-by: test:components/server-runtime/src/server/managed_calls/selection/resolve.rs::resolution_writes_receipt

### ADDED req-wg5rfs: The upgrade flow refreshes manifests and the agent guide

A Provider upgrade regenerates its manifest from the native catalogue, collects
evidence only for current models, admits a community behaviour claim only with
three independent agreeing sources or one source plus Matrix's own ledger,
and regenerates a budgeted decision-guide summary (sweet spot, escalation,
avoid facts, confidence, evidence age) for agents.

- Verified-by: check:provider-runtime-scripts

### ADDED req-pr8nsq: Providers expose only a curated preset set

Presets that are not the default, not referenced by routing or escalation, not
used in the last 30 days and not pinned by the user, plus retired, superseded,
unused-effort and lower-quota cross-vendor presets, are proposed for removal
with evidence and removed only in a user-approved signed release; no running
session breaks, Catalog history is kept, and a check rejects any remaining
reference to a removed preset or model.

- Verified-by: check:provider-runtime-scripts

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:Phase 1 shadow receipts compared with live selections on Hawk for 7 days before Phase 2
