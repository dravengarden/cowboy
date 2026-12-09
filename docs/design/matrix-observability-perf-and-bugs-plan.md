# Matrix 100% Clio-Native Observability, `/matrix:perf` Meta Skill, and Read-Only Perf & Bugs Dashboard

- **Status**: Draft (pending Opus Max design review)
- **Scope**: Matrix (`cowboy`) Controller, MCP Skills catalog, Web Desktop + Mobile UI, and Phase 2 Frontend Performance Gates
- **Depends on**: [`docs/frontend-performance-budgets.md`](../frontend-performance-budgets.md), [`docs/design/cowboy-mcp-skills.md`](cowboy-mcp-skills.md)
- **Non-goals**: Retiring Hawk host-level VictoriaMetrics/VictoriaLogs for other NixOS services (tracked separately after Matrix is Clio-native), Pillar 1 (`/matrix:upgrade`), and Pillar 3 (`/matrix:evals`).

---

## 1. Goals & Architectural Alignment

This plan executes **Pillar 2** of Matrix's three-pillar meta workflow architecture (`upgrade`, `perf` & bug tracking, `evals`):

1. **100% Clio-Native Observability for Matrix (Zero Victoria Dependency)**
   - Matrix relies exclusively on its local-first, dual-cap auto-rotated Clio-format stores (`frontend-performance` `SqliteStore`, `ui-logs` Clio `LogFs`, `logs` `SqliteStore`, plus `matrix.sqlite3` `runtime_incidents` and `diagnostic_logs`).
   - Close the sole remaining client perf gap currently dependent on external metrics export: ingest client main-thread stalls / long tasks (`cowboy.client.performance.main_thread_stall.duration`) directly into the local Clio `frontend-performance` store with closed `engine` (`blink`/`webkit`/`gecko`/`other`) and `milestone` (`boot`/`active`) labels.
   - Expand `telemetry.frontend_performance_scope` to support `"all"` alongside `"off"` and `"desktop-blink"` so Mobile and WebKit/Gecko surfaces can be captured into the same bounded 16 MiB store without changing defaults on existing installs.
   - **Zero blocking Clio upstream changes required**: Clio v0.3.0 already supports `query`, `agg`, `metrics`, `stats`, `tail`, `maintain`, `serve`, `trace`, and `webhook`; Matrix Controller reads its own local stores directly in bounded Rust with short-TTL single-flight caching (no subprocess spawning, no external daemon hop).

2. **Canonical `/matrix:*` Skills Prefix & `/matrix:perf` Meta Skill over Matrix MCP**
   - Standardize all Matrix MCP slash commands on canonical **`/matrix:<id>`** (for existing `review`, `prepare-delegation`, `dispatch-plan`, new **`/matrix:perf`**, and future `/matrix:upgrade`, `/matrix:evals`).
   - Preserve **`/cowboy:<id>`** as a silent backwards-compatible input alias in Composer expansion so existing user habits, prompts, and tests continue to work without breakage.
   - Embed built-in **`perf`** skill (`src/cowboy_skills_catalog/perf/SKILL.md`) with typed `PerfSkillConfig` in `SkillsPreferences`, enabling any agent across any Provider/Machine to diagnose performance regressions and UI bugs end-to-end via Matrix MCP.

3. **Unified Strictly Read-Only Observability, Performance & Bugs GUI (Desktop + Mobile)**
   - Consolidate scattered Logs (`UsageLogs`), Runtime Metrics (`ServiceStorageInfoSection`/`ClientStorageInfoSection`), Telemetry status, Frontend Performance SLOs, and UI Bugs/Anomalies into **one unified read-only Observability & Performance view** on Desktop and Mobile.
   - **Zero mutation controls in GUI**: no config editors, no telemetry binding/recovery mutation buttons inside the dashboard. AI owns all mutations via CLI/MCP; the GUI focuses strictly on crisp visualization and one-click **"Copy `/matrix:perf` diagnostic prompt"** handoff to an AI session.

4. **Phase 2 Quantitative Performance Gates (`docs/frontend-performance-budgets.md`)**
   - Upgrade the Lab harness (`desktopPerfBrowserFixture.tsx` + `tools/desktop-perf-profile.ts`) with a 500-session profile, unprofiled verdict pass, `/proc/loadavg` + PSI noise detection, warm vs network `switch` cohorts, 4 new scenarios (`sidebar-nav`, `sidebar-menu`, `sidebar-drag`, `restore-deadlock`), and machine-readable `cowboy.desktop-perf-budget/v1` receipts.
   - Add deterministic static AST ratchets (`tools/check-perf-antipatterns.ts`) and a contract-ID check (`web/src/frontendPerformanceContracts.test.ts` + `web/perf-waivers.json`) wired into `just check-compact`.

---

## 2. Track A — Canonical `/matrix:*` Skills Prefix & `/matrix:perf` Skill

### 2.1 Canonical Slash Prefix + Legacy Alias Contract

| Surface | Canonical Output | Accepted Input Aliases |
|---|---|---|
| `Skill::slash_command()` (`src/cowboy_skills_catalog.rs`) | `format!("/matrix:{}", self.id)` | — |
| `Skill::directory_entry()` & `Skill::load()` | `"slash_command": "/matrix:<id>"`, `"legacy_slash_commands": ["/cowboy:<id>"]` | — |
| Composer expansion (`web/src/integration/cowboySkillExpansion.ts`) | Recognizes `/matrix:<id>` | Also accepts `/cowboy:<id>` identically |
| `prepareUserPrompt` (`web/src/composer/slashCommandIntent.ts`) | Passes known `/matrix:<id>` unguarded | Passes known `/cowboy:<id>` unguarded; guards unknown `/matrix:*` and `/cowboy:*` |
| `CowboyIntegrationSettings.tsx` | Displays `/matrix:<skill>` (with subtle note that `/cowboy:<skill>` aliases remain supported) | — |

- `skill://<id>/SKILL.md`, `cowboy://skills/<id>/config`, and MCP tool names (`matrix_read`, `cowboy_read`, `matrix.skills.load`) remain 100% backwards-compatible.
- `MAX_LOAD_BYTES = 14_336` continues to be enforced by unit tests for every built-in skill including `perf`.

### 2.2 Built-In `perf` Skill (`id = "perf"`, `config_group = "perf"`)

- **Embedded body**: `src/cowboy_skills_catalog/perf/SKILL.md` (concise, `< 6 KiB` raw Markdown so encoded JSON response stays well under `14_336` bytes).
- **Typed configuration (`PerfSkillConfig`)** in `components/store/src/store/preferences/skills.rs`:
  ```rust
  #[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
  #[serde(deny_unknown_fields)]
  pub struct PerfSkillConfig {
      #[serde(default = "default_perf_window")]
      pub default_window: String, // "1h" | "24h" | "7d" | "30d" (default "24h")
      #[serde(default = "default_perf_surface")]
      pub default_surface: String, // "all" | "desktop" | "mobile" (default "all")
      #[serde(default = "default_true")]
      pub include_lab_checks: bool, // default true
  }
  ```
  - Wired into `SkillsPreferences` (`pub perf: Option<PerfSkillConfig>`), `defaults()`, `choices()`, `decode()`, `migrated()`, `config()`, `config_view()`, `persisted_values()`, `valid_patch()`, and `components/server-runtime/src/server/cowboy_skills.rs` (`directory()`).
  - Existing persisted `skills` preference envelopes that only contain `review` and/or `delegation` continue to decode cleanly (`perf: None` -> defaults applied).
- **`/matrix:perf` workflow encoded in `SKILL.md`**:
  1. Load live config from `matrix.skills.load("perf")` (never guess defaults; user prompt always overrides config).
  2. Read live Clio-native signals via Matrix MCP:
     - `matrix.control.read("diagnostics.observability_overview", { window })`
     - `matrix.control.read("diagnostics.ui_anomalies", { window, domain?, code?, trace_id?, limit })`
     - `matrix.control.read("diagnostics.incidents", {})` and `diagnostics.logs` when correlating backend/runtime faults.
  3. Evaluate against `docs/frontend-performance-budgets.md`:
     - Respect statistical validity rules: require `samples >= 20` and `delivery_ratio >= 0.80` before treating a RUM p95 bucket as authoritative; explicitly distinguish `insufficient_samples`, `incomplete_coverage`, `truncated`, `warn`, and `breach`.
  4. Reproduce in an isolated worktree (`just desktop-perf-profile` after verifying `/proc/loadavg` noise thresholds, or targeted unit/browser test).
  5. Implement root-cause fix + add a permanent `ci-count` regression lock (`PERF-CI-*`).
  6. Verify with `nix develop -c env RUST_TEST_THREADS=4 just check-compact` (plus targeted before/after measurement), merge, and deploy.

---

## 3. Track B — 100% Clio-Native Observability Backend & Matrix MCP

### 3.1 Closing the Last Victoria Gap: Local Clio Main-Thread Stall Histogram

- **New local-only OTLP instrument** in `src/otlp.rs` & `src/otlp/controller/frontend_performance.rs`:
  - Name: `cowboy.client.performance.main_thread_stall.duration` (unit `"s"`, explicit bounds `frontend_performance::BOUNDS`).
  - Allowed milestones: `["boot", "active"]` (plus `"coverage"` when `point.count == 0`, matching all other frontend-performance instruments).
  - Reuses `frontend_performance::sanitize()` identically (closed `platform`, `surface`, `engine` ∈ `["blink", "webkit", "gecko", "other"]`, `build`, monotonic delivery counters, hashed `page` for deduplication only).
  - Routed automatically through `Request::local_only() == Ok(true)` into `/var/lib/matrix/frontend-performance` (`SqliteStore`, 30d / 16 MiB dual-cap auto-rotation) — never exported to VictoriaMetrics.
- **Scope expansion (`telemetry.frontend_performance_scope`)**:
  - Update `src/config/schema.rs` allowed values for `telemetry.frontend_performance_scope` from `["off", "desktop-blink"]` to `["off", "desktop-blink", "all"]`.
  - Add `frontend_performance_scope_mode(&state.service_config)`:
    - `"off"` → refuse pilot ingestion (`403`, unchanged)
    - `"desktop-blink"` → enforce `allows_desktop_blink` (unchanged)
    - `"all"` → admit any valid closed `(platform, surface, engine)` point sanitized by `frontend_performance::sanitize`
  - Expose `"frontend_performance_scope"` (`"off" | "desktop-blink" | "all"`) and `"frontend_performance_capabilities": ["main_thread_stall_v1"]` in `/api/auth/status` (`components/server-auth/src/server/product_auth_api/login.rs`) so Web clients gate `main_thread_stall` emission on Controller support (strict Controller-before-Web skew safety per `docs/frontend-performance-budgets.md` §5.1).
  - Legacy `cowboy.client.long_tasks` / `cowboy.client.long_task.duration` remain admitted by `src/otlp.rs` for backwards compatibility with older cached Web bundles during rollout.

### 3.2 Shared Bounded Read & Aggregation Engine (`src/observability_overview.rs`)

Add a single Rust module shared by HTTP handlers and MCP `agent_api/control.rs` so GUI and `/matrix:perf` always read the **exact same data and budget verdicts**:

#### A. Store Access & Health Handles
- Pass read-only clone of `Option<crate::logs::SqliteStore>` (the `frontend-performance` store already opened in `components/server/src/server.rs`) and `ui_logs_dir: Option<PathBuf>` (exposed from `UiLogWriter`) + `logs_dir: PathBuf` into `AppState`.
- Expose `UiLogWriter::dir(&self) -> Option<&Path>` and `UiLogWriter::policy(&self) -> &UiLogPolicy` plus `UiLogHealth::maintenance_runs()` / `maintenance_failures()`.

#### B. Bounded Frontend Performance Aggregation (`frontend-performance` `SqliteStore`)
- Reads records in `[now_ms - window_ms, now_ms]` from `SqliteStore` using `SqliteStore::query` with:
  - Hard SQLite progress deadline `<= 2.0s`
  - Hard page/record scan cap (`<= 64` pages × `128` rows = `8,192` histogram records per read); if hit, marks `performance.truncated = true` and appends `"scan_cap_reached"` to `performance.issues`.
- Implements exact Rust parity with `tools/frontend-performance-report.ts` and `tools/frontend-performance-delivery.ts`:
  - Tracks per-population `(platform, surface, engine, build)` delivery coverage (`begun`, `ended`, `dropped_active`, `dropped_buffer`, `sequence` gap detection, deduplication by `(page_hash, sequence)` — **never outputs `page` hashes or owner hashes in any response**).
  - Aggregates histogram bucket counts strictly by closed group key `(operation, milestone, surface, engine, source)`.
  - Computes exact histogram bucket upper-bound quantiles `p50_upper_ms`, `p95_upper_ms`, `p99_upper_ms`, `sample_count`, `delivery_ratio`.
  - Computes compact time-bucketed trend points (`<= 24` buckets across the window: e.g. 5-min buckets for `1h`, hourly for `24h`, daily for `7d`/`30d`) with `(bucket_start_ms, sample_count, p95_upper_ms)` for inline SVG sparklines.
  - Evaluates SLO status directly against `docs/frontend-performance-budgets.md` §3 thresholds:
    - If `truncated` or `coverage_status == "incomplete"` (`delivery_ratio < 0.80`) → `budget_status = "incomplete"` (never green `pass`!).
    - Else if `sample_count < 20` → `budget_status = "insufficient_samples"`.
    - Else compare `p95_upper_ms` against canonical `pass` / `warn` / `breach` thresholds for the `(operation, milestone, surface, source)` tuple (for operations without a hard RUM threshold yet, emit `budget_status = "observed"`).
- **Privacy / Aggregate-Only Invariant**: Response structs contain ONLY closed enum dimensions, bucketed counts/quantiles, and sanitized build tags (`/^cowboy-v[0-9]{1,16}$/` or `"unknown"`). Raw `page` hashes, client IDs, and owner IDs are stripped during aggregation and never serialized.

#### C. Bounded UI Anomalies & Bugs Reader (`src/ui_logs.rs` read module)
- Reads Clio `LogFs` segments in `<data_dir>/ui-logs/` (`active.jsonl` plus rotated `*.jsonl` and `*.jsonl.zst` files, ordered newest-first by filename/mtime, skipping files older than `now_ms - window_ms`).
- **Strict bounds**:
  - Wall-clock deadline: `1.5s`
  - Max decompressed bytes scanned: `32 MiB`
  - Max lines scanned: `50,000`
  - Max returned recent anomaly rows: `limit.clamp(1, 100)` (default `40` in overview, `50` in drill-down)
  - If any cap stops scanning early, sets `truncated: true` and surfaces the exact cap reason (`"time_budget"` | `"byte_budget"` | `"line_budget"`).
- **Principal isolation**:
  - In `product_auth_enabled` mode, computes `expected_owner = owner_short_hash(&principal)` and filters `ui-logs` records strictly to `record.fields.owner_hash == expected_owner` (matching how `UiLogWriter::submit` writes `owner_hash`!).
  - In local single-user mode (`!product_auth_enabled`), includes local records.
- **Anomaly classification**:
  - Selects events where `level ∈ {"warn", "error"}` OR `code` contains `.anomaly.` OR `code ∈ {"transcript.viewport_restore.timeout", "transcript.viewport_restore.offset_fallback", "device_challenge_failed", "websocket_device_proof_failed"}`.
  - Derives closed `domain` from `code` prefix (`transcript`, `richtext`, `draft`, `queue`, `delivery`, `network`, `other`).
  - Produces:
    1. `by_code`: top `<= 32` grouped counts (`code`, `domain`, `level`, `count`, `last_seen_ms`, `surfaces`).
    2. `recent`: bounded sanitized rows (`ts_ms`, `level`, `domain`, `code`, `surface`, `platform`, `build`, `trace_id`, `msg` truncated `<= 160` bytes — never raw prompt/code text).
  - Also merges `store.runtime_incidents(200)` (filtered to window & principal scope where applicable) and `diagnostic_logs` warning/error counts in the window into the overview `bugs_summary`.

#### D. Clio Storage & Runtime Health Summary
- Reports read-only storage & auto-rotation telemetry for all local Clio/SQLite stores:
  - `frontend_performance`: `available`, `bytes_used`, `max_bytes`, `retain_seconds`, `segment_count`, `expired_records`, `capacity_evicted_segments`, `accepted`, `refused`, `errors`.
  - `ui_logs`: `available`, `bytes_used`, `max_bytes`, `retain_seconds`, `segment_count`, `accepted_events`, `dropped_batches`, `write_failures`, `maintenance_runs`, `maintenance_failures`.
  - `controller_logs`: `available`, `bytes_used`, `max_bytes`, `retain_seconds`, `segment_count`, `capacity_evicted_segments`.
  - `database`: `db_bytes`, `events_rows`, `sessions_live`, `sessions_deleted`, `daemon_rss_bytes`, `cgroup_memory_bytes`.
  - `pilot`: `enabled`, `scope` (`"off" | "desktop-blink" | "all"`).

#### E. Single-Flight 10-Second Cache & Concurrency Protection
- `ObservabilityOverviewCache` stored on `AppState`:
  - Keyed by `(principal_scope_hash, window_key)` (bounded LRU max 16 entries, TTL `10s`).
  - Uses per-key in-flight coalescing (`tokio::sync::watch` or `Arc<tokio::sync::Mutex<...>>` + `spawn_blocking` for SQLite/zstd disk I/O so Tokio async worker threads are NEVER blocked!).
  - Supports `?refresh=1` only as a rate-limited cache bypass (at most once per `3s` per key) so clicking Refresh in the GUI feels responsive while preventing I/O storms.
  - Cancelled/errored reads are never cached.

### 3.3 Exact HTTP & Matrix MCP Surface + Coverage Registration

| HTTP Route (`components/server-runtime/src/server/observability_api.rs`) | Matrix MCP Operation (`components/server-runtime/src/agent_api/control.rs`) | Query / Arguments | Read-Only |
|---|---|---|---|
| `GET /api/observability/overview` | `diagnostics.observability_overview` | `{ window?: "1h" \| "24h" \| "7d" \| "30d", surface?: "all" \| "desktop" \| "mobile", engine?: "all" \| "blink" \| "webkit" \| "gecko" \| "other", refresh?: boolean }` | Yes |
| `GET /api/observability/ui-anomalies` | `diagnostics.ui_anomalies` | `{ window?: "1h" \| "24h" \| "7d", domain?: string, code?: string, trace_id?: string, level?: "warn" \| "error", limit?: number }` | Yes |

- Both HTTP routes return `Cache-Control: no-store`.
- Both routes and MCP operations MUST be registered in `contracts/agent-api-coverage.json` (`product_api_and_commands_must_be_covered_or_have_an_owned_exception` gate) and documented in `matrix_read({ help: "diagnostics" })` / control help strings.
- MCP responses respect `<= 16 KiB` inline budget: `diagnostics.observability_overview` caps `recent_anomalies` to `<= 15` items and `slos` to active closed groups (`<= 48` rows); `diagnostics.ui_anomalies` defaults `limit` to `30` (clamped `1..=100`).

---

## 4. Track C — Unified Strictly Read-Only Observability, Performance & Bugs GUI

### 4.1 Design Principles & Non-Mutation Contract
- **Strictly read-only**: Zero config forms, zero toggles, zero reset/clear/recovery buttons, zero POST/PUT/PATCH/DELETE calls from `web/src/observability/`.
- **AI Handoff (Clipboard Only)**: Each breaching/warn SLO row and each anomaly/incident row includes a lightweight **"Copy `/matrix:perf`"** button that copies a structured, self-contained diagnostic prompt to the clipboard, e.g.:
  ```text
  /matrix:perf Investigate session.switch (milestone=end, surface=desktop, engine=blink, window=24h): p95_upper=300ms (budget <=200ms), samples=42, coverage=97%. Start with diagnostics.observability_overview and diagnostics.ui_anomalies.
  ```
  or for an anomaly:
  ```text
  /matrix:perf Investigate UI anomaly transcript.viewport_restore.timeout (domain=transcript, surface=desktop, build=cowboy-v..., trace_id=s:sess-...). Start with diagnostics.ui_anomalies({ trace_id: "s:sess-..." }).
  ```
- **Zero-overhead when closed**: No background polling; fetches `GET /api/observability/overview` only when the user opens Observability & Performance (and refetches on explicit Refresh or window/filter change).
- **Zero new dependencies**: Built strictly with existing `web/src/ui/primitives` (`Text`, `Action`, `Notice`, `Stack`, `StatusGlyph`, `useUiTokens`), `UI_RADIUS`/`UI_TYPE`/`UI_WEIGHT`, and lightweight inline SVG sparklines (`role="img"` with accessible `aria-label`, honoring `prefers-reduced-motion`).

### 4.2 Unified 4-Tab Information Architecture (`web/src/observability/`)

Create `web/src/observability/`:
- `observabilityApi.ts` — typed client & response parser for `/api/observability/overview` and `/api/observability/ui-anomalies`, plus prompt builder `buildPerfHandoffPrompt()`.
- `ObservabilityDashboard.tsx` — unified responsive shell (`compact?: boolean` for Mobile, desktop-dense layout for Desktop) with header bar (window selector `1h` / `24h` / `7d` / `30d`, explicit Refresh button, `truncated` / `cached_at` indicator) and 4 read-only sub-views:
  1. **Performance (`PerformanceSloPanel.tsx`)**:
     - Summary KPI strip (Active Pilot Scope pill, Passing SLOs, Warn/Breach count, Main-Thread Stall p95).
     - Filter pills: Surface (`All`, `Desktop`, `Mobile`), Engine (`All`, `Blink`, `WebKit`, `Gecko`).
     - SLO table: Operation / Milestone, Surface & Engine, Samples, Delivery Coverage %, p50 / p95 / p99 upper bounds, Budget target, Status badge (`Pass` / `Warn` / `Breach` / `Incomplete` / `Insufficient` / `Observed`), inline SVG trend sparkline, **"Copy `/matrix:perf`"** action.
     - Explicit banner when `truncated === true` or `pilot.enabled === false` (never renders misleading green status!).
  2. **Bugs & Anomalies (`BugsAnomaliesPanel.tsx`)**:
     - Grouped anomaly summary chips by code/domain (`viewport_restore`, `scroll`, `delivery`, `richtext`, `draft`, `queue`, `network`, `runtime_incident`).
     - Domain & severity filter controls (client-side + server drill-down via `/api/observability/ui-anomalies`).
     - Bounded recent anomaly feed (`<= 40` rows) showing timestamp, severity pill, code, surface/build, trace ID badge, redacted summary, and **"Copy `/matrix:perf`"** action.
     - Runtime incidents list (from `overview.incidents` / `/api/observability/incidents`) integrated in the same feed with clear source badge (`ui-log` vs `incident`).
  3. **Diagnostic Logs (`UsageLogs`)**:
     - Embeds existing read-only `UsageLogs` component (keeps all existing filter, detail expansion, and copy capabilities intact).
  4. **Storage & Health (`ClioStorageHealthPanel.tsx`)**:
     - Read-only Clio capacity meters (`CapacityMeter` / `MetricFacts`) for `frontend-performance` (16 MiB cap, 30d), `ui-logs` (64 MiB zstd cap, 14d), `controller-logs`, `matrix.sqlite3` DB + daemon RSS/cgroup memory, and Client IDB/localStorage (`ClientStorageInfoSection`).
     - Read-only Pilot & Telemetry status card showing active scope, accepted/dropped/evicted counters, and a clear note: *"Observability settings and remediation are managed by AI via `/matrix:perf` and Matrix CLI/MCP."*

### 4.3 Navigation Integration (Desktop & Mobile)

- **Desktop Cockpit v4 Settings (`web/src/desktop/controlCenterTabs.ts`, `DesktopSettingsCenter.tsx`, `OperationalSections.tsx`, `UsageQuotasSection.tsx`, `settingsSearch.ts`)**:
  - Add dedicated top-level section **"Observability & Performance"** in `SETTINGS_V4_SECTIONS` (between `"Usage & Quotas"` and `"Account, Security & Diagnostics"`).
  - Route legacy `ControlCenterTab` `"logs"` straight to `"Observability & Performance"` (opening the Logs sub-view by default when entered via `"logs"`, and Performance sub-view by default otherwise).
  - Keep `UsageQuotasSection` focused on accounts, quota meters, and credits (remove duplicate inline `UsageLogs` card from Usage & Quotas so Logs lives in one canonical place).
  - Keep `AccountDiagnostics` (`Section8Account`, `Experiments`, `SessionMaintenancePanel`, `TelemetryBindingPanel`, `CodeBuffer*`) intact so existing operator recovery & telemetry binding unit/browser tests remain 100% green while everyday observability/metrics/logs/perf/bugs live cleanly in the unified read-only **"Observability & Performance"** section!
- **Mobile Settings (`web/src/settings/MobileSettingsRoutesView.tsx`, `DesktopSettingsPrimitives.tsx`, `MobileSettingsNavigation.tsx`)**:
  - Add `"observability"` route (`title="Observability & Performance"`, `description="Clio performance SLOs, UI anomalies, logs, and storage"`) rendering `<ObservabilityDashboard compact />`.
  - Keep existing `"logs"` route ID valid (rendering `<ObservabilityDashboard compact initialTab="logs" />`) so deep links and existing mobile navigation tests remain backwards-compatible.
- **Client Main-Thread Stall Emission (`web/src/observability.ts`, `web/src/mainThreadStalls.ts`, `web/src/services/performanceMonitor.ts`, `web/src/auth/authTypes.ts`)**:
  - Update `authTypes.ts` and `frontendPerformancePolicy.ts` to recognize `frontend_performance_scope: "off" | "desktop-blink" | "all"` and `frontend_performance_capabilities?: string[]`.
  - When Controller advertises `"main_thread_stall_v1"` AND pilot policy allows the current surface/engine, record `longtask` / fallback stall durations into `PerformanceMonitor` as `main_thread_stall` with milestone `"boot"` (first 10s after navigation start) or `"active"` (thereafter), reusing the existing zero-overhead buffered OTLP histogram pipeline (`cowboy.client.performance.main_thread_stall.duration`).

---

## 5. Track D — Phase 2 Automated Performance Gates (`docs/frontend-performance-budgets.md`)

1. **500-Session Perf Fixture (`web/src/desktopPerfBrowserFixture.tsx`)**:
   - Preserve `?sessions=250` as default so existing A/B comparisons remain apples-to-apples; support `?sessions=500` (and `?transcriptRows=200`) for budget verification.
   - Add deterministic fixture hooks for 4 new scenarios: `sidebar-nav` (30 rapid `j`/`k` keystrokes), `sidebar-menu` (open/close context menus across 10 rows), `sidebar-drag` (pointer move across 15 rows in reorder mode), and `restore-deadlock` (unreachable oldest-edge anchor restore verifying bounded `<= 1,500ms` mask dismissal).
2. **Two-Pass Noise-Aware Lab Harness (`tools/desktop-perf-profile.ts`)**:
   - **Pass 1 (unprofiled)**: runs all 10 scenarios (`switch-warm`, `switch-network`, `stream`, `scroll`, `scroll-follow`, `new-from`, `sidebar-nav`, `sidebar-menu`, `sidebar-drag`, `restore-deadlock`) with V8 CPU profiler OFF — authoritative source for budget verdicts.
   - **Pass 2 (CPU profiled, optional `--profile`)**: collects V8 hotspots for attribution without contaminating Pass 1 timings.
   - **Host-noise gate**: reads `/proc/loadavg` and `/proc/pressure/cpu` before and after Pass 1; if `loadavg1m > 0.75 * os.cpus().length` or CPU PSI `some avg10 > 5.0`, emits `verdict: "invalid"` with `noise_reason` instead of a bogus pass/fail.
   - Emits `cowboy.desktop-perf-budget/v1` JSON receipt (`schema`, `verdict`, `host_noise`, `sessions`, `scenarios[]` with `p50_ms`, `p95_ms`, `max_long_task_ms`, `budget_ms`, `status`).
3. **Static AST Ratchet (`tools/check-perf-antipatterns.ts` + `web/perf-waivers.json`)**:
   - Uses the repository's existing TypeScript Compiler API (`typescript` already installed in `web/node_modules`) — zero new dependencies!
   - **`PERF-ST-01`**: Flags DOM layout-forcing property/method reads (`getBoundingClientRect`, `getClientRects`, `offsetTop`, `offsetHeight`, `offsetWidth`, `scrollHeight`, `scrollWidth`, `clientHeight`, `clientWidth`, `getComputedStyle`) inside `.sort(...)` or `.toSorted(...)` callbacks in `web/src/**` (excluding `*.test.ts*` and explicit waivers).
   - **`PERF-ST-02`**: Tracks `height`/`max-height` CSS transitions and MUI `<Collapse>` usages in `web/src/**` against a non-increasing baseline in `web/perf-waivers.json` (any new unwaived occurrence fails CI; removing occurrences requires ratcheting the baseline down or passes with a note).
   - **`web/perf-waivers.json`**: Schema-validated list of grandfathered/justified waivers (`id`, `rule`, `file`, `reason`, `expires_on`).
4. **Contract-ID Regression Audit (`web/src/frontendPerformanceContracts.test.ts`)**:
   - **`PERF-ST-03`**: Parses all `PERF-CI-*` IDs declared in `docs/frontend-performance-budgets.md` and verifies each ID appears in at least one active `*.test.ts*` file under `web/src/`, preventing silent deletion of `ci-count` regression locks.
5. **`justfile` Integration**:
   - Add `perf-antipattern-check` recipe (`bun tools/check-perf-antipatterns.ts`) and wire it into `just structure-check` / `just check-compact`.

---

## 6. Execution Plan & Orthogonal Delegation Waves

All tasks are designed with **strictly disjoint file ownership** so Wave 1 runs in parallel via `sessions.delegate` (`codex/sol-6-2-medium`, or `sol-6-2-max` for Track B's Rust+OTLP+SQLite+zstd backend) with zero merge conflicts.

### Wave 1 (3 Parallel Sol Executors — Base = Latest `origin/main`)

| Task | Executor Preset | Owned Paths (Strict) | Key Verification |
|---|---|---|---|
| **W1-A: `/matrix:*` Prefix & `/matrix:perf` Skill** | `codex/sol-6-2-medium` | `src/cowboy_skills_catalog.rs`, `src/cowboy_skills_catalog/perf/SKILL.md`, `components/store/src/store/preferences/skills.rs`, `components/server-runtime/src/server/cowboy_skills.rs`, `web/src/integration/cowboySkillExpansion.ts`, `web/src/integration/CowboyIntegrationSettings.tsx`, `web/src/composer/slashCommandIntent.ts`, and their direct unit tests | `cargo test` for skills/preferences/mcp + `just typecheck` + `just test-web` (skills + slashCommandIntent tests) |
| **W1-B: Clio-Native Observability Backend & MCP** | `codex/sol-6-2-max` | `src/otlp.rs`, `src/otlp/controller/frontend_performance.rs`, `src/config/schema.rs`, `src/ui_logs.rs`, `src/observability.rs`, `src/observability_overview.rs` (new), `components/server/src/server.rs`, `components/server-runtime/src/server/observability_api.rs`, `components/server-runtime/src/server/routes.rs`, `components/server-runtime/src/agent_api/control.rs`, `components/server-auth/src/server/product_auth_api/login.rs`, `contracts/agent-api-coverage.json` | `cargo test` for otlp/ui_logs/observability_overview/agent_api_coverage + `just check-compact` |
| **W1-D: Phase 2 Perf Gates & 500-Session Harness** | `codex/sol-6-2-medium` | `web/src/desktopPerfBrowserFixture.tsx`, `tools/desktop-perf-profile.ts`, `tools/check-perf-antipatterns.ts` (new), `web/perf-waivers.json` (new), `web/src/frontendPerformanceContracts.test.ts` (new), `justfile` | `bun tools/check-perf-antipatterns.ts`, `just typecheck`, `just structure-check`, `just test-web`, live `desktop-perf-profile` run verifying `cowboy.desktop-perf-budget/v1` receipt |

**Wave 1 Integration Gate**:
- Cherry-pick/merge W1-A, W1-B, W1-D sequentially into integration worktree on top of fresh `origin/main`.
- Run full `nix develop -c env RUST_TEST_THREADS=4 just check-compact` (must exit 0).

### Wave 2 (1 Sol Executor — Base = Integrated Wave 1 Commit)

| Task | Executor Preset | Owned Paths (Strict) | Key Verification |
|---|---|---|---|
| **W2-C: Unified Read-Only Observability GUI & Client Stall Emission** | `codex/sol-6-2-max` | `web/src/observability/**` (new), `web/src/auth/authTypes.ts`, `web/src/frontendPerformancePolicy.ts`, `web/src/observability.ts`, `web/src/mainThreadStalls.ts`, `web/src/services/performanceMonitor.ts`, `web/src/desktop/controlCenterTabs.ts`, `web/src/settings/v4/DesktopSettingsCenter.tsx`, `web/src/settings/v4/OperationalSections.tsx`, `web/src/settings/v4/UsageQuotasSection.tsx`, `web/src/settings/v4/settingsSearch.ts`, `web/src/settings/MobileSettingsRoutesView.tsx`, `web/src/settings/DesktopSettingsPrimitives.tsx`, `web/src/MobileSettingsNavigation.tsx`, plus unit & browser conformance tests | `just typecheck`, `just structure-check`, `(cd web && bun run lint)`, `just test-web`, `just build-web`, live Chromium verification in both Light & Dark themes (Desktop + Mobile viewports) confirming zero console errors, zero mutation buttons, working SLO/Anomalies/Logs/Storage tabs, and working `/matrix:perf` clipboard handoff |

---

## 7. Rollout & Verification Sequence (Controller-Before-Web)

Because W1-B adds new Controller HTTP routes, MCP operations, `main_thread_stall` OTLP admission, and `frontend_performance_scope: "all"`, deployment MUST follow strict **Controller-first** ordering:

1. Final integration on fresh `origin/main`, run full `nix develop -c env RUST_TEST_THREADS=4 just check-compact` (exit 0) + `just build-web`, and push `origin/main`.
2. Verify zero active delegated sessions or managed reviews before restarting Controller.
3. Build `nix build .#cowboy-controller-release`, run `cowboy serve --check-startup-admission` against live `/var/lib/matrix/matrix.sqlite3` and rollback target.
4. Activate `cowboy-controller-release`; wait for `matrix.service` `active/running`, `http://127.0.0.1:3333/healthz == ok`, receipt `outcome == succeeded`, and smoke-check:
   - `GET /api/observability/overview?window=24h` (authenticated) returns valid Clio-native JSON.
   - `matrix.skills.load("perf")` returns `/matrix:perf` with valid digest and config.
   - `matrix.control.read("diagnostics.observability_overview", { window: "24h" })` returns matching aggregate JSON.
5. Build and activate `cowboy-web-release`; wait for `hawk-matrix-web-activate.service` completion, verify `/var/lib/hawk-component-deployments/cowboy-web/current.json` (`outcome: succeeded`, `published: true`), `/version` hash update, and `/sw.js`.
6. Optionally switch Hawk's live `telemetry.frontend_performance_scope` from `"desktop-blink"` to `"all"` via `configuration.service_set` (live reload, zero restart) so Mobile + WebKit/Gecko telemetry begins flowing immediately into `/var/lib/matrix/frontend-performance`.

---

## 8. Non-Blocking Follow-Up: Fleet-Wide Victoria Retirement

Once Matrix is 100% Clio-native under this plan, Matrix itself has **zero runtime dependency on VictoriaMetrics or VictoriaLogs**. Retiring Hawk's host-level `victoriametrics.service` and `victorialogs.service` for other NixOS daemons (Argus, Stormbird, Vector/journald) is a separate Columbus infrastructure follow-up requiring:
1. Auditing remaining Hawk consumers (`machines/hawk/nixos/` Vector sinks, Prometheus scrape targets, Argus/Stormbird dashboards).
2. Adding lightweight time-bucketed metric rollup (`clio metrics --step`) to Clio CLI if host-level Prometheus scrape dashboards need multi-day step aggregation.
3. Migrating Vector's journald sink to Clio `LogFs` or retaining journald+Clio directly before disabling Victoria units in NixOS.
