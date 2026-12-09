# Matrix Analytical MCP Query Contract — Balancing Expressiveness and Agent Safety

- **Status**: Revision 3 (Approved — zero `critical`/`high` findings after 2 Opus Max design review rounds: resolved all 12 Round 1 findings `call-vvfghwkd` and all 4 Round 2 polish items + `HourCache` dedup note `call-49k5zaqz`)
- **Scope**: Shared analytical query primitives (`src/analytical_query.rs`: `TimeRangeQuery`, scalar CSV multi-filters, echoed `resolved_query`, fixed `<= 280`-char validation errors), upgrades to `diagnostics.observability_overview` & `diagnostics.ui_anomalies` (`/matrix:perf`), normative contract in `docs/agent-api.md` for migrated analytical endpoints (including Phase 2 alignment of Pillar 1 `upgrade_overview` and guidance for future Pillar 3 `evals`)
- **Depends on**: [`docs/design/matrix-observability-perf-and-bugs-plan.md`](matrix-observability-perf-and-bugs-plan.md), [`docs/agent-api.md`](../agent-api.md), [`components/server-agent-api/src/server/agent_api/control/validation.rs`](../../components/server-agent-api/src/server/agent_api/control/validation.rs)
- **Non-goals**:
  - Exposing arbitrary SQL, LogsQL, or unrestricted raw-table queries over MCP.
  - Breaking existing Web GUI requests (`GET /api/observability/overview?window=24h&surface=all&engine=all&include_trends=true`, `GET /api/observability/ui-anomalies?window=24h&limit=30`) or existing `ObservabilityOverview` TypeScript validators (`web/src/api/observabilityApi.ts`).
  - Deferring low-value / high-trap knobs (`bucket`, `include_observed`, `compare_previous` cross-build heuristics): agents already express arbitrary comparisons with two exact `[from_ms, to_ms]` calls + `build` filter, and exclude `observed` via `budget_status=pass,warn,breach`.
  - Retroactively breaking legacy endpoints (`diagnostics.logs`, `usage.activity`, `accounts.cache_metrics`), which remain documented as legacy exemptions in `docs/agent-api.md`.

---

## 0. Review Record (Round 1 → Revision 2, `call-vvfghwkd`, Opus Max)

| # | Severity | Finding summary | Resolution |
|---|---|---|---|
| R1-1 | high | `OverviewCache` keyed on `(scope, duration_ms)` served `window: "1d"` or >12 trend points to GUI (`observabilityApi.ts` rejects `window !== requested` and `trend.length > 12`); compatibility test omitted `surface=all&engine=all` | Deferred custom `bucket` (auto always `<= 12` buckets); `OverviewCache` caches ONLY the 3 exact GUI presets (`1h`, `24h`, `7d`) with auto buckets; `view()` stamps `window` and `resolved_query` from the caller's request; added collision test (`window=1d` followed by exact GUI `?window=24h&surface=all&engine=all&include_trends=true`) |
| R1-2 | high | Cohort filters (`budget_status`, `operation`, `build`) made top-level `coverage_status` tautological and ran after the newest-8-builds / 512-group rollup caps | Compute top-level `coverage_status`, `local_query_complete`, and per-`budget_status` counts over `(scope, surface, engine)` BEFORE `operation`/`milestone`/`build`/`budget_status` filtering; return `matched_slo_rows` separately; apply `operation` and `build` BEFORE rollup caps on uncached filtered queries |
| R1-3 | high | `ui_anomalies` file/line position cursor contradicted actual `(ts_ms DESC, code ASC)` order, forward file scan, rotation rename, and `fit_response` 12 KiB trimming | Replaced with content-based keyset cursor `(ts_ms DESC, id DESC, line_hash DESC)` encoded as base64url `{ ts_ms, id, line_hash, from_ms, to_ms, filter_hash }`, pinning page 1's `[from_ms, to_ms]`; emit `next_cursor` whenever `omitted_items > 0` (even when `fit_response` trims below `limit`) |
| R1-4 | medium | `SCAN_TIME` applied per day-run rather than per request; 30d scans held global `HourCache` lock and evicted 24h/7d dashboard hours; uncached explicit ranges lost reader-permit & rate-limit protection | Threaded ONE per-request deadline (`1.5s`) and ONE point budget (`65_536`) through `window_evidence`; released `HourCache` lock during SQLite I/O; populated `HourCache` ONLY for closed hours within the 7-day dashboard horizon; kept all uncached requests under `try_acquire` reader semaphore + per-scope rate limit |
| R1-5 | medium | Proposed `{"error":"invalid_argument","message":...}` body lost guidance on MCP `control.read` (which forwards `error` string under locked `http_400`, capped at 300 chars), and `#[serde(flatten)]` breaks `serde_urlencoded` + `deny_unknown_fields` | Return fixed non-echoing guidance directly as `{"error": "<message <= 280 chars>"}` (forwarded verbatim under `http_400`); deserialize raw `Option<String>` fields inline per endpoint (no `#[serde(flatten)]`) and map Axum `QueryRejection` to a fixed `<= 280`-char message |
| R1-6 | medium | `compare_previous` rarely matched across deploys (multi-build windows) and `delta_p95_ms` was distorted by quantized histogram bounds | Deferred `compare_previous`; agents compare any two exact windows cleanly with two `[from_ms, to_ms]` calls + `build` filter, observing exact bucket upper bounds without misleading deltas |
| R1-7 | medium | `runtime_incidents` fetched only newest 200 rows and filtered `[from_ms, to_ms]` in memory, silently truncating historical ranges | Query `runtime_incidents` by `[from_ms, to_ms]` with `LIMIT + 1` lookahead (or emit explicit `issues: ["runtime_incidents_truncated"]` when the fetched floor is newer than `from_ms`) |
| R1-8 | medium | §3.3 / Track 2 targeted `upgrade_overview` (not yet merged to `main`) and keyed its cursor on mutable `updated_at_ms` | Scoped §3.3 as **non-normative Phase 2 guidance** (applied after Pillar 1 merges), keying `operations_cursor` on immutable `(created_at_ms DESC, operation_id DESC)` |
| R1-9 | low | Trend bucket step table stopped at `1d` (undefined for `13d..30d`); closed-hour check `next <= now` could race a ~300ms SQLite append lock | Added `2d`, `3d`, `7d` to auto step table (always `<= 12` buckets for `5m..30d`, explicit `ceil` right edge, tested at `13d`/`25d`/`30d`); added `CLOSE_GRACE_MS = 2_000` (`next + 2_000 <= now_ms`) before marking an hour `closed` |
| R1-10 | low | Skew tolerance (`1m`) differed from `ui_logs` (`5m`), normative scope conflicted with legacy `diagnostics.logs`/`usage.activity`, and `ui_anomalies` `surface` omitted `tablet`/`other` | Aligned `MAX_FUTURE_SKEW_MS = 5 * 60_000` (5 min), scoped normative contract to migrated analytical endpoints (listing legacy exemptions), and accepted `desktop,mobile,tablet,other` for `ui_anomalies` `surface` |

### Round 2 → Revision 3 (`call-49k5zaqz`, Opus Max — 0 critical / 0 high)

| # | Severity | Finding summary | Resolution |
|---|---|---|---|
| R2-1 | medium | Uncached analytical reads failed fast with opaque `503` ("observability evidence unavailable") and unstated rate limit, breaking two-call window comparisons | Defined explicit per-scope admission contract: token bucket (**burst 4, refill 1/s**), bounded `1s` permit wait before rejecting, distinct retryable HTTP **`429`** (`Retry-After: 2`, `{"error":"observability readers busy; retry after 2s; do not read raw storage"}`) documented in `SKILL.md` & `docs/agent-api.md` and tested in `control_tests.rs` |
| R2-2 | medium | Missed Round 1 low finding (raised to medium): response trimming (`fit_overview`), UI-log truncation, and incident truncation tripped `truncated` / `performance.issues` and blocked `/matrix:perf`'s RUM evidence gate | Separated signals cleanly: gate RUM evidence strictly on `local_query_complete == true`, row `coverage_status == "valid"`, and `sample_count >= 20`; report response trimming only via `omitted_*` + `response_budget_exhausted`; keep UI-log truncation under `ui_anomalies`; report incident truncation only via `omitted_runtime_incidents` / `runtime_incidents_truncated` (never `performance.issues`) |
| R2-3 | low | `CLOSE_GRACE_MS = 2_000` was below worst-case append lock wait (~2.3s + commit); lock-free `HourCache` re-insert needed generation check + dedup | Raised `CLOSE_GRACE_MS = 10_000` (10s) and required checking matching `generation` + skipping already-present hours on `HourCache` re-lock insert |
| R2-4 | low | "Narrow `from_ms`/`to_ms` to continue" could not work while `ui_logs` scanned every file regardless of range | Added segment time-window pruning in `ui_logs.rs`: stop once a segment's newest possible timestamp (`end` or `mtime + 5m`) precedes `from_ms`, and skip segments whose oldest possible timestamp (`start - 7d`) exceeds `to_ms`; report scan-horizon limit honestly if a single active segment still exceeds budget |

---

## 1. Problem Statement & Core Design Balance

### 1.1 Observed Failure Mode

In live usage of `/matrix:perf`, a user asked for performance over the **"past 2 hours"**. Because `diagnostics.observability_overview` and `diagnostics.ui_anomalies` hard-coded a 3-value GUI enum (`window: "1h" | "24h" | "7d"`), the agent fell back to reading raw Clio files on disk and recomputing metrics manually — losing `(page_hash, sequence)` deduplication, `delivery_ratio >= 0.80` coverage gating, `outcome == "completed"`, owner isolation, and privacy sanitization.

### 1.2 The Balance: Expressive Typed Queries + Server-Owned Semantics + Self-Correcting Guardrails

Every **migrated** Matrix analytical MCP read endpoint (`diagnostics.observability_overview`, `diagnostics.ui_anomalies`, `diagnostics.upgrade_overview`, and future `/matrix:evals`) follows **5 normative rules** (legacy `diagnostics.logs`, `usage.activity`, and `accounts.cache_metrics` are explicitly listed as legacy exemptions in `docs/agent-api.md`):

1. **Flexible, bounded time grammar (`window` OR `from_ms`/`to_ms`)**: Accepts arbitrary bounded durations (`5m..=30d`, e.g. `15m`, `2h`, `6h`, `48h`, `14d`) AND exact `[from_ms, to_ms]` ranges while staying 100% compatible with GUI presets `"1h" | "24h" | "7d"`.
2. **Scalar CSV multi-value filters + deterministic keyset pagination (never free-form SQL)**: Compatible with `validation.rs:121-131` and `serde_urlencoded` (`Query<T>`), using closed enums / bounded tokens (`<= 16` items) so agents never escape to raw storage scans.
3. **Server owns 100% of correctness, privacy, and bounded resources**: Population coverage computed before cohort filters, single per-request deadline (`1.5s`) and point cap (`65_536`), `PrincipalScope` owner isolation, zero PII, and `<= 10 KiB` default MCP inline size.
4. **Echoed resolution + fixed `<= 280`-char validation errors**: Every response echoes `resolved_query` from the caller's request; invalid inputs return `400 Bad Request` with `{"error": "<fixed guidance <= 280 chars>"}` (forwarded verbatim by MCP `control.read` under `http_400`, never echoing untrusted input).
5. **Minimal defaults, progressive power**: Calling `{}` stays compact and cheap; filters, trends, and pagination are strictly opt-in.

---

## 2. Shared Analytical Query Primitives (`src/analytical_query.rs`)

Pure Rust module `src/analytical_query.rs` (declared in `src/lib.rs`) shared across migrated analytical endpoints.

### 2.1 Unified `TimeRangeQuery` & `ResolvedTimeRange`

```rust
pub const MIN_WINDOW_MS: i64 = 5 * 60_000;          // 5m
pub const MAX_WINDOW_MS: i64 = 30 * 24 * 3_600_000; // 30d
pub const MIN_RANGE_MS: i64 = 60_000;               // 1m (for explicit from_ms..to_ms)
pub const MAX_FUTURE_SKEW_MS: i64 = 5 * 60_000;     // 5m (matches ui_logs.rs:608-611)
pub const CLOSE_GRACE_MS: i64 = 10_000;             // safely exceeds worst-case 4x500ms lock poll + 300ms backoff + chunk commit
```

- **Inline raw deserialization (NO `#[serde(flatten)]`)**: Each endpoint's `Query<T>` struct declares optional raw `Option<String>` fields directly beside `#[serde(default, deny_unknown_fields)]` (avoiding `serde_urlencoded` + `flatten` + `deny_unknown_fields` pitfalls) and validates them through `analytical_query` helpers. Axum `QueryRejection` maps to a fixed `<= 280`-char `400` error listing accepted query field names.
- **Accepted time inputs**:
  - `window?: string` — matches `^([1-9][0-9]*)(m|h|d)$` within `5m..=30d` (checked arithmetic). Canonicalization for cache/echo: `60m` → `"1h"`, `24h` / `1d` / `1440m` → `"24h"`, `7d` / `168h` → `"7d"`; other durations keep canonical `<N>(m|h|d)`. **Important**: in `view()`, top-level `window` echoes the caller's validated input string (e.g. `"24h"` for GUI, `"1d"` if caller asked `"1d"`, `"custom"` for `from_ms..to_ms`) while `resolved_query.window.canonical` carries the canonical label — guaranteeing GUI `value.window === requested` never fails!
  - `from_ms?: string` / `to_ms?: string` — parsed strictly as non-negative `i64` Unix epoch ms.
- **Validation rules (all fixed `<= 280`-char `400` messages)**:
  - Both `window` and `from_ms`/`to_ms` supplied → `"pass either window (<N>(m|h|d), 5m..30d) or from_ms/to_ms, not both"`.
  - `to_ms` without `from_ms` → `"to_ms requires from_ms"`.
  - `from_ms` without `to_ms` → `to_ms` defaults to `now_ms`.
  - None supplied → default `"24h"` (`source: "default"`).
  - `from_ms < 0` or `to_ms <= from_ms` → `"from_ms must be >= 0 and strictly less than to_ms"`.
  - `to_ms > now_ms + MAX_FUTURE_SKEW_MS` → `"to_ms cannot be more than 5m in the future"`.
  - Effective `to_ms = to_ms.min(now_ms)` (never scanning future timestamps).
  - `effective_to - from_ms < MIN_RANGE_MS` or `> MAX_WINDOW_MS` → `"time range must be between 1m and 30d"`.
- **Echoed `ResolvedTimeRange`**:
  ```json
  {
    "from_ms": 1796814000000,
    "to_ms": 1796821200000,
    "duration_ms": 7200000,
    "bucket_ms": 600000,
    "source": "window",
    "window": "2h",
    "canonical": "2h"
  }
  ```

### 2.2 Comma-Separated Typed Multi-Filter Parser (`parse_csv_set`)

- `parse_csv_set<T>(raw: Option<&str>, max_items: usize, parse_item: fn(&str) -> Option<T>, err: &'static str) -> Result<Option<BTreeSet<T>>, &'static str>`
- Splits on `,`, trims ASCII whitespace, rejects empty segments (`""`, `"a,,b"`, `",a"`), deduplicates, rejects `> 16` items, and returns the fixed `<= 280`-char `err` on any invalid item.
- For `"all"`-supporting filters (`surface`, `engine`): `"all"` alone returns `Ok(None)`; combining `"all"` with concrete values (`"all,desktop"`) returns `400`.
- **HTTP & MCP error contract**: Handlers return `(StatusCode::BAD_REQUEST, Json(json!({"error": msg})))` with `Cache-Control: no-store`. `components/server-agent-api/src/server/agent_api/control.rs:1259-1281` ALREADY forwards the JSON `error` string verbatim under `http_400` (capped at 300 chars), so keeping every fixed message `<= 280` chars requires zero breaking changes to locked `agent_api/tests.rs` error codes!

### 2.3 Per-Request Budgets, Lock-Free I/O, & Safe Caching (`src/observability_overview.rs`)

1. **Closed-hour safety with commit grace**:
   - `slices(from: i64, effective_to: i64, now_ms: i64)` marks an aligned UTC hour `[cursor, next)` `closed: true` ONLY when `cursor % HOUR_MS == 0 && next - cursor == HOUR_MS && next + CLOSE_GRACE_MS <= now_ms` (`10s` grace safely exceeding worst-case `4 × 500ms` lock poll + `300ms` backoff + chunk commit).
2. **One per-request deadline & point budget**:
   - Thread a single `deadline = Instant::now() + SCAN_TIME` (`1.5s`) and a single `remaining_points = WINDOW_POINTS` (`65_536`) across ALL slice reads in `window_evidence` (immediately breaking on deadline or point exhaustion instead of running 31 sequential `1.5s` scans for a 30-day query!).
3. **Lock-free SQLite I/O, dedup re-insert, & 7d `HourCache` horizon**:
   - Snapshot cache hits and `generation` from `HourCache` under a brief lock, **release the `HourCache` mutex during all SQLite I/O**, then re-lock briefly to insert complete closed slices ONLY if `generation` still matches AND the hour is not already present (preventing duplicates since `HourCache::put` does not deduplicate).
   - Insert into the shared `HourCache` ONLY closed hours within the **7-day dashboard horizon (`hour >= now_ms - 7 * DAY_MS`)** so a cold 30-day agent query never evicts the dashboard's hot 24h/7d working set!
4. **Preset-only `OverviewCache` + Explicit Admission & Retryable `429` Contract**:
   - `OverviewCache` (`10s` TTL, `<= 16` entries) caches **ONLY** the 3 GUI presets (`1h`, `24h`, `7d`) with unfiltered `(operation=None, build=None)` rollups, keyed strictly by `(principal_scope_key, PresetWindow)`.
   - All custom durations (`2h`, `14d`), explicit `[from_ms, to_ms]` ranges, and pre-cap filtered queries (`operation` / `build` supplied) bypass `OverviewCache` while obeying an explicit per-scope admission contract:
     - **Per-scope token bucket**: **burst = 4, refill = 1 req/s** (comfortably admits parallel two-window comparisons + `ui_anomalies` + dashboard load).
     - **Bounded permit wait**: wait up to **`1_000 ms`** for a reader semaphore permit before rejecting.
     - **Distinct retryable rejection**: HTTP **`429 Too Many Requests`** (`Cache-Control: no-store`, `Retry-After: 2`) with fixed body `{"error":"observability readers busy; retry after 2s; do not read raw storage"}` (`<= 280` chars, forwarded verbatim by MCP `control.read` under `http_429` instead of opaque `503`).
5. **Auto trend bucketing (`<= 12` buckets for ALL `5m..=30d`)**:
   - Complete step table: `[5m, 10m, 15m, 30m, 1h, 2h, 6h, 12h, 1d, 2d, 3d, 7d]`.
   - Picks the smallest step where `ceil(duration_ms / step) <= 12` (preserving exact existing buckets: `1h → 5m` (12), `24h → 2h` (12), `7d → 1d` (7); plus `2h → 10m` (12), `13d → 2d` (7), `25d → 3d` (9), `30d → 3d` (10)). Partial trailing bucket covers the inclusive right edge `[from + (n-1)*step, effective_to]`. `trend.length` is ALWAYS `<= 12`, satisfying `web/src/api/observabilityApi.ts:297` unconditionally.

---

## 3. Endpoint Upgrades

### 3.1 `GET /api/observability/overview` & MCP `diagnostics.observability_overview`

**Query Parameters (`input.query`)**:

| Parameter | Type / Grammar | Default | Notes |
|---|---|---|---|
| `window` | `^([1-9][0-9]*)(m\|h\|d)$` (`5m..=30d`) | `"24h"` (if no `from_ms`) | Mutually exclusive with `from_ms`/`to_ms` |
| `from_ms`, `to_ms` | Non-negative `i64` epoch ms | — | Exact range (`1m..=30d`, `to_ms <= now_ms + 5m`) |
| `surface` | `"all"` or CSV of `desktop,mobile` | `"all"` | Backwards-compatible |
| `engine` | `"all"` or CSV of `blink,webkit,gecko,other` | `"all"` | Backwards-compatible |
| `operation` | CSV (`<= 16`) of known performance operations | all | Applied **before** newest-8-builds / 512-group rollup cap |
| `milestone` | CSV (`<= 16`) of valid milestone tokens (`<= 32` chars, `[a-z0-9_.-]`) | all | Post-coverage view filter |
| `build` | CSV (`<= 16`) of build tokens (`<= 64` chars, `[A-Za-z0-9._:-]`) | all | Applied **before** newest-8-builds / 512-group rollup cap so historical pre-deploy builds are never dropped |
| `budget_status` | CSV of `pass,warn,breach,insufficient_samples,incomplete,observed` | all | Post-coverage view filter (e.g. `warn,breach`) |
| `include_trends` | `boolean` | `false` | Opt-in compact trend tuples (`<= 12` points) |
| `refresh` | `boolean` | `false` | Rate-limited `1 / 3s` |

- **Two-Stage Correctness Invariant (No Tautological Coverage, No Hidden Builds)**:
  1. **Population delivery coverage** `(platform, surface, engine, build)` is ALWAYS computed from the full unfiltered `(scope, surface, engine)` points BEFORE any `operation`/`milestone`/`build`/`budget_status` filter.
  2. **Top-level summary truthfulness**: Top-level `coverage_status`, `local_query_complete`, and per-`budget_status` summary counts (`status_counts`) are computed over the `(scope, surface, engine)` population **BEFORE** applying `operation`/`milestone`/`build`/`budget_status` view filters — so passing `budget_status=warn,breach` NEVER turns an incomplete window into a tautological `coverage_status: "valid"`! Return `matched_slo_rows` separately alongside `omitted_slo_rows` (counting omissions strictly within the filtered set).
  3. **Pre-cap `operation`/`build` rollup**: When `operation` or `build` is provided, filter candidate groups BEFORE enforcing the newest-8-builds-per-operation and 512-group caps (bypassing `OverviewCache`, still reusing `HourCache`), so inspecting an older build returns exact rows rather than silent empty results.
- **Strict Signal Separation (No False RUM Invalidation)**:
  - **RUM evidence gate** depends strictly on `local_query_complete == true`, row `coverage_status == "valid"`, and `sample_count >= 20` — NEVER conflated with response-size trimming, UI-log scan truncation, or incident truncation!
  - Response-size trimming (`fit_overview`) sets `omitted_*` counts and `response_budget_exhausted: true` without flipping `local_query_complete`.
  - UI-log scan truncation stays scoped strictly under `ui_anomalies.truncated` (never tainting `performance` completeness).
  - **Honest `runtime_incidents` for historical ranges**: query `runtime_incidents` by `[from_ms, effective_to]` with `LIMIT 201` (or if retaining `LIMIT 200`, report `omitted_runtime_incidents` / `runtime_incidents_truncated: true` in its own dedicated incident field — NEVER inside `performance.issues`!).
- **Additive Backwards-Compatible Response Fields**:
  - Preserves every existing field (`window` stamped from request, `slos`, `ui_anomalies`, `incidents`, `storage`, `pilot`, `truncated`, `issues`, `omitted_slo_rows`).
  - Adds `resolved_query: { window: ResolvedTimeRange, filters: { ... } }`, `local_query_complete: bool`, `response_budget_exhausted: bool`, `matched_slo_rows: usize`, `status_counts`, `runtime_incidents_truncated: bool`, and optional `next_hint?: string` when `response_budget_exhausted || omitted_slo_rows > 0`.

### 3.2 `GET /api/observability/ui-anomalies` & MCP `diagnostics.ui_anomalies`

**Query Parameters (`input.query`)**:

| Parameter | Type / Grammar | Default | Notes |
|---|---|---|---|
| `window` / `from_ms` / `to_ms` | Shared `TimeRangeQuery` (`5m..=30d`) | `"24h"` | Replaces closed 3-enum `Window` |
| `domain` | CSV of `transcript,richtext,draft,queue,delivery,network` | all | Backwards-compatible |
| `level` | CSV of `warning,error,critical` | all | Backwards-compatible |
| `code` | Exact anomaly code (`valid_code`) | all | Mutually exclusive with `code_prefix` (`400` if both) |
| `code_prefix` | Bounded prefix (`1..=64` chars, `[a-z0-9._-]`) | all | E.g. `transcript.viewport_restore.` |
| `surface` | CSV of `desktop,mobile,tablet,other` | all | Matches all 4 normalized `ui_logs.rs:520-527` surfaces |
| `build` | CSV (`<= 16`) of build tokens (`<= 64` chars) | all | Filters `fields.build` |
| `trace_id` | Validated trace token (`<= 64` chars) | all | Existing behavior |
| `cursor` | Opaque base64url keyset cursor (`<= 256` chars) | none | Deterministic pagination |
| `limit` | `1..=50` | `30` | Existing cap |

- **Deterministic Content-Keyset Pagination (`src/ui_logs.rs`)**:
  - Order matching records globally by **`(ts_ms DESC, id DESC, line_hash DESC)`** where `id` is the persisted record ID (`ui-{ts}-{seq}`, `ui_logs.rs:662`) and `line_hash` is a deterministic 64-bit hash of the raw JSONL line (breaking any `seq` reset ties across Controller restarts).
  - Encode opaque base64url cursor `{ v: 1, ts_ms, id, line_hash, from_ms, to_ms, filter_hash }` (following `decode_log_cursor` in `observability_api.rs:460-473`):
    - Pins page 1's `[from_ms, to_ms]` across subsequent pages so live rolling time never shifts boundaries.
    - Binds `filter_hash` to `(principal_scope_key, normalized filters)`; mismatched scope/filter or malformed cursor returns `400` (`"invalid cursor or cursor does not match current query filters"`).
    - Keeps records strictly after the cursor key `(ts_ms, id, line_hash) < (cursor.ts_ms, cursor.id, cursor.line_hash)` — 100% immune to `active.jsonl` rotation and same-millisecond batch ties!
  - **Emit `next_cursor` whenever `omitted_items > 0`** (derived from the last actually returned item AFTER `fit_response`'s 12 KiB trim, so trimmed pages paginate cleanly without skipping rows!).
  - **Segment time-window pruning (`src/ui_logs.rs`)**: bound file scanning using each segment's time metadata widened by client clock skew — stop scanning older files once a file's newest possible timestamp (`segment_end` or `mtime + 5m`) precedes `from_ms`, and skip files whose oldest possible timestamp (`segment_start - 7d`) exceeds `to_ms`. Narrowing `[from_ms, to_ms]` therefore genuinely reduces scan work so narrower recent ranges complete cleanly; if a single active range still exceeds `1.5s` / `32 MiB` / `50,000` lines (`next_cursor == null && truncated == true`), report the scan-horizon limit honestly rather than looping.

### 3.3 Phase 2 Alignment for Pillar 1 (`diagnostics.upgrade_overview`)

Pillar 1 has merged to `main`; the implementation includes this alignment.
- Reuse `src/analytical_query.rs` for scalar CSV multi-filters (`machines`,
  `plugins`, `drift_status`, `layers` = fleet,plugins,components,sessions,operations),
  `resolved_query` echo and `next_hint`. Keep singular machine/plugin aliases
  (reject simultaneous singular/plural). Fleet summary and live unresolved
  counts are computed before view filters. Layer selection keeps the summary;
  Plugin/Component layers retain their Machine headers.
- Use `operations_from_ms` / `operations_to_ms` with the shared explicit range
  validation. Preserve the GUI's default retained-history timeline when
  omitted. History is selected in the journal before limiting, independently
  from the cached unfiltered fleet snapshot and live unresolved attention.
- **Immutable cursor key**: order by `(created_at_ms DESC, operation_id DESC)`,
  never mutable updated_at_ms. Journal kind breaks only an exact cross-journal
  pair tie (IDs are primary keys within each journal). Bind the page to
  authenticated scope and normalized history target filters; pin the time
  bounds. Emit `operations_next_cursor` from the last retained row after compact
  trimming; trim only the history suffix so continuation cannot skip a row.
  Existing full GUI parameters remain valid.

### 3.4 Skills & Normative Documentation Updates

- **`src/cowboy_skills_catalog/perf/SKILL.md`** (`<= 4 KiB` raw, well within `MAX_LOAD_BYTES = 14_336`):
  - Document flexible `window` (`"30m"`, `"2h"`, `"6h"`, `"14d"`), `from_ms`/`to_ms`, CSV multi-filters (`operation`, `build`, `budget_status`, `code_prefix`, `surface`), two-call window comparisons, `cursor` pagination, and retryable `429` back-off guidance.
  - Update the RUM evidence gate to require `local_query_complete == true`, `coverage_status == "valid"`, and `sample_count >= 20` (not `truncated == false`, which response trimming or UI logs can set independently).
  - Explicit anti-bypass rule: **use `diagnostics.observability_overview` and `diagnostics.ui_anomalies` for all `5m..=30d` time ranges and comparisons; never hand-read raw `/var/lib/matrix/frontend-performance` or `ui-logs` files on disk unless diagnosing a confirmed Controller reader bug.**
- **`docs/agent-api.md`**:
  - Add the normative **"Analytical Read Query Contract"** section documenting the 5 rules for migrated analytical endpoints (`observability_overview`, `ui_anomalies`, `upgrade_overview`, future `evals`) and explicitly listing legacy exemptions (`diagnostics.logs`, `usage.activity`, `accounts.cache_metrics`).

---

## 4. Implementation & Verification Plan (Single Cohesive Track on `main`)

- **Owned files**: `src/lib.rs`, `src/analytical_query.rs` (new), `src/observability_overview.rs`, `src/ui_logs.rs`, `components/server-runtime/src/server/observability_api.rs`, `components/server-runtime/src/agent_api/control.rs`, `components/server-agent-api/src/server/agent_api/control_tests.rs`, `src/cowboy_skills_catalog/perf/SKILL.md`, `src/cowboy_skills_catalog.rs`, `docs/agent-api.md`, `docs/INDEX.md`.
- **Verification**:
  - `TimeRangeQuery` unit tests: `"2h"`, `"15m"`, `"13d"`, `"25d"`, `"30d"`, `from_ms..to_ms`, mutual-exclusion `400`, future skew `> 5m` `400`, `CLOSE_GRACE_MS = 10_000` closed-hour guard, single per-request deadline + lock-free `HourCache` dedup/generation check + 7d horizon preservation.
  - **Admission & retryable `429` test**: burst-4 / 1/s refill + 1s permit wait returns HTTP `429` with `Retry-After: 2` and fixed `<= 280`-char message forwarded verbatim under MCP `http_429` in `control_tests.rs`.
  - **Signal-separation test**: response trimming (`response_budget_exhausted`), UI-log truncation, and incident truncation (`runtime_incidents_truncated`) do NOT flip `local_query_complete` or pollute `performance.issues`.
  - **GUI compatibility & cache-collision test**: send `window=1d` followed immediately by exact GUI `?window=24h&surface=all&engine=all&include_trends=true`, verifying `value.window === "24h"`, `trend.length <= 12`, and zero `OverviewCache` cross-contamination.
  - **Coverage & pre-cap invariance tests**: filtering `budget_status=warn,breach` preserves unfiltered population `coverage_status` (`incomplete` stays `incomplete`); filtering `build=<older-than-8th-build>` returns exact rows instead of `no_data`.
  - **`runtime_incidents` historical truncation test**: explicit older range past 200th incident emits `runtime_incidents_truncated` / `omitted_runtime_incidents` (never in `performance.issues`).
  - **`ui_anomalies` keyset pagination & segment pruning tests**: multi-page scan across same-ms batch ties, simulated `active.jsonl` rotation between pages, `fit_response` 12 KiB trim (`omitted_items > 0` → emits `next_cursor`), segment time-window pruning skips out-of-range segments, `surface=desktop,mobile,tablet,other`, `code_prefix`, and mismatched-filter cursor `400`.
  - **MCP `http_400` fixed-guidance test** in `control_tests.rs`: verifies `<= 280`-char fixed error reaches the MCP caller verbatim without echoing raw input, including Axum `QueryRejection` for unknown fields.
  - Full `nix develop -c env RUST_TEST_THREADS=4 just check-compact` + `just docs-index-check`.
