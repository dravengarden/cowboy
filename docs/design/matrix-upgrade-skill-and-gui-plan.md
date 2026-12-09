# Matrix `/matrix:upgrade` Meta Skill, Legacy Upgrade Skill Retirement, and Read-Only Upgrades & Rollouts GUI

- **Status**: Revision 3 (Approved — zero `critical`/`high` findings after 2 Opus Max design review rounds: resolved all 13 Round 1 findings `call-0nw3npt4` and all 4 Round 2 polish items + bonus script-root catch `call-1wzek88p`)
- **Scope**: Matrix (`cowboy`) Controller, Store (read-only queries), `local_operator` host CLI/socket (component reconcile/npm-update), MCP Skills catalog, repository `docs/upgrades/` & `tools/upgrades/` migration, retirement of `.agents/skills/release-cowboy-plugin/`, and Web Desktop + Mobile UI (`Settings v4` + Mobile Settings)
- **Depends on**: [`docs/design/cowboy-mcp-skills.md`](cowboy-mcp-skills.md), [`docs/design/matrix-observability-perf-and-bugs-plan.md`](matrix-observability-perf-and-bugs-plan.md), [`docs/design-system-spec.md`](../design-system-spec.md), [`docs/architecture/12-rolling-updates.md`](../architecture/12-rolling-updates.md), [`docs/agent-driven-plugin-release.md`](../agent-driven-plugin-release.md), [`docs/requirements.md`](../requirements.md)
- **Non-goals**:
  - Unattended release adoption Layers 2–3 (`docs/unattended-release-adoption.md` — declarative host policy engine / `Actor::Policy` / `Actor::Deployer` persisted journal changes and 168-check reader-floor re-acceptance).
  - External "Matrix upstream distribution" release checking (Matrix is built and deployed from our own source repository; upstream checks remain on-demand per Agent Provider CLI/adapter).
  - Deleting backend HTTP or MCP upgrade/install/uninstall/reconcile endpoints (AI and `cowboy operator` continue to own and execute all mutations through those audited boundaries).
  - Pillar 3 (`/matrix:evals`).

---

## 0. Review Record (Round 1 → Revision 2, `call-0nw3npt4`, Opus Max)

| # | Severity | Finding summary | Resolution |
|---|---|---|---|
| R1-1 | high | Deleting `.agents/skills/release-cowboy-plugin/` breaks `.agents/skills/model-intel/scripts/periodic-audit.ts` import (`just check` + Hawk `matrix-model-intel-audit.timer`) and leaves stale `model-intel/SKILL.md` references | Added `.agents/skills/model-intel/scripts/periodic-audit.ts` (re-point import to `../../../../tools/upgrades/audit-dependencies.ts`) and `.agents/skills/model-intel/SKILL.md` to W1-A owned paths + `periodic-audit_test.ts` gate; verified Hawk timer `ExecStart` targets `model-intel/scripts/periodic-audit.ts` directly (no NixOS timer edit needed) |
| R1-2 | high | Retiring Machines-panel component `reconcile-one` / `update-npm` buttons strands non-automatic/npm components with no AI or CLI trigger (`exception:host`, no `cowboy operator` subcommand) | Added `POST /v1/machines/{id}/components/reconcile-one` and `POST /v1/machines/{id}/components/update-npm` on the private Unix-socket `local_operator` router + `cowboy operator component reconcile|update-npm` CLI subcommands in **W1-B** before **W2-C** retires the GUI buttons |
| R1-3 | high | `operations[]` exposed `actor` identities (`Actor::Product{user_id}` / `Actor::Admin{account}`), breaking private-evidence boundary enforced by `plugin_history.rs:371-386` | Removed `actor` completely from `operations[]` and GUI; replaced with closed caller-relative `initiator: "self" \| "other_product" \| "admin" \| "host_operator"` + private-evidence test asserting no `"actor"`, user IDs, admin names, or `"unix-uid:"` leak |
| R1-4 | medium | Drift verdicts diverged from `cowboy operator converge` (`same-version/different-digest`, `UnlistedPolicy::Keep`, platform-before-missing ordering) and trailing sessions diverged from Hub `ProviderUpdateOffer` | Extracted pure `compare_versions`, `latest_ready`, and `plan_machine` into shared `src/machine_convergence/plugin_plan.rs` used by both `converge.rs` and `upgrade_overview.rs`; mapped same-version/different-digest to non-actionable `"digest_mismatch"`; read `trailing_sessions` directly from Hub `provider_update_offers` |
| R1-5 | medium | `summary.operations_attention` could miss unresolved operations when `include_operations=false`, used mismatched sort keys, and ignored `plugin_lifecycle_fences` (`NeedsReconcile`) | Always run a dedicated bounded unresolved-operations query (`phase` non-terminal or `NeedsAttention`) across both tables ordered by `updated_at_ms DESC, created_at_ms DESC, operation_id DESC` regardless of `include_operations`; project `requires_reconciliation` from `state.plugin_lifecycle_fences` onto `plugins[]` and `summary.operations_attention` |
| R1-6 | medium | Default MCP payload (`<= 10/12 KiB`) could not fit full 4-machine × 13-plugin matrix + full digests + 20 sessions; truncation order undefined | Single `<= 10 KiB` default MCP budget via compact attention-first projection (`compact=true`, `status="attention"`, 12-char short digests, `catalog_plugins` omitted, `<= 5` trailing session items, `<= 10` unresolved ops); HTTP GUI passes `compact=false&status=all&include_operations=true`; deterministic truncation order + realistic 4×13 fleet size unit test |
| R1-7 | medium | Renumbering Settings v4 omitted `settingsV4Section("account"\|"experiments")` `8 → 9` and hardcoded `section === 8` / `case 8` literals | Specified `account`/`experiments` → `9`, replaced numeric literals in `settingsSearch.ts` and `DesktopSettingsCenter.tsx` with named `SETTINGS_V4_INDEX` derived from `SETTINGS_V4_SECTIONS`, and strengthened `controlCenterTabs.test.ts` + `settingsSearch.test.ts` |
| R1-8 | medium | Strictly owned wave paths missed `server-runtime/src/server/preferences.rs`, `server-runtime/src/server.rs`, `web/src/confirmSheet.test.ts`, and `ObservabilityDashboardBrowserConformance.tsx` | Added all missing files to their exact disjoint waves (W1-A, W1-B, W2-C) |
| R1-9 | medium | Removing Machine-card Plugin buttons outright contradicted CR-4/CR-5 and dropped manual-Machine first-Provider bootstrap path | Retained Provider UI IR lifecycle rendering via existing `blockedCapabilities` (`install_on_machine`, `upgrade_on_machine`, `request_uninstall_plan`) with `"Managed by AI via /matrix:upgrade"` + Copy handoff; amended CR-5 in `docs/requirements.md` (W1-A) and documented the host-CLI/Controller-host bootstrap path for empty manual Machines |
| R1-10 | medium | Legacy `"Preserve the boundary"` (account/credential isolation) and `"Fail closed"` sections lacked explicit mapped destination before deletion | Added complete §1.4 Legacy-to-New Traceability Matrix mapping every section/reference/script; carried `"Preserve the boundary"` and `"Fail closed"` verbatim into `docs/upgrades/plugin-publication.md` and condensed credential invariants into Tier 1 `SKILL.md` |
| R1-11 | low | Tier 1 repo-relative `docs/upgrades/*.md` paths break from non-Matrix worktrees and can skew across Controller releases | Made S1–S3 100% self-contained inside Tier 1 `SKILL.md` (no repo files needed); routed S4–S7 through one stable never-renamed entry doc `docs/upgrades/README.md` (resolved via `harness-cli project path matrix` into a fresh isolated worktree of `origin/main`) + unit test verifying referenced paths exist |
| R1-12 | low | GUI handled only `403`, leaving `404`/`501`/HTML from an older/rolling-back Controller unhandled | Added explicit `"controller_unavailable"` state for `404`/`501`/non-JSON responses in `upgradesApi.ts` + `useUpgradesDashboard.ts` + unit test |
| R1-13 | low | S7 full-stack sequence never re-converged Plugins that were `sdk_incompatible` before S6 Machine host upgrade | Updated S7 sequence to run `S1 + S2` again after `S6` for previously `sdk_incompatible` / `no_admission_target` Machines before `S3` |

### Round 2 → Revision 3 (`call-1wzek88p`, Opus Max — 0 critical / 0 high)

| # | Severity | Finding summary | Resolution |
|---|---|---|---|
| R2-1 | medium | Unresolved-operations SQL used non-existent `'failed'` phase and missed terminal phases (`authentication_pending` / `compensated`) | Switched to per-table predicates derived verbatim from `terminal()`: installs `NOT IN ('completed', 'authentication_pending', 'aborted')`, uninstalls `NOT IN ('completed', 'compensated', 'aborted')` + unit test asserting SQL equals `terminal()`; surface `authentication_pending` as credential-sync status, not reconciliation |
| R2-2 | medium | `SkippedPlugin.reason` free-text matching diverged from real strings and `UnlistedPolicy::Uninstall` (named `Remove` in Rev 2) | Added closed `SkipReason` enum (`Leases { count }`, `AheadOfCatalog`, `NoPlatformRelease { declared }`, `UnlistedKept`) in `plugin_plan.rs` with exhaustive wildcard-free `match` (`UnlistedKept` → `"unmanaged"`, `UnlistedPolicy::Uninstall` → `"extra_undesired"`) + per-status parity unit tests |
| R2-3 | medium | Rust test reading `docs/upgrades/README.md` would fail hermetic `checks.cowboy-tests` (`cowboy-src` excludes `docs/` per `cowboy-source-boundary`) | Replaced Rust doc-path test with `tools/upgrades/skill-paths_test.ts` (Bun test run in `justfile` and W1-A gate) extracting repo paths from `upgrade/SKILL.md` and asserting each exists |
| R2-4 | low | `ProviderMissingCatalogCard` bypassed `blockedCapabilities`; unconditional `ProviderUninstallSheet` pruning would leave its Uninstall button dead | Gated `ProviderMissingCatalogCard` with the same Machine-scope `blockedCapabilities` check (reason + Copy handoff) before pruning `ProviderUninstallSheet.tsx` and `requestUninstallPlan` plumbing + render test asserting 0 mutation buttons |
| R2-B | note | Moving `audit-dependencies.ts` from `.agents/skills/release-cowboy-plugin/scripts/` (depth 4) to `tools/upgrades/` (depth 2) breaks default repo-root resolution (`new URL("../../../../", import.meta.url)`) | Explicitly update `tools/upgrades/audit-dependencies.ts:101` to `new URL("../../", import.meta.url)` + default-root CLI test in `audit-dependencies_test.ts`; verified Columbus timer name `matrix-model-intel-audit.timer` and `harness-cli project path matrix` live |

---

## 1. Forensic Analysis of Past Upgrade Skills & Optimal Skills Authoring Strategy

Before designing `/matrix:upgrade`, we audited `.agents/skills/release-cowboy-plugin/` (~115 KiB across 9 files), historical rollout records in `docs/releases/`, and recent Matrix upgrade sessions.

### 1.1 Why the Previous Repo Skill (`.agents/skills/release-cowboy-plugin/`) Degraded

1. **Monolithic prose bloat**: `SKILL.md` grew to **53 KiB (815 lines)** plus **38 KiB of `references/`** (`agent-upgrades.md` 16 KiB, `claude-remote-upgrades.md` 18 KiB, `remote-checks.md` 4.2 KiB) and **23 KiB of `scripts/`**. Every historical conformance gate was appended inline as narrative prose.
2. **Hard incompatibility with Matrix MCP Skills budget**: `src/cowboy_skills_catalog.rs` enforces `MAX_LOAD_BYTES = 14_336` bytes for the complete JSON-encoded `matrix.skills.load(id)` response (existing built-in skills are `3.0–3.9 KiB` raw Markdown).
3. **Incomplete coverage despite its size**: It covered Plugins only, omitting Web-only deploys, Controller rollouts, Machine host-only / deletion-writer-host / OVH host-only releases, `cowboy-workers` pin advancement, non-automatic component reconciliation, and trailing session provider reloads — even though real rollouts (`docs/releases/main-rollout-3-189-0-2026-12-05.md`) orchestrate all of these in strict dependency order.
4. **Stale artifacts & tooling coupling**: It retained retired references (`examples/telemetry/victoria`, retired OVH account sandbox) and placed executable scripts inside `.agents/skills/release-cowboy-plugin/scripts/`, forcing `justfile`, `tsconfig.tools.json`, and `.agents/skills/model-intel/scripts/periodic-audit.ts` (and Hawk's `matrix-model-intel-audit.timer`) to depend on a skill directory.
5. **No live fleet truth in one call**: Every upgrade session had to fan out across `machines.list`, `plugins.catalog`, `machines.maintenance`, and per-machine `plugins.installations` / `machines.health` / `plugins.operations` to diagnose drift or blockers.

### 1.2 The 7 Real Upgrade Scenarios (Fine-Grained + Full-Fleet)

Every past upgrade task maps cleanly to one (or a composition) of 7 scenarios:

| # | Scenario | Granularity | Primary Mechanism |
|---|---|---|---|
| **S1** | **Fleet Audit & Drift Triage** | Read-only (all or 1 machine/plugin) | Single MCP read `diagnostics.upgrade_overview` (self-contained in Tier 1; works from any project) |
| **S2** | **Plugin Convergence / Single Install / Receipt Reconcile** | 1 plugin on 1 machine, empty-Machine first-Provider bootstrap, or full-fleet canary | `cowboy operator converge` (dry-run → `--apply`) / `install` / `reconcile`, or MCP `plugins.install` (self-contained in Tier 1) |
| **S3** | **Trailing Session Provider Reload** | 1 session or all trailing sessions | `sessions.reload_plan` + `sessions.reload`, or `cowboy operator` `when_idle` / dormant re-pin (self-contained in Tier 1) |
| **S4** | **Agent Provider Upstream Upgrade & Publication** | 1 provider (`claude-code`, `codex`, `antigravity`, `grok`, DeepSeek) or all providers | `tools/upgrades/audit-dependencies.ts`, `tools/third-party.ts`, collector probes, `model-intel` telemetry/cache audit, `just plugin-*` publish + `provider-release-coverage` |
| **S5** | **Matrix Core Rollout** | Web-only, Controller-only, or Controller + Web | Narrowest Nix release (`.#cowboy-web-release`, `.#cowboy-controller-release`), Controller-before-Web, `/healthz` 60s gate |
| **S6** | **Machine Host, Components & Worker Pin Maintenance** | 1 Machine host-only / writer-host / OVH, non-automatic/npm component (`cowboy operator component`), or `cowboy-workers` pin bump | `.#cowboy-machine-host-release`, `.#cowboy-machine-writer-host-release`, `tools/ovh-machine-host-release.sh`, `cowboy operator component reconcile\|update-npm`, or `.#cowboy-machine-release` + `/api/machines/{id}/deployment-health` |
| **S7** | **Full-Stack Release & Rollout** | End-to-end `main` rollout across all layers | Strict sequence: `S4` (Plugins + `provider-release-coverage`) → `S5` (Controller → Web) → `S2` (Canary Plugin Convergence) → `S6` (Machine Host / Components / Worker Pin) → **`S1` + `S2` (Re-converge Machines previously blocked by `sdk_incompatible` / `no_admission_target`)** → `S3` (Session Reloads) |

### 1.3 Optimal Skills Authoring Strategy (3-Tier Progressive Disclosure)

To replace the 115 KiB legacy skill with `/matrix:upgrade` while preserving **100% of safety gates**:

1. **Tier 1 — Built-in MCP Meta Skill (`src/cowboy_skills_catalog/upgrade/SKILL.md`, target `<= 5.5 KiB` raw, `< 11 KiB` encoded `skills.load`, well under `MAX_LOAD_BYTES = 14_336`)**:
   - **Self-contained for S1–S3** (works from any project workspace without needing a Matrix checkout).
   - **Control plane & non-negotiable invariants**:
     1. Observe live state first via `matrix.control.read("diagnostics.upgrade_overview", {})` — never guess versions, freeze state, SDK eligibility, or reconciliation fences from hostnames or memory.
     2. Classify the request into `S1..S7` (fine-grained single target vs full-fleet/full-stack) and separate authorization boundaries (`Audit` vs `Repo Edit` vs `Catalog Publish` vs `Machine Converge` vs `Host Activation`).
     3. Enforce cross-cutting hard invariants:
        - Exact `(plugin_id, version, artifact_digest)` release unit; never use moving tags or `latest`; disable dependency auto-updaters.
        - Dry-run before apply; deterministic operation IDs; never retry uncertain/unknown outcomes or `NeedsReconcile` fences under a new ID — inspect `plugins.machine_receipt` / `plugins.recovery_assessment` and reconcile instead.
        - Never force-kill `Busy` workers or bypass `OperatorApproval`; never substitute browser credentials.
        - **Account & credential boundary**: Service owns Provider authentication; release/upgrade work must never perform login, mutate active credentials, or clone refresh lineages across Machines; keep named-account admission gates closed until acceptance passes.
        - Publish Plugins + pass `provider-release-coverage` before Controller when component release bumps; Controller before Web; re-converge previously `sdk_incompatible` Machines after `S6` host upgrades; fail closed on missing prerequisites; never claim rollout without measured post-activation receipts.
     4. **Single Stable Entry Pointer for S4–S7**: Point to **one stable, never-renamed repo entry doc** `docs/upgrades/README.md` (instructing the agent to resolve the Matrix repository path via `harness-cli project path matrix` — verified registered as `matrix` in Columbus — and work in a fresh isolated worktree of `origin/main`, never editing the stable checkout). `docs/upgrades/README.md` routes to the specific Tier 2 runbooks so renaming or splitting sub-docs never skews the compiled Controller skill. A Bun gate test `tools/upgrades/skill-paths_test.ts` (NOT a Rust test inside `cowboy-src`, preserving `cowboy-source-boundary` where `docs/` is excluded from `checks.cowboy-tests`) extracts every repo path referenced in `src/cowboy_skills_catalog/upgrade/SKILL.md` and asserts it exists in-tree.
   - **Zero hardcoded hostnames or frozen versions**: Never embed hostnames (`hawk`, `falcon`, `ovh`, `macbook-air`) or pinned versions (`3.216.0`, `claude-code 3.20.x`) inside the Matrix crate's skill text or built-in config.
2. **Tier 2 — Focused Domain Runbooks in `docs/upgrades/` (indexed in `docs/INDEX.md`)**:
   - `docs/upgrades/README.md` — stable routing index for S4–S7 (never renamed).
   - `docs/upgrades/agent-provider-upgrades.md` — upstream CLI/adapter/gateway audit, `third_party/` delta rebase (`tools/third-party.ts`), offline collector probes (Grok/Codex/agy), telemetry/prompt-cache audit (`models/cache-and-telemetry.json` + `.agents/skills/model-intel/`), Recommended preset updates.
   - `docs/upgrades/plugin-publication.md` — verbatim preservation of `"Preserve the boundary"` (account/credential isolation, no login mutation, per-recipient grants, no cloned refresh lineages, disabled auto-updaters) and `"Fail closed"`, plus build/bind/sign/verify/publish commands, `provider-release-coverage`, Catalog refresh, reader-floor conformance gates (`catalog-reader-conformance`, `plugin-install-reader-conformance`, `plugin-machine-install-reader-conformance`, `plugin-install-connected-conformance`), workspace-extension & Zed rules.
   - `docs/upgrades/claude-remote-and-remote-checks.md` — Claude Remote compatibility checklist + `tools/remote_impact.py` / `tools/remote_check_map.json` change-based suite selection.
   - `docs/upgrades/core-and-machine-rollouts.md` — Web-only, Controller, Machine host-only / deletion-writer-host / OVH host-only, `cowboy operator component reconcile|update-npm`, `cowboy-workers` pin advancement, `/api/machines/{id}/deployment-health` active ACP generation verification, empty/manual-Machine first-Provider bootstrap break-glass, and trailing session reloads.
3. **Tier 3 — Executable Scripts Promoted to `tools/upgrades/` & Consumer Updates**:
   - Move `audit-dependencies.ts` (+ `_test.ts`) and `converge-machine.ts` (+ `_test.ts`) from `.agents/skills/release-cowboy-plugin/scripts/` into `tools/upgrades/`.
   - **Fix depth-relative repo root in `tools/upgrades/audit-dependencies.ts`**: update `new URL("../../../../", import.meta.url)` (depth 4) → `new URL("../../", import.meta.url)` (depth 2) and add a test in `audit-dependencies_test.ts` verifying default-root resolution without passing an explicit root argument.
   - Update `.agents/skills/model-intel/scripts/periodic-audit.ts` import (`../../../../tools/upgrades/audit-dependencies.ts`) and `.agents/skills/model-intel/SKILL.md` references (replacing `release-cowboy-plugin` with `/matrix:upgrade` / `docs/upgrades/agent-provider-upgrades.md` and updating the timer name to `matrix-model-intel-audit.timer` to match Columbus `machines/hawk/nixos/services/matrix/default.nix`).
   - Update `justfile`, `tsconfig.tools.json`, `models/cache-and-telemetry.json`, `tools/remote_check_map.json`, `AGENTS.md`, `docs/agent-driven-plugin-release.md`, `docs/plugin-packages.md`, `docs/requirements.md` (both skill path AND CR-5 GUI lifecycle block amendment), `docs/unattended-release-adoption.md`, and `docs/INDEX.md`.
   - **Delete `.agents/skills/release-cowboy-plugin/` completely** in W1-A only after verifying every row in the §1.4 traceability matrix below (historical `docs/releases/*` and `docs/history/*` remain untouched).

### 1.4 Legacy-to-New Traceability Matrix (Zero-Loss Verification)

W1-A must verify every item below before deleting `.agents/skills/release-cowboy-plugin/`:

| Legacy source (`release-cowboy-plugin/`) | Destination | Notes |
|---|---|---|
| `SKILL.md` §Agent versions & Recommended presets | `docs/upgrades/agent-provider-upgrades.md` | Refreshed; references `tools/upgrades/audit-dependencies.ts` & `.agents/skills/model-intel/` |
| `SKILL.md` §Plugin kinds (Agent, Zed, Workspace Extension) | `docs/upgrades/plugin-publication.md` | Preserved in full |
| `SKILL.md` §Plugin kinds (Victoria telemetry backend example) | **Retired** | `examples/telemetry/victoria` removed in commit `127b83099`; generic `telemetry_backend` contract stays in `docs/telemetry-plugins.md` |
| `SKILL.md` §Plugin kinds (reader-floor conformance: install journal 174, machine attempts 84, connected 45, telemetry reader/bg/writer/connected) | `docs/upgrades/plugin-publication.md` | Preserved in full |
| `SKILL.md` §Preserve the boundary (L213–250: release unit, pin/no-auto-updater, Service-owned auth, no login/cred mutation, per-recipient grants, never clone refresh lineages, named-account admission gate) | `docs/upgrades/plugin-publication.md` (verbatim) + condensed invariants in Tier 1 `upgrade/SKILL.md` | High-risk security/account gate; must be diff-checked in W1-A review |
| `SKILL.md` §Audit candidates & §Upgrade one Provider | `docs/upgrades/agent-provider-upgrades.md` | Preserved in full |
| `SKILL.md` §Verify the candidate | `docs/upgrades/plugin-publication.md` | Preserved in full |
| `SKILL.md` §Publish and verify (catalog-reader-conformance, build/bind/sign/verify/publish, `provider-release-coverage`, `converge`, Controller host activation) | `docs/upgrades/plugin-publication.md` + `S2` in Tier 1 `upgrade/SKILL.md` | Preserved in full |
| `SKILL.md` §Fail closed (L808–815) | `docs/upgrades/plugin-publication.md` (verbatim) + Tier 1 `upgrade/SKILL.md` | Preserved in full |
| `references/agent-upgrades.md` | `docs/upgrades/agent-provider-upgrades.md` | Preserved in full (drop retired OVH sandbox note) |
| `references/claude-remote-upgrades.md` & `references/remote-checks.md` | `docs/upgrades/claude-remote-and-remote-checks.md` | Consolidated with `tools/remote_check_map.json` updated |
| `scripts/audit-dependencies.ts` (+ `_test.ts`) | `tools/upgrades/audit-dependencies.ts` (+ `_test.ts`) | Imported by `model-intel/scripts/periodic-audit.ts` & tested in `justfile` |
| `scripts/converge-machine.ts` (+ `_test.ts`) | `tools/upgrades/converge-machine.ts` (+ `_test.ts`) | Tested in `justfile` |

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

- Update `src/cowboy_skills_catalog.rs` tests (`SKILLS.len() == 5`, `fits_load_budget(&skill.load(i64::MAX, true, &json!(UpgradeSkillConfig::default())))` `<= 14_336` bytes); add `tools/upgrades/skill-paths_test.ts` (wired in `justfile`) to assert every repo path referenced in `src/cowboy_skills_catalog/upgrade/SKILL.md` exists in-tree without violating `cowboy-source-boundary`.
- Update `components/server-runtime/src/server/preferences.rs:480-485` (5 skills & `migrated["upgrade"] == true`), `src/agent_mcp/skills/tests.rs`, and `components/server-runtime/src/agent_api.rs` (`SkillId`, `SkillGroup`, `UpgradeSkillConfig`, `SKILLS_SDK`).
- Verify Composer expansion (`web/src/integration/cowboySkillExpansion.ts`) and slash guard (`web/src/composer/slashCommandIntent.ts`) recognize `/matrix:upgrade` and `/cowboy:upgrade`, and update `web/src/integration/cowboySkills.test.ts` + `web/src/composer/slashCommandIntent.test.ts`.

### 2.2 Zero-Persistence Rollback-Safe `UpgradeSkillConfig`

Following `PerfSkillConfig` in `components/store/src/store/preferences/skills.rs`:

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

- `SkillsPreferences::decode()` keeps persisted `"skills"` strictly `"review" | "delegation"`.
- `migrated("upgrade") == Some(true)`, `config("upgrade") == Some(json!(UpgradeSkillConfig::default()))`, `config_view("upgrade")` sets `routing_source: "skills"`, `read_only: true`.
- `defaults()` includes `"upgrade"`; `valid_patch()` rejects `"upgrade"` writes so older Controllers can never fail decoding `"skills"`.
- `CowboyIntegrationSettings.tsx` displays `upgrade` in `Settings → Agents & Skills` as a read-only built-in skill alongside `perf`.

---

## 3. Track B — Unified Read-Only Upgrade Overview Backend, Matrix MCP, & Host Component CLI

### 3.1 Shared Pure Convergence Planner (`src/machine_convergence/plugin_plan.rs`)

To guarantee **exact verdict parity** between `cowboy operator converge`, `diagnostics.upgrade_overview`, and the Web GUI:

- Move `compare_versions`, `latest_ready`, and `plan_machine` (and their pure input/output types `CatalogRelease`, `SupportedPlatform`, `InstalledPlugin`, `MachineTarget`, `ConvergeStep`, `RemovalStep`, `SkippedPlugin`, `MachinePlan`) out of `src/local_operator/converge.rs` into a shared pure module `src/machine_convergence/plugin_plan.rs` re-exported from `crate::machine_convergence`.
- Add a closed typed `SkipReason` enum on `SkippedPlugin` (`Leases { count: u64 }`, `AheadOfCatalog`, `NoPlatformRelease { declared: bool }`, `UnlistedKept`), keeping the human-readable `reason: String` purely for CLI formatting.
- `src/local_operator/converge.rs` becomes a thin CLI caller over the shared planner.
- `src/upgrade_overview.rs` derives every `(machine, plugin)` `drift_status` **directly from the shared `plan_machine` output plus live installation/fence state** via an exhaustive `match` with **no wildcard arm**:
  1. Active/error installation state (`installing`, `uninstalling`, `failed`, `incompatible`) or active `PluginFenceState::NeedsReconcile` (`requires_reconciliation: true`).
  2. Planner `steps`: `StepKind::Install` → `"missing_desired"`; `StepKind::Upgrade` → `"update_available"` (unless blocked by Machine admission/SDK or leases: check `no_admission_target`, `sdk_incompatible`, `draining_leases` in that order).
  3. Planner `removals` (emitted ONLY when Machine's `UnlistedPolicy::Uninstall` applies — never for `UnlistedPolicy::Keep`!) → `"extra_undesired"`.
  4. Planner `skipped` exhaustive `match` on `SkipReason`:
     - `SkipReason::Leases { .. }` → `"draining_leases"`
     - `SkipReason::AheadOfCatalog` → `"ahead_of_catalog"`
     - `SkipReason::NoPlatformRelease { .. }` → `"no_platform_release"`
     - `SkipReason::UnlistedKept` → `"unmanaged"`
  5. Equal installed version with a different Catalog `artifact_digest` → explicit non-actionable `"digest_mismatch"` integrity warning (NEVER `"update_available"`, matching `converge`'s version-keyed operation identity and `plugin_catalog.rs:1033`).
  6. Otherwise → `"current"`.
- Add one parity unit test per `drift_status` variant verifying exact agreement between `plan_machine` and `upgrade_overview`.

### 3.2 Audited Host-Operator Component Commands (`local_operator` + CLI)

To close the gap before retiring legacy Machines-panel component buttons (`api_machine_reconcile_one` and `api_machine_update_npm` are `exception:host` in `contracts/agent-api-coverage.json` and had no CLI path):

- Mount two private Unix-socket routes in `components/server-runtime/src/server/local_operator.rs` (authenticated by existing `SO_PEERCRED` + `Grant` boundary, never mounted on TCP):
  - `POST /v1/machines/{id}/components/reconcile-one` → captures `OperatorApproval::capture_host`, dispatches through the exact existing `api_machine_reconcile_one` handler.
  - `POST /v1/machines/{id}/components/update-npm` → captures `OperatorApproval::capture_host`, dispatches through the exact existing `api_machine_update_npm` handler.
- Add `cowboy operator component reconcile --machine <id> --kind <kind> [--slot <slot>]` and `cowboy operator component update-npm --machine <id> --kind <kind> [--slot <slot>]` in `src/local_operator.rs` (printing structured JSON with HTTP status and correlated Controller receipt).
- Keep `contracts/agent-api-coverage.json` `exception:host` accurate (pointing to `cowboy operator component`) and cover both endpoints in `local_operator` tests.

### 3.3 Bounded Zero-Migration Store Queries & Privacy-Safe Operations Projection

Add two pairs of read-only queries on `Store` (SQLite + PostgreSQL, zero schema migration, zero reader-floor impact; both `plugin_install_operations` and `plugin_uninstall_operations` already carry `updated_at_ms` and `created_at_ms`):

1. **Always-on unresolved operations query** (runs on EVERY overview request regardless of `include_operations`, guaranteeing `summary.operations_attention` never misses an unresolved receipt or `NeedsAttention` row, using each journal's exact `terminal()` set):
   - `Store::unresolved_plugin_install_operations(&self, service: &str, limit: usize) -> Result<Vec<InstallOperation>>` (`WHERE service_id = $1 AND phase NOT IN ('completed', 'authentication_pending', 'aborted') ORDER BY updated_at_ms DESC, created_at_ms DESC, operation_id DESC LIMIT $2`, capped `<= 50`; `needs_attention` remains included).
   - `Store::unresolved_plugin_uninstall_operations(&self, service: &str, limit: usize) -> Result<Vec<Operation>>` (`WHERE service_id = $1 AND phase NOT IN ('completed', 'compensated', 'aborted') ORDER BY updated_at_ms DESC, created_at_ms DESC, operation_id DESC LIMIT $2`, capped `<= 50`; `needs_attention` remains included).
   - Add a store unit test asserting each SQL exclusion list matches its enum's `terminal()` set (`InstallPhase::terminal()` / `Phase::terminal()`).
   - In the GUI Timeline tab, `authentication_pending` is displayed with an informational credential-sync badge (`Auth sync pending`), never as a reconcile-needed item.
2. **Recent history query** (runs only when `include_operations=true`, used by the GUI Timeline tab):
   - `Store::recent_plugin_install_operations(&self, service: &str, limit: usize) -> Result<Vec<InstallOperation>>` (`ORDER BY updated_at_ms DESC, created_at_ms DESC, operation_id DESC LIMIT $2`, capped `<= 50`)
   - `Store::recent_plugin_uninstall_operations(&self, service: &str, limit: usize) -> Result<Vec<Operation>>` (same ordering, capped `<= 50`)
3. **Strict Private-Evidence Projection (Zero Actor Leakage)**:
   - **Never serialize raw `Actor`** (`Actor::Product { user_id }`, `Actor::Admin { account }`, or `"unix-uid:<uid>"`) in any response field!
   - Emit only a closed caller-relative enum `initiator: "self" | "other_product" | "admin" | "host_operator"` (matching `plugin_history.rs` privacy boundaries).
   - Add a mandatory unit test asserting serialized `GET /api/upgrades/overview` JSON contains zero occurrences of `"actor"`, test user IDs, test admin account names, or `"unix-uid:"`.
4. **Reconciliation Fences (`state.plugin_lifecycle_fences`)**:
   - Read `state.plugin_lifecycle_fences` on every overview call; set `requires_reconciliation: true` on any matching `(machine_id, plugin_id)` slot in `machines[].plugins[]` and count every `NeedsReconcile` slot + unresolved operation in `summary.operations_attention`.

### 3.4 Trailing Sessions from Hub `ProviderUpdateOffer` (Strict Principal Privacy)

- Read trailing sessions directly from Hub's authoritative `provider_update_offers` (produced by `session_provider_updates.rs` with semver, pre-release exclusion, and failure holds — never recomputed ad hoc!).
- Exclude managed child sessions (`state.hub.is_managed_child(&session.id)`).
- **Principal privacy**: When `product_auth_enabled` is true and caller is `ProductOperator` (non-admin), filter strictly to sessions owned by `principal.user_id` before computing counts OR items.

### 3.5 HTTP Route, MCP Parity, & Strict `<= 10 KiB` MCP Payload Budget

- **HTTP Route**: `GET /api/upgrades/overview` (`Cache-Control: no-store`), mounted in `components/server-routes/src/lib.rs`, declared via `pub mod upgrade_api; pub use upgrade_api::*;` in `components/server-runtime/src/server.rs`, and wired in `components/server-runtime/src/server/state.rs` + `components/server/src/server.rs`.
- **Auth Policy (`components/server-auth/src/server/http_policy.rs`)**: `RouteAuth::ProductOrAdminOperator` (Viewer/Member → `403`, ProductOperator/AdminOperator → `200`).
- **MCP Control Op**: `diagnostics.upgrade_overview` registered in `components/server-runtime/src/agent_api/control.rs`, `components/server-agent-api/src/server/agent_api/control.rs` (+ `control_tests.rs`), and `contracts/agent-api-coverage.json`.
- **Query Parameters (`input.query`)**:
  ```ts
  type UpgradeOverviewQuery = {
    compact?: boolean;               // default true for MCP, GUI passes false
    status?: "all" | "attention";    // default "attention" when compact=true, "all" when compact=false
    machine?: string;                // exact machine id filter
    plugin?: string;                 // exact plugin id filter
    include_operations?: boolean;    // default false when compact=true, GUI passes true
    operations_limit?: number;       // 1..=50, default 25 when include_operations=true
    refresh?: boolean;               // bypass 5s cache (rate-limited: 1 per 3s)
  };
  ```
- **Two Clean Projections & Deterministic Truncation (`<= 10 KiB` Single MCP Budget)**:
  - **Compact MCP default (`compact=true`, `status="attention"`, `include_operations=false`)**:
    - Always includes `generated_at_ms`, `service` (component_release, controller_version, convergence_freeze, desired manifest errors, catalog coverage counts + missing plugin IDs), `summary`, compact per-machine headers (`id`, `display_name`, `platform`, `architecture`, `local`, `status`, `connected`, `plugin_lifecycle`, `active_acp_generation`, `plugin_sdk`, `active_sessions`, plus ONLY non-current `components[]` and `plugins[]` with 12-char short digests), `unresolved_operations` (`<= 10`), and `trailing_sessions` counts + `<= 5` items. Omits `catalog_plugins` (agents read `plugins.catalog` when publishing/installing exact digests).
    - **Deterministic truncation order** if compact response still exceeds `10_240` bytes: (1) drop any `current` rows (if caller explicitly passed `status="all"` with `compact=true`), (2) trim `trailing_sessions.items` (`5 → 0`, keeping counts), (3) trim resolved `operations[]`, (4) trim non-blocked `update_available` rows while preserving `blocked` / `needs_attention` / `requires_reconciliation` rows first — always setting `truncated: true` and explicit `omitted: { plugins, components, operations, trailing_sessions }` counts!
    - **Mandatory size test**: Serialize a realistic **4-Machine × 13-Plugin × 6-Component × 20-trailing-session** synthetic fleet fixture and assert default compact MCP JSON is **`<= 10_240` bytes**.
  - **Full GUI projection (`compact=false`, `status="all"`, `include_operations=true`, `operations_limit=25`)**:
    - Returns the complete Fleet × Plugins × Runtime × Timeline matrix + `catalog_plugins[]` over HTTP (no 16 KiB MCP inline limit).
- **Single-Flight Cache (`UpgradeOverviewCache`)**: `5s` TTL, bounded LRU (`<= 16` entries), keyed by `(principal_scope_key, include_operations, operations_limit)` — applies `machine`/`plugin`/`status`/`compact` projection after cache lookup; rate-limits `refresh=true` to once per `3s`; never caches errors.

---

## 4. Track C — Unified Strictly Read-Only `Upgrades & Rollouts` GUI & Legacy Control Retirement

### 4.1 Design Principles & Compliance with `docs/design-system-spec.md`

1. **Strictly Read-Only Surface**:
   - Zero install, upgrade, uninstall, reconcile, update-npm, freeze, or config-edit buttons inside `Upgrades & Rollouts`; zero `POST`/`PUT`/`PATCH`/`DELETE` calls in `web/src/api/upgradesApi.ts`.
   - **AI Clipboard Handoff Only**: Global header action **"Copy `/matrix:upgrade`"** plus per-row contextual **"Copy `/matrix:upgrade`"** button on every attention/blocked/draining/fenced/unresolved/trailing item.
2. **4-Layer UI Architecture (`tools/check-ui-boundaries.ts`)**:
   - **Layer 0**: `web/src/api/upgradesApi.ts` — pure typed HTTP client for `GET /api/upgrades/overview`, explicitly discriminating `200`, `403` (`"forbidden"`), `404`/`501`/non-JSON (`"controller_unavailable"` for Controller rollback/pre-activation), and network/5xx errors (`"error"`). Zero React, `@mui/*`, or `store` imports.
   - **Layer 2**: `web/src/upgrades/useUpgradesDashboard.ts` — active tab, `machine`/`status` filters, explicit Refresh, `403` and `"controller_unavailable"` states, clipboard handoff feedback, and read-only Web SW update status. Zero background polling when unmounted.
   - **Layer 3**: Pure React views in `web/src/upgrades/` (`UpgradesDashboard.tsx`, `FleetOverviewPanel.tsx`, `PluginsMatrixPanel.tsx`, `RuntimeWorkersPanel.tsx`, `RolloutsTimelinePanel.tsx`, `UpgradesPrimitives.tsx`, `upgradesModel.ts`).
3. **Design System v4 Compliance (`docs/design-system-spec.md`)**:
   - Exclusively `web/src/ui/tokens/designTokens.ts` (`UI_TYPE`, `UI_ICON`, `UI_RADIUS`, `UI_WEIGHT`, `uiSize`) and `web/src/ui/primitives` (`Surface`, `Stack`, `Text`, `Action`, `Notice`, `StatusGlyph`, `StatusBadge`, `Keycap`, `useUiTokens`).
   - **Color audit = 0 violations** across all Light & Dark themes (including Draven Garden); **zero single-edge status stripes**; **0px reflow** for refresh/loading/copy feedback (`role="status"`); `@container upgrades (min-width: 620px)` with `44px` Mobile touch targets; **zero `PERF-ST-01` / `PERF-ST-02` violations** (no layout reads in `.sort()`, no `height`/`max-height` transitions or `<Collapse>`).
   - Visible `Keycap`s on Desktop sub-tabs (`F` Fleet, `P` Plugins, `R` Runtime, `T` Timeline) wired into `useSettingsKeys.ts`.

### 4.2 Settings v4 Placement & Named 10-Section Index Map (Form A)

Add **"Upgrades & Rollouts"** as index `8` (9th section, keycap `9`) in `SETTINGS_V4_SECTIONS`, shifting **"Account, Security & Diagnostics"** to index `9` (10th section, keycap `0`):

| Index | Section | Keycap | Notes |
|---:|---|:---:|---|
| 0..7 | Existing sections 1–8 (`Appearance` … `Observability & Performance`) | `1`–`8` | Unchanged |
| **8** | **Upgrades & Rollouts** | **`9`** | **NEW (Pillar 1 read-only dashboard)** |
| 9 | Account, Security & Diagnostics | `0` | Shifted `8 → 9`; `settingsV4Section("account" \| "experiments", ...)` returns `SETTINGS_V4_INDEX.account` (`9`) |

- **Eliminate hardcoded numeric section literals**:
  - Export `SETTINGS_V4_INDEX` derived from `SETTINGS_V4_SECTIONS` in `web/src/desktop/controlCenterTabs.ts` (e.g. `usage`, `observability`, `upgrades`, `account`), plus `settingsV4SectionShortcutLabel(index)` (`"1".."9"`, `"0"` for index `9`).
  - Update `settingsV4Section("upgrades", ...)` → `SETTINGS_V4_INDEX.upgrades` (`8`) and `settingsV4Section("account" | "experiments", ...)` → `SETTINGS_V4_INDEX.account` (`9`).
  - Update `web/src/settings/v4/settingsSearch.ts:121` (`localOwner && section === SETTINGS_V4_INDEX.account`), `web/src/settings/v4/DesktopSettingsCenter.tsx` (section switch & `Keycap` & `1–9, 0` status hint), `web/src/observability/fixtures/ObservabilityDashboardBrowserConformance.tsx:383-386` (`data-settings-section="10"` for Account), `web/src/desktop/controlCenterTabs.test.ts` (assert `SETTINGS_V4_SECTIONS[settingsV4Section("account", "agent")] === "Account, Security & Diagnostics"` and `settingsV4SectionForShortcut("0") === settingsV4Section("account", "agent")`), and `web/src/settings/v4/settingsSearch.test.ts` (assert local-owner filter targets `Account`, never hides `P` Plugins on `Upgrades & Rollouts`).
- **Mobile Navigation**: Add `"upgrades"` to `MobileSettingsSection` (`DesktopSettingsPrimitives.tsx`, `MobileSettingsNavigation.tsx`, `MobileSettingsRoutesView.tsx` rendering `<UpgradesDashboard compact />`).

### 4.3 Information Architecture: 4-Tab Read-Only Surface (`web/src/upgrades/`)

Header shows title, global Freeze / Catalog coverage notices, explicit Refresh, and global **"Copy `/matrix:upgrade`"** button, above the 4-tab bar:

1. **Fleet (`F` — `FleetOverviewPanel.tsx`)**:
   - Global Freeze banner when `service.convergence_freeze.frozen === true` (reason + timestamp + Copy `/matrix:upgrade` handoff).
   - 4-card KPI strip: Service Release & Catalog Coverage, Fleet Connectivity (`online / total`), Actionable Drift (`plugins_outdated + components_attention`), Blocked & Attention (`blocked + operations_attention`, plus draining / trailing session subtext).
   - Machine Summary Matrix (one card/row per Machine: platform/arch, connectivity `StatusGlyph`, `plugin_lifecycle`, `active_acp_generation`, SDK range, active sessions, drift/blocked/fenced/trailing pills, click-to-filter into Plugins/Runtime, and per-Machine **"Copy `/matrix:upgrade`"**).
2. **Plugins (`P` — `PluginsMatrixPanel.tsx`)**:
   - Filter pills: `Attention only` / `All` + Machine selector (`All` + each Machine).
   - Plugin × Machine matrix grouped by Plugin (attention-first): Catalog `latest_ready_version` + `min_plugin_sdk`, per-Machine installed version vs Catalog latest, closed `StatusBadge` (`Current`, `Update available`, `Missing`, `Extra`, `Draining`, `SDK unsupported`, `No admission target`, `No platform release`, `Ahead of catalog`, `Digest mismatch`, `Needs reconcile`, `Failed`), rollback indicator, and contextual **"Copy `/matrix:upgrade`"** button.
3. **Runtime & Sessions (`R` — `RuntimeWorkersPanel.tsx`)**:
   - Non-superseded Machine runtime components (`MachineHost`, `AcpRuntime`, `CodeAdapter`, `ZedServer`, `ZedAdapter`, `ManagedNode`): installed version/generation, rollback generation, `active_leases`, `ComponentConvergence` status (`Pending`, `Draining`, `Retrying`, `Verifying`, `Blocked`, `Frozen`) + detail + **"Copy `/matrix:upgrade`"** (targeting `cowboy operator component` / host rollout).
   - Principal-scoped **Trailing Sessions** (sourced from Hub `ProviderUpdateOffer`): session title, Machine, Provider, `from -> to`, `Busy`/`Idle`/`Exited`, `when_idle` badge + **"Copy `/matrix:upgrade`"**.
   - Read-only **Web Client Bundle** status card (pointing to `Appearance & Reading` for browser reload timing preferences).
4. **Timeline & Receipts (`T` — `RolloutsTimelinePanel.tsx`)**:
   - Bounded newest-first (`updated_at_ms DESC`, `<= 50`) install & uninstall operations across the fleet: timestamp, Kind, Machine, Plugin, Target version, Phase `StatusBadge`, closed caller-relative `initiator` badge (`Self` / `Admin` / `Host operator` / `Other`), Operation ID (mono), and failure/fence `problem` detail. Zero raw actor/user identities.
   - Rows with `needs_attention === true` surface **"Copy `/matrix:upgrade`"** carrying the exact `operation_id` and instructing the agent to inspect `plugins.machine_receipt` / `plugins.recovery_assessment` and reconcile without creating a duplicate operation ID.

### 4.4 Retiring Legacy GUI Upgrade Mutation Buttons (CR-4/CR-5 Compliant)

| Surface | Retired / Blocked in GUI | Preserved (Untouched) |
|---|---|---|
| `SettingsMachinesPanel.tsx` + `useSettingsMachinesController.ts` | Remove component `Reconcile` (`reconcile-one`), `Update npm` (`update-npm`), and `"Roll out this update?"` `ConfirmSheet` (now served by W1-B's `cowboy operator component`) | Machine list, presence, `MachineProjects`, read-only version/convergence badges + `"Inspect in Upgrades & Rollouts"` handoff, read-only inventory Refresh, and Machine Delete `ConfirmSheet` |
| `ProviderManagement.tsx` (`scope="machine"`) + `ProviderRowCard.tsx` | Use existing CR-4/CR-5 `blockedCapabilities` mechanism to block `install_on_machine`, `upgrade_on_machine`, and `request_uninstall_plan` across all Machine scopes with reason `"Managed by AI via /matrix:upgrade"` + Copy handoff, **including gating `ProviderMissingCatalogCard`'s `"Upgrade to trusted ..."` and `"Uninstall..."` buttons with the same Machine-scope block**, then prune `ProviderUninstallSheet.tsx` and `requestUninstallPlan` plumbing (plus a render test for the missing-catalog state asserting 0 mutation buttons) | **All Service-level Provider Authentication** (`scope="service"`: Sign-in, OAuth, device-code, API keys, named subscription accounts, shared browser, admission, revocation) + Provider UI IR surface validation |
| `Section5ProvidersAccounts.tsx` | Replace Machine plugin mutation copy with read-only status + deep-link to `Upgrades & Rollouts` | `"Accounts & sign-in"` and read-only `"Provider catalog"` |
| `docs/requirements.md` (CR-5, updated in W1-A) | Amend CR-5 to recognize AI-managed upgrades (`/matrix:upgrade`) as an authorized GUI lifecycle block reason, preserving the host-CLI / Controller-host bootstrap path for empty manual Machines | All Provider authentication and signed Plugin trust invariants |
| Backend HTTP, `local_operator` & MCP APIs | **None removed** | All `/api/machines/*/plugins/*`, `/api/machines/*/components/*`, `cowboy operator` (including new `component` subcommand), and MCP `plugins.*` stay 100% intact for AI & CLI use |

- Update `web/src/confirmSheet.test.ts` (remove assertions for retired `"Roll out this update?"` and `"Uninstall ${"` confirm sheets while retaining Machine Delete confirm sheet test), `web/src/appSettings.test.ts`, and `web/src/appSource.test.ts`.

---

## 5. Execution Plan & Strictly Disjoint Delegation Waves

Every path below belongs to **at most one task in Wave 1** (verified disjoint).

### Wave 1 (2 Parallel Sol Executors — Base = Fresh `origin/main`)

| Task | Executor | Strictly Owned Paths | Verification |
|---|---|---|---|
| **W1-A: `/matrix:upgrade` Meta Skill, `docs/upgrades/`, `tools/upgrades/`, `model-intel` Import Fix, & Legacy Skill Retirement** | `codex/sol-6-2-max` | `src/cowboy_skills_catalog.rs`, `src/cowboy_skills_catalog/upgrade/SKILL.md` (new), `src/agent_mcp/skills/tests.rs`, `components/store/src/store/preferences/skills.rs`, `components/server-runtime/src/server/cowboy_skills.rs`, `components/server-runtime/src/server/preferences.rs`, `components/server-runtime/src/agent_api.rs`, `web/src/integration/cowboySkillExpansion.ts`, `web/src/integration/CowboyIntegrationSettings.tsx`, `web/src/integration/cowboySkills.test.ts`, `web/src/composer/slashCommandIntent.ts`, `web/src/composer/slashCommandIntent.test.ts`, `docs/upgrades/**` (new, including stable `docs/upgrades/README.md`), `tools/upgrades/**` (moved from `.agents/skills/release-cowboy-plugin/scripts/` with depth-2 default root fix + new `skill-paths_test.ts`), `.agents/skills/model-intel/scripts/periodic-audit.ts`, `.agents/skills/model-intel/SKILL.md`, deletion of `.agents/skills/release-cowboy-plugin/**`, reference & CR-5 updates in `justfile`, `tsconfig.tools.json`, `models/cache-and-telemetry.json`, `tools/remote_check_map.json`, `AGENTS.md`, `docs/INDEX.md`, `docs/agent-driven-plugin-release.md`, `docs/plugin-packages.md`, `docs/requirements.md`, `docs/unattended-release-adoption.md` | `cargo test` (skills/preferences/mcp), `bun test ./tools/upgrades/*_test.ts ./.agents/skills/model-intel/scripts/periodic-audit_test.ts` (including `skill-paths_test.ts` and default-root test), `just docs-index-check`, `just typecheck`, `just structure-check`, `just test-web` (skills + slashCommandIntent), §1.4 legacy invariant diff audit |
| **W1-B: Unified Upgrade Overview Backend, Shared Planner, Privacy-Safe Store Queries, MCP, & `cowboy operator component`** | `codex/sol-6-2-max` | `src/lib.rs`, `src/upgrade_overview.rs` (new), `src/machine_convergence.rs`, `src/machine_convergence/plugin_plan.rs` (new), `src/local_operator.rs`, `src/local_operator/converge.rs`, `components/store/src/store/plugin_installations.rs`, `components/store/src/store/plugin_operations.rs`, `components/server-routes/src/lib.rs`, `components/server-runtime/src/server.rs`, `components/server-runtime/src/server/state.rs`, `components/server-runtime/src/server/local_operator.rs`, `components/server-runtime/src/server/upgrade_api.rs` (new), `components/server/src/server.rs`, `components/server-auth/src/server/http_policy.rs`, `components/server-runtime/src/agent_api/control.rs`, `components/server-agent-api/src/server/agent_api/control.rs`, `components/server-agent-api/src/server/agent_api/control_tests.rs`, `contracts/agent-api-coverage.json` | `cargo test` (shared planner parity, `NeedsReconcile` fences, unresolved ops independent of `include_operations`, private-evidence no-actor-leak test, realistic 4×13 fleet `<= 10 KiB` MCP budget test, `ProviderUpdateOffer` principal privacy, `http_policy` 403/200, `local_operator` component reconcile/npm-update, `agent_api` control & coverage), `nix develop -c env RUST_TEST_THREADS=4 just check-compact` |

**Wave 1 Integration Gate**: Merge W1-A + W1-B onto fresh `origin/main` and pass full `nix develop -c env RUST_TEST_THREADS=4 just check-compact` + `just docs-index-check`.

### Wave 2 (1 Sol Executor — Base = Integrated Wave 1 Commit)

| Task | Executor | Strictly Owned Paths | Verification |
|---|---|---|---|
| **W2-C: Read-Only `Upgrades & Rollouts` GUI (Desktop + Mobile) & CR-5 Compliant Legacy Upgrade Button Retirement** | `codex/sol-6-2-max` | `web/src/api/upgradesApi.ts` (new), `web/src/upgrades/**` (new), `web/src/desktop/controlCenterTabs.ts`, `web/src/desktop/controlCenterTabs.test.ts`, `web/src/settings/v4/DesktopSettingsCenter.tsx`, `web/src/settings/v4/OperationalSections.tsx`, `web/src/settings/v4/Section5ProvidersAccounts.tsx`, `web/src/settings/v4/settingsSearch.ts`, `web/src/settings/v4/settingsSearch.test.ts`, `web/src/settings/DesktopSettingsPrimitives.tsx`, `web/src/settings/MobileSettingsRoutesView.tsx`, `web/src/MobileSettingsNavigation.tsx`, `web/src/settings/SettingsMachinesPanel.tsx`, `web/src/settings/useSettingsMachinesController.ts`, `web/src/ProviderManagement.tsx`, `web/src/providerManagement/**` (block machine lifecycle via `blockedCapabilities`, prune unused `ProviderUninstallSheet.tsx`), `web/src/api/machineApi.ts`, `web/src/appSettings.test.ts`, `web/src/appSource.test.ts`, `web/src/confirmSheet.test.ts`, `web/src/observability/fixtures/ObservabilityDashboardBrowserConformance.tsx` | `just typecheck`, `just structure-check`, `(cd web && bun run lint)`, `bun tools/check-perf-antipatterns.ts`, `just test-web`, `just build-web`, live Chromium verification in Light & Dark themes (Desktop + Mobile) verifying 0 console errors, 0 color-audit violations, 0 upgrade mutation buttons, `1–9, 0` keyboard navigation, `403` and `404`/`501` (`controller_unavailable`) states, and `/matrix:upgrade` clipboard handoff |

---

## 6. Rollout & Verification Sequence (Controller-Before-Web)

1. Build & activate **Controller** (`.#cowboy-controller-release`) first so `GET /api/upgrades/overview`, `diagnostics.upgrade_overview`, `cowboy operator component`, and `matrix.skills.load("upgrade")` are live before the SPA calls them.
2. Verify live Controller `/healthz`, `matrix.skills.load("upgrade")` (`<= 14_336` bytes), and `matrix.control.read("diagnostics.upgrade_overview", {})` (`<= 10_240` bytes) across all 4 enrolled Machines.
3. Build & activate **Web** (`.#cowboy-web-release` → `/run/cowboy-web`), verify live Desktop (`S` → `9`) and Mobile (`Upgrades & Rollouts`) in Light & Dark themes.
4. Verify Hawk's `matrix-model-intel-audit.service` still passes with the moved `tools/upgrades/audit-dependencies.ts` import once Matrix `main` is fast-forwarded on Hawk.
5. Machine-side native `skills/list` discovery picks up `upgrade` automatically on the next scheduled Machine release; Composer expansion and `matrix.skills.load("upgrade")` work immediately on Controller activation.
