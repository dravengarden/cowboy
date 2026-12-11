# Matrix Evals: continuous evaluation, experiments and reports

## Context

### Goal

Matrix runs agents across Providers (Claude Code, Codex, Antigravity,
Matrix Pi, DeepSeek variants), accounts, presets and its own surfaces (Matrix
MCP, Zion memory, built-in skills, delegation, review, managed calls, cache
policy, capability exposure). Every one of these is a *policy* that can be
better or worse, and today we change them on intuition plus ad-hoc scripts.

Matrix Evals is the subsystem that lets an agent (primary consumer) and the
owner (secondary consumer, assumed to be a frontier-level data scientist)
continuously answer, with defensible statistics:

1. **Monitoring** — what is the current state of every policy, what regressed,
   when, and after which release or configuration change.
2. **Causal comparison** — is variant B better than A on the outcome we care
   about, within guardrails, at a stated confidence and power.
3. **Offline evaluation** — on a fixed, replayable task set, how reliable is a
   configuration (pass@k / pass^k), at what cost, within an explicit token
   and money budget that an agent may spend on its own.
4. **Reporting** — immutable, reproducible analyses (experiment readouts,
   periodic digests, investigations) that bind every number to a frozen
   query result.

The subsystem must stay extensible: new fact families, metrics, scorers,
experiment layers and report types are added by declaration, and metrics that
prove useless are deprecated and retired without schema surgery.

Audience rule: use industry-standard metric definitions and statistical
vocabulary (OEC, pass^k, CUPED, confidence sequences, MDE, SRM, CATE, FDR,
Cohen's κ, recall@k, etc.); do not simplify for novices.

### Real cases that motivate it (Hawk, 2026-11..12)

- Matrix MCP: 7-day dedup audit of 4,991 calls had `cowboy_read` 8.9% and
  `cowboy_execute` 17.6% error rates, `review.start` 32.6%, `widgets.publish`
  38.5%, 61% same-session repeated `help`, 29.6% `calls.result` pagination.
  `aa-validation-v1` (254 sessions) still showed 6.8–11.1% errors and
  p95 latency 3.8–50 s.
- Zion memory: 4-tool `direct_v1` cut errors 3.02% → 1.76%, but 67% of
  sessions never call memory; recall *usefulness* is unmeasured.
- Post-edit diagnostics: 4,748 pushes in 7 days, 95.5% `nothing_to_deliver`,
  1.9% injected.
- Cache: Claude Code warm-share 98.8% (<5 m) → 88.8% (60–120 m); Antigravity
  94.4% warm, 75.7% at 2–6 h; Codex >6 h 71.6%; 85% of Codex uncached tokens
  from single-turn managed calls; Antigravity first-request attribution
  `ambiguous` in 606/606 heartbeat turns; DeepSeek keep-alive lost money.
- Review routing: `gpt-6.2-astra:max` median 6.42 M tokens, 19 min, 10.2
  findings, approve 1.6%; Opus High median 2.42 M tokens, 5 min, 2.3
  findings. Which reviewer's findings are *correct and acted on* is unknown.
- Delegation: 546 `delegation.finished` in 7 days, 9.9–24.8 M tokens per
  delegated Sol task; refusals and `structured_output_invalid` void whole
  turns.
- Execution: 145 `unattended_reaped`, 38 `disconnected`, 18 `backpressure`
  per week; tool overhead only in scattered logs.
- Matrix Pi (0.3.x) is a new harness running the same models as Codex/Claude
  presets — a natural same-model/different-harness comparison with no
  measurement path.
- Accounts: plan-window quota that expires unused is invisible waste; USD
  cost exists only as `estimated_api_equiv_microusd` in Clio logs and in
  `provider_usage_events` (DeepSeek only).

### Existing substrate (code at `4d19f5fba`)

| Area | What exists | Gap |
| --- | --- | --- |
| Perf / Observability | `/matrix:perf` (`src/cowboy_skills_catalog/perf/`), `diagnostics.observability_overview` (`src/observability_overview.rs`), Analytical Query Contract (`src/analytical_query.rs`), read-only dashboard `web/src/observability/` | Front-end/runtime only; no agent-behaviour metrics |
| Experiments | `decision_rule_insitu_v1` (`components/store/src/store/experiments/`), session-incarnation SHA-256 bucketing, SRM, 2,000-resample cluster bootstrap, Clopper-Pearson, pre-registration, guardrail watcher, proposal governance, `web/src/ExperimentsPanel.tsx` | `prompt`, `cache_policy`, `mcp_plugin` layers typed but not dispatched; only session unit; no CUPED, no implemented `sequential_av`, no power/MDE, no HTE, no FDR |
| MCP facts | `cowboy.mcp.call` Clio signal for every call; `experiment_mcp_call_facts` | Durable rows only for experiment-assigned sessions; `skills.load` folds into `other` |
| Turn / cache | `turn_cache_facts`, `session_cache_events`, `cache.heartbeat_report`, `accounts.cache_metrics` | Per-session/account reads only; no cross-Provider rollups; attribution gaps |
| Tools | Raw `events` transcript | No structured tool-call projection |
| Delegation / review | `managed_agent_calls`, `route_receipts`, Clio `delegation.*`, `review.*`, `call.*` | No outcome-quality label per route (stated in `chg-tn61bc`) |
| Memory | MCP call facts for `memory_*` | No recall-use or injection-value signal |
| Cost / accounts | `src/usage.rs` file-cached snapshots, Clio cost estimate | No durable cost or quota-window fact |
| Offline evals | `model-intel` (methodology, pilots with blind adjudication, `field.ts`), `tools/*_native_baseline.json` | No generic runner, task suite, trial isolation or budget ledger |

### Constraints

- **Zero agent impact by default** (owner hard rule): collection and
  projection run off the agent hot path, add no tokens to any prompt, and no
  new resident MCP tool or schema bytes; evals surfaces are reached through
  existing `matrix_read`/`matrix_execute` and an on-demand skill.
- **Privacy**: facts use closed vocabularies; no prompt, document, code or
  tool-argument content is stored in facts. Content-derived labels (judge,
  failure clustering) read transcripts in place under budget and store only
  scores, closed-vocabulary facets and evidence pointers (`session_id`,
  `seq`).
- **Clio-native** observability (Victoria hooks removed); both store
  backends (PostgreSQL and the SQLite mirror) are supported.
- Session agents (`chg-y04py9`) make the Provider/account behind a session
  change in place; every evals key that today uses `session_id` must carry
  `agent_no` so attribution survives agent switches.

## Options & Trade-offs

### Platform

| Option | Summary | Verdict |
| --- | --- | --- |
| A. Extend per-feature | Keep adding bespoke tables, MCP reads and panels per concern (cache, MCP, review…) | Rejected: today's fragmentation (6 sources, 5 query styles) is the problem |
| B. External platform | GrowthBook / Statsig / Eppo for experiments, Langfuse / Phoenix for traces and scores | Rejected as the system of record: assignment must happen inside the session-creation transaction with fork inheritance, ineligibility, fencing and safety halt; units we need (switchback, workspace/account clusters, call-level paired review) are not expressible; governance treats an agent as experiment operator (`draft_and_pause`, `self_promotion_denied`); a second UI and service to operate for a single owner; data egress |
| C. Built-in layered evals platform | One fact ledger, one score model, a declarative metric registry, one analysis engine shared by monitoring, experiments, offline evals and reports | **Chosen** |

Within C, reference implementations are used as **test oracles**, not
dependencies: GrowthBook's open-source `gbstats` validates CUPED,
delta-method intervals, sequential and Bayesian outputs on shared vectors;
Inspect AI's task/sample/epoch/scorer model and log format shape the offline
runner; OTel GenAI semantic conventions (pinned version) name fact
attributes so an exporter to Langfuse/Phoenix/DuckDB is a leaf addition.

### Storage

| Option | Verdict |
| --- | --- |
| Main store (PG + SQLite mirror), facts + hourly/daily rollups | **Chosen**: volume is ~10⁵–10⁶ facts/day, transactional joins with sessions, experiments and accounts, existing backup and migration path |
| Embedded columnar (DuckDB/Parquet) as system of record | Rejected for now; provided as a read-only export (`evals export`) for ad-hoc analysis. Revisit when raw facts exceed ~50 M rows or rollup queries exceed the query budget |
| Clio log store as fact source | Rejected: logs remain diagnostic; facts are typed rows with schema versions |

### Outcome labels

| Option | Verdict |
| --- | --- |
| Tokens/latency/errors only | Rejected: compares cost, not quality |
| LLM judge on every session | Rejected: cost, and judge bias without calibration |
| Layered labels: deterministic signals + implicit human feedback for all sessions, budgeted calibrated judge on a stratified sample, explicit owner labels as gold | **Chosen** |

## Decision & Invariants

### Architecture (layers)

**L0 — Fact ledger.** A single append-only `eval_facts` store of typed
*fact families*. Each family declares: name, `schema_version`, grain, closed
dimension vocabulary, numeric measures, producer, retention tier and OTel
mapping. Every fact carries a common envelope:
`fact_id, family, schema_version, observed_at_ms, owner_user_id, session_id,
agent_no, turn_seq?, provider, provider_version, model, effort, account_id,
machine_id, execution_mode (native|remote|split), workspace_key,
task_class?, experiment_exposures[] (exp, revision, arm), release_set
(controller, machine, web, plugin digests), config_digest (resident prompt,
MCP profile/surface, skills catalog, capability policy)`.

Initial families (each with a projector; additional families are
declarations, not migrations of the envelope):

| Family | Grain | Source |
| --- | --- | --- |
| `turn` | turn | `session_turn_completions`, `turn_cache_facts`, worker request observation |
| `llm_request` | provider request | `cowboy.provider.request_*` (tokens: uncached, cache_read, cache_write (5m/1h), output, reasoning; normalized to OTel inclusive `input_tokens`) |
| `tool_call` | native or Matrix tool invocation | `events` transcript projection (name class, status, error class, duration, response bytes, retry-of) |
| `mcp_call` | Matrix / Zion MCP call | `record_mcp_call` for **every** session (supersedes experiment-only persistence) |
| `skill_load` | skill load / read | `skills.load|get|read` (skill id, digest, bytes) |
| `memory_op` | recall, injection, put, forget | memory relay + injection path (hits, ids, bytes, tokens) |
| `delegation` | managed call / delegated session / review | `managed_agent_calls`, `route_receipts`, `delegation.*`, `review.*` (route, preset, tokens, wall time, outcome, refusal class, findings count) |
| `review_finding` | finding | review result documents (severity, disposition: fixed / dismissed / unknown) |
| `cache_event` | wake, rollover, keep-warm, heartbeat | `session_cache_events`, `cache_opt.decision`, `context_rollover.*` |
| `execution_event` | disconnect, reap, backpressure, prompt loss, crash | `cowboy.execution.*`, `cowboy.worker.*`, `runtime_incidents` |
| `post_edit` | post-edit observation/push | `cowboy.code.post_edit_*` |
| `account_window` | account × plan window | `src/usage.rs` snapshots (quota used, remaining at reset = expired quota, throttles) |
| `cost` | request or turn | priced from `llm_request` with a versioned price table (API-equivalent USD) plus plan-quota consumption |
| `prompt_footprint` | session start / config change | resident prefix bytes and tokens by component (system prompt, MCP schemas, skills index, memory injection, AGENTS.md/CLAUDE.md, environment) |
| `human_signal` | user turn | implicit feedback classifier output (see L1) |
| `release_marker` | deploy / config change | component deployments, skill or prompt digest changes, experiment transitions |

Projectors are idempotent, resumable (`eval_projector_state` watermark per
family), backfillable over retained raw sources, and run off the hot path in
the Controller. A projector failure records a registered signal and never
blocks a turn.

Retention tiers: raw facts 90 days (configurable), hourly rollups 1 year,
daily rollups indefinitely; suite trials and report snapshots are kept until
explicitly retired.

**L1 — Labels and scores.** One polymorphic `eval_scores` table attachable to
any subject (`fact`, `turn`, `session`, `task`, `trial`, `delegation`,
`review_finding`). Each score has `scorer_id@version`, `source`
(`deterministic | implicit_human | judge | explicit_human`), value type
(boolean / numeric [0,1] / categorical / ordinal), confidence, cost, and
evidence pointers. Scorers are registered with versions; a new version may
re-score history within budget. Initial scorers:

- *Deterministic outcome*: verify gate passed in turn, commit landed and
  not reverted within N days, push/deploy receipt, delegation result
  adopted by parent, review finding later fixed (diff touches the cited
  location) or dismissed, delivery-closure checklist (pushed, gate run,
  verified-before-claim, worktree clean — from
  `docs/examples/superagent-patterns/observed-global.md`).
- *Implicit human feedback*: per user turn, a cheap closed-vocabulary
  classifier (`interrupt`, `correction`, `redo_request`, `repeat_request`,
  `approval`, `new_task`, `neutral`) using interrupts, timing and a small
  model on the user message; owner-only, stored as labels not text.
- *Judge*: rubric-scored by a configured model on a stratified sample under
  the evals budget; judge validity is tracked as agreement (Cohen's κ /
  Krippendorff's α) with explicit owner labels and implicit signals; a judge
  whose κ falls below its declared floor is quarantined from primary
  metrics.
- *Explicit owner labels*: written through `matrix_execute` (`evals.label`)
  or the CLI, never through the read-only GUI; they are the gold standard
  for judge calibration.

**L2 — Metric registry (definitions as code).** Metrics are declared in a
versioned TypeScript/Rust-shared registry (`evals/metrics/*.ts`, compiled to
a Rust table and checked by a gate). Each declaration has: `id`, version,
domain, role (`oec | driver | guardrail | diagnostic`), type (proportion,
ratio-of-sums, mean, quantile, rate per exposure, survival/time-to-event),
numerator/denominator expressions over fact families and scores, analysis
unit (`session_agent` default; `workspace`, `account`, `turn`, `call`,
`timeslot`), direction, default strata, minimum n, CUPED covariate
candidates, guardrail thresholds, owner, and lifecycle
(`incubating → active → deprecated → retired`). The GUI, MCP reads,
experiment scorecards and reports are generated from the registry. Retiring a
metric is a lifecycle change; facts stay.

The registry also carries **metric meta-evaluation**: sensitivity (share of
past experiments where the metric moved significantly), directionality
agreement with the OEC, variance and minimum detectable effect at current
traffic, and consumer count. Metrics with no consumers and no sensitivity
over a configurable horizon are proposed for deprecation in the digest.

**L3 — Analysis engine.** One Rust library used by monitoring, experiments,
offline evals and reports:

- Estimators: session-clustered means and ratios via delta method; cluster
  bootstrap (existing) as fallback; quantile CIs by bootstrap; Kaplan-Meier
  for time-to-event metrics (time to success, time to first response).
- Variance reduction: CUPED/CUPAC with pre-period covariates per analysis
  unit (same workspace or owner history); report the realized ρ².
- Inference: fixed-horizon and always-valid sequential (mixture SPRT /
  Howard confidence sequences) — implements the existing `sequential_av`
  flag; non-inferiority tests for guardrails; Benjamini-Hochberg FDR across
  secondary metrics; optional Bayesian posterior (normal-normal / beta-
  binomial) reported alongside, never instead of, frequentist results.
- Small cells: empirical-Bayes shrinkage (beta-binomial / normal) for
  rankings across tools, error codes, skills and routes.
- Heterogeneity: pre-declared strata (Provider × model × task class ×
  execution mode × context-size bucket) with per-stratum effects and an
  interaction test; exploratory CATE is labeled exploratory.
- Design checks: SRM (existing, cohort-stratified), sample-ratio by stratum,
  exposure balance, pre-period A/A on covariates, power/MDE at registration.
- Observational: interrupted time series and changepoint detection (e.g.
  BOCPD / PELT on daily rollups) around `release_marker`s; results are
  labeled `observational` and can only open a finding or propose an
  experiment, never declare a causal win.
- Infra separation: every outcome metric distinguishes infrastructure
  failures (disconnect, reap, quota exhaustion, Provider outage) from policy
  failures; infra failures are excluded from policy-effect numerators and
  reported as their own guardrail.
- Oracle: CI test vectors cross-checked against `gbstats` and the existing
  `insitu_v1_vectors.json`; a continuously running A/A experiment checks the
  realized false-positive rate.

**L4 — Experimentation upgrade.** The existing experiment framework stays the
system of record and gains:

- A **parameter registry**: any Matrix knob declared as an experiment
  parameter (typed, with default, allowed range, owning layer, dispatch
  hook). Arms set parameter values rather than bespoke override structs.
  The typed `prompt`, `cache_policy` and `mcp_plugin` overrides are wired to
  dispatch; new layers: `skills` (catalog version, description variants,
  enablement), `memory` (injection policy, k, budget), `routing`
  (review/delegate preset tables), `capability` (native-first exposure per
  Provider × mode), `provider_harness` (e.g. Matrix Pi vs native CLI on the
  same model).
- **Randomization units**: `session_agent` (default), `workspace`,
  `account`, `call` (paired: the same review/delegation input sent to two
  arms, blind-adjudicated, extending `model-intel` pilots), and `timeslot`
  (switchback for shared-resource policies — cache keep-warm, account
  routing, memory write policy — with washout periods and carry-over
  diagnostics).
- **Holdouts**: long-running global holdouts (e.g. 5%) per durable feature
  (memory injection, post-edit push, skills index) to estimate long-run
  value and detect novelty/primacy decay.
- **Interference rules**: a layer declares the shared resources it touches
  (prompt cache prefix, account quota, memory store); the registry rejects a
  unit that would leak treatment across arms through a declared resource.
- **Bandits** (later): allowed only for low-risk parameters, with a fixed
  randomized control share and logged propensities so IPW estimates remain
  valid.
- Governance unchanged: live transitions require approved proposals; AI
  policy `read_only | draft_and_pause`; `self_promotion_denied`.

**L5 — Offline evals.** Matrix-native runner for replayable task suites:

- *Suite* (versioned, Git-tracked under `evals/suites/<id>/`): tasks with
  repository snapshot (repo + commit), prompt, environment requirements,
  graders (deterministic checks first, rubric judge second), task class,
  human-time estimate (for METR-style horizon), split (`capability |
  regression | held_out`), provenance (harvested from a production failure
  cluster, authored, or external).
- *Run*: configuration under test (Provider, preset, parameter values) ×
  tasks × k epochs; each trial runs in a fresh Matrix session pinned with
  `debug_pin`, in an isolated worktree with no access to other trials'
  history; trials record infra failures separately and may be retried
  without counting as attempts.
- *Results*: pass@k and pass^k (unbiased combinatorial estimators), cost per
  success, tokens and wall time distributions, per-task discrimination
  (tasks every config passes or fails are flagged as saturated).
- *Budget ledger*: `eval_budgets` with scopes (`owner`, `agent session`,
  `suite run`) and windows (run, day, week) in tokens and API-equivalent
  USD. A run requires a pre-flight estimate within remaining budget,
  reserves it, meters actual spend, and hard-stops at the cap. Agents may
  start runs below an owner-configured auto-approve threshold; above it a
  proposal requires owner approval. Runs prefer accounts whose plan-window
  quota would otherwise expire (`account_window` forecast).
- External benchmarks (Terminal-Bench via Harbor) are optional suites whose
  results feed `model-intel`, not the routing decision path.

**L6 — Findings and trace mining.** A scheduled job (Automations) computes
the daily digest: guardrail breaches, changepoints aligned to release
markers, metric drifts beyond control limits, SRM alerts, experiments
reaching decision boundaries, saturated suites, metrics proposed for
deprecation. Each finding is a durable row with severity, evidence query and
exemplar sessions. Failure clustering (Clio/Docent-style facet extraction →
embedding clustering → cluster description) runs on sampled failing sessions
under the evals budget, with minimum cluster size, storing only facets and
pointers; clusters can be promoted to suite tasks.

**L7 — Surfaces.**

*Agent (primary).* `/matrix:evals` built-in skill (immutable config, size
under the catalog limit) routes: overview → drill-down → classify (defect
fix / experiment proposal / routing refresh via `model-intel` / suite run) →
verify → report. `cache-heartbeat-audit` is absorbed; `model-intel` and
`matrix-experiments` remain specialist sub-flows. Read actions follow the
Analytical MCP Query Contract (`window`, `from_ms`/`to_ms`,
`resolved_query`, CSV filters, inline budgets, cursors):
`evals.overview`, `evals.metric` (series + strata), `evals.compare`
(windows, releases, arms, configs), `evals.drilldown` (ranked contributors
with shrinkage), `evals.exemplars` (sessions/turns with evidence pointers),
`evals.findings`, `evals.registry` (metrics, scorers, families, parameters),
`evals.suites`, `evals.runs`, `evals.reports`, `evals.budget`. Write
actions: `evals.run.start|cancel`, `evals.label`, `evals.report.publish`,
`evals.finding.ack`. Experiment actions stay under `experiments.*`.

*GUI (secondary, read-only, data-scientist grade).* A top-level **Evals**
workspace with Experiments folded in as a section (Observability remains the
front-end/runtime surface):

1. **Scorecard** — OEC and drivers per domain; each cell shows estimate, CI,
   n, Δ vs previous window, coverage and data freshness; sparkline with
   release markers.
2. **Metric explorer** — registry-driven; time series with CI bands and
   release annotations; small multiples by stratum; distribution views
   (histogram/ECDF, not only means); Pareto/contribution with EB shrinkage;
   SPC control limits; switch between raw and CUPED-adjusted.
3. **Experiments** — per experiment: pre-registration, power/MDE and
   expected end date, SRM panel (overall and by stratum), forest plot of
   relative lift with CIs across metrics (FDR-adjusted marks), cumulative
   effect with confidence-sequence bands, per-stratum heterogeneity,
   guardrail non-inferiority panel, decision and proposals history.
4. **Offline evals** — suite × configuration matrix of pass^k with CIs,
   cost-per-success frontier (Pareto chart), per-task discrimination,
   trial drill-down to sessions.
5. **Findings** — digest timeline with severity, linked evidence and
   exemplars.
6. **Reports** — immutable report library (below).
7. **Budget** — ledger by scope and window, reservations, spend by run.
8. **Data health** — projector lag, coverage per family, schema versions,
   judge κ, A/A false-positive rate.

Every chart exposes its `resolved_query` (copyable), sample sizes, and a
stable deep link; tables export CSV; every page has "Copy `/matrix:evals`
prompt" for agent handoff. There are no write controls: labels, runs and
report publication go through MCP/CLI.

*Reports.* An **eval report** is an immutable, versioned document with a
type (`experiment_readout`, `periodic_digest`, `investigation`,
`suite_comparison`, `release_impact`), produced by an agent or the
scheduler. A report is Markdown narrative plus typed blocks (metric table,
forest plot, time series, distribution, SRM, pass^k matrix, exemplar list)
each bound to a **frozen query snapshot**: the resolved query, registry and
engine versions, and the result payload stored with a content hash. Numbers
in blocks are rendered from snapshots only; narrative may reference block
values by id, and the publisher rejects numeric claims in narrative that do
not match a bound value (agents cannot hand-type statistics). Reports are
superseded, never edited; the GUI shows a "re-run now" diff against current
data without mutating the report. Experiment decisions (`go`, `no_go`, …)
must cite an `experiment_readout`.

### Initial metric catalog (registry v1; extensible)

Unit is `session_agent` unless stated. Roles: **O** OEC, **D** driver,
**G** guardrail, **Δ** diagnostic.

| Domain | Metric | Definition | Role |
| --- | --- | --- | --- |
| Outcome | `task_success_rate` | Sessions whose tasks end with deterministic success signals and no negative implicit feedback | O |
| Outcome | `cost_per_success_usd` | API-equivalent USD / successful tasks (ratio of sums) | O |
| Outcome | `false_completion_rate` | Completion claimed while closure checks fail or user correction follows | G |
| Outcome | `delivery_closure_rate` | All applicable closure checks satisfied | D |
| Outcome | `correction_rate`, `interrupt_rate`, `redo_rate` | Implicit feedback per user turn | D |
| Outcome | `time_to_success` | Wall time to first success signal (KM) | D |
| Outcome | `judge_quality_score` | Calibrated rubric mean on sampled sessions | D |
| Cost | `tokens_per_success`, `usd_per_session` p50/p95 | — | D/G |
| Accounts | `quota_utilization`, `quota_expired_share` | Used / available; expired-unused / available per plan window (unit: account × window) | D |
| Accounts | `throttle_rate`, `routing_spend_share` | — | Δ |
| Cache | `cache_hit_ratio` | read / (read + write + uncached) | D |
| Cache | `excess_uncached_tokens` | Uncached beyond Provider × idle-gap warm baseline | D |
| Cache | `wasted_cache_write_share` | Writes not read within TTL | D |
| Cache | `cold_resume_cost`, `keep_warm_roi` | Cost of cold resumes; saved minus spent for keep-warm | D |
| Cache | `first_request_attribution_coverage` | Non-ambiguous wake attribution share | Δ |
| Tools | `tool_error_rate` by error class (invalid_args, permission, infra, timeout, too_large) | Per call, clustered | D |
| Tools | `error_retry_loop_rate` | ≥2 consecutive failing calls of the same tool | D |
| Tools | `native_vs_matrix_share`, `tool_latency_p95`, `tool_response_bytes_p95` | — | Δ/G |
| MCP | `mcp_error_rate`, `repeat_help_rate`, `pagination_rate`, `result_too_large_rate`, `mcp_latency_p95` | Existing experiment metrics generalized | D/G |
| Footprint | `resident_prefix_tokens` by component | From `prompt_footprint` | D |
| Footprint | `loaded_never_used_tool_share` | Resident tools never called in session | D |
| Memory | `recall_used_rate` | Recalled/injected memories referenced in later actions | D |
| Memory | `injection_tokens_per_used_memory` | Injection cost efficiency | D |
| Memory | `memory_correction_rate`, `empty_recall_rate` | — | Δ |
| Skills | `skill_load_rate`, `skill_adherence_rate` | Loaded and the skill's declared flow followed (e.g. no raw-log fallback after `/matrix:perf`) | D |
| Skills | `skill_bytes`, post-load error/success delta | — | Δ |
| Delegation | `delegation_pass_k`, `delegation_adoption_rate` | Offline pass^k; adopted by parent | O/D |
| Delegation | `tokens_per_delegation`, `wall_time_per_delegation`, `refusal_rate`, `structured_output_invalid_rate`, `escalation_rate` | — | D/G |
| Delegation | `executor_cold_resume_rate` | Delegate-mode executor wakes that were cold | Δ |
| Review | `finding_acceptance_rate` | Findings later fixed / findings with known disposition (precision proxy) | D |
| Review | `findings_per_review`, `approve_rate`, `tokens_per_accepted_finding` | — | Δ/D |
| Runtime | `infra_failure_rate` (reap, disconnect, backpressure, prompt loss, crash) | Per session and per turn | G |
| Runtime | `tool_overhead_ms` by Provider × execution mode | — | Δ |
| Post-edit | `post_edit_signal_rate` | Injected / pushed | D |
| UX | `time_to_first_response`, `attention_wait_time` | — | G |
| Evals health | `projector_lag`, `fact_coverage`, `judge_kappa`, `aa_false_positive_rate`, `budget_burn` | — | G |

### Invariants

1. Evals add no tokens, resident tools or latency to agent turns; all
   collection and analysis are off the hot path and failure-isolated.
2. Facts are append-only, typed, schema-versioned and content-free; every
   fact carries `session_id` + `agent_no` and the release/config digests in
   force.
3. Every reported number is reproducible from a resolved query against
   versioned registry and engine code; report numbers come only from frozen
   snapshots.
4. Causal claims come only from randomized designs with passing SRM and
   design checks; observational analyses are labeled and can only open
   findings or propose experiments.
5. Infrastructure failures are separated from policy outcomes.
6. Agent-initiated spend is bounded by the budget ledger; hard caps are
   enforced by the Controller, not by the agent.
7. The GUI is read-only; all mutations go through governed MCP/CLI actions.
8. Adding a fact family, metric, scorer, parameter or report block is a
   declaration plus projector/implementation; retiring one never deletes
   historical facts.
9. Statistical routines are covered by oracle vectors shared with an
   external reference implementation.

### Phases

Each phase is its own change specification with design review, written
against the code slice it touches.

| Phase | Scope | Exit criterion |
| --- | --- | --- |
| **E0 Fact ledger** | Envelope, families `turn`, `llm_request`, `mcp_call` (all sessions), `tool_call`, `skill_load`, `delegation`, `cache_event`, `execution_event`, `post_edit`, `release_marker`, `prompt_footprint`; projectors with watermarks and backfill; rollups; retention; price table and `cost`; `account_window` | 30-day backfill on Hawk; projector lag < 5 min; no turn-latency regression (A/A on `time_to_first_response`) |
| **E1 Registry + engine** | Metric registry, analysis library (delta method, CUPED, CS, FDR, EB, SRM, power/MDE, ITS/changepoint), `gbstats` oracle gate, `evals.*` read actions | Oracle gate green; `evals.overview` serves registry v1 within query budgets |
| **E2 Labels** | `eval_scores`, deterministic outcome scorers, implicit-feedback classifier, `review_finding` dispositions, judge with κ tracking, `evals.label` | Outcome coverage ≥ 80% of owner sessions; judge κ measured on ≥ 100 owner labels |
| **E3 GUI + reports + skill** | Evals workspace (8 sections), report model and publisher, `/matrix:evals`, digest job and findings | Weekly digest report published automatically; readout required for experiment decisions |
| **E4 Experiments upgrade** | Parameter registry, wired layers, new units (workspace, account, call-paired, timeslot), holdouts, interference rules, sequential AV, continuous A/A | Switchback experiment on a cache policy and a paired review-routing experiment reach a readout |
| **E5 Offline evals** | Suites, runner, trial isolation, pass^k, budget ledger with approvals, spare-quota scheduling, cluster-to-task promotion | A regression suite of ≥ 30 harvested tasks runs nightly within budget |
| **E6 Trace mining** | Failure clustering under budget, privacy thresholds, cluster → suite promotion | Clusters reviewed against owner labels; precision reported |

Order: E0 → E1 → (E2 ∥ E3) → E4 → E5 → E6. E0 depends on `chg-y04py9` S1
only for `agent_no` (fallback `agent_no = 1` until S1 ships).

### Open questions (for design review and owner)

1. Judge sampling rate and daily judge budget defaults (proposal: 5% of
   owner sessions, stratified by Provider and task class, capped daily).
2. Auto-approve threshold for agent-initiated suite runs and the account pool
   they may use.
3. Whether raw `tool_call` facts should also cover subagent and swarm
   transcripts in E0 or E2.
4. Price table ownership (manual versioned file in `models/` vs fetched).

## Migration / Compatibility

- Additive schema in both backends; new tables `eval_facts` (partitioned by
  family and day in PG; indexed by `(family, observed_at_ms)` in SQLite),
  `eval_projector_state`, `eval_rollups_hourly|daily`, `eval_scores`,
  `eval_findings`, `eval_reports`, `eval_report_snapshots`,
  `eval_suites` (index only; content in Git), `eval_runs`, `eval_trials`,
  `eval_budgets`, `eval_budget_ledger`, `experiment_parameters`.
- `experiment_mcp_call_facts` keeps being written until `mcp_call` facts
  are authoritative; experiment metrics then read `eval_facts`, and the old
  table is dropped one release later after a parity check.
- `cache-heartbeat-audit` skill retires when `/matrix:evals` ships;
  `model-intel` consumes `delegation`/`review_finding` facts instead of
  `field.ts` ledger scans when E2 ships.
- Experiment wire stays at Machine protocol ≥ 62; new layers that need
  Machine dispatch gate on a new capability and fail closed on older
  Machines (existing pattern).
- Rollback: every phase is rollback-safe to the previous release; projectors
  resume from watermarks; readers tolerate unknown families and newer
  schema versions by skipping them.

## Delta

### ADDED req-ev0fct: Evals facts are typed, content-free and cover every session

Matrix records evaluation facts for every owner session agent, not only
experiment-assigned sessions, as append-only rows of declared fact families
with a common envelope (session, agent number, turn, Provider, model,
account, Machine, execution mode, experiment exposures, release and
configuration digests) and closed-vocabulary dimensions. Facts contain no
prompt, document, code or tool-argument content. Projection runs off the
agent hot path, is idempotent and resumable from per-family watermarks, and
a projection failure records a registered signal without affecting turns.

- Verified-by: manual:planned for E0 — test:components/store/src/store/eval_facts/tests.rs::every_family_rejects_unknown_dimension_values
- Verified-by: manual:planned for E0 — test:components/server-runtime/src/server/evals/projectors.rs::projector_resumes_from_watermark_without_duplicates
- Verified-by: manual:planned for E0 — test:components/server-runtime/src/server/evals/projectors.rs::mcp_call_facts_persist_without_experiment_assignment

### ADDED req-ev1zer: Evals never add tokens, tools or latency to agent turns

Evals collection, projection, scoring, analysis and reporting add no prompt
tokens, resident MCP tools or schema bytes, and no synchronous work to an
agent turn. Evals capabilities are reached through existing Matrix MCP
read/execute actions and an on-demand built-in skill.

- Verified-by: manual:planned for E0 — test:components/server-runtime/src/server/evals/projectors.rs::projection_is_not_on_the_turn_path
- Verified-by: manual:planned for E3 — test:src/cowboy_skills_catalog.rs::evals_skill_is_on_demand_and_within_size_limit

### ADDED req-ev2met: Metrics are declared in a versioned registry with lifecycle

Every evals metric is declared once in a versioned registry with domain,
role (OEC, driver, guardrail, diagnostic), statistic type, numerator and
denominator over fact families and scores, analysis unit, direction, default
strata, minimum sample size and lifecycle (incubating, active, deprecated,
retired). MCP reads, GUI views, experiment scorecards and reports are
derived from the registry. Retiring a metric never deletes facts. The
registry reports each metric's sensitivity, minimum detectable effect at
current traffic and consumers.

- Verified-by: manual:planned for E1 — check:evals-registry-check
- Verified-by: manual:planned for E1 — test:components/server-runtime/src/server/evals/registry.rs::retired_metrics_are_hidden_but_history_is_queryable

### ADDED req-ev3sta: One analysis engine implements standard estimators validated by an oracle

Monitoring, experiments, offline evals and reports use one analysis engine
providing session-clustered delta-method intervals, cluster bootstrap,
CUPED with reported variance reduction, fixed-horizon and always-valid
sequential inference, non-inferiority tests, Benjamini-Hochberg FDR,
empirical-Bayes shrinkage for rankings, stratified effects, SRM and power
analysis. Its outputs match an external reference implementation on shared
test vectors within declared tolerances.

- Verified-by: manual:planned for E1 — check:evals-stats-oracle
- Verified-by: manual:planned for E1 — test:components/store/src/store/experiments/stats.rs::sequential_av_confidence_sequence_covers_at_nominal_rate

### ADDED req-ev4cas: Causal claims require randomized evidence; observational results only open findings

A result is reported as a causal effect only when it comes from a
randomized design whose SRM and design checks pass. Before/after,
changepoint and cross-Provider comparisons are labeled observational, are
stratified by declared confounders, and may only open findings or draft
experiment proposals.

- Verified-by: manual:planned for E1 — test:components/server-runtime/src/server/evals/compare.rs::observational_comparisons_are_labeled_and_cannot_set_a_decision

### ADDED req-ev5nfr: Infrastructure failures are separated from policy outcomes

Outcome metrics classify infrastructure failures (worker reap, disconnect,
backpressure, prompt loss, crash, quota exhaustion, Provider outage)
separately from policy failures; infrastructure failures are excluded from
policy-effect numerators and reported as their own guardrail.

- Verified-by: manual:planned for E1 — test:components/server-runtime/src/server/evals/outcomes.rs::infra_failures_do_not_count_as_policy_failures

### ADDED req-ev6scr: Outcome labels are layered, versioned and calibrated

Session, turn, delegation and finding outcomes are scored by versioned
scorers with a declared source (deterministic, implicit human feedback,
judge, explicit owner label). Judge scorers run only on budgeted samples;
their agreement with owner labels is tracked and a judge below its declared
agreement floor is excluded from primary metrics. Scores store values and
evidence pointers, not content.

- Verified-by: manual:planned for E2 — test:components/server-runtime/src/server/evals/scorers.rs::judge_below_kappa_floor_is_quarantined
- Verified-by: manual:planned for E2 — test:components/server-runtime/src/server/evals/scorers.rs::review_finding_disposition_tracks_later_fix

### ADDED req-ev7exp: Experiments set declared parameters with interference-safe units

Experiment arms set values of declared parameters owned by layers that
dispatch them, including prompt, cache policy, MCP plugin, skills, memory,
routing, capability exposure and Provider harness layers. An experiment
chooses a randomization unit (session agent, workspace, account, paired
call or switchback time slot); the registry rejects a unit that would leak
treatment through a shared resource the layer declares. Long-running
holdouts are supported. Governance (approved proposals, AI control policy,
self-promotion denial) is unchanged.

- Verified-by: manual:planned for E4 — test:components/store/src/store/experiments/parameters.rs::unit_leaking_a_declared_shared_resource_is_rejected
- Verified-by: manual:planned for E4 — test:components/server-runtime/src/server/experiments_api.rs::switchback_assigns_by_timeslot_with_washout

### ADDED req-ev8trk: Offline suites report pass^k and cost per success from isolated trials

Offline suites are versioned in Git. Each trial runs in a fresh pinned
session and isolated worktree with no access to other trials. Runs report
pass@k and pass^k with unbiased estimators, cost per success and per-task
discrimination; infrastructure failures are recorded separately and are not
counted as attempts.

- Verified-by: manual:planned for E5 — test:components/server-runtime/src/server/evals/runner.rs::trials_are_isolated_and_infra_failures_are_not_attempts
- Verified-by: manual:planned for E5 — test:components/server-runtime/src/server/evals/stats.rs::pass_hat_k_matches_combinatorial_estimator

### ADDED req-ev9bdg: Agent-initiated eval spend is bounded by a Controller-enforced budget

Every evals run and judge or clustering job reserves an estimated token and
API-equivalent USD cost against budget scopes (owner, session, run) and
windows before starting, meters actual spend, and is stopped by the
Controller at the cap. Runs above the owner's auto-approve threshold
require an approved proposal.

- Verified-by: manual:planned for E5 — test:components/server-runtime/src/server/evals/budget.rs::run_is_hard_stopped_at_cap
- Verified-by: manual:planned for E5 — test:components/server-runtime/src/server/evals/budget.rs::run_above_threshold_requires_approval

### ADDED req-evarep: Eval reports are immutable and bound to frozen query snapshots

An eval report is an immutable, typed document whose data blocks are bound
to stored query snapshots (resolved query, registry and engine versions,
result payload and content hash). Rendered numbers come only from
snapshots; publishing rejects narrative numeric claims that do not match a
bound value. Reports are superseded, never edited. Experiment decisions
cite an experiment readout report.

- Verified-by: manual:planned for E3 — test:components/server-runtime/src/server/evals/reports.rs::publish_rejects_unbound_numeric_claims
- Verified-by: manual:planned for E3 — test:components/server-runtime/src/server/evals/reports.rs::report_snapshots_are_content_addressed_and_immutable

### ADDED req-evbgx1: The Evals GUI is read-only and shows statistical context everywhere

The Evals workspace (scorecard, metric explorer, experiments, offline evals,
findings, reports, budget, data health) has no mutating controls. Every
estimate is shown with its interval, sample size, coverage and freshness;
every chart exposes its resolved query and a stable deep link; experiment
views include power and MDE, SRM, forest plots with multiplicity-adjusted
marks and sequential bands.

- Verified-by: manual:planned for E3 — story:web/src/evals/EvalsWorkspace.stories.tsx::Scorecard
- Verified-by: manual:planned for E3 — story:web/src/evals/ExperimentReadout.stories.tsx::Readout

### ADDED req-evcmcp: Agents read evals through the analytical query contract

`evals.*` read actions follow the Analytical MCP Query Contract (relative
windows or absolute ranges, resolved query echo, multi-value filters,
inline budgets, cursors, busy refusal). Write actions (`evals.run.*`,
`evals.label`, `evals.report.publish`, `evals.finding.ack`) are governed
and audited.

- Verified-by: manual:planned for E1 — test:components/server-agent-api/src/server/agent_api/evals_reads.rs::reads_echo_resolved_query_and_respect_inline_budget

## Verification

- Verified-by: manual:Each phase change records its own verification; this umbrella closes after E3 with registry v1, reports and GUI live on Hawk, and records E4–E6 as follow-up phase changes.
