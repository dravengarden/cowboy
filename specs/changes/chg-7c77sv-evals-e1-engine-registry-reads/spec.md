# Matrix Evals E1: analysis engine, metric registry, reads and workspace

## Context

Phase E1 of the approved umbrella `chg-1sq9ck`
(`specs/changes/chg-1sq9ck-matrix-evals/spec.md`, sections "Optionality and
extension boundary", "L2 — Metric registry", "L3 — Analysis engine", "L7 —
Surfaces", "Initial metric catalog", "Phases"). E0a (`chg-r170fm`) is live on
Hawk in `monitor` mode: `evals.sqlite` holds about 420k facts since
2026-09-14, hourly and daily rollups are maintained every 5 minutes, and
capture has dropped 0 facts. E0b (Machine telemetry frame) is not a
prerequisite: E1 metrics use only families E0a already fills. Grok account
windows are out of scope (owner decision, 2026-12-12).

Facts established at `9665844ba` (paths relative to repo root):

- Statistics live in `components/store/src/store/experiments/stats.rs`
  (1020 lines): Clopper-Pearson, two-arm SRM χ², session-cluster bootstrap
  (`bootstrap_ratio_of_means`, `bootstrap_mean_diff`, SplitMix64 seeded by
  SHA-256), `evaluate_insitu_v1_json`, `evaluate_operational_guardrail_window`
  (the only user of a store type, `GuardrailsSpec`). Production caller:
  `queries_metrics.rs` (via re-exports in `experiments.rs:17-23`). No delta
  method, CUPED, EB shrinkage or SPC exists. No reference implementation is
  in the repo; `insitu_v1_vectors.json` is synced from an external repo.
- Rollups (`eval_facts/rollups.rs:50-106`) group by provider, model,
  account_id, machine_id, execution_mode, session_origin and the family's
  `rollup_dims`; stats per measure are `count, sum, sumsq, min, max` plus log2
  histograms. They carry **no session identity and no owner**, so no
  cluster-robust interval can be computed from them.
- `dims`/`measures`/`stats` are TEXT decoded in Rust; no SQL JSON
  extraction. SQLite ledger: one writer, three readers. PG: main pool.
- `evals.health` (`server-runtime/src/server/evals/health.rs`) is the only
  read; its wiring (route, `operator_diagnostics()` auth, control catalog,
  `diagnostics_route()`, `contracts/agent-api-coverage.json`) is the template
  for every new read. `evals.mode` is restart-only, read via
  `store.evals_mode()`.
- The Analytical Read Query Contract (`docs/agent-api.md:967-1045`,
  `src/analytical_query.rs`, `req-v10009`) fixes windows at 5m..30d, a 1.5 s
  deadline, a 65,536-point budget, per-scope reader admission, `resolved_query`
  echo and ≤ 10 KiB compact defaults.
- Plugin kinds are closed in `components/plugin-sdk/src/lib.rs:92-103`,
  `components/plugin-contract/schema.json:30` and
  `components/provider-ui/src/pluginKinds.ts`; `authentication_provider` is
  the precedent for a declarative, Controller-only kind.
- Web (`web/`, React 19 + MUI 7) has no router, no chart library (only
  `observability/InlineSparkline.tsx`) and no CSV helper. Observability,
  Usage and Experiments are Settings v4 sections; all ten Settings shortcuts
  are taken. Desktop workspace tabs hold sessions and `draft:<id>`
  (`web/src/desktop/workspaceTabs.ts`). Web ships as `.#cowboy-web-release`
  independently of the Controller.
- TS-registry → generated-artifact pattern with a byte-equality gate exists:
  `observability/signal-codes.toml` → `tools/generate-signal-codes.ts` →
  `just failure-signals-check`.

## Options & Trade-offs

| Question | Option | Verdict |
| --- | --- | --- |
| Interval source | Compute CIs from raw facts per request | Rejected: 300k+ rows per week decoded in Rust breaks the 1.5 s budget |
| | Add a session × day rollup grain | **Chosen**: per-cluster sums are all the delta method and cluster bootstrap need |
| Pack distribution | First-party packs compiled into the Controller | Rejected by the umbrella: packs must be deactivatable and pinned by generation digest |
| | `eval_metric_pack` plugin kind, Controller-only, declarative | **Chosen**, following `authentication_provider` |
| Oracle | Rust-only property tests | Rejected: umbrella invariant 11 requires an independent reference |
| | Python reference (numpy/scipy) in the dev shell regenerating committed vectors | **Chosen** |
| Charts | Add a chart library (visx, uPlot, ECharts) | Rejected: `bundle_growth_bytes: 0` budget and five chart forms only |
| | Hand-rolled SVG primitives in a lazy chunk | **Chosen** |
| Workspace placement | New Settings v4 section | Rejected: shortcut space exhausted; Settings panes are narrow for small multiples |
| | Singleton desktop workspace tab `evals` (like Drafts) + mobile Settings route | **Chosen** |
| CUPED toggle in Metric explorer | Ship now | Deferred to E4: no assignment exists for observational monitoring series, so CUPED has no pre-period anchor |

## Decision

### 1. `components/evals-stats` (crate `cowboy-evals-stats`)

Leaf crate (deps: `serde`, `serde_json`, `sha2` only; no store/server
crates), lints as `components/signal-codes/Cargo.toml`; added to workspace
`members`, `[workspace.dependencies]`, `justfile` `rust_test_args`, and
`tools/check-module-layers.ts` `CRATES`.

**Move (behaviour-preserving):** everything in `experiments/stats.rs` except
`evaluate_operational_guardrail_window` and `evaluate_insitu_v1_json` (which
stay in the store and call the crate). `experiments.rs` re-exports keep every
existing caller compiling unchanged; `insitu_v1_vectors.json` tests stay
green without edits to the vectors.

**New estimators** (all deterministic; inputs are per-cluster aggregates):

| Function | Estimator |
| --- | --- |
| `ratio_estimate(&[ClusterSums]) -> RatioEstimate` | R = Σy/Σx; delta-method variance `G/(G−1) · Σ(yᵢ − R xᵢ)² / (Σx)²`; normal 95% CI; also returns per-cluster influence values `(yᵢ − R xᵢ)/Σx` |
| `proportion_estimate(&[ClusterSums])` | Same point estimate; CI by delta method on the logit scale, back-transformed; when R ∈ {0, 1}, Wilson interval on design-effect effective n (`n_eff = Σx / deff`, `deff` from the delta variance vs binomial variance, floored at 1) |
| `difference(a: &[Influence], b: &[Influence]) -> DiffEstimate` | Δ = R_b − R_a and log(R_b/R_a); variance from per-cluster influence over the **union** of clusters (clusters absent from one side contribute 0 there), so overlapping sessions across windows or strata are handled |
| `histogram_quantile(&Log2Hist, q)` | Quantile from merged log2 buckets with log-linear interpolation inside the bucket (bucket 0 = exactly 0); reports `resolution: "log2"` |
| `quantile_estimate(&[ClusterHist], q, seed)` | Point from the merged histogram; CI by cluster bootstrap, B = 1000, SplitMix64 seeded by SHA-256 of `seed`, percentile interval |
| `eb_beta_binomial(&[(events, trials)])` | Prior (α, β) by marginal maximum likelihood (method of moments as start, bounded Newton), posterior means; inputs are design-effect-adjusted counts |
| `eb_normal(&[(estimate, se)])` | Normal-normal shrinkage with τ² by method of moments (floored at 0) |
| `laney_p_chart` / `laney_u_chart(baseline, points)` | Laney p′/u′ limits: z-scores of baseline points, σ_z by average moving range / 1.128, limits `center ± 3 σ_i σ_z`; signal = point outside limits |
| `xmr_chart(baseline, points)` | Individuals chart, limits `center ± 2.66 · MR̄` |

`ENGINE_VERSION: &str` (starts `"1"`) is bumped by any estimator change and
echoed in every evals response.

**Oracle.** `tools/evals-oracle/reference.py` (numpy + scipy from a
`python3.withPackages` added to the dev shell) implements every new
estimator independently (including a Python SplitMix64 so bootstrap
intervals match exactly) and writes
`components/evals-stats/oracle/vectors.json` (inputs, expected outputs,
per-field tolerance: 1e-9 relative for closed forms, 1e-6 for iterative EB,
exact for bootstrap). `just evals-stats-oracle` regenerates into
`$TMPDIR`, fails on any diff against the committed file beyond tolerance,
then runs `cargo nextest run -p cowboy-evals-stats oracle`; it joins
`check-gate` as a foreground step. Vectors cover: ≥ 3 cluster sizes, G ∈
{2, 30, 500}, zero-denominator clusters, R ∈ {0, 1}, empty histograms,
q ∈ {0.5, 0.95, 0.99}, overlapping-cluster differences, EB with 1 and 50
strata, SPC with constant baseline.

### 2. Session-daily rollup grain

Additive DDL in PG `migrations/0128_eval_session_rollups.sql` and
`migrations/evals_sqlite/0002_eval_session_rollups.sql` (identical modulo
`BIGINT`→`INTEGER`):

```sql
CREATE TABLE eval_rollups_session_daily (
  family TEXT NOT NULL, bucket_start_ms BIGINT NOT NULL,
  session_id TEXT NOT NULL, session_created_at_ms BIGINT NOT NULL,
  dims_key TEXT NOT NULL, dims TEXT NOT NULL, n BIGINT NOT NULL, stats TEXT NOT NULL,
  PRIMARY KEY (family, bucket_start_ms, session_id, session_created_at_ms, dims_key));
CREATE INDEX eval_rollups_session_daily_time ON eval_rollups_session_daily (bucket_start_ms, family);
```

`dims_key`/`dims`/`stats` use exactly the existing hourly encoding
(`rollups.rs:50-106`). Facts without `session_id` are not rolled into this
grain. Maintenance (`server/evals/maintenance.rs`): when a dirty closed
hour is recomputed, the affected UTC day's session-daily rows are recomputed
from raw facts of that day (delete + insert in one transaction). A one-shot
backfill job walks every day with retained raw facts, newest first, under a
`eval_meta` cursor `session_daily_backfill`, in the 5-minute maintenance
slot, at most 7 days per tick. Retention: `evals.hourly_retention_days`
(same tier as hourly). Registered in `EVAL_LEDGER_TABLES`, the copy contract,
`PUBLISHED_EVALS_SQLITE_MIGRATIONS` and the PG/SQLite parity test.

Store API: `upsert_eval_session_rollups_for_day`,
`prune_eval_session_rollups_before`, `eval_session_rollup_rows(families,
from_ms, to_ms, page)` (keyset on the primary key, 5,000-row pages),
`eval_rollup_rows(tier, families, from_ms, to_ms, page)` for hourly/daily,
`eval_rollup_complete_through_ms()` (start of the oldest dirty hour, or the
current hour start), `eval_exemplar_sessions(...)` (see §5).

### 3. `eval_metric_pack` plugin kind and the registry

**Kind.** New `PluginKind::EvalMetricPack` (`eval_metric_pack`),
Controller-only and declarative, following every `authentication_provider`
special case (plugin-sdk enum/payload/validation, `minimum_release_schema`,
`payload_range`, pack dispatch in `cowboy-plugin-pack`, `schema.json`,
`pluginKinds.ts`, `plugin_catalog.rs`, `plugin_activation.rs`, store install
row, `upgrade_api.rs` filter, wire exclusion from Machine install,
`tools/check-plugin-components_test.ts`, `provider-ui/validate-packages.ts`).
Entry point `pack.json`.

**Payload** (`matrix.eval_metric_pack/v1`; serde types in plugin-sdk,
`deny_unknown_fields`):

```jsonc
{
  "schema": "matrix.eval_metric_pack/v1",
  "registry_api": 1,
  "metrics": [{
    "id": "cache_hit_ratio",              // [a-z0-9_]{1,48}; exposed as "<plugin id>/<id>"
    "version": 1,                         // a definition change bumps it
    "title": "Cache hit ratio", "description": "…",
    "domain": "cache",                    // [a-z_]{1,24}
    "role": "driver",                     // driver | guardrail | diagnostic (oec reserved for E2)
    "statistic": "proportion",            // proportion | ratio | mean_per_unit | quantile
    "numerator":   {"family": "turn", "measures": ["cache_read"], "where": {}},
    "denominator": {"family": "turn", "measures": ["cache_read", "cache_write", "uncached_input"], "where": {}},
    "quantile": null,                     // q in (0,1) when statistic = quantile (numerator only)
    "unit": "ratio",                      // ratio | percent | tokens | ms | bytes | usd | count
    "direction": "higher_is_better",      // higher_is_better | lower_is_better | neutral
    "population": {"session_origin": ["interactive", "managed_child"]},
    "strata": ["provider", "model", "execution_mode"],
    "min_units": 30,
    "guardrail": null,                    // {"threshold": x, "breach": "above"|"below"} when role = guardrail
    "lifecycle": "active",                // incubating | active | deprecated | retired
    "owner": "matrix"
  }]
}
```

Term semantics: `measures` are summed (`"$n"` = fact count); `where` maps a
dimension (envelope rollup dims or the family's `rollup_dims`) to a list of
allowed values. `proportion` requires numerator ⊆ denominator (same family,
numerator `where` at least as strict, same measures or `$n`).
`mean_per_unit` has no denominator (divides by units). `quantile` requires a
histogram measure.

**Semantic validation** (`components/store/src/store/eval_facts/metric_registry.rs`,
used at activation and at startup): family exists; measures exist; `where`
and `strata` dims are rollup dims; values are in the closed vocabulary (Bool
→ `true|false`; Token48 → any valid token); quantile measure is a histogram
measure; proportion subset rule; ids unique within the pack. Activation of
an invalid generation is refused with the first error; at startup an active
pack that no longer validates (vocabulary removed) is excluded and listed
under `registry.rejected` in `evals.health`.

**Runtime registry** (`server/evals/registry.rs`): built from active pack
generations at startup and on every activation change; immutable `Arc`
snapshot; `registry_digest` = SHA-256 over sorted `(plugin id, version,
generation digest)`. `retired` metrics are omitted from every read except
`evals.registry`.

**Authoring.** Types in `evals/registry/schema.ts`; packs authored as
`evals/packs/<plugin-id>.ts`; `tools/generate-eval-packs.ts` writes
`plugins/<plugin-id>/pack.json` (+ `plugin.json` scaffold committed by
hand). `just evals-registry-check` = generator `--check` (byte equality) +
`cargo nextest run -p cowboy-store first_party_eval_packs_validate`; joins
`check-gate`.

**First-party packs (v1).** Metric definitions below are normative; MCP
metrics must match `queries_metrics.rs` definitions on a shared fixture
(parity test).

| Pack | Metric | Statistic | Numerator / denominator | Role |
| --- | --- | --- | --- | --- |
| `evals-cache` | `cache_hit_ratio` | proportion | turn `cache_read` / turn `cache_read+cache_write+uncached_input` | driver ↑ |
| | `uncached_input_per_turn` | ratio | turn `uncached_input` / turn `$n` | driver ↓ |
| | `cache_write_per_turn` | ratio | turn `cache_write` / turn `$n` | diagnostic ↓ |
| | `cold_wake_rate` | proportion | cache_event `$n` {kind: wake_classified, outcome: cold} / {kind: wake_classified, outcome: warm,cold} | driver ↓ |
| | `renewal_rate` | proportion | turn `$n` {renewed: true} / turn `$n` | diagnostic ↓ |
| `evals-tools` | `tool_error_rate` | proportion | tool_call `$n` {status: failed} / {status: completed,failed} | driver ↓ (strata + `tool_origin`, `tool_kind`) |
| | `tool_retry_rate` | proportion | tool_call `$n` {retry_of_same_tool: true} / tool_call `$n` | driver ↓ |
| | `tool_latency_p95` | quantile 0.95 | tool_call `duration_ms` | guardrail ↓ |
| | `tool_response_bytes_p95` | quantile 0.95 | tool_call `response_bytes` | diagnostic ↓ |
| | `native_tool_share` | proportion | tool_call `$n` {tool_origin: native} / tool_call `$n` | diagnostic → |
| `evals-mcp` | `mcp_error_rate` | proportion | mcp_call `$n` {status: error,timeout} / mcp_call `$n` | driver ↓ |
| | `repeat_help_rate` | proportion | mcp_call `$n` {repeat_help: true} / mcp_call `$n` {mode: help} | driver ↓ |
| | `pagination_rate` | proportion | mcp_call `$n` {paginated: true} / mcp_call `$n` | diagnostic ↓ |
| | `result_too_large_rate` | proportion | mcp_call `$n` {error_code: result_too_large} / mcp_call `$n` | driver ↓ |
| | `mcp_latency_p95` | quantile 0.95 | mcp_call `duration_ms` | guardrail ↓ |

Guardrail thresholds in v1 are `null` (descriptive only) until E3 findings
consume them. Population for all: `interactive`, `managed_child`.

### 4. Tiers, windows and the query contract

`src/analytical_query.rs` gains `TimeRangeLimits { min_window_ms,
max_window_ms, default_window }` passed by each caller; existing callers
pass today's constants (behaviour unchanged, tested). Evals tiers:

| Tier | Source | Max window | Used for |
| --- | --- | --- | --- |
| `session_daily` | `eval_rollups_session_daily` | `hourly_retention_days` (365 d) | every estimate with a CI; daily series |
| `hourly` | `eval_rollups_hourly` | 7 d | hourly series (point estimates only, CI per point from `session_daily` not available → `ci: null`, `ci_unavailable: "hourly_tier"`) |
| `daily` | `eval_rollups_daily` | 3650 d | windows beyond `session_daily` retention; point estimates, `ci_unavailable: "tier_without_units"` |
| `raw` | `eval_facts` | `raw_retention_days` (90 d) | exemplars only |

Windows for day tiers are aligned to UTC days; the current day is included
and marked `partial: true`. `complete_through_ms` (from
`eval_rollup_complete_through_ms`) is echoed; buckets after it are marked
`partial`. Window grammar extends to `<N>d` up to the tier maximum; `window`
and `from_ms/to_ms` follow `req-v10009` otherwise.

Every evals read: `deny_unknown_fields`; fixed 400 message listing fields;
1.5 s deadline; 65,536-point budget (one point = one decoded rollup row);
budget exhaustion returns partial results with `budget.exhausted: [...]`,
never an error; shared `EVALS_READ` admission (2 permits, 1 s wait, per-scope
token bucket burst 4 / 1 per s) → 429 `BUSY_ERROR` + `Retry-After: 2`;
10 s / 16-entry response cache keyed by canonical resolved query + registry
digest; `Cache-Control: no-store`; mode `off` → 409 `{"error":"evals_off"}`
(except `evals.health`). Auth and scope: identical to `evals.health`
(`operator_diagnostics()`, installation-wide; rollups have no owner
dimension — owner-scoped reads are out of scope until a multi-owner
deployment needs them).

`detail=compact|full` (default `compact`): compact keeps inline bodies
≤ 10 KiB (sparklines ≤ 12 points, breakdown ≤ 10 rows, no distribution);
the Web client always sends `full`.

Common `resolved_query` fields: `window` (`ResolvedTimeRange`), `tier`,
`filters`, `detail`, `registry_digest`, `engine_version`, `packs: [{id,
version, generation_digest}]` for packs whose metrics appear, `as_of_ms`,
`complete_through_ms`. Filters (CSV, ≤ 16, `all` alone):
`provider`, `model`, `execution_mode`, `session_origin` (overrides metric
population when given), `account_id`, `machine_id`.

Per-unit computation: for each metric, scan session-daily rows of its
families in the window, apply population, filters and `where`, sum
numerator and denominator per cluster `(session_id, session_created_at_ms)`
(per bucket for series), and call the engine. `n_units` = clusters with a
non-zero denominator (or any numerator row for `mean_per_unit`/`quantile`);
`n_events` = denominator `$n` (numerator for quantiles). When `n_units <
min_units`: estimate returned, `ci: null`, `ci_unavailable:
"insufficient_units"`.

### 5. Read actions

All under `components/server-runtime/src/server/evals/`, one module each,
wired like `evals.health` (route in `server-routes/src/lib.rs`,
`operator_diagnostics()`, control catalog, `diagnostics_route()`,
`contracts/agent-api-coverage.json`, `docs/evals.md`). Shared types in
`evals/query/`.

**`evals.registry`** `GET /api/evals/registry` (no params):
`{schema:"matrix.evals.registry/v1", resolved_query, packs:[{id, version,
generation_digest, metrics:[decl + "id":"<plugin>/<metric>"]}], rejected:[{id,
version, error}], strata:{<dim>:[values]|"token"}}`.

**`evals.overview`** `GET /api/evals/overview` (`window` default `7d`,
max 90 d; `domain` CSV; filters; `detail`):

```jsonc
{"schema":"matrix.evals.overview/v1","resolved_query":{},
 "domains":[{"domain":"cache","metrics":[{
   "metric":"evals-cache/cache_hit_ratio","version":1,"role":"driver","unit":"ratio",
   "direction":"higher_is_better","lifecycle":"active",
   "estimate":0.91,"ci":[0.9,0.92],"ci_method":"delta_logit","ci_unavailable":null,
   "n_units":812,"n_events":9120,
   "delta":{"previous":{"from_ms":0,"to_ms":0},"estimate":0.01,"ci":[-0.002,0.022],
            "relative":{"estimate":0.011,"ci":[-0.002,0.024]},"observational":true},
   "coverage":{"lane_drop_rate":0.0,"projector_lag_ms":1200},
   "sparkline":[{"bucket_start_ms":0,"estimate":0.9,"partial":false}]}]}],
 "release_markers":[{"at_ms":0,"component":"controller","change":"version"}],
 "budget":{"points":0,"exhausted":[]}}
```

`delta` compares with the immediately preceding window of equal length via
`difference` (shared clusters handled). Sparkline: ≤ 12 equal buckets.
Release markers ≤ 20, newest first. `coverage.lane_drop_rate` is
dropped/(emitted+dropped) of `lane_health` facts for the metric's families in
the window; `projector_lag_ms` is the max cursor age of those families.

**`evals.metric`** `GET /api/evals/metric` (`metric` required; `window`
default `28d`; `granularity=auto|hour|day` — auto = hour when window ≤ 3 d;
`by` = one stratum dim; `include` CSV of `series,distribution,control`
default `series`; filters; `detail`):

```jsonc
{"schema":"matrix.evals.metric/v1","resolved_query":{},"metric":{/* decl */},
 "summary":{"estimate":0,"ci":[0,0],"ci_method":"delta","n_units":0,"n_events":0},
 "series":[{"stratum":null,"points":[{"bucket_start_ms":0,"estimate":0,"ci":[0,0],"n_units":0,"partial":false}]}],
 "distribution":{"measure":"duration_ms","resolution":"log2",
   "buckets":[{"lower":0,"upper":1,"count":0}],"ecdf":[{"upper":1,"p":0.1}]},
 "control":{"method":"laney_p","baseline":{"from_ms":0,"to_ms":0},"center":0,
   "points":[{"bucket_start_ms":0,"lcl":0,"ucl":0,"signal":false}]},
 "release_markers":[],"budget":{}}
```

With `by`, series holds the top 8 strata by denominator plus `"other"`.
`distribution` only for quantile metrics (merged histogram of the
numerator measure). `control` baseline = the 28 days before the window
(Laney p′ for proportion, Laney u′ for ratio/mean_per_unit, XmR on daily
quantile estimates); `null` with `control_unavailable` when the baseline has
< 14 days with data. All control output is `observational`.

**`evals.compare`** `GET /api/evals/compare` (`metric`; either `a_window` +
`b_window` (or `a_from_ms/a_to_ms/b_from_ms/b_to_ms`), or `window` + `dim` +
`a` + `b` stratum values; filters):
`{schema:"matrix.evals.compare/v1", resolved_query, a:{estimate, ci, n_units,
n_events}, b:{…}, difference:{estimate, ci}, relative:{estimate, ci},
shared_units, observational:true}`.

**`evals.drilldown`** `GET /api/evals/drilldown` (`metric`, `dim`, `window`,
filters, `cursor`, `limit` ≤ 50 default 20): rows sorted by `excess_share`
desc then value: `{value, estimate, ci, shrunk, n_units, n_events,
excess_share}`; `shrunk` from `eb_beta_binomial` (proportion, design-effect
counts) or `eb_normal` (others); `excess_share` = `max(0, num_s − R·den_s)`
over the sum of positive excesses (for `lower_is_better`; mirrored for
`higher_is_better`; `null` for `neutral`). Keyset cursor per
`analytical_query::encode_cursor` bound to the filter hash.

**`evals.exemplars`** `GET /api/evals/exemplars` (`metric`, `window` ≤ 90 d,
`side=numerator|denominator` default numerator, optional `dim`+`value`,
filters, `cursor`, `limit` ≤ 20): sessions whose raw facts match the side's
term, ordered by `sha256(registry_digest|metric|session_id|created)`:
`{session_id, session_created_at_ms, events, first_at_ms, last_at_ms}`.
Identifiers only; no content.

**`evals.health`** (extended, schema stays `matrix.evals.health/v1`,
additive fields): `rollups:{complete_through_ms, dirty_hours,
session_daily_backfill:{cursor_day_ms, done}}`, `registry:{digest, packs,
rejected}`, `schemas:[{family, schema_version}]`, `lanes_24h:[{lane, family,
emitted, dropped, lag_ms_p95}]`.

### 6. Evals workspace (Web)

**Placement.** Desktop: singleton workspace tab kind `evals` beside
`draft:<id>` in `workspaceTabs.ts`, opened from a command-palette action
"Open Evals", a link in Settings › Observability & Performance, and the deep
link `?evals=<base64url JSON state>` (parsed at boot, then removed from the
URL like existing deep-link handlers). Mobile: Settings mobile route
`evals` rendering the same view single-column. Hidden when
`evals.health.mode` is `off`. The view is `React.lazy` in its own
`manualChunks` entry; no new npm dependency.

**Code layout** (`web/src/evals/`, four-layer rule enforced by
`tools/check-ui-boundaries.ts`): `api/evalsApi.ts` (Layer 0, typed
responses mirroring §5), `useEvalsWorkspace.ts` controller hook, pure views
`EvalsWorkspace.tsx`, `ScorecardSection.tsx`, `MetricExplorerSection.tsx`,
`DataHealthSection.tsx`, chart primitives `charts/{TimeSeriesBand,
SmallMultiples, HistogramEcdf, ParetoBars, ControlChart, Sparkline}.tsx`
(SVG, theme tokens, keyboard-focusable points with tooltips, each with an
accessible table fallback), `csv.ts` (RFC 4180), `deepLink.ts`.

**Sections (E1).**

1. *Scorecard* — from `evals.overview`: per domain, rows of metric, estimate,
   95% CI, n units/events, Δ vs previous (absolute and relative with CI;
   neutral styling — no red/amber/green verdicts), coverage, freshness
   (`complete_through_ms` age), lifecycle badge, sparkline with release
   ticks. Window and filter pills. Row click opens the explorer.
2. *Metric explorer* — from `evals.metric`/`compare`/`drilldown`/`exemplars`:
   time series with CI band and release annotations; `by` small multiples
   (shared y-scale toggle); histogram/ECDF for quantile metrics; control
   chart; drilldown Pareto with raw vs shrunk; compare panel (two windows or
   two strata); exemplar session list linking to sessions.
3. *Data health* — from `evals.health`: lanes (emitted/dropped/lag),
   projector cursors and errors, rollup completeness and backfill progress,
   registry packs/rejections, family schema versions, facts per family 24 h.

**Every chart and table** exposes: a "Query" disclosure with the
`resolved_query` JSON, n, `as_of_ms`; "Copy link" (deep link); "Copy MCP
read" (`matrix.control.read('evals.<name>', {query:{…}})` snippet); tables
export CSV. Observational outputs carry an "observational" label. The
workspace has no mutating controls.

**Storybook.** Stories for every chart primitive and section with fixtures
derived from §5 schemas (`storybook/src/stories/Products/Evals*`), mock
endpoints in `mockCowboyServer.ts`, a11y addon clean, `play()` on Scorecard
row → explorer. Browser conformance fixture
`web/src/evals/fixtures/EvalsWorkspaceBrowserConformance.tsx` in light and
dark.

## Tasks (delegation plan)

Executors work in their own worktrees from the stated base, run the
verification, commit and report; they do not deploy. Store tests use the
shared-contract pattern (`req-6d2w4e`). Files over a limit in
`tools/structure-baseline.json` must not grow. Each task updates
`tools/session-mutation-inventory.json` for its own new call sites.

```text
id: t1
goal: cowboy-evals-stats crate with moved routines, new estimators, Python oracle and the evals-stats-oracle gate.
owns: components/evals-stats/**, Cargo.toml (members, workspace deps), Cargo.lock,
  components/store/Cargo.toml, components/store/src/store/experiments/{stats.rs,experiments.rs re-exports} (move only),
  tools/evals-oracle/**, flake.nix (dev-shell python3.withPackages only), justfile (rust_test_args, evals-stats-oracle, check-gate step),
  tools/check-module-layers.ts (CRATES), tools/module-edges-baseline.json
depends_on: []
context: this spec §1; components/store/src/store/experiments/stats.rs; tests.rs:133-151
decided: everything in §1
verify: nix develop -c just evals-stats-oracle && nix develop -c just check (exit 0)
tests: components/evals-stats oracle vectors (all estimators, cases listed in §1); existing all_twenty_decision_rule_insitu_v1_spec_vectors_pass unchanged
stop_only_if: a reference value disagrees with a textbook formula in §1 and the Rust and Python implementations agree with each other
executor: codex/sol-6-2-max — numerics and an independent reference
```

```text
id: t2
goal: eval_metric_pack plugin kind, payload types, semantic validation, runtime registry, three first-party packs with generator and evals-registry-check, evals.registry read.
owns: components/plugin-sdk/** (kind, payload, validation, compatibility, pack dispatch), components/plugin-contract/schema.json,
  components/provider-ui/src/pluginKinds.ts, components/provider-ui/validate-packages.ts, src/plugin_catalog.rs, src/plugin_activation.rs,
  components/store/src/plugin_operation/installation.rs, components/server-runtime/src/server/upgrade_api.rs,
  components/wire/src/machine_protocol/plugin_install.rs, tools/check-plugin-components_test.ts, site/build.ts (if it lists kinds),
  components/store/src/store/eval_facts/metric_registry.rs (+ mod.rs registration line),
  components/server-runtime/src/server/evals/{registry.rs,registry_read.rs} (+ mod.rs lines),
  evals/registry/**, evals/packs/**, plugins/evals-cache/**, plugins/evals-tools/**, plugins/evals-mcp/**,
  tools/generate-eval-packs.ts, justfile (evals-registry-check + check-gate step),
  route/auth/catalog/coverage lines for evals.registry only
depends_on: []
context: this spec §3, §5 evals.registry; authentication_provider special cases; queries_metrics.rs:295-371 (MCP parity)
decided: §3 in full
verify: nix develop -c just evals-registry-check && nix develop -c just plugin-check && nix develop -c just check (exit 0)
tests: first_party_eval_packs_validate; invalid pack refused at activation (unknown family, non-rollup dim, value outside vocabulary, non-histogram quantile, proportion subset violation);
  startup excludes an invalid active pack and reports it; registry_digest stable under reordering; MCP metric parity fixture vs queries_metrics; evals.registry shape and permission
stop_only_if: the plugin activation path cannot carry a Controller-only declarative kind without changing authentication_provider behaviour
executor: codex/sol-6-2-max — new plugin kind across many contract surfaces
```

```text
id: t3
goal: Session-daily rollup grain with maintenance, backfill, retention, tier read APIs and parameterized analytical windows.
owns: migrations/0128_eval_session_rollups.sql, migrations/evals_sqlite/0002_eval_session_rollups.sql,
  components/store/src/store/eval_facts/{rollups.rs,retention.rs,session_rollups.rs (new),tier_reads.rs (new),tests.rs} (+ mod.rs lines),
  components/store/src/store/copy.rs (EVAL_LEDGER_TABLES), src/migration_policy.rs,
  components/server-runtime/src/server/evals/maintenance.rs, components/server-runtime/src/server.rs (retention call only),
  src/analytical_query.rs (TimeRangeLimits) and its existing callers (pass current constants)
depends_on: []
context: this spec §2, §4 (tiers, windows); rollups.rs; retention.rs; analytical_query.rs
decided: §2 and the window/tier rules of §4
verify: nix develop -c just check (exit 0)
tests: session-daily recompute equals a direct per-session fold of raw facts; recompute idempotent; backfill resumes from cursor;
  retention boundary; keyset paging stable; complete_through_ms with dirty hours; copy contract and migration parity/immutability;
  existing analytical_query tests unchanged and new limits tests
stop_only_if: maintenance cannot recompute one day within its 5-minute slot on a 50k-fact day fixture in SQLite
executor: codex/sol-6-2-max — two backends, migrations, copy contract
```

```text
id: t4
goal: Query engine and evals.overview, evals.metric, evals.compare, evals.drilldown, evals.exemplars, extended evals.health.
owns: components/server-runtime/src/server/evals/query/**, components/server-runtime/src/server/evals/{overview.rs,metric.rs,compare.rs,drilldown.rs,exemplars.rs,health.rs} (+ mod.rs lines),
  components/server-routes/src/lib.rs, components/server-auth/src/server/http_policy.rs, components/server-runtime/src/agent_api/control.rs,
  components/server-agent-api/src/server/agent_api/control.rs and control_tests.rs, contracts/agent-api-coverage.json,
  components/store/src/store/eval_facts/exemplars.rs (new, raw read), docs/evals.md, docs/agent-api.md (evals reads note)
depends_on: [t1, t2, t3]
context: this spec §4, §5; health.rs; observability_overview.rs:1197-1312 (admission, cache)
decided: §4 and §5 in full
verify: nix develop -c just check (exit 0)
tests: per-read shape tests; mode off → 409; budget exhaustion returns partial with exhausted list; 429 admission; insufficient_units;
  difference with overlapping sessions equals engine output on a fixture; drilldown cursor bound to filter hash; exemplars deterministic;
  overview on a 7-day 100k-fact SQLite fixture completes under 1.5 s in release test profile (ignored-by-default perf test plus a debug-size smoke)
stop_only_if: a §5 shape cannot be produced from §2 tiers without raw-fact scans beyond exemplars
executor: codex/sol-6-2-max — statistical correctness on the read path and budgets
```

```text
id: t5
goal: Evals workspace (Scorecard, Metric explorer, Data health) with chart primitives, deep links, CSV, Storybook and browser conformance.
owns: web/src/evals/**, web/src/desktop/workspaceTabs.ts (evals kind), the desktop tab renderer switch, command palette registration,
  web/src/settings/v4/OperationalSections.tsx (link only), web/src/settings/MobileSettingsRoutesView.tsx (evals route),
  web/vite.config.ts (manualChunks entry), storybook/src/stories/Products/Evals*, storybook/src/runtime/mockCowboyServer.ts (evals endpoints),
  web/perf-waivers.json only if unavoidable (report it)
depends_on: [] (builds against §5 fixtures; integration check after t4)
context: this spec §5 (shapes), §6; web/AGENTS.md; docs/design-primitives.md §4-5; observability/ dashboard and InlineSparkline
decided: §6 in full
verify: nix develop -c just test-web && nix develop -c just build-web && nix develop -c just structure-check && nix develop -c just storybook-build (or the repo's Storybook build recipe) (exit 0)
tests: csv.ts RFC 4180 quoting; deepLink round-trip; controller hook maps 409 evals_off to hidden, 429 to retry; chart scales with null CIs and partial buckets; browser conformance light/dark
stop_only_if: the desktop workspace tab model cannot host a non-session, non-draft singleton without changing session tab semantics
executor: claude/opus-high — UI composition and accessible SVG charts
```

Waves: **W1** t1, t2, t3, t5 in parallel from `main` → planner integrates
t1, t2, t3 → **W2** t4 from the integrated commit → planner merges t4 and t5,
runs `nix develop -c just check`, verifies the Web workspace against a live
dev Controller through `hawk route`, then deploys: Controller release,
publish + sign + activate the three packs, Web release.

## Migration / Compatibility

- Additive migrations (PG `0128`, `evals_sqlite/0002`); predecessors ignore
  the new table. Rollback leaves it in place; roll-forward resumes the
  backfill cursor.
- `stats.rs` move is source-compatible through re-exports; experiment
  verdicts are unchanged (vectors unchanged).
- `analytical_query` callers keep their current limits.
- New plugin kind: predecessor Controllers reject `eval_metric_pack`
  publication (unknown kind), so packs are published only after the
  Controller release. Machines never receive the kind.
- `evals.health` changes are additive within `v1`.
- Deviations from the umbrella recorded here: CUPED toggle moves to E4;
  first-party packs are generated JSON rather than a generated Rust table
  (same `just evals-registry-check` guarantee); evals reads are
  installation-scoped.

## Delta

### ADDED req-e1stat: Evals estimators live in a leaf crate and match an independent oracle

Every Evals estimator lives in `cowboy-evals-stats`, which depends on no
store or server crate, and is checked against committed vectors generated by
an independent Python reference within declared tolerances; responses echo
the engine version.

- Verified-by: manual:planned for E1 — test:components/evals-stats/src/oracle.rs::oracle_vectors_match_reference

### ADDED req-e1pack: Metric packs are declarative, validated against fact families and pinned by digest

Metrics come only from active `eval_metric_pack` generations, namespaced
`<plugin>/<metric>`; a pack whose terms reference unknown families,
measures, non-rollup dimensions or out-of-vocabulary values is refused at
activation and excluded at startup; reads echo the registry digest and the
contributing pack generations.

- Verified-by: manual:planned for E1 — test:components/store/src/store/eval_facts/metric_registry.rs::invalid_pack_terms_are_refused
- Verified-by: manual:planned for E1 — test:components/store/src/store/eval_facts/metric_registry.rs::first_party_eval_packs_validate

### ADDED req-e1cstr: Evals intervals are clustered by session incarnation

Every Evals interval is computed from per-session-incarnation aggregates;
reads that cannot reach a tier carrying session identity return a point
estimate with `ci: null` and a reason, never an unclustered interval.

- Verified-by: manual:planned for E1 — test:components/store/src/store/eval_facts/tests.rs::session_daily_rollups_match_raw_fold
- Verified-by: manual:planned for E1 — test:components/server-runtime/src/server/evals/query/tests.rs::tiers_without_units_return_no_interval

### ADDED req-e1read: Evals reads follow the analytical contract with tier-bounded windows

Evals reads are mode-gated, echo a resolved query with tier, registry
digest, engine version and completeness watermark, enforce the analytical
deadline, point budget and reader admission, and bound windows per tier.

- Verified-by: manual:planned for E1 — test:components/server-agent-api/src/server/agent_api/control_tests.rs::evals_reads_are_mode_gated_and_echo_resolved_query
- Verified-by: manual:planned for E1 — test:components/server-runtime/src/server/evals/query/tests.rs::budget_exhaustion_returns_partial_results

### ADDED req-e1gwsp: The Evals workspace is read-only and exposes each chart's query

The Evals workspace has no mutating controls; every chart and table shows
its resolved query, sample sizes and a deep link, tables export CSV, and
observational outputs are labeled.

- Verified-by: manual:planned for E1 — test:web/src/evals/fixtures/EvalsWorkspaceBrowserConformance.tsx

## Verification

- Verified-by: manual:After Controller + Web deploy and pack activation on Hawk, evals.overview (7d) p95 latency over 20 calls is under 1.5 s with no budget exhaustion, the three packs appear in evals.registry with no rejections, and the workspace renders all three sections; recorded in the close commit.
