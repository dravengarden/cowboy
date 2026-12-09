# Matrix Analytical MCP Query Contract — Balancing Expressiveness and Agent Safety

- **Status**: Draft (Revision 1 — ready for Opus Max design review)
- **Scope**: Shared analytical query primitives (`TimeRangeQuery`, comma-separated typed multi-filters, echoed `resolved_query`, fixed self-correcting errors), upgrades to `diagnostics.observability_overview` & `diagnostics.ui_anomalies` (`/matrix:perf`), alignment for `diagnostics.upgrade_overview` (`/matrix:upgrade`), and normative query contract in `docs/agent-api.md` for future Pillar 3 (`/matrix:evals`)
- **Depends on**: [`docs/design/matrix-observability-perf-and-bugs-plan.md`](matrix-observability-perf-and-bugs-plan.md), [`docs/agent-api.md`](../agent-api.md), [`components/server-agent-api/src/server/agent_api/control/validation.rs`](../../components/server-agent-api/src/server/agent_api/control/validation.rs)
- **Non-goals**:
  - Exposing arbitrary SQL, LogsQL, or unrestricted raw-table queries over MCP.
  - Breaking existing Web GUI requests (`GET /api/observability/overview?window=24h&include_trends=true`, `GET /api/observability/ui-anomalies?window=24h&limit=30`) or existing `ObservabilityOverview` TypeScript response fields.
  - Modifying `validation.rs` to accept nested JSON arrays in `query` (multi-value filters use Matrix's existing scalar comma-separated wire format, matching `usage.activity`).

---

## 1. Problem Statement & Core Design Balance

### 1.1 Observed Failure Mode

In live usage of `/matrix:perf`, a user asked for performance over the **"past 2 hours"**. Because `diagnostics.observability_overview` and `diagnostics.ui_anomalies` hard-coded a 3-value GUI enum (`window: "1h" | "24h" | "7d"`), the agent could not express a 2-hour window and fell back to reading raw Clio files on disk and recomputing metrics manually.

**Key lesson**: Over-rigid, GUI-shaped APIs *increase* rather than reduce agent error rates. When a curated interface cannot express ordinary analytical questions ("past 2h", "yesterday 14:00–16:00", "compare before vs after deploy", "filter to `session.switch` on build X", "next page of anomalies"), a capable agent bypasses the API and hand-parses raw storage — losing deduplication (`(page_hash, sequence)`), delivery coverage (`delivery_ratio >= 0.80`), `outcome == "completed"` gating, owner scoping, and privacy sanitization.

### 1.2 The Balance: Expressive Typed Queries + Server-Owned Semantics + Self-Correcting Guardrails

Every Matrix analytical/diagnostic MCP read endpoint follows **5 normative rules**:

1. **Flexible, bounded time grammar (`window` OR `from_ms`/`to_ms`)**: Supports arbitrary bounded durations (`5m..=30d`, e.g. `15m`, `2h`, `6h`, `48h`, `14d`) AND exact `[from_ms, to_ms]` ranges, while remaining 100% backwards-compatible with GUI presets `"1h" | "24h" | "7d"`.
2. **Typed multi-value filtering & cursor pagination (never free-form SQL)**: Uses scalar comma-separated lists (`<= 16` items, closed enums / validated tokens) compatible with `validation.rs:121-131` and `serde_urlencoded` (`Query<T>`), plus opaque cursor pagination so agents never escape to disk scans.
3. **Server owns 100% of correctness, privacy, and resource bounds**: Dedup, delivery coverage, budget evaluation, `PrincipalScope` owner isolation, zero PII / zero raw `actor` leakage, scan deadlines (`1.5s`), byte/line/point budgets, and `<= 10 KiB` default MCP inline size stay enforced server-side regardless of filter combinations.
4. **Echoed resolution + fixed self-correcting validation errors**: Every response echoes `resolved_query` (actual `from_ms`, `to_ms`, `duration_ms`, `bucket_ms`, `source`, `filters`) so agents never suffer silent fallbacks; invalid inputs fail closed (`400 Bad Request` → MCP `invalid_argument`) with fixed non-echoing guidance stating the exact grammar and valid enums.
5. **Minimal defaults, progressive power**: Calling with `{}` stays compact and cheap; filters, trends, `compare_previous`, and pagination are strictly opt-in.

---

## 2. Shared Analytical Query Primitives (`src/analytical_query.rs`)

Create a small pure Rust module `src/analytical_query.rs` (declared in `src/lib.rs`) shared by `src/observability_overview.rs`, `src/ui_logs.rs`, `src/upgrade_overview.rs`, and future analytical endpoints.

### 2.1 Unified `TimeRangeQuery` & `ResolvedTimeRange`

```rust
pub const MIN_WINDOW_MS: i64 = 5 * 60_000;          // 5m
pub const MAX_WINDOW_MS: i64 = 30 * 24 * 3_600_000; // 30d
pub const MIN_RANGE_MS: i64 = 60_000;               // 1m (for explicit from_ms..to_ms)
pub const MAX_FUTURE_SKEW_MS: i64 = 60_000;         // 1m clock skew tolerance
```

- **Accepted inputs** (all optional, deserialized from `Query<T>`):
  - `window?: string` — matches `^([1-9][0-9]*)(m|h|d)$` (ASCII digits only, no leading zero, no whitespace, parsed with checked arithmetic into milliseconds within `MIN_WINDOW_MS..=MAX_WINDOW_MS`). Examples: `"5m"`, `"30m"`, `"1h"`, `"2h"`, `"6h"`, `"24h"`, `"48h"`, `"7d"`, `"30d"`.
  - `from_ms?: i64`, `to_ms?: i64` — Unix epoch milliseconds (`>= 0`).
- **Mutual exclusion & defaults**:
  - Passing `window` together with either `from_ms` or `to_ms` → **`400 Bad Request`** with fixed message: `"pass either window (<N>(m|h|d), 5m..30d) or from_ms/to_ms, not both"`.
  - Passing `to_ms` without `from_ms` → **`400 Bad Request`**: `"to_ms requires from_ms"`.
  - Passing `from_ms` without `to_ms` → `to_ms` resolves to `now_ms`.
  - Passing none → resolves to endpoint default (e.g. `24h`, `source: "default"`).
  - Range validation:
    - `from_ms < 0` or `to_ms <= from_ms` → **`400 Bad Request`**: `"from_ms must be >= 0 and strictly less than to_ms"`.
    - `to_ms > now_ms + MAX_FUTURE_SKEW_MS` → **`400 Bad Request`**: `"to_ms cannot be in the future"`.
    - Effective `to_ms` is clamped to `to_ms.min(now_ms)` (never scanning future timestamps).
    - `to_ms - from_ms < MIN_RANGE_MS` or `> MAX_WINDOW_MS` → **`400 Bad Request`**: `"time range must be between 1m and 30d"`.
- **Echoed output (`ResolvedTimeRange`)**:
  ```json
  {
    "from_ms": 1796814000000,
    "to_ms": 1796821200000,
    "duration_ms": 7200000,
    "bucket_ms": 600000,
    "source": "window",
    "window": "2h"
  }
  ```
  - Keeps existing top-level `window` string field in `ObservabilityOverview` and `UiAnomalyReport` (`"2h"` for duration windows, `"custom"` for `from_ms..to_ms`) so existing Web GUI clients remain 100% compatible without breaking.

### 2.2 Comma-Separated Typed Multi-Filter Parser (`parse_csv_filter`)

Because `components/server-agent-api/src/server/agent_api/control/validation.rs:121-131` strictly enforces scalar `string | number | boolean` query values (matching `usage.activity`), all multi-value filters use a shared helper:

- `parse_csv_set<T>(raw: Option<&str>, max_items: usize, parse_item: fn(&str) -> Option<T>, err: &'static str) -> Result<Option<BTreeSet<T>>, QueryValidationError>`
- Rules:
  - `None` → `Ok(None)` (unfiltered).
  - Splits on `,`, trims ASCII whitespace, rejects empty segments (`""`, `"a,,b"`, `",a"`), deduplicates into `BTreeSet<T>`, rejects `> max_items` (`max_items = 16`), rejects any unknown enum/invalid token with the fixed non-echoing `err` string (listing valid enum values).
  - For filters that historically accepted `"all"` (`surface`, `engine`): `"all"` alone returns `Ok(None)`; combining `"all"` with concrete values (`"all,desktop"`) is rejected as ambiguous (`400 Bad Request`).
- **Error mapping in HTTP & MCP**:
  - HTTP handlers (`observability_api.rs`, `upgrade_api.rs`) return `(StatusCode::BAD_REQUEST, Json(json!({"error": "invalid_argument", "message": err.message()})))` with `Cache-Control: no-store`.
  - Verify `components/server-agent-api/src/server/agent_api/control.rs` forwards `400 Bad Request` JSON `message` (bounded, fixed text — never echoing raw user input!) into `ActionError::argument(...)` so MCP callers actually see the self-correcting guidance rather than an opaque `"invalid_argument"`.

### 2.3 Dynamic Trend Bucketing & Safe `HourCache` Interaction

1. **Closed-hour cache safety (`src/observability_overview.rs`)**:
   - Update `slices(from: i64, to: i64, now_ms: i64)` (removing the `Window::Hour` hard-coded shortcut; any range `<= 1h` is naturally `1` or `2` unclosed/partial slices):
     - Clamp `effective_to = to.min(now_ms)`.
     - For each UTC hour slice `[cursor, next)`, mark `closed: cursor % HOUR_MS == 0 && next - cursor == HOUR_MS && next <= now_ms` (strictly `<= now_ms`, guaranteeing an active or future UTC hour can NEVER be cached in `HourCache`!).
   - **`OverviewCache` anti-thrashing rule**:
     - `OverviewCache` (`10s` TTL, `<= 16` entries) caches ONLY relative `window` queries (`source == "default" | "window"`), keyed by `(principal_scope_key, duration_ms)`.
     - Explicit `[from_ms, to_ms]` range queries bypass `OverviewCache` (so arbitrary timestamps never evict hot dashboard entries) while still hitting the shared immutable `HourCache` (`256` UTC hours, covering 10.6 days!) in O(1) for every closed UTC hour inside `[from_ms, to_ms]`.
   - **Scan ceiling for spans `> 7d` (up to `30d`)**:
     - Keep `SCAN_TIME = 1500ms` and `WINDOW_POINTS = 65_536` unchanged as hard server-side safety guardrails! If a 30-day query exceeds `SCAN_TIME` or `WINDOW_POINTS`, it fails closed honestly by setting `truncated: true`, `issues: ["query_budget_exhausted" | "window_record_budget_exhausted"]`, withholding `pass` verdicts, and returning `next_hint` advising a narrower `window` or `from_ms`/`to_ms` range.
2. **Human-aligned dynamic trend buckets (`choose_bucket_ms(duration_ms, requested_bucket)`)**:
   - Allowed bucket steps: `5m`, `10m`, `15m`, `30m`, `1h`, `2h`, `6h`, `12h`, `1d`.
   - Default auto-selection picks the smallest step from that table yielding `<= 12` buckets across `duration_ms` (preserving exact existing buckets for presets: `1h → 5m` (12 buckets), `24h → 2h` (12 buckets), `7d → 1d` (7 buckets); and e.g. `2h → 10m` (12 buckets), `6h → 30m` (12 buckets), `30d → 1d` capped at `<= 30` or `3d` → pick `3d` / allow up to `15` buckets so `30d → 2d` = 15 buckets, keeping payloads compact!).
   - Optional `bucket?: string` (`5m|10m|15m|30m|1h|2h|6h|12h|1d`) validated so `ceil(duration_ms / bucket_ms) <= 24`; otherwise `400 Bad Request` with fixed guidance.

---

## 3. Endpoint-by-Endpoint Upgrades

### 3.1 `GET /api/observability/overview` & MCP `diagnostics.observability_overview`

**Query Parameters (`input.query`)**:

| Parameter | Type / Grammar | Default | Notes |
|---|---|---|---|
| `window` | `^([1-9][0-9]*)(m\|h\|d)$` (`5m..=30d`) | `"24h"` (if no `from_ms`) | Mutually exclusive with `from_ms`/`to_ms` |
| `from_ms`, `to_ms` | Unix epoch ms | — | Exact range (`1m..=30d`, `to_ms <= now_ms`) |
| `surface` | `"all"` or CSV of `desktop,mobile` | `"all"` | Backwards-compatible |
| `engine` | `"all"` or CSV of `blink,webkit,gecko,other` | `"all"` | Backwards-compatible |
| `operation` | CSV (`<= 16`) of known performance operations (`session.switch`, `main_thread_stall`, etc.) | all | Filters SLO cohorts post-dedup (population delivery coverage is STILL computed over the unfiltered population so `delivery_ratio` remains mathematically exact!) |
| `milestone` | CSV (`<= 16`) of valid milestone tokens (`shell`, `first_screen`, `boot`, `active`, `end`, etc.) | all | Post-coverage filter |
| `build` | CSV (`<= 16`) of build tokens (`<= 64` chars, `[A-Za-z0-9._:-]`) | all | Isolates a specific release build |
| `budget_status` | CSV of `pass,warn,breach,insufficient_samples,incomplete,observed` | all | Lets AI ask only for `warn,breach` |
| `include_observed` | `boolean` | `true` | `false` hides `observed`-only cohorts to shrink MCP payload |
| `include_trends` | `boolean` | `false` | Opt-in compact trend tuples |
| `bucket` | `5m\|10m\|15m\|30m\|1h\|2h\|6h\|12h\|1d` | auto (`<= 12` buckets) | Only affects `trend` when `include_trends=true` |
| `compare_previous` | `boolean` | `false` | Evaluates preceding `[from - duration, from)` window |
| `refresh` | `boolean` | `false` | Rate-limited `1 / 3s` |

- **Critical Correctness Invariant (Filter After Coverage)**:
  - Population delivery coverage `(platform, surface, engine, build)` MUST always be computed from the full population points BEFORE filtering `SloRow`s by `operation`, `milestone`, or `budget_status`, so filtering to `operation=session.switch` never distorts `delivery_ratio` or `coverage_status`!
- **`compare_previous=true` Semantics (Honest, Fail-Closed)**:
  - Runs the exact same `window_evidence` + `HourCache` aggregation on `[from - duration_ms, from)` (subject to a combined scan budget `2 * SCAN_TIME` = `3.0s`, rejecting `compare_previous=true` when `duration_ms > 7d` to prevent runaway scans, with fixed `400` message `"compare_previous supports ranges up to 7d"`).
  - Joins baseline cohorts by exact `(operation, milestone, platform, surface, engine, build, source, outcome)` — OR when `build` changed between deployments, also matches same `(operation, milestone, platform, surface, engine, source, outcome)` when unambiguous (single build per window), clearly tagging `match: "exact_build" | "cross_build"` + `baseline_build`!
  - Populates `delta_p95_ms` ONLY when BOTH current and baseline cohorts have `coverage_status == "valid"` and `sample_count >= min_samples`; otherwise `delta_p95_ms: null` with explicit `comparison_status: "comparable" | "baseline_incomplete" | "baseline_insufficient_samples" | "baseline_missing" | "current_unreliable"`. Never fabricates a regression/improvement delta from incomplete data!
- **Response Additions (Additive, 100% Backwards-Compatible)**:
  - `resolved_query: { window: ResolvedTimeRange, filters: { surface, engine, operation, milestone, build, budget_status, include_observed }, compare_previous, include_trends }`
  - Optional `comparison?: { window: ResolvedTimeRange, truncated: boolean, issues: string[] }` when `compare_previous=true`, plus optional per-row `comparison?: { match, baseline_build?, prev_sample_count, prev_p95_upper_ms?, delta_p95_ms?, prev_budget_status, status }`.
  - Optional `next_hint?: string` when `truncated` or `omitted_slo_rows > 0`.

### 3.2 `GET /api/observability/ui-anomalies` & MCP `diagnostics.ui_anomalies`

**Query Parameters (`input.query`)**:

| Parameter | Type / Grammar | Default | Notes |
|---|---|---|---|
| `window` / `from_ms` / `to_ms` | Shared `TimeRangeQuery` (`5m..=30d`) | `"24h"` | Replaces closed 3-enum `Window` |
| `domain` | CSV of `transcript,richtext,draft,queue,delivery,network` | all | Backwards-compatible with single value |
| `level` | CSV of `warning,error,critical` | all | Backwards-compatible with single value |
| `code` | Exact anomaly code (`valid_code`) | all | Mutually exclusive with `code_prefix` (`400` if both) |
| `code_prefix` | Bounded prefix (`1..=64` chars, `[a-z0-9._-]`) | all | E.g. `transcript.viewport_restore.` |
| `surface` | CSV of `desktop,mobile` | all | Filters on record `fields.surface` |
| `build` | CSV (`<= 16`) of build tokens | all | Filters on record `fields.build` |
| `trace_id` | Validated trace token (`<= 64` chars) | all | Existing behavior |
| `cursor` | Opaque base64url cursor (`<= 128` chars) | none | Pagination for newest-first scan |
| `limit` | `1..=50` | `30` | Existing cap |

- **Deterministic Cursor Pagination (`src/ui_logs.rs`)**:
  - `ui-logs` is scanned newest-first across files (`active.jsonl`, `active.prev.jsonl`, rotated `seg-*` newest-first) and newest-first within each file.
  - Because timestamps can collide within the same millisecond, encode the opaque cursor as `v1:<observed_ms>:<file_order_key>:<line_index>` (validated strictly on decode; malformed cursor returns `400 Bad Request` `"invalid cursor; pass next_cursor from the previous response"`).
  - Return `next_cursor: Option<String>` whenever `items.len() == limit` and more matching rows exist within the scan budget, plus `resolved_query` echoing applied window/filters.
  - Note: because `active.jsonl` appends live, a cursor anchored to an older line remains monotonic and duplicate-free (strictly older than the cursor position); if the cursor's segment rotated out, gracefully resume at the oldest timestamp `< cursor.observed_ms` and note `issues: ["cursor_segment_rotated"]`.

### 3.3 Alignment with Pillar 1: `GET /api/upgrades/overview` & MCP `diagnostics.upgrade_overview`

Apply the exact same analytical query conventions to `diagnostics.upgrade_overview` (avoiding drift between Pillar 1 and Pillar 2):

- Multi-value CSV filters (while keeping singular `machine` / `plugin` accepted as aliases, rejecting simultaneous singular+plural with `400`):
  - `machines` (CSV `<= 16` machine IDs)
  - `plugins` (CSV `<= 16` plugin IDs)
  - `drift_status` (CSV of closed `drift_status` enum values)
  - `layers` (CSV of `fleet,plugins,components,sessions,operations` — lets an agent request ONLY `layers=plugins,operations` without paying tokens for components/sessions!)
- Operations timeline range & pagination:
  - `operations_from_ms`, `operations_to_ms` (reusing `TimeRangeQuery` validation), `operations_limit` (`1..=50`), `operations_cursor` (`v1:<updated_at_ms>:<operation_id>`, returning `operations_next_cursor`).
- Always echo `resolved_query` and include `next_hint` whenever `truncated === true` (e.g. `"narrow with machines=... or layers=plugins"`).

### 3.4 Skills & Documentation Updates

- **`src/cowboy_skills_catalog/perf/SKILL.md`** (keep `< 4 KiB` raw, well within `MAX_LOAD_BYTES = 14_336`):
  - Document flexible `window` (`"30m"`, `"2h"`, `"6h"`, `"7d"`), `from_ms`/`to_ms`, CSV multi-filters (`operation`, `build`, `budget_status`, `code_prefix`), `compare_previous: true`, and `cursor` pagination.
  - Add explicit anti-bypass rule: **use `diagnostics.observability_overview` and `diagnostics.ui_anomalies` for all time ranges (`5m..=30d`) and comparisons; do NOT manually query raw `/var/lib/matrix/frontend-performance` or `ui-logs` files on disk unless debugging a confirmed Controller reader defect.**
- **`docs/agent-api.md`**:
  - Add a normative **"Analytical Read Query Contract"** section specifying the 5 rules (`TimeRangeQuery`, CSV multi-filters, server-owned semantics, echoed `resolved_query`, fixed non-echoing `400` errors + `next_hint`) so Pillar 3 (`/matrix:evals`) and all future analytical MCP endpoints inherit one uniform contract.

---

## 4. Implementation & Verification Plan (2 Disjoint Tracks)

1. **Track 1 — Shared `analytical_query.rs` + `/matrix:perf` Backend & Skill**:
   - Files: `src/lib.rs`, `src/analytical_query.rs` (new), `src/observability_overview.rs`, `src/ui_logs.rs`, `components/server-runtime/src/server/observability_api.rs`, `components/server-runtime/src/agent_api/control.rs`, `components/server-agent-api/src/server/agent_api/control.rs` (+ `control_tests.rs`, verifying `400` error message forwarding), `src/cowboy_skills_catalog/perf/SKILL.md`, `src/cowboy_skills_catalog.rs` (budget check), `docs/agent-api.md`.
   - Verification:
     - `TimeRangeQuery` unit tests (`2h`, `15m`, `30d`, `from_ms..to_ms`, mutual-exclusion `400`, future `to_ms` rejection, `HourCache` never caching active/future hour).
     - Coverage invariance test: filtering by `operation=session.switch` produces identical `delivery_ratio` and `coverage_status` as the unfiltered population.
     - `compare_previous=true` unit tests: comparable delta, `baseline_incomplete` (`delta_p95_ms == None`), `cross_build` matching, `> 7d` rejection.
     - `ui_anomalies` CSV multi-filter, `code_prefix`, `surface`/`build`, and multi-page `cursor` pagination (zero duplicates, zero skipped rows on same-ms collisions, graceful segment-rotation handling).
     - Backwards-compatibility test: existing GUI query strings (`?window=24h&include_trends=true`, `?window=24h&limit=30`) produce identical schema + additive `resolved_query`.
     - MCP `400` self-correcting error forwarding test in `control_tests.rs` (fixed guidance preserved, untrusted input never echoed).
2. **Track 2 — `diagnostics.upgrade_overview` Alignment**:
   - Applied directly during Pillar 1 Wave 1 integration (or immediately on top of W1-B): wire `src/analytical_query.rs` into `src/upgrade_overview.rs` (`machines`/`plugins`/`drift_status`/`layers` CSV filters, `operations_from_ms`/`to_ms`/`cursor`, `resolved_query`, `next_hint`).
