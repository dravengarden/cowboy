# Plugin review extensions (M2 & M3): GitHub resources and installable Vasco plugin

## Context

Milestone 1 (`chg-z8ftxz`) introduced Core's generic reviewable-resource contract
(`ReviewProjection`, bounded declarative recognizers, single-owner cross-session
delegation projection, and planner-bound approval routing) and removed Vasco path
regexes and CLI prompt synthesis from the Web shell. Two deliberate M1 boundaries
remain before Matrix Core is completely decoupled from plugin-specific domain
logic:

1. **External plugin resources (M2)**: `session_pinned_docs.source_kind` only
   admits `vasco_spec`, `workspace_file`, `session_message`, and `draft_ref`, and
   `plugins/github` (`WorkspaceExtension` schema 2) cannot declare URI recognizers
   or project GitHub PR/Issue URLs into the unified review surface via
   `docs.present { kind: "resource", uri }`.
2. **Installable review extensions (M3)**: The `vasco_spec_v1` recognizer set,
   approval template, and agent-facing spec-presentation hints still live inside
   Controller/Core defaults (`pinned_docs/resources.rs`, `src/agent_mcp.rs`) rather
   than an installable, signed `plugins/vasco` package. Users who do not install
   Vasco should receive zero Vasco recognizers, evaluation calls, UI affordances,
   or agent guidance.

In addition, M1 updated `EXECUTOR_CONTRACT_V3` in place; per Matrix's versioned
executor-contract policy, this change advances the executor contract cleanly to
`EXECUTOR_CONTRACT_V4` / `EXECUTOR_CONTRACT_V4_GOAL` in lockstep with
`docs/sessions-delegate.md` and the built-in `dispatch-plan` /
`prepare-delegation` skills.

## Options & Trade-offs

### 1. Plugin contract shape for M2 (`github`) and M3 (`vasco`)

- **Option A — Extend `WorkspaceExtension` to schema 3 (`release_schema: 8`) for
  `github`, and add a new data-only `PluginKind::ReviewExtension`
  (`release_schema: 8`) for `vasco` and future review drivers (Selected).**
  - `plugins/github` already uses `PluginKind::WorkspaceExtension` (`github_cli`
    connection + repository views). Adding optional `review_recognizers` in
    `WorkspaceExtensionContract` schema 3 lets GitHub bind `https://github.com/...`
    URLs directly to its existing `pull-requests` and `issues` views without
    inventing a second GitHub plugin.
  - Requiring `release_schema == 8` for `WorkspaceExtension` payload schema 3
    ensures older Catalog readers (`max_release_schema <= 7`) cleanly skip
    `github 0.3.0` via `read_supported_release` rather than failing catalog
    startup on Controller rollback.
  - `plugins/vasco` is not a paginated remote repository API; modeling it as a
    data-only `PluginKind::ReviewExtension` (analogous to `MemoryBackend` and
    `CallProfile`) keeps the signed package bounded and executable-free while
    carrying declarative recognizers, a closed protocol driver ID
    (`vasco_spec_v1`), bounded approval templates with closed placeholder
    allowlists, and bounded agent guidance.
- **Option B — Force Vasco into `WorkspaceExtension`.** Rejected:
  `WorkspaceExtension` enforces non-empty `repos/{owner}/{repo}/...` paginated
  views and remote CLI connections that do not fit local Git/Vasco spec
  verification.
- **Option C — Executable JS/WASM review plugins.** Rejected: violates Matrix's
  signed data-only extension security boundary where Core/Machine own all
  bounded I/O and execution.

### 2. Durable storage for external plugin resources

- **Option A — Widen `session_pinned_docs.source_kind` to include
  `plugin_resource` plus four nullable resource identity columns and an
  in-table consistency CHECK constraint (Selected).**
  - Adds nullable `resource_plugin_id`, `resource_kind`, `resource_uri`, and
    `resource_key` on both PostgreSQL (`0124`) and SQLite (`0099`, table rebuild
    proven by a populated pre-migration fixture per `req-6d2w4d`).
  - Enforces `CHECK (source_kind <> 'plugin_resource' OR (resource_plugin_id IS NOT NULL AND resource_kind IS NOT NULL AND resource_uri IS NOT NULL AND resource_key IS NOT NULL))`
    in the same rebuild so a second table rebuild is never needed.
  - Preserves single-owner `session_pinned_docs` ownership, content-addressed
    snapshots, annotations, sidebar promotion, and detached retention without
    adding a parallel table. Legacy `vasco_spec` rows stay valid forever.
- **Option B — Store external URLs as `workspace_file` with overloaded
  `workspace_path`.** Rejected: conflates remote URLs with repository-relative
  worktree paths and breaks path traversal validation (`clean_path`).

### 3. Rolling-upgrade compatibility & maintenance boundaries

- **Option A — Gate strict plugin authority on Machine's attested
  `PluginContractInventory` (`max_release_schema >= 8` / SDK `>= 1.26.0`), keep
  M1's compatibility gate for pre-upgrade Machines (`< 8`), deliver plugin
  `guidance` from Controller channels, and pre-publish/configure `vasco 0.1.0`
  and `github 0.3.0` before Machine restart in Phase B (Selected).**
  - Because `cowboy-plugin-sdk` (`1.26.0`), `components/wire/.../plugin_install.rs`,
    `src/agent_mcp.rs`, and `src/cowboy_skills_catalog/` live inside
    `flake.nix`'s `machine-src` and retained-worker interface, merging this
    change sets `retained-worker-interface-compatible` to `false` until the
    `cowboy-workers` flake pin advances in Phase B.
  - Delivering `ReviewExtensionContract.guidance` through Controller-owned
    channels (`help:docs` dynamic SDK/guidance appendix in
    `components/server-runtime/src/agent_api.rs`, scoped to the calling
    session's Machine active `ReviewExtension` packages) works immediately in
    Phase A without requiring static Machine MCP `INSTRUCTIONS` to know
    per-session plugins.
  - Pre-publishing `vasco 0.1.0` and `github 0.3.0` and adding `vasco` to target
    `machine-plugins.json` before activating upgraded Machines in Phase B avoids
    any Vasco availability gap during rollout.
- **Option B — Drop fallback unconditionally in Controller immediately.**
  Rejected: breaks Vasco spec review on all running Machines until every host
  takes a Machine maintenance restart.

## Decision & Invariants

### 1. Shared bounded review-recognizer schema in `cowboy-plugin-sdk` (`1.26.0`)

- New module `components/plugin-sdk/src/review_extension.rs` defines the
  authoritative signed contract types shared by `WorkspaceExtension` schema 3,
  `ReviewExtension` schema 1, Machine inventory, and Controller runtime:
  - `ReviewRecognizerKind`: `workspace_path | uri`
  - `ReviewVarClass`: `alnum_dash | hex64 | uint | slug | host_label | repo_segment`
    - `host_label`: lowercase ASCII alphanumeric/hyphen/dot host token (`<= 128`,
      no leading/trailing dot, no `..`)
    - `repo_segment`: `[A-Za-z0-9._-]+`, rejecting `.` and `..`, `<= 100` bytes
      (matches `src/workspace_extensions/runtime.rs::segment`)
  - `ReviewMatcherSegment`: `literal { value }` | `var { name, class, prefix?, suffix? }`
    (strictly one variable per segment)
  - `ReviewCompanionTokenKind`: `sha256_hex64`
  - `ReviewRecognizerSpec`: `id`, `label`, `kind`, `scheme?`, `segments`,
    `resource_kind`, `view_id?`, `companion_token?`
  - Hard validation bounds: `<= 16` recognizers per plugin, `<= 12` segments per
    recognizer, `<= 128` bytes per variable/literal, `<= 32` bytes per var name
    or affix, no control characters, no `/` inside segment values.
- `WorkspaceExtensionContract` (`components/plugin-sdk/src/workspace_extension.rs`):
  - Admits `schema_version` `1 | 2 | 3` (`schema_version == 3` requires
    `cowboy.plugin-sdk >= 1.26.0` and `release_schema == 8` so older Catalog
    readers skip it cleanly; `schema_version` `1 | 2` remain on
    `WORKSPACE_RELEASE_SCHEMA_VERSION = 3`).
  - Adds `#[serde(default, skip_serializing_if = "Vec::is_empty")] pub review_recognizers: Vec<ReviewRecognizerSpec>`.
  - Validation requires `schema_version >= 3` whenever `review_recognizers` is
    non-empty; every recognizer must have `kind == Uri`, `scheme == Some("https")`,
    a valid `view_id` matching a declared view in `self.views`, and unique IDs.
  - `PluginContractInventory::payload_range(PluginKind::WorkspaceExtension)` maps
    SDK `>= 1.26.0` -> max payload schema `3`.
- New `PluginKind::ReviewExtension` (`components/plugin-sdk/src/lib.rs`,
  `components/plugin-contract/schema.json`,
  `components/wire/src/machine_protocol/plugin_install.rs`,
  `components/provider-ui/`, `tools/publish-plugin-release.ts`,
  `tools/check-plugin-components.ts`):
  - `REVIEW_EXTENSION_RELEASE_SCHEMA_VERSION = 8`, `RELEASE_SCHEMA_VERSION = 8`.
  - `ReviewExtensionContract` (`schema_version: 1`, data-only, zero executables):
    - `id`, `version`, `display_name`, `description`, `supported_platforms`
    - `driver: ReviewDriverProtocol` (closed enum: `vasco_spec_v1`)
    - `recognizers: Vec<ReviewRecognizerSpec>` (non-empty, `<= 16`)
    - `approval: Option<ReviewApprovalTemplate>` (`prompt_template`,
      `relay_template`, each `<= 512` bytes, no control chars except `\n`,
      closed placeholder allowlist: `{{change_id}}`, `{{digest}}`, `{{doc_id}}`,
      `{{source_session_id}}`, `{{title}}`)
    - `guidance: Option<String>` (`<= 4096` bytes, no control chars except `\n`)
  - `PluginContractInventory::payload_range(PluginKind::ReviewExtension)` maps
    SDK `>= 1.26.0` -> `(1, 1)`.
  - Machine plugin store (`components/machine/src/machine_plugins/**`),
    wire protocol (`components/wire/src/machine_protocol/plugin_install.rs`),
    Controller plugin lifecycle (`components/server-plugins/**`), and
    `src/plugin_catalog.rs` (new read-only `resolve_workspace_extension` and
    `resolve_review_extension` accessors matching `resolve_mcp_server`) admit
    `PluginKind::ReviewExtension` as a data-only non-agent plugin alongside
    `MemoryBackend` and `CallProfile`.

### 2. First-party plugin packages (`plugins/github 0.3.0` and `plugins/vasco 0.1.0`)

- `plugins/github` bumps `0.2.22 -> 0.3.0` (`schema_version: 3`,
  `cowboy.plugin-sdk: 1.26.0`, packed at `release_schema: 8`) and declares two
  `review_recognizers`:
  - `github-pr`: `https://github.com/{owner:repo_segment}/{repo:repo_segment}/pull/{id:uint}`
    → `view_id: "pull-requests"`, `resource_kind: "pull_request"`, `label: "GitHub Pull Request"`
  - `github-issue`: `https://github.com/{owner:repo_segment}/{repo:repo_segment}/issues/{id:uint}`
    → `view_id: "issues"`, `resource_kind: "issue"`, `label: "GitHub Issue"`
- `plugins/vasco` (NEW `0.1.0`, `kind: "review_extension"`,
  `cowboy.plugin-sdk: 1.26.0`, `driver: "vasco_spec_v1"`, packed at
  `release_schema: 8`):
  - Declares two Vasco change-spec workspace-path recognizers using single-var
    segments (matching M1's grammar):
    - `vasco-change-spec-file`: `["specs", "changes", Var { name: "change_dir", class: "slug", prefix: "chg-" }, "spec.md"]` (`companion_token: "sha256_hex64"`)
    - `vasco-change-dir`: `["specs", "changes", Var { name: "change_dir", class: "slug", prefix: "chg-" }]` (`companion_token: "sha256_hex64"`) — normalized to `specs/changes/{change_dir}/spec.md` inside the `vasco_spec_v1` driver before worktree reads.
  - Inside `vasco_spec_v1`, `{{change_id}}` is derived strictly via
    `spec_review::model::change_id()` + `valid_change_id()` (full `chg-<id>`),
    never from unvalidated raw path substrings.
  - Declares `approval.prompt_template` (`"Approve Vasco spec {{change_id}} ({{digest}}): run `vasco spec approve {{change_id}} --digest={{digest}}`."`)
    and `approval.relay_template` (`"Approved delegated Vasco spec {{change_id}} (doc {{doc_id}}, session {{source_session_id}}, {{digest}}). Relay approval to the executor and instruct it to run `vasco spec approve {{change_id}} --digest={{digest}}`."`).
  - Declares concise `guidance` instructing agents to present Vasco change specs
    via `docs.present({ source: { kind: "resource", uri }, request_feedback: true })`.
- `components/registry.json` advances its active component release with
  `cowboy.plugin-sdk = 1.26.0`, updated `cowboy.plugin-contract` for
  `review_extension`, updated `plugins/*/plugin.json` manifests (required by
  `tools/check-plugin-components.ts` exact active-release equality), and updated
  `source_digest` entries for all plugins including `github` and `vasco`.

### 3. Durable `plugin_resource` storage (`migrations/0124` & `migrations/sqlite/0099`)

- PostgreSQL `migrations/0124_pinned_doc_plugin_resource.sql` and SQLite
  `migrations/sqlite/0099_pinned_doc_plugin_resource.sql`:
  - Widen `session_pinned_docs.source_kind` CHECK to
    `('vasco_spec', 'workspace_file', 'session_message', 'draft_ref', 'plugin_resource')`.
  - Add four nullable columns: `resource_plugin_id TEXT`, `resource_kind TEXT`,
    `resource_uri TEXT`, `resource_key TEXT`.
  - Add `CHECK (source_kind <> 'plugin_resource' OR (resource_plugin_id IS NOT NULL AND resource_kind IS NOT NULL AND resource_uri IS NOT NULL AND resource_key IS NOT NULL))`.
  - SQLite performs a clean table rebuild preserving every existing row,
    index, and constraint; `src/migration_policy.rs` adds populated
    pre-migration fixture test
    `sqlite_pinned_doc_plugin_resource_migration_preserves_rows_and_enforces_constraint`
    (`req-6d2w4d`) and registers both SHA-256 digests.
- `components/store/src/store/session_pinned_docs.rs` adds
  `PinnedDocSourceKind::PluginResource` and the four `Option<String>` fields on
  `SessionPinnedDoc` and `PinnedDocInput`, verified by explicit contract twins
  `sqlite_pinned_docs_plugin_resource` and `postgres_pinned_docs_plugin_resource`
  (written as explicit `#[tokio::test]` functions so Vasco static anchor checks
  resolve them directly).

### 4. Controller plugin-driven resolution, GitHub reader, and guidance delivery

- Controller resolves active review plugins for a session's execution Machine by
  intersecting the Machine's reported active `PluginInventory` with verified
  packages via `state.plugin_catalog.resolve_workspace_extension(...)` and
  `resolve_review_extension(...)`:
  - Active `WorkspaceExtension` packages contribute `review_recognizers`.
  - Active `ReviewExtension` packages contribute `recognizers`, `driver`,
    `approval` templates, and `guidance`.
  - `GET /api/review-recognizers?session_id=<id>` returns recognizers strictly
    from the target session's Machine active plugin set (with the pre-upgrade
    `< 8` bridge when the Machine's attested `max_release_schema < 8`). When
    legacy PWA clients call `GET /api/review-recognizers` without `session_id`,
    Controller returns the deduplicated union of active recognizers across the
    authenticated user's online Machines (falling back to the pre-upgrade `< 8`
    bridge if any online Machine is `< 8`) so un-reloaded M1 PWAs do not break.
- `docs.present({ source: { kind: "resource", uri } })`:
  - Evaluates active recognizers (Plugin over Core precedence; multi-plugin
    overlap fails closed with an explicit disambiguation error).
  - When matched by a `WorkspaceExtension` recognizer (e.g. `github-pr` /
    `github-issue`): Controller resolves the session's workspace remotes via
    Machine `Operation::Inventory` and matches `{owner}/{repo}` case-insensitively
    against a configured remote on that session's workspace. If no configured
    remote matches, presentation fails closed with an explicit error (never
    escaping the session's workspace remotes). Otherwise Controller calls the
    existing Machine `workspace_extensions` `Operation::Read` for the matched
    remote name, bound `view_id`, and extracted `{id}`, formats a deterministic
    Markdown snapshot (title, canonical URL, state, metadata table, body),
    persists a `PinnedDocSourceKind::PluginResource` pin (`resource_plugin_id`,
    `resource_kind`, `resource_uri`, `resource_key`), and projects
    `review_projection` with `verification: { canonical_digest: None, canonical_digest_kind: None, approvable: false, blocked_reason: Some("read_only_resource") }`
    and `approval_action: None`.
  - When matched by an active `ReviewExtension` with `driver: vasco_spec_v1`:
    Controller normalizes directory matches (`vasco-change-dir`) to
    `specs/changes/{change_dir}/spec.md`, runs Vasco spec inspection over the
    session's worktree, builds `review_projection` using the plugin package's
    signed `approval` templates (interpolating only validated allowlisted
    variables), and gates `GET /api/sessions/{id}/specs` on active
    `vasco_spec_v1` for upgraded Machines (`max_release_schema >= 8`).
- Core agent guidance & executor contract:
  - `help:docs` (`components/server-runtime/src/agent_api.rs`) dynamically
    appends active `ReviewExtensionContract.guidance` from the calling session's
    Machine active plugins (and omits Vasco guidance on upgraded Machines where
    `plugins/vasco` is not installed).
  - `components/server-agent-api/src/server/agent_api/control/delegate.rs`
    advances the executor contract to `EXECUTOR_CONTRACT_V4` /
    `EXECUTOR_CONTRACT_V4_GOAL` (recording `contract: "v4"` and pinning its
    SHA-256) in lockstep with `docs/sessions-delegate.md`.
  - `src/agent_mcp.rs` replaces Vasco-specific `Git specs (specs/…)` copy in
    static `INSTRUCTIONS` with plugin-agnostic reviewable-resource wording, and
    `src/cowboy_skills_catalog/{dispatch-plan,prepare-delegation}/` syncs with
    `EXECUTOR_CONTRACT_V4` (these Machine-side files take effect in Phase B when
    the worker pin advances; Controller-side `help:docs` guidance works in Phase A).

### 5. Web `plugin_resource`, closed kind whitelists & recognizer updates

- `web/src/api/upgradesApi.ts` and `web/src/pluginInstallation.ts`: admit
  `"review_extension"` in closed `plugin_kind` validators so Upgrades & Rollouts
  dashboard and plugin installation handle `plugins/vasco` cleanly.
- `web/src/api/pinnedDocsApi.ts`: admits `source_kind: "plugin_resource"`,
  optional `resource_plugin_id` / `resource_kind` / `resource_uri` /
  `resource_key`, and `var_class: "repo_segment" | "host_label"`.
- `web/src/desktop/docReview/reviewRecognizers.ts`: matches `repo_segment` and
  `host_label` segments and scans `https://` URLs (such as GitHub PR/Issue URLs)
  within the existing 64 KiB scan budget.
- `web/src/desktop/docReview/reviewSnapshot.ts` & `web/src/pinnedDocs/model.ts`:
  renders `plugin_resource` pins in the existing closed Markdown review shell
  with resource provenance badge, canonical external link, and read-only lock
  when `approval_action` is null.
- `web/src/pinnedDocs/useReviewRecognizers.ts` & `TranscriptReviewChips.tsx`:
  fetches `/api/review-recognizers?session_id=<id>` scoped to the active session
  (cached by `session_id` so switching sessions across Machines with different
  plugin sets updates chips immediately); clicking a recognized external URL
  chip opens its matching existing pin or calls
  `POST /api/sessions/{id}/pinned-docs` (`source: { kind: "resource", uri }`)
  and opens the resulting pin in the review shell.

## Migration / Compatibility

- **Database**: `0124` (PostgreSQL) and `0099` (SQLite) are additive for
  existing rows and enforce `plugin_resource` non-null identity fields in-table.
- **Catalog Rollback Safety**: Because `github 0.3.0` (`WorkspaceExtension`
  schema 3) and `vasco 0.1.0` (`ReviewExtension` schema 1) both carry
  `release_schema: 8`, older Controller and Machine Catalog readers
  (`max_release_schema <= 7`) cleanly skip them during rollback.
- **SDK 1.26.0 / Retained-Worker Window**:
  - Bumping `cowboy-plugin-sdk` to `1.26.0` and updating `plugins/*/plugin.json`
    + `components/wire/.../plugin_install.rs` + `Cargo.toml`/`Cargo.lock` makes
    `retained-worker-interface-compatible` `false` until the `cowboy-workers`
    flake input advances in Phase B.
  - **Operational invariant**: Between Phase A merge and Phase B completion,
    do **not** publish new plugin releases built from post-1.26.0 `main` (old
    Machines running SDK 1.25.1 would reject them with `PluginSdkUnsupported`),
    and note that resident Machine `host-release`/`writer-host-release` hotfixes
    require advancing `cowboy-workers` first.
- **Rollout phases**:
  - **Phase A (Controller + Web — immediate post-merge)**: Build and activate
    `.#cowboy-controller-release` and `.#cowboy-web-release` on `hawk`. Zero
    Machine restart; pre-upgrade Machines (`max_release_schema < 8`) continue
    operating via the rolling-upgrade bridge.
  - **Phase B (Machine + Plugin publication/converge — separate explicit
    maintenance boundary)**:
    1. Publish signed `vasco 0.1.0` and `github 0.3.0` to the catalog and add
       `vasco` to target `machine-plugins.json` (`hawk`, `falcon`) **before**
       restarting Machines so there is zero Vasco blackout window.
    2. Advance the `cowboy-workers` flake pin with separate maintenance
       acceptance.
    3. Build and activate **`.#cowboy-machine-writer-host-release`** on
       deletion-writer targets (`hawk`) and `.#cowboy-machine-host-release` on
       read-only targets (never `.#cowboy-machine-release` on writer hosts).
    4. Run `cowboy operator converge --apply` on upgraded Machines to activate
       `vasco 0.1.0` and `github 0.3.0`.
    Do **not** execute Phase B automatically during Phase A.

## Delegation Plan (Codex Sol Waves)

### Wave 1 (Parallel, disjoint owned paths, base = approved checkpoint commit)

```text
id: t1
goal: Extend cowboy-plugin-sdk (1.26.0) with bounded ReviewRecognizerSpec, WorkspaceExtension schema 3 (release_schema 8), and data-only PluginKind::ReviewExtension (release_schema 8); wire wire/Machine/server-plugins/plugin_catalog/provider-ui/plugin-pack/publish-tool/registry; update all plugins/*/plugin.json to SDK 1.26.0, bump plugins/github to 0.3.0, and add plugins/vasco 0.1.0.
owns:
  - components/plugin-sdk/**
  - components/plugin-contract/schema.json
  - components/wire/src/machine_protocol/plugin_install.rs
  - components/registry.json
  - Cargo.toml, Cargo.lock, workspace Cargo.toml version pins for cowboy-plugin-sdk
  - src/plugin_catalog.rs
  - components/provider-ui/src/pluginKinds.ts, components/provider-ui/src/index.ts, components/provider-ui/validate-packages.ts
  - components/machine/src/machine_plugins/**, components/machine/src/machine_plugins.rs
  - components/server-plugins/**
  - src/workspace_extensions.rs, src/workspace_extensions/**
  - plugins/*/plugin.json
  - plugins/github/contract.json
  - plugins/vasco/** (new)
  - tools/check-plugin-components.ts, tools/check-plugin-components_test.ts, tools/publish-plugin-release.ts
  - components/integration-tests/src/server/telemetry_binding/resolution/tests/reader_conformance/**
depends_on: []
context:
  - specs/changes/chg-wh6gjz-plugin-review-extensions/spec.md (Decision & Invariants §§1-2)
  - components/plugin-sdk/src/workspace_extension.rs, session_extension.rs, lib.rs
  - components/wire/src/machine_protocol/plugin_install.rs
  - src/plugin_catalog.rs
  - components/machine/src/machine_plugins/extensions.rs
  - plugins/github/plugin.json, plugins/github/contract.json, plugins/review/plugin.json
decided:
  - Bump cowboy-plugin-sdk to 1.26.0; RELEASE_SCHEMA_VERSION = 8, REVIEW_EXTENSION_RELEASE_SCHEMA_VERSION = 8.
  - WorkspaceExtension schema 3 requires release_schema == 8 and SDK >= 1.26.0; keep schema 1|2 on release_schema == 3.
  - ReviewExtension is data-only (release_schema == 8, zero executable artifacts), closed driver enum { VascoSpecV1 }, single-var-per-segment recognizers, closed approval placeholder allowlist.
  - Expose read-only resolve_workspace_extension and resolve_review_extension accessors on PluginCatalog matching resolve_mcp_server.
  - Update all plugins/*/plugin.json and components/registry.json active release + source digests so check-plugin-components, publish-plugin-release tests, and provider-build-check pass cleanly.
verify:
  - nix develop -c just plugin-check
  - nix develop -c just provider-build-check
  - nix develop -c just test-rust-filter -E 'package(cowboy-plugin-sdk) | test(machine_plugins) | test(workspace_extensions) | test(plugin_catalog) | test(plugin_install)'
  - nix develop -c just clippy
stop_only_if:
  - Component registry archive rules require an unexpected schema migration beyond active_release update, or any plugin manifest update breaks check-plugin-components in a way not covered by the spec.
executor: codex/sol-6-2-max — cross-crate SDK/wire/registry/Machine contract changes with strict schema validation.
```

```text
id: t2
goal: Add additive plugin_resource storage (PG 0124 + SQLite 0099 table rebuild with non-null CHECK constraint), migration_policy checksums + populated pre-migration fixture, Store SQLite/PostgreSQL parity tests, and minimal compile-safe shims in pinned_docs so Wave 1 builds cleanly standalone.
owns:
  - migrations/0124_pinned_doc_plugin_resource.sql (new)
  - migrations/sqlite/0099_pinned_doc_plugin_resource.sql (new)
  - src/migration_policy.rs
  - components/store/src/store/session_pinned_docs.rs
  - components/store/src/store/session_pinned_docs/queries.rs
  - components/store/src/store/session_pinned_docs/tests.rs
  - components/server-runtime/src/server/pinned_docs/resources.rs (minimal PluginResource match-arm shim only)
  - components/server-runtime/src/server/pinned_docs/source.rs (minimal PluginResource match-arm + None field shims only)
depends_on: []
context:
  - specs/changes/chg-wh6gjz-plugin-review-extensions/spec.md (Decision & Invariants §3)
  - specs/domains/durable-store.md (req-6d2w4a, req-6d2w4d, req-6d2w4e)
  - migrations/0118_session_pinned_docs.sql, migrations/sqlite/0093_session_pinned_docs.sql
  - migrations/0123_pinned_doc_request_feedback.sql, migrations/sqlite/0098_pinned_doc_request_feedback.sql
decided:
  - Widen source_kind CHECK to include 'plugin_resource'; add nullable resource_plugin_id, resource_kind, resource_uri, resource_key plus CHECK (source_kind <> 'plugin_resource' OR (resource_plugin_id IS NOT NULL AND resource_kind IS NOT NULL AND resource_uri IS NOT NULL AND resource_key IS NOT NULL)).
  - SQLite rebuild preserves every existing row, index, and foreign key; prove with populated pre-migration fixture sqlite_pinned_doc_plugin_resource_migration_preserves_rows_and_enforces_constraint in src/migration_policy.rs.
  - Add explicit async fn sqlite_pinned_docs_plugin_resource and ignored postgres_pinned_docs_plugin_resource (not macro-only) so Vasco static anchor checks resolve them.
  - Add minimal compile-safe PluginResource match arms / None field initializers in pinned_docs/{resources,source}.rs so t2 compiles and passes clippy independently of t3.
verify:
  - nix develop -c just test-rust-filter -E 'test(migration_policy) | test(pinned_docs)'
  - nix develop -c just test-postgres
  - nix develop -c just clippy
stop_only_if:
  - An existing applied migration conflicts with sequence numbers 0124 / 0099.
executor: codex/sol-6-2-medium — focused, well-specified store schema and parity migration.
```

### Wave 2 (Parallel, disjoint owned paths, base = Wave 1 integration commit)

```text
id: t3
goal: Drive Controller recognizers, GitHub WorkspaceExtension resource snapshots, Vasco driver/templates, and help:docs guidance strictly from active Machine plugins (with < 8 pre-upgrade bridge); remove Vasco copy from src/agent_mcp.rs; promote EXECUTOR_CONTRACT_V4 cleanly with synced docs and built-in skills.
owns:
  - components/server-runtime/src/server/pinned_docs.rs, components/server-runtime/src/server/pinned_docs/**
  - components/server-runtime/src/server/spec_review.rs, components/server-runtime/src/server/spec_review/**
  - components/server-runtime/src/agent_api.rs
  - components/server-agent-api/src/server/agent_api/control/delegate.rs
  - src/agent_mcp.rs
  - src/cowboy_skills_catalog/dispatch-plan/**, src/cowboy_skills_catalog/prepare-delegation/**
  - docs/sessions-delegate.md
depends_on: [t1, t2]
context:
  - specs/changes/chg-wh6gjz-plugin-review-extensions/spec.md (Decision & Invariants §4)
  - components/server-runtime/src/server/pinned_docs/resources.rs, source.rs, detail.rs, http.rs
  - components/server-code/src/server/workspace_extensions.rs
  - src/plugin_catalog.rs (resolve_workspace_extension, resolve_review_extension from t1)
  - components/server-agent-api/src/server/agent_api/control/delegate.rs
decided:
  - Intersect session Machine active PluginInventory with verified packages via state.plugin_catalog; upgraded Machines (max_release_schema >= 8) have zero Vasco fallback when plugins/vasco is absent.
  - Legacy GET /api/review-recognizers without session_id returns the deduplicated union of active recognizers across the user's online Machines (with < 8 bridge if any online Machine is < 8).
  - GitHub PR/Issue URLs presented via docs.present { kind: "resource", uri } match {owner}/{repo} case-insensitively against the session workspace's configured remotes (fail closed if unmatched), read through Machine workspace_extensions Operation::Read, format a deterministic Markdown snapshot, persist PinnedDocSourceKind::PluginResource, and project ReviewProjection with verification.approvable = false, blocked_reason = Some("read_only_resource"), approval_action = None.
  - Vasco driver normalizes vasco-change-dir to specs/changes/{change_dir}/spec.md, derives {{change_id}} via spec_review::model::change_id() + valid_change_id(), and interpolates ReviewExtensionContract.approval templates using only validated allowlisted variables.
  - Deliver active ReviewExtensionContract.guidance dynamically through help:docs in components/server-runtime/src/agent_api.rs (scoped to calling session's Machine).
  - Promote executor contract unconditionally to EXECUTOR_CONTRACT_V4 / EXECUTOR_CONTRACT_V4_GOAL (contract: "v4", pinned SHA-256) synced with docs/sessions-delegate.md and src/cowboy_skills_catalog/{dispatch-plan,prepare-delegation}/.
  - Respect structure-check limits (1500 lines/file, 150 lines/fn) and module-layers ratchet.
verify:
  - nix develop -c just test-rust-filter -E 'test(pinned_docs) | test(spec_review) | test(delegate) | test(review_recognizers) | test(agent_mcp)'
  - nix develop -c just structure-check
  - nix develop -c just clippy
stop_only_if:
  - Machine workspace_extensions Operation::Read cannot return a PR/Issue detail body or remote inventory without adding a new wire operation outside t3's owned paths.
executor: codex/sol-6-2-max — multi-module Controller plugin resolution, GitHub RPC snapshotting, and rolling-upgrade gating.
```

```text
id: t4
goal: Admit review_extension in Web Upgrades/installation whitelists, support plugin_resource pins, repo_segment/host_label URL recognizers, session-scoped recognizer refresh, and click-to-present/open external URL chips in Web UI.
owns:
  - web/src/api/upgradesApi.ts
  - web/src/pluginInstallation.ts
  - web/src/api/pinnedDocsApi.ts, web/src/api/pinnedDocsApi.test.ts
  - web/src/desktop/docReview/reviewRecognizers.ts
  - web/src/desktop/docReview/reviewSnapshot.ts, web/src/desktop/docReview/reviewSnapshot.test.ts
  - web/src/pinnedDocs/model.ts, web/src/pinnedDocs/useReviewRecognizers.ts, web/src/pinnedDocs/TranscriptReviewChips.tsx
  - web/src/pinnedDocs/MobilePinnedDocSheet.tsx, web/src/pinnedDocs/pinnedDocs.test.ts
depends_on: [t1, t2]
context:
  - specs/changes/chg-wh6gjz-plugin-review-extensions/spec.md (Decision & Invariants §5)
  - web/src/api/upgradesApi.ts, web/src/pluginInstallation.ts
  - web/src/api/pinnedDocsApi.ts, web/src/desktop/docReview/reviewRecognizers.ts
  - web/src/pinnedDocs/TranscriptReviewChips.tsx, web/src/pinnedDocs/useReviewRecognizers.ts
decided:
  - Never touch web/src/App.tsx; stay within closed Core Markdown review shell (no visual redesign).
  - Admit "review_extension" in upgradesApi.ts and pluginInstallation.ts closed plugin_kind checks.
  - Cache GET /api/review-recognizers?session_id=<id> keyed by session_id so switching sessions across Machines with different plugin sets updates chips immediately.
  - Clicking an external URL review chip opens the matching pinned doc if already pinned, or calls POST /api/sessions/{id}/pinned-docs with { source: { kind: "resource", uri } } and opens the resulting pin.
  - Keep existing fallback so unknown future source_kind/state values still degrade safely to read-only.
verify:
  - nix develop -c just test-web
  - nix develop -c just typecheck
  - nix develop -c just structure-check
  - nix develop -c just build-web
stop_only_if:
  - A Web change would require modifying web/src/App.tsx or adding a new visual surface outside existing review shells.
executor: codex/sol-6-2-medium — non-visual TypeScript API, recognizer matcher, whitelist, and chip action wiring.
```

## Delta

### MODIFIED req-rr1c01 @ sha256:5a31766e9a5a: Core review shell is plugin-agnostic

Matrix Core owns the generic reviewable-resource contract (`ResourceRef`,
declarative recognizers, additive `review_projection` with `lifecycle`,
`verification`, and `approval_action`, closed Core renderers, and legacy wire
compatibility). Neither Core nor Web shells dispatch on a Plugin ID or
synthesize tool-specific path regexes or CLI approval commands. On Machines
supporting `PluginKind::ReviewExtension` (`max_release_schema >= 8`),
uninstalled or inactive Plugins contribute zero recognizers, evaluation calls,
UI affordances, or agent guidance; pre-upgrade Machines (`< 8`) retain a
bounded rolling-upgrade compatibility bridge until upgraded.

- Legacy wire `state` and `source_kind` fields remain compatible while
  `plugin_resource` and additive `review_projection` carry generalized
  resource metadata; upgraded Web validators degrade unknown future values to
  read-only display rather than failing the list or detail view.

Source: `components/server-runtime/src/server/pinned_docs/resources.rs`,
`components/server-runtime/src/agent_api.rs`, `src/agent_mcp.rs`,
`web/src/api/pinnedDocsApi.ts`, `web/src/desktop/docReview/reviewSnapshot.ts`.

- Verified-by: `test:web/src/api/pinnedDocsApi.test.ts::unknown future source_kind and state degrade safely to read-only`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::approval uses the pinned server digest, never the content/annotation hash`
- Verified-by: `test:components/server-runtime/src/server/pinned_docs/tests.rs::gated_vasco_driver_emits_zero_recognizers_when_unavailable`

### MODIFIED req-rr1c02 @ sha256:fd7009b20124: Declarative recognizers with authoritative verification

Active Plugins (`WorkspaceExtension` schema 3 and `ReviewExtension` schema 1)
declare bounded, data-only URI or workspace-path matchers in signed packages
(no executable code or arbitrary regex; bounded recognizer and segment counts,
one variable per segment, closed variable character classes including
`repo_segment` and `host_label`, and bounded message scan budget). Specific
active Plugin matchers take precedence over Core's generic `workspace_file`
fallback; overlapping matchers between distinct Plugins fail closed to explicit
disambiguation. Web renders clickable session-scoped review affordances from
advertised matchers, while Controller and Machine perform all authorization,
reads, and canonical digest/state derivation. When a transcript message quotes
a verification digest alongside a recognized reference, approval is blocked
unless the Controller-derived `canonical_digest` matches it verbatim.

Source: `components/plugin-sdk/src/review_extension.rs`,
`components/server-runtime/src/server/pinned_docs/resources.rs`,
`web/src/desktop/docReview/reviewRecognizers.ts`,
`web/src/pinnedDocs/TranscriptReviewChips.tsx`.

- Verified-by: `test:components/server-runtime/src/server/pinned_docs/tests.rs::declarative_recognizers_enforce_bounds_precedence_and_plugin_conflict`
- Verified-by: `test:web/src/desktop/docReview/reviewSnapshot.test.ts::quoted transcript digest mismatch blocks approval and shows warning`
- Verified-by: `test:web/src/pinnedDocs/pinnedDocs.test.ts::delegated reviews project into palette Delegated group and transcript scanner recognizes advertised patterns`

### MODIFIED req-rr1c05 @ sha256:dcb3b5c8b6f2: Universal resource presentation and DB-only pending notices

`docs.present` admits `{ kind: "resource", uri }` references alongside Core
document kinds (resolving both active `ReviewExtension` workspace resources and
active `WorkspaceExtension` external URL resources such as GitHub PRs/Issues)
while preserving legacy `vasco_spec` wire compatibility, and persists
`request_feedback` on `session_pinned_docs` atomically.
`EXECUTOR_CONTRACT_V4` and `EXECUTOR_CONTRACT_V4_GOAL` instruct Executors in
tool-agnostic terms: when the brief or repository policy requires human
approval of a reviewable deliverable, present it via `docs.present` before
stopping with `needs_context` naming the `doc_id`, and execute explicit
planner-relayed approvals citing `doc_id` and digest. `peer_notices` appends a
DB-only `pending_reviews` line for active agent-presented child pins with
`request_feedback = TRUE` without performing Machine worktree I/O or evaluator
calls.

Source: `components/server-runtime/src/server/pinned_docs/source.rs`,
`components/server-runtime/src/server/peer_notices/pending.rs`,
`components/server-agent-api/src/server/agent_api/control/delegate.rs`.

- Verified-by: `test:components/server-runtime/src/server/pinned_docs/tests.rs::delegated_reviews_authorize_direct_planner_only_and_preserve_active_spec`

### ADDED req-rr1c06: Signed data-only ReviewExtension and WorkspaceExtension review contracts

Matrix Plugins declare review capabilities exclusively through signed,
executable-free contracts validated by `cowboy-plugin-sdk` (`>= 1.26.0`):

- `PluginKind::ReviewExtension` (`release_schema: 8`, payload schema 1) binds a
  closed driver protocol (`vasco_spec_v1`), bounded declarative recognizers,
  optional approval templates restricted to an allowlist of validated
  placeholders (`{{change_id}}`, `{{digest}}`, `{{doc_id}}`,
  `{{source_session_id}}`, `{{title}}`), and optional bounded agent guidance
  (`<= 4096` bytes) delivered dynamically via Controller-owned channels.
  `plugins/vasco` ships as an installable first-party `ReviewExtension` package.
- `WorkspaceExtensionContract` schema 3 (`release_schema: 8`) adds optional
  `review_recognizers` binding `https` URI matchers to declared repository
  views. `plugins/github` (`0.3.0`) declares GitHub Pull Request and Issue URL
  recognizers without shipping executable code.

Source: `components/plugin-sdk/src/review_extension.rs`,
`components/plugin-sdk/src/workspace_extension.rs`,
`plugins/vasco/contract.json`, `plugins/github/contract.json`.

- Verified-by: `check:plugin-check`
- Verified-by: `check:provider-build-check`

### ADDED req-rr1c07: Durable plugin_resource pins with external Markdown snapshotting

External reviewable resources presented via `docs.present { kind: "resource", uri }`
persist as `source_kind = 'plugin_resource'` rows in `session_pinned_docs` with
non-null `resource_plugin_id`, `resource_kind`, `resource_uri`, and
`resource_key` metadata (enforced by an in-table CHECK constraint on both
PostgreSQL and SQLite), retaining single-owner session scoping,
content-addressed Markdown snapshots, annotations, sidebar promotion, and
detached retention. Controller reads external resources strictly through the
originating session's Machine extension RPC (never via direct Controller network
fetches), matches `{owner}/{repo}` case-insensitively against the session
workspace's configured remotes, formats a deterministic Markdown snapshot,
and fails closed when the target plugin is inactive or the URL escapes the
workspace's authorized repository remotes.

Source: `migrations/0124_pinned_doc_plugin_resource.sql`,
`migrations/sqlite/0099_pinned_doc_plugin_resource.sql`,
`components/store/src/store/session_pinned_docs.rs`,
`components/server-runtime/src/server/pinned_docs/source.rs`.

- Verified-by: `check:test-postgres`
- Verified-by: `check:test-rust`

### MODIFIED req-6d2w4d @ sha256:d76f54cd36cc: Data-preserving migrations carry a fixture

A SQLite migration that rebuilds a table, narrows a constraint or rewrites
retired values must be proven against a populated pre-migration database.
Existing rows survive, and the new constraints are enforced afterwards.

- Verified-by: `test:src/migration_policy.rs::sqlite_generic_provider_actions_migration_preserves_rows_and_accepts_plugin_ids`
- Verified-by: `test:src/migration_policy.rs::sqlite_passkey_frequency_migration_tightens_retired_values`
- Verified-by: `test:src/migration_policy.rs::sqlite_session_auth_method_migration_preserves_legacy_sessions`
- Verified-by: `check:test-rust`

## Verification

- Verified-by: `check:check-compact`
- Verified-by: `check:plugin-check`
- Verified-by: `check:provider-build-check`
- Verified-by: `check:test-postgres`
