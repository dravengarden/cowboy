# Matrix `/matrix:upgrade` Meta Skill, Legacy Upgrade Skill Retirement, and Read-Only Upgrades & Rollouts GUI

- **Status**: Draft (Revision 1 — ready for Opus Max design review)
- **Scope**: Matrix (`cowboy`) Controller, Store (read-only queries), MCP Skills catalog, repository `docs/upgrades/` & `tools/upgrades/` migration, retirement of `.agents/skills/release-cowboy-plugin/`, and Web Desktop + Mobile UI (`Settings v4` + Mobile Settings)
- **Depends on**: [`docs/design/cowboy-mcp-skills.md`](cowboy-mcp-skills.md), [`docs/design/matrix-observability-perf-and-bugs-plan.md`](matrix-observability-perf-and-bugs-plan.md), [`docs/design-system-spec.md`](../design-system-spec.md), [`docs/architecture/12-rolling-updates.md`](../architecture/12-rolling-updates.md), [`docs/agent-driven-plugin-release.md`](../agent-driven-plugin-release.md)
- **Non-goals**:
  - Unattended release adoption Layers 2–3 (`docs/unattended-release-adoption.md` — declarative host policy engine / `Actor::Policy` / `Actor::Deployer` persisted journal changes and 168-check reader-floor re-acceptance).
  - External "Matrix upstream distribution" release checking (Matrix is built and deployed from our own source repository; upstream checks remain on-demand per Agent Provider CLI/adapter).
  - Deleting backend HTTP or MCP upgrade/install/uninstall/reconcile endpoints (AI and `cowboy operator` continue to own and execute all mutations through those audited boundaries).
  - Pillar 3 (`/matrix:evals`).

---

## 1. Forensic Analysis of Past Upgrade Skills & Optimal Skills Authoring Strategy

Before designing `/matrix:upgrade`, we audited `.agents/skills/release-cowboy-plugin/` (~115 KiB across 9 files), historical rollout records in `docs/releases/`, and recent Matrix upgrade sessions.

### 1.1 Why the Previous Repo Skill (`.agents/skills/release-cowboy-plugin/`) Degraded

1. **Monolithic prose bloat**: `SKILL.md` grew to **53 KiB (815 lines)** plus **38 KiB of `references/`** (`agent-upgrades.md` 16 KiB, `claude-remote-upgrades.md` 18 KiB, `remote-checks.md` 4.2 KiB) and **23 KiB of `scripts/`**. Every historical conformance gate (174-check install journal, 84-check machine install attempts, 45-check connected conformance, 4 telemetry reader matrices, Zed buffer gates, workspace extensions) was appended inline as narrative prose.
2. **Hard incompatibility with Matrix MCP Skills budget**: `src/cowboy_skills_catalog.rs` enforces `MAX_LOAD_BYTES = 14_336` bytes for the complete JSON-encoded `matrix.skills.load(id)` response (existing built-in skills are `3.0–3.9 KiB` raw Markdown).
3. **Incomplete coverage despite its size**: It covered Plugins only, omitting Web-only deploys, Controller rollouts, Machine host-only / deletion-writer-host / OVH host-only releases, `cowboy-workers` pin advancement, and trailing session provider reloads — even though real rollouts (e.g. `docs/releases/main-rollout-3-189-0-2026-12-05.md`) orchestrate all of these in strict dependency order.
4. **Stale artifacts & tooling coupling**: It retained retired references (e.g. `examples/telemetry/victoria`, retired OVH account sandbox) and placed executable TypeScript scripts inside `.agents/skills/release-cowboy-plugin/scripts/`, forcing `justfile` and `tsconfig.tools.json` to depend on a skill directory.
5. **No live fleet truth in one call**: Every upgrade session had to fan out across `machines.list`, `plugins.catalog`, `machines.maintenance`, and per-machine `plugins.installations` / `machines.health` / `plugins.operations` to diagnose drift or blockers.

### 1.2 The 7 Real Upgrade Scenarios (Fine-Grained + Full-Fleet)

Every past upgrade task maps cleanly to one (or a composition) of 7 scenarios:

| # | Scenario | Granularity | Primary Mechanism |
|---|---|---|---|
| **S1** | **Fleet Audit & Drift Triage** | Read-only (all or 1 machine/plugin) | Single MCP read `diagnostics.upgrade_overview` |
| **S2** | **Plugin Convergence / Single Install / Receipt Reconcile** | 1 plugin on 1 machine, or full-fleet canary | `cowboy operator converge` (dry-run → `--apply`) / `install` / `reconcile`, or MCP `plugins.install` |
| **S3** | **Trailing Session Provider Reload** | 1 session or all trailing sessions | `sessions.reload_plan` + `sessions.reload` or `cowboy operator` `when_idle` / dormant re-pin |
| **S4** | **Agent Provider Upstream Upgrade & Publication** | 1 provider (`claude-code`, `codex`, `antigravity`, `grok`, DeepSeek) or all providers | `tools/upgrades/audit-dependencies.ts`, `tools/third-party.ts`, collector probes, `model-intel` telemetry/cache audit, `just plugin-*` publish + `provider-release-coverage` |
| **S5** | **Matrix Core Rollout** | Web-only, Controller-only, or Controller + Web | Narrowest Nix release (`.#cowboy-web-release`, `.#cowboy-controller-release`), Controller-before-Web, `/healthz` 60s gate |
| **S6** | **Machine Host & Worker Pin Maintenance** | 1 Machine host-only / writer-host / OVH, or `cowboy-workers` pin bump | `.#cowboy-machine-host-release`, `.#cowboy-machine-writer-host-release`, `tools/ovh-machine-host-release.sh`, or `.#cowboy-machine-release` + `/api/machines/{id}/deployment-health` |
| **S7** | **Full-Stack Release & Rollout** | End-to-end `main` rollout across all layers | Strict sequence: `S4` (Plugins + `provider-release-coverage`) → `S5` (Controller → Web) → `S2` (Canary Plugin Convergence) → `S6` (Machine Host / Worker Pin) → `S3` (Session Reloads) |

### 1.3 Optimal Skills Authoring Strategy (3-Tier Progressive Disclosure)

To replace the 115 KiB legacy skill with `/matrix:upgrade` while preserving **100% of safety gates**:

1. **Tier 1 — Built-in MCP Meta Skill (`src/cowboy_skills_catalog/upgrade/SKILL.md`, target `<= 5.0 KiB` raw, `< 10 KiB` encoded `skills.load`)**:
   - **Control plane & non-negotiable invariants only**:
     1. Observe live state first via `matrix.control.read("diagnostics.upgrade_overview", ...)` — never guess installed versions, SDK eligibility, or freeze state from hostnames or memory.
     2. Classify the request into `S1..S7` (fine-grained single target vs full-fleet/full-stack) and separate authorization boundaries (`Audit` vs `Repo Edit` vs `Catalog Publish` vs `Machine Converge` vs `Host Activation`).
     3. Enforce cross-cutting hard invariants: exact `(plugin_id, version, artifact_digest)`, dry-run before apply, deterministic operation IDs (never retry uncertain/unknown outcomes under a new ID — inspect/reconcile instead), never force-kill `Busy` workers or bypass `OperatorApproval`, publish Plugins + pass `provider-release-coverage` before Controller when component release bumps, Controller before Web, report blocked machines (e.g. `plugin_sdk_unsupported`) honestly without bypassing reader floors, and never claim rollout without measured post-activation receipts.
     4. **Scenario-to-Doc Routing Table**: Direct the agent to read **only** the matching Tier 2 repo document(s) for its classified scenario. A Web-only deploy or Plugin convergence loads ~4.5 KiB instead of 115 KiB.
   - **Zero hardcoded hostnames or frozen versions**: Never embed hostnames (`hawk`, `falcon`, `ovh`, `macbook-air`) or pinned versions (`3.216.0`, `claude-code 3.20.x`) inside the Matrix crate's skill text or built-in config; read live fleet/catalog truth from MCP and repo files.
2. **Tier 2 — Focused Domain Runbooks in `docs/upgrades/` (indexed in `docs/INDEX.md`)**:
   - Extract, deduplicate, and refresh the deep checklists from `.agents/skills/release-cowboy-plugin/` (stripping retired Victoria & OVH-sandbox prose):
     - `docs/upgrades/agent-provider-upgrades.md` — upstream CLI/adapter/gateway audit, `third_party/` delta rebase (`tools/third-party.ts`), offline collector probes (Grok/Codex/agy), telemetry/prompt-cache audit (`models/cache-and-telemetry.json` + `.agents/skills/model-intel/`), Recommended preset updates.
     - `docs/upgrades/plugin-publication.md` — package/runtime/binding build, Ed25519 sign/verify, `provider-release-coverage`, Catalog refresh, reader-floor conformance gates (`catalog-reader-conformance`, `plugin-install-reader-conformance`, `plugin-machine-install-reader-conformance`, `plugin-install-connected-conformance`), workspace-extension & Zed rules.
     - `docs/upgrades/claude-remote-and-remote-checks.md` — Claude Remote compatibility checklist + `tools/remote_impact.py` / `tools/remote_check_map.json` change-based suite selection.
     - `docs/upgrades/core-and-machine-rollouts.md` — Web-only, Controller, Machine host-only / deletion-writer-host / OVH host-only, `cowboy-workers` pin advancement, `/api/machines/{id}/deployment-health` active ACP generation verification, and trailing session reloads.
3. **Tier 3 — Executable Scripts Promoted to `tools/upgrades/`**:
   - Move `audit-dependencies.ts` (+ `_test.ts`) and `converge-machine.ts` (+ `_test.ts`) out of `.agents/skills/release-cowboy-plugin/scripts/` into `tools/upgrades/`.
   - Update `justfile`, `tsconfig.tools.json`, `models/cache-and-telemetry.json`, `tools/remote_check_map.json`, `AGENTS.md`, `docs/agent-driven-plugin-release.md`, `docs/plugin-packages.md`, `docs/requirements.md`, `docs/unattended-release-adoption.md`, and `docs/INDEX.md`.
   - **Delete `.agents/skills/release-cowboy-plugin/` completely** in the same rollout (historical `docs/releases/*` and `docs/history/*` records remain untouched as immutable history).
   - Retain `.agents/skills/model-intel/` intact as a standalone model-scoring/benchmarking toolkit referenced by `docs/upgrades/agent-provider-upgrades.md`.

---

## 2. Track A — `/matrix:upgrade` Built-In MCP Skill & Rollback-Safe Config

### 2.1 Catalog Registration (`src/cowboy_skills_catalog.rs`)

Add the 5th built-in skill to `SKILLS`:

| Field | Value |
|---|---|
| `id` | `"upgrade"` |
| `slash_command()` | `"/matrix:upgrade"` |
| `legacy_slash_commands` | `["/cowboy:upgrade"]` |
| `config_group` | `"upgrade"` |
| `description` | `"Audit, publish, converge, and roll out Matrix plugins, runtimes, and core components."` |
| `skill_md` | `include_str!("cowboy_skills_catalog/upgrade/SKILL.md")` |

- Update `src/cowboy_skills_catalog.rs` test (`SKILLS.len() == 5`), verify `fits_load_budget(&skill.load(i64::MAX, true, &json!(UpgradeSkillConfig::default())))` (`<= 14_336` bytes), and verify `src/agent_mcp/skills/tests.rs`.
- Update `SkillId`, `SkillGroup`, `UpgradeSkillConfig`, and `SKILLS_SDK` in `components/server-runtime/src/agent_api.rs` (`SkillId` adds `"upgrade"`, `SkillGroup` adds `"upgrade"`).
- Composer expansion (`web/src/integration/cowboySkillExpansion.ts`) and slash guard (`web/src/composer/slashCommandIntent.ts`) already consume the live skills directory / known skill IDs; verify `"upgrade"` is recognized for both `/matrix:upgrade` and legacy `/cowboy:upgrade`, and update `web/src/integration/cowboySkills.test.ts` and `web/src/composer/slashCommandIntent.test.ts`.

### 2.2 Zero-Persistence Rollback-Safe `UpgradeSkillConfig`

Following the exact precedent established by `PerfSkillConfig` in `components/store/src/store/preferences/skills.rs`:

```rust
/// Immutable built-in upgrade workflow defaults; never persisted into the
/// `"skills"` preference envelope so rolling back Controller never fails
/// decoding `"skills"`.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct UpgradeSkillConfig {
    pub default_mode: &'static str,           // "dry_run_first"
    pub canary_strategy: &'static str,        // "controller_host_first_then_registry"
    pub preserve_busy_workers: bool,          // true
    pub include_session_drift: bool,          // true
}
```

- **Zero DB persistence**:
  - `SkillsPreferences::decode()` keeps the persisted `"skills"` DB envelope strictly `"review" | "delegation"`.
  - `SkillsPreferences::migrated("upgrade")` returns `Some(true)`.
  - `SkillsPreferences::config("upgrade")` returns `Some(json!(UpgradeSkillConfig::default()))`.
  - `SkillsPreferences::config_view("upgrade")` returns `routing_source: "skills"`, `read_only: true`.
  - `defaults()` includes `"upgrade": UpgradeSkillConfig::default()`.
  - `valid_patch()` continues rejecting `"upgrade"` writes so no client can corrupt `"skills"` and break rollback to an older Controller.
- **Why built-in read-only is safe and sufficient**:
  - Upgrading is inherently version-coupled to the running Controller's exact schema, CLI capabilities, and rolling-update invariants — tracking Matrix versions directly guarantees the workflow defaults can never drift stale relative to the binary.
  - Per-run overrides (single plugin vs all, target machines, explicit canary order, `--apply`, host activation) are specified in the user's prompt (`/matrix:upgrade ...`), which always takes precedence over built-in defaults.
- **UI integration**: `CowboyIntegrationSettings.tsx` displays `upgrade` in `Settings → Agents & Skills` as a read-only built-in skill alongside `perf` (no mutation form).

---

## 3. Track B — Unified Read-Only Upgrade Overview Backend & Matrix MCP

### 3.1 Architecture & Shared Version Semantics (`src/upgrade_overview.rs`)

Add a single bounded Rust read module `src/upgrade_overview.rs` (declared in `src/lib.rs`) used by both HTTP and Matrix MCP, assembling fleet upgrade truth strictly from existing in-memory `AppState` handles and two new read-only Store queries — **zero external network calls, zero schema migrations, zero reader-floor impact**.

1. **Shared version comparison (`compare_versions`)**:
   - Extract `compare_versions(left: &str, right: &str) -> Ordering` from `src/local_operator/converge.rs` into a shared helper (e.g. `src/upgrade_overview/version.rs` or `crate::machine_convergence::compare_versions`) so `diagnostics.upgrade_overview`, the Web GUI, and `cowboy operator converge` compute identical `update_available` vs `ahead_of_catalog` vs `current` verdicts.
2. **Two new read-only Store queries (SQLite + PostgreSQL, zero migration)**:
   - `Store::recent_plugin_install_operations(&self, service: &str, limit: usize) -> Result<Vec<InstallOperation>>` in `components/store/src/store/plugin_installations.rs`:
     ```sql
     SELECT * FROM plugin_install_operations
     WHERE service_id = $1
     ORDER BY updated_at_ms DESC, created_at_ms DESC, operation_id DESC
     LIMIT $2
     ```
     *(If `updated_at_ms` is absent from the schema, verify exact column names during implementation and sort by `created_at_ms DESC, operation_id DESC`; cap `limit` at `<= 50`.)*
   - `Store::recent_plugin_uninstall_operations(&self, service: &str, limit: usize) -> Result<Vec<Operation>>` in `components/store/src/store/plugin_operations.rs`:
     ```sql
     SELECT * FROM plugin_uninstall_operations
     WHERE service_id = $1
     ORDER BY created_at_ms DESC, operation_id DESC
     LIMIT $2
     ```
   - Both reuse existing `Record::decode` and read existing tables only; zero writer or codec changes.
3. **Closed Drift & Status Vocabularies**:
   - **Plugin-on-Machine `drift_status`**:
     `"current" | "update_available" | "missing_desired" | "extra_undesired" | "ahead_of_catalog" | "draining_leases" | "sdk_incompatible" | "no_admission_target" | "no_platform_release" | "installing" | "uninstalling" | "failed" | "incompatible"`
     - Evaluation order (deterministic & fail-closed):
       1. Active non-terminal state (`installing`, `uninstalling`, `failed`, `incompatible`) → reflect exact installation state.
       2. Desired-but-not-installed (`missing_desired`) or installed-but-not-declared on a `managed` Machine (`extra_undesired`).
       3. Compare installed version against Catalog's `latest_ready` for the Machine's `(platform, architecture)`:
          - No ready release for `(platform, architecture)` → `"no_platform_release"`.
          - Installed version `>` catalog latest → `"ahead_of_catalog"`.
          - Installed version `==` catalog latest and digest matches → `"current"`.
          - Update available (version `<` latest OR same version with newer ready digest):
            - If Machine lacks observable installation target (`plugin_contracts` missing or admission disabled) → `"no_admission_target"`.
            - If Machine SDK range does not satisfy release `min_plugin_sdk_version` → `"sdk_incompatible"`.
            - If `active_session_leases > 0` → `"draining_leases"`.
            - Otherwise → `"update_available"`.
   - **Component-on-Machine `upgrade_status`**:
     `"current" | "update_available" | "pending" | "draining" | "retrying" | "verifying" | "blocked" | "frozen" | "failed" | "superseded"`
     - Reuses `ComponentConvergenceState` (`Pending | Draining | Retrying | Verifying | Blocked | Frozen`), `pending_updates`, `ComponentUpdate`, and `superseded_by` cleanly.
     - Legacy superseded provider binaries (`superseded_by.is_some()`) are excluded from default "attention" counts so they never look like stuck upgrades.

### 3.2 Closed Request & Response Contract

- **HTTP Route**: `GET /api/upgrades/overview` (`Cache-Control: no-store`)
- **Auth Policy (`components/server-auth/src/server/http_policy.rs`)**: `RouteAuth::ProductOrAdminOperator` (identical to `/api/observability/overview`, `/api/metrics`, `/api/logs`; Viewer/Member receives `403`, ProductOperator/AdminOperator receives `200`).
- **Matrix MCP Operation**: `diagnostics.upgrade_overview` (read-only) registered in:
  - `components/server-runtime/src/agent_api/control.rs`
  - `components/server-agent-api/src/server/agent_api/control.rs` (+ `control_tests.rs`)
  - `contracts/agent-api-coverage.json`
- **Query Parameters (`input.query`)**:
  ```ts
  type UpgradeOverviewQuery = {
    machine?: string;                // exact machine id filter
    plugin?: string;                 // exact plugin id filter
    status?: "all" | "attention";    // default "all"
    include_operations?: boolean;    // default false for MCP (keeps inline <= 10 KiB); GUI passes true
    operations_limit?: number;       // 1..=50, default 25 when include_operations=true
    refresh?: boolean;               // bypass 5s cache (rate-limited: 1 per 3s)
  };
  ```
- **Response Shape (`UpgradeOverviewResponse`)**:
  - `generated_at_ms: i64`
  - `service`:
    - `component_release: string` (`crate::plugin::active_component_release()`)
    - `controller_version: string` (`env!("CARGO_PKG_VERSION")`)
    - `convergence_freeze: { frozen: boolean, reason?: string, actor?: string, frozen_at_ms?: i64 }`
    - `desired_components_error?: string`
    - `desired_plugins_error?: string`
    - `catalog: { ready_plugins: number, unbound_plugins: number, missing_component_release_coverage: string[] }`
  - `summary`:
    - `machines_total`, `machines_online`, `machines_offline`
    - `plugins_outdated`, `plugins_blocked`, `plugins_draining`
    - `components_attention`, `components_blocked`, `components_draining`
    - `operations_attention` (unresolved / `NeedsAttention` / `Failed` / unknown receipts)
    - `trailing_sessions` (scoped strictly to caller principal!)
  - `machines[]` (sorted deterministically by `local DESC, id ASC`):
    - Identity & connectivity: `id`, `display_name`, `platform`, `architecture`, `local`, `status`, `connected`, `schedulable`, `active_sessions`, `plugin_lifecycle`
    - Host/runtime baseline: `active_acp_generation?: string`, `plugin_sdk?: { min: string, max: string, observable_install_target: boolean }`, `machine_host_version?: string`
    - `components[]`: non-superseded runtime/host/integration components (`kind`, `slot?`, `state`, `upgrade_status`, `version`, `generation`, `rollback_generation?`, `active_leases`, `desired_version?`, `convergence?: { state, attempts, next_attempt_at_ms?, detail? }`, `detail?`)
    - `plugins[]`: installed + desired-missing plugins (`plugin_id`, `plugin_kind`, `installed_version?`, `installed_digest_short?`, `catalog_latest_version?`, `catalog_latest_digest?`, `drift_status`, `active_session_leases`, `rollback_available`, `detail?`)
  - `catalog_plugins[]`:
    - `plugin_id`, `plugin_kind`, `latest_ready_version?`, `latest_ready_digest?`, `release_state`, `min_plugin_sdk?`, `supported_platforms: string[]`, `counts: { current, update_available, blocked, draining, missing_desired }`
  - `trailing_sessions`:
    - **Strict Principal Privacy**:
      - When `product_auth_enabled` is true and caller is `ProductOperator` (non-admin), filter `state.hub.session_list()` strictly to `session.owner_user_id == principal.user_id` — NEVER count or expose another user's session IDs, titles, or counts.
      - Exclude retired/managed child sessions (`state.hub.is_managed_child(&session.id)`).
      - Bounded to `<= 20` items (`{ session_id, title, machine_id, provider, status, current_version, target_version, update_when_idle }`) plus `{ total, busy, idle, omitted }`.
  - `operations[]` (present when `include_operations=true`, else empty + `operations_omitted` count):
    - Merged install + uninstall operations sorted newest-first, capped at `operations_limit` (`<= 50`): `{ operation_id, kind: "install" | "uninstall", machine_id, plugin_id, version?, phase, needs_attention, problem?, actor, created_at_ms }`.
  - `truncated: boolean`, `issues: string[]` (never fail silently; e.g. if store is unavailable or a machine snapshot is stale, report explicitly).
- **Single-Flight Caching (`UpgradeOverviewCache`)**:
  - `5s` TTL, bounded LRU (`<= 16` entries), keyed by `(principal_scope_key, include_operations, operations_limit)` — applies `machine`/`plugin`/`status` filters **after** cache lookup so filter toggles never serve stale mismatched rows.
  - Rate-limits `refresh=true` to at most once per `3s`; errors are never cached.
  - Payload cap: `<= 12 KiB` default MCP response (`include_operations=false`) so agents never hit the `16 KiB` inline MCP limit.

---

## 4. Track C — Unified Strictly Read-Only `Upgrades & Rollouts` GUI & Legacy Button Retirement

### 4.1 Design Principles & Compliance with `docs/design-system-spec.md`

1. **Strictly Read-Only Surface**:
   - Zero install, upgrade, uninstall, reconcile, update-npm, freeze, or config-edit buttons inside `Upgrades & Rollouts`.
   - Zero `POST` / `PUT` / `PATCH` / `DELETE` calls in `web/src/api/upgradesApi.ts`.
   - **AI Clipboard Handoff Only**: Global header action **"Copy `/matrix:upgrade`"** (full-fleet audit/converge prompt) plus per-row contextual **"Copy `/matrix:upgrade`"** button on every outdated, blocked, draining, unknown-operation, or trailing-session row, embedding exact identifiers (`machine`, `plugin`, `component`, `from -> to`, `operation_id`, and the exact `diagnostics.upgrade_overview` / `plugins.machine_receipt` MCP lookup hint).
2. **4-Layer UI Architecture (`tools/check-ui-boundaries.ts`)**:
   - **Layer 0**: `web/src/api/upgradesApi.ts` — pure typed HTTP client for `GET /api/upgrades/overview` (zero React, zero `@mui/*`, zero `store` imports).
   - **Layer 2**: `web/src/upgrades/useUpgradesDashboard.ts` — manages active tab, `machine`/`status` filters, explicit Refresh, `403` operator-only state, clipboard handoff feedback, and current Web client update status (from existing read-only SW update state). Zero background polling when unmounted.
   - **Layer 3**: Pure React views in `web/src/upgrades/` (`UpgradesDashboard.tsx`, `FleetOverviewPanel.tsx`, `PluginsMatrixPanel.tsx`, `RuntimeWorkersPanel.tsx`, `RolloutsTimelinePanel.tsx`, `UpgradesPrimitives.tsx`, `upgradesModel.ts`) — zero `fetch(`, zero direct `api/*` or `store/*` imports.
3. **Visual & Interaction Contracts (`docs/design-system-spec.md`)**:
   - All typography, icons, radii, borders, and tones sourced exclusively from `web/src/ui/tokens/designTokens.ts` (`UI_TYPE`, `UI_ICON`, `UI_RADIUS`, `UI_WEIGHT`, `uiSize`) and `web/src/ui/primitives` (`Surface`, `Stack`, `Text`, `Action`, `Notice`, `StatusGlyph`, `StatusBadge`, `Keycap`, `useUiTokens`).
   - **Color audit = 0 violations**: Strictly semantic CSS theme variables across all Light and Dark themes (including Draven Garden).
   - **Zero single-edge accent stripes**: Use whole-shape semantic tint + `1px solid` hairline border or `StatusGlyph`/`StatusBadge`.
   - **Zero-reflow transient states**: Loading, Refresh, Freeze notice, and copy confirmation (`role="status"`) reserve stable slots with 0px layout shift.
   - **Container-query responsive**: `@container upgrades (min-width: 620px)` adapts dense multi-column Desktop tables into clean stacked Mobile cards (`44px` minimum touch targets, `overflowWrap: "anywhere"`).
   - **Zero `PERF-ST-01` / `PERF-ST-02` violations**: No layout reads in `.sort()`, no CSS `height`/`max-height` transitions or MUI `<Collapse>`.
   - **Keyboard-first**: Visible `Keycap`s on Desktop sub-tabs (`F` Fleet, `P` Plugins, `R` Runtime, `T` Timeline), `data-settings-row` + `data-settings-shortcut` integration with `useSettingsKeys.ts`.

### 4.2 Settings v4 Placement & 10-Section Shortcut Model (Form A)

Add **"Upgrades & Rollouts"** as a top-level section in `SETTINGS_V4_SECTIONS` (`web/src/desktop/controlCenterTabs.ts`), paired directly beside **"Observability & Performance"**:

| # | Section | Keycap | Notes |
|---:|---|:---:|---|
| 1 | Appearance & Reading | `1` | Unchanged |
| 2 | Editor & Keys | `2` | Unchanged |
| 3 | Notifications | `3` | Unchanged |
| 4 | Agents & Skills | `4` | Shows read-only `upgrade` skill alongside `perf` |
| 5 | Providers & Accounts | `5` | Sign-in & account lifecycle only (machine plugin install/upgrade/uninstall buttons retired) |
| 6 | Machines & Placement | `6` | Inventory, projects, placement & machine delete (component reconcile/npm-update buttons retired) |
| 7 | Usage & Quotas | `7` | Unchanged |
| 8 | Observability & Performance | `8` | Unchanged (Pillar 2 read-only dashboard) |
| **9** | **Upgrades & Rollouts** | **`9`** | **NEW (Pillar 1 read-only dashboard)** |
| 10 | Account, Security & Diagnostics | `0` | Shifted from `9` → `0` (`settingsV4SectionForShortcut("0") === 9`) |

- **Why `1–9, 0` works cleanly**:
  - Preserves existing shortcuts `1–8` verbatim (including `8` for Observability & Performance).
  - `"0"` is verified unused in `useSettingsKeys.ts`.
  - Add a shared helper `settingsV4SectionShortcutLabel(index: number): string` returning `"1".."9"` for `0..8` and `"0"` for `9`, and update `settingsV4SectionForShortcut(key)` + `DesktopSettingsCenter.tsx` (`Keycap`, `data-settings-section`, status strip hint `1–0` or `1–9, 0`) + `settingsSearch.ts` + `controlCenterTabs.test.ts`.
- **ControlCenterTab & Mobile Navigation**:
  - Add `"upgrades"` to `CONTROL_CENTER_TABS` (or route cleanly via `settingsV4Section("upgrades", ...)` → `8`) and add `"upgrades"` to `MobileSettingsSection` (`web/src/settings/DesktopSettingsPrimitives.tsx`, `MobileSettingsNavigation.tsx`, `MobileSettingsRoutesView.tsx` rendering `<UpgradesDashboard compact />`).

### 4.3 Information Architecture: 4-Tab Read-Only Surface (`web/src/upgrades/`)

Consistent with `ObservabilityDashboard.tsx` (compact header with title + Freeze/Coverage status notice + Refresh + global **"Copy `/matrix:upgrade`"** button + 4-tab segmented bar):

1. **Fleet (`F` — `FleetOverviewPanel.tsx`)**:
   - **Global Freeze Banner** (when `service.convergence_freeze.frozen === true`): `Notice tone="warning"` displaying reason, actor, and timestamp + `"Copy /matrix:upgrade"` unfreeze/inspect handoff.
   - **4-Card KPI Strip** (2×2 compact, 4×1 at `>= 620px`):
     1. **Service Release**: `v{component_release}` + Catalog coverage status (`All covered` vs `N missing coverage`).
     2. **Fleet Connectivity**: `{online} / {total} online` (shows offline machine IDs if any).
     3. **Actionable Drift**: `{plugins_outdated + components_attention}` outdated/pending (`tone="warning"` if `> 0`, `success` if `0`).
     4. **Blocked / Attention**: `{blocked + unknown_operations}` blocked or uncertain receipts (`tone="error"` if `> 0`) + `{draining}` draining / `{trailing_sessions}` trailing sessions.
   - **Machine Summary Matrix** (one card/row per Machine):
     - Machine name, platform/arch (`linux/x86_64`, `macos/aarch64`), online `StatusGlyph`, `plugin_lifecycle` badge (`Managed` / `Manual`), `active_acp_generation` (truncated mono + full tooltip), SDK floor (`SDK 1.x–1.y`), active sessions count.
     - Compact drift summary pills: `N outdated`, `N draining`, `N blocked`, `N trailing sessions` (or clean `Up to date` badge).
     - Clicking a Machine filters into Plugins / Runtime tab for that Machine; per-machine **"Copy `/matrix:upgrade`"** button copies a targeted prompt for that Machine.

2. **Plugins (`P` — `PluginsMatrixPanel.tsx`)**:
   - **Filter Bar**: Status pills (`Attention only` / `All`), Machine pills (`All` + each Machine).
   - **Plugin × Machine Drift Table**:
     - Grouped by Plugin (sorted attention-first, then ID): Plugin ID + Kind badge (`Agent` / `Extension` / `Code`), Catalog `latest_ready_version` (`release_state` badge + `min_plugin_sdk`).
     - Per-Machine cells/sub-rows showing: Installed version vs Catalog latest, closed `StatusBadge` (`Current`, `Update available`, `Missing`, `Draining (N leases)`, `SDK unsupported`, `No admission target`, `Ahead of catalog`, `Failed`), rollback indicator, and contextual **"Copy `/matrix:upgrade`"** button for any non-current cell.

3. **Runtime & Sessions (`R` — `RuntimeWorkersPanel.tsx`)**:
   - **Machine Runtime Components** (per Machine, excluding superseded legacy binaries):
     - `MachineHost`, `AcpRuntime` (worker generation + rollback generation), `CodeAdapter`, `ZedServer`, `ZedAdapter`, `ManagedNode`.
     - Shows installed version/generation, desired version (if configured), `active_leases`, and exact `ComponentConvergence` status (`Pending`, `Draining`, `Retrying (in N min)`, `Verifying`, `Blocked (N attempts)`, `Frozen`) + failure detail + **"Copy `/matrix:upgrade`"**.
   - **Trailing Sessions Section** (principal-scoped):
     - Lists caller's own sessions whose pinned Provider generation trails their Machine's installed Provider release (showing session title, Machine, Provider, `from -> to`, `Busy`/`Idle`/`Exited`, `when_idle` flag) + **"Copy `/matrix:upgrade`"** to reload/re-pin safely.
   - **Client Web Bundle Status (Read-Only)**:
     - Shows current browser bundle status (`Up to date` vs `Update downloaded — reload pending`) with a note pointing to `Appearance & Reading` for browser reload timing preferences.

4. **Timeline & Receipts (`T` — `RolloutsTimelinePanel.tsx`)**:
   - Bounded newest-first list (`<= 50`) of durable install & uninstall operations across the fleet:
     - Timestamp, Kind (`Install` / `Uninstall`), Machine, Plugin, Target version, Phase `StatusBadge` (`Completed`, `Installing`, `Needs attention`, `Failed`, `Aborted`), Actor (`unix-uid:...` / admin), Operation ID (mono), and failure/fence `problem` detail.
     - Rows with `needs_attention === true` (unknown receipt / active slot fence / failed) surface a prominent **"Copy `/matrix:upgrade`"** button that includes the exact `operation_id` and instructs the agent to inspect `plugins.machine_receipt` / `plugins.recovery_assessment` and reconcile without creating a duplicate ID.

### 4.4 Retiring Legacy GUI Upgrade Mutation Buttons (Clean & Safe)

Because all upgrades are now managed exclusively by AI via `/matrix:upgrade`:

| Surface | Retired (Removed from GUI) | Preserved (Untouched) |
|---|---|---|
| `SettingsMachinesPanel.tsx` + `useSettingsMachinesController.ts` | Component `Reconcile` (`reconcile-one`), `Update npm` (`update-npm`), and `"Roll out this update?"` `ConfirmSheet` | Machine list, presence, projects (`MachineProjects`), read-only version/convergence badges + `"Inspect in Upgrades & Rollouts"` handoff, read-only inventory Refresh button, and Machine Delete (`ConfirmSheet`) |
| `ProviderManagement.tsx` (`scope="machine"` / `MachineProviderManagement`) + `ProviderRowCard` | Machine-card `Install`, `Upgrade`, and `Uninstall` (`ProviderUninstallSheet`) action buttons | **All Service-level Provider Authentication** (`scope="service"`: Sign-in, OAuth, device-code, API keys, named subscription accounts, shared browser, admission, revocation) + read-only display of installed versions on Machine cards with `"Managed via /matrix:upgrade"` note |
| `Section5ProvidersAccounts.tsx` | Replace `"Machine plugin installations"` mutation card copy/actions with concise read-only status + deep-link button to open `Upgrades & Rollouts` | `"Accounts & sign-in"` and read-only `"Provider catalog"` |
| Backend HTTP & MCP APIs | **None removed** | All `/api/machines/*/plugins/*`, `/api/machines/*/components/*`, `cowboy operator`, and MCP `plugins.*` endpoints stay 100% intact for AI & CLI use |

- **Tests updated cleanly**: Update `web/src/appSettings.test.ts` (remove the legacy assertion expecting `updateMachineNpmComponentRaw(` in `MachinesContent`, replace with an assertion enforcing zero upgrade mutation calls in `UpgradesDashboard` and `MachinesContent`), `web/src/appSource.test.ts` (if referencing `ProviderUninstallSheet.tsx`), and `web/src/desktop/controlCenterTabs.test.ts` (10-section `1–9, 0` workbench + `Upgrades & Rollouts`). Dead unused client-only helpers (`ProviderUninstallSheet.tsx`, unused mutation wrappers in `providerManagementActions.ts` / `machineApi.ts`) are pruned cleanly if no other caller remains.

---

## 5. Execution Plan & Strictly Disjoint Delegation Waves

### Wave 1 (2 Parallel Sol Executors — Base = Fresh `origin/main`)

| Task | Executor | Strictly Owned Paths | Verification |
|---|---|---|---|
| **W1-A: `/matrix:upgrade` Meta Skill, `docs/upgrades/`, `tools/upgrades/`, & Legacy Skill Retirement** | `codex/sol-6-2-max` | `src/cowboy_skills_catalog.rs`, `src/cowboy_skills_catalog/upgrade/SKILL.md` (new), `src/agent_mcp/skills/tests.rs`, `components/store/src/store/preferences/skills.rs`, `components/server-runtime/src/server/cowboy_skills.rs`, `components/server-runtime/src/agent_api.rs`, `web/src/integration/cowboySkillExpansion.ts`, `web/src/integration/CowboyIntegrationSettings.tsx`, `web/src/integration/cowboySkills.test.ts`, `web/src/composer/slashCommandIntent.ts`, `web/src/composer/slashCommandIntent.test.ts`, `docs/upgrades/**` (new), `tools/upgrades/**` (moved from `.agents/skills/release-cowboy-plugin/scripts/`), deletion of `.agents/skills/release-cowboy-plugin/**`, reference updates in `justfile`, `tsconfig.tools.json`, `models/cache-and-telemetry.json`, `tools/remote_check_map.json`, `AGENTS.md`, `docs/INDEX.md`, `docs/agent-driven-plugin-release.md`, `docs/plugin-packages.md`, `docs/requirements.md`, `docs/unattended-release-adoption.md` | `cargo test` (skills/preferences/mcp), `bun test ./tools/upgrades/*_test.ts`, `just docs-index-check`, `just typecheck`, `just structure-check`, `just test-web` (skills + slashCommandIntent) |
| **W1-B: Unified Read-Only Upgrade Overview Backend & Matrix MCP** | `codex/sol-6-2-max` | `src/lib.rs`, `src/upgrade_overview.rs` (new), `src/local_operator/converge.rs` (reuse shared `compare_versions`), `components/store/src/store/plugin_installations.rs`, `components/store/src/store/plugin_operations.rs`, `components/server-routes/src/lib.rs`, `components/server-runtime/src/server/state.rs`, `components/server-runtime/src/server/upgrade_api.rs` (new), `components/server/src/server.rs`, `components/server-auth/src/server/http_policy.rs`, `components/server-runtime/src/agent_api/control.rs`, `components/server-agent-api/src/server/agent_api/control.rs`, `components/server-agent-api/src/server/agent_api/control_tests.rs`, `contracts/agent-api-coverage.json` | `cargo test` (upgrade_overview drift matrix, principal privacy, store recent ops on SQLite, http_policy 403/200, agent_api control & coverage), `nix develop -c env RUST_TEST_THREADS=4 just check-compact` |

**Wave 1 Integration Gate**: Merge W1-A + W1-B onto fresh `origin/main` and pass full `nix develop -c env RUST_TEST_THREADS=4 just check-compact` + `just docs-index-check`.

### Wave 2 (1 Sol Executor — Base = Integrated Wave 1 Commit)

| Task | Executor | Strictly Owned Paths | Verification |
|---|---|---|---|
| **W2-C: Read-Only `Upgrades & Rollouts` GUI (Desktop + Mobile) & Legacy Upgrade Button Retirement** | `codex/sol-6-2-max` | `web/src/api/upgradesApi.ts` (new), `web/src/upgrades/**` (new), `web/src/desktop/controlCenterTabs.ts`, `web/src/desktop/controlCenterTabs.test.ts`, `web/src/settings/v4/DesktopSettingsCenter.tsx`, `web/src/settings/v4/OperationalSections.tsx`, `web/src/settings/v4/Section5ProvidersAccounts.tsx`, `web/src/settings/v4/settingsSearch.ts`, `web/src/settings/v4/settingsSearch.test.ts`, `web/src/settings/DesktopSettingsPrimitives.tsx`, `web/src/settings/MobileSettingsRoutesView.tsx`, `web/src/MobileSettingsNavigation.tsx`, `web/src/settings/SettingsMachinesPanel.tsx`, `web/src/settings/useSettingsMachinesController.ts`, `web/src/ProviderManagement.tsx`, `web/src/providerManagement/**` (pruning unused install/uninstall UI), `web/src/api/machineApi.ts`, `web/src/appSettings.test.ts`, `web/src/appSource.test.ts` | `just typecheck`, `just structure-check`, `(cd web && bun run lint)`, `bun tools/check-perf-antipatterns.ts`, `just test-web`, `just build-web`, live Chromium verification in Light & Dark themes (Desktop + Mobile viewports) verifying 0 console errors, 0 color-audit violations, 0 upgrade mutation buttons, `1–9, 0` keyboard navigation, `403` operator-only empty state, and `/matrix:upgrade` clipboard handoff |

---

## 6. Rollout & Verification Sequence (Controller-Before-Web)

1. Build & activate **Controller** (`.#cowboy-controller-release`) first so `GET /api/upgrades/overview`, `diagnostics.upgrade_overview`, and `matrix.skills.load("upgrade")` are live before the SPA calls them.
2. Verify live Controller `/healthz`, `matrix.skills.load("upgrade")` (`<= 14_336` bytes), and `matrix.control.read("diagnostics.upgrade_overview", {})` across all 4 enrolled Machines.
3. Build & activate **Web** (`.#cowboy-web-release` → `/run/cowboy-web`), verify live Desktop (`S` → `9`) and Mobile (`Upgrades & Rollouts`) in Light & Dark themes.
4. Machine-side native `skills/list` discovery picks up `upgrade` automatically on the next scheduled Machine release; Composer expansion and `matrix.skills.load("upgrade")` work immediately on Controller activation.
