# Antigravity: sign in once, use on every Machine, and run natively on Hawk

Status: approved by the owner on 2026-12-05. Executors start from the commit that adds this file on branch `task/antigravity-login-once`.

## Owner decisions (2026-12-05)

- **D1 Sign in once for every Machine.** Antigravity named accounts become vault-backed like Codex and Grok: the credential lives in the Controller vault and is delivered to every admitted Machine; refresh uses the existing compare-and-swap. This replaces the rule in `docs/requirements.md` that Antigravity credentials never leave the sign-in Machine.
- **D2 No new sign-in.** The existing native login of account Husky on OVH is migrated into the vault. The owner must not be asked to sign in again.
- **D3 Native agy on Hawk with Codex/Claude parity.** `direct-native` runs `agy` as the Machine user in the session worktree with its own native tools. No extra isolation (owner explicitly rejected it). Only one Antigravity account is used.
- **D4 Claude stays on OVH only.** Nothing in this work may change `claude-code` placement; `--provider-runtime-machine claude-code=ovh` stays exactly as is.

## Non-goals

The supervisor work on branch `task/antigravity-supervisor` (paused). Darwin. Changing Antigravity remote modes beyond what vault-backed credentials require.

## Facts

- `plugins/antigravity/provider.json` already declares a portable twin: `google-account` (no `native_identity`) matches `google-subscription` (executor and `required_bundle_keys`), `portable_schema: antigravity-auth-v1`, `refresh: compare_and_swap`, `credential_files.oauth_token = .gemini/antigravity-cli/antigravity-oauth-token`.
- What blocks it: `NATIVE_ONLY_PROVIDERS` / `NAMED_ONLY_PROVIDERS` in `components/wire/src/provider_account.rs` (~357, 363) and `portable_credentials_allowed` (~407-417, test ~515-560); `login_storage` native branch (`components/server-accounts/src/server/provider_accounts/login.rs` ~60-100); `portable_account_scope` (`src/provider_catalog.rs` ~371); Machine candidate guard (`components/machine/src/machine_plugins/auth_candidate.rs` ~133-137).
- Vault path: capture `auth_export.rs` / `read_portable_bundle`; commit `provider_accounts/login/candidate.rs` ~84-97, `store/provider_service/portable_accounts.rs` ~20-24 (`commit_account`, already mentions migrated native profiles); delivery `deliveries.rs`, `portable.rs` `reconcile_machine`; refresh `portable/refresh.rs`, Machine `auth_refresh.rs`; usage/reset/renew commands `CollectPortableUsage` / `ConsumePortableReset` / `RenewPortableCredential`; admission `registration.rs` ~21-50, `src/remote_runtime/native_admission.rs` ~28-56.
- Existing natively registered sessions keep their native binding.
- `direct-native` is refused in `components/provider-runtime/packages/antigravity-acp/launch.mjs` and colocated launch is refused with `colocated_admission_unavailable` (t1); t1-t4 of `docs/phase2-remaining-execution-plan.md` provide colocated worktree preparation, serialized admission (off by default), direct-native enforcement and pins.
- Hawk Controller runs with `--provider-runtime-machine claude-code=ovh --provider-runtime-machine antigravity=ovh` (Columbus `machines/hawk/nixos/services/cowboy/default.nix` ~600).

## Tasks

### p1 — Vault-backed Antigravity login and migration of the existing native login

```text
goal: Antigravity named accounts use the portable/vault path (sign-in, delivery to every admitted Machine, CAS refresh,
      portable usage/reset/renew), and an operator action migrates an existing native login into the vault without a new
      sign-in.
owns: components/wire/src/provider_account.rs (+tests), components/server-accounts/** (login storage, candidate,
      portable, registration, a new migration operation), components/store/src/provider_service/**,
      components/machine/src/machine_plugins/{auth_candidate.rs,auth_export.rs,auth_refresh.rs,native_usage*,
      portable usage paths}, components/machine/src/machine_cli/command_provider_auth.rs (call sites), src/provider_catalog.rs,
      src/remote_runtime/native_admission.rs, the Agent API / CLI entry for the migration (components/server-agent-api/**,
      components/cli/** as needed, contracts/agent-api-coverage.json), docs/requirements.md (Antigravity custody section),
      docs/agent-api.md, docs/architecture/04-providers.md
decided:
  - Remove antigravity from NATIVE_ONLY_PROVIDERS; keep it in NAMED_ONLY_PROVIDERS (no default account). New sign-ins of an
    Antigravity account produce a NamedLogin in the account vault (same as Codex/Grok).
  - Migration operation `accounts.promote_native_login {account_id, machine_id}` (owner-only, idempotent by operation id):
    the Controller asks that Machine to read the account's existing native home credential files with the existing
    `read_portable_bundle` logic for the portable twin method `google-account`, validates the bundle with the signed probe
    like a refresh, and commits it with `commit_account` at a generation above every native generation of the account.
    The native home on the source Machine is left untouched. Gate the Machine command with a new protocol version.
  - Portable usage/reset/renew for Antigravity run the same `agy-proxy --cowboy-usage` command the native collector uses,
    against the projected portable home.
  - Existing native-bound sessions keep working; new sessions on any admitted Machine use the vault credential.
  - Update docs/requirements.md to state the owner's 2026-12-05 decision (vault-backed Antigravity, sign in once).
verify: nix develop -c just test-rust-filter provider_account; nix develop -c just test-rust-filter portable;
        nix develop -c just test-rust-filter antigravity; nix develop -c just test-postgres;
        nix develop -c just structure-check; nix develop -c just docs-index-check; foreground nix develop -c just check-compact
stop_only_if: the signed probe cannot validate an Antigravity bundle without a provider-sdk/plugin change (report).
```

### p2 — Native agy on Hawk

```text
goal: An Antigravity session placed on Hawk runs agy natively (direct-native) in its session worktree with native tools,
      using the account credential delivered by p1, with Codex/Claude-parity trust.
owns: components/provider-runtime/packages/antigravity-acp/** and antigravity-launch/**, plugins/antigravity/provider.json
      (signed direct-native launch profile), components/registry.json + worker-registry-input.json + plugin version bumps
      (one component release), the colocated preparation writer and launch admission in components/server-runtime/**,
      src/supervisor.rs, src/supervisor/session_lifecycle.rs, components/machine/src/machine_broker/worker_launch.rs,
      src/worker/execution_launch.rs, docs/execution-environments.md, docs/architecture/04-providers.md (Antigravity modes)
decided:
  - Placement: when an Antigravity session's runtime Machine equals its development Machine (Hawk), it is direct-native;
    otherwise the existing split-execution path on OVH is unchanged.
  - Session creation for direct-native writes ColocatedPendingV1 (resolve the source path alias on the Machine first);
    the t1 driver prepares the worktree; once finalized, launch admission accepts it (remove colocated_admission_unavailable
    for finalized direct-native bindings only) and the worker launches the direct-native profile with cwd = worktree.
  - launch.mjs accepts --cowboy-execution-mode=direct-native; t3 enforcement applies; serialized admission stays off
    (single account, owner decision).
  - Do not touch claude-code placement or any remote-mode behaviour.
verify: nix develop -c just provider-antigravity-check; nix develop -c just provider-runtime-scripts;
        nix develop -c just test-rust-filter colocated; nix develop -c just plugin-check; nix develop -c just structure-check;
        foreground nix develop -c just check-compact
stop_only_if: never; record any gap in the report.
```

### p3 — Columbus placement (dispatcher)

Add `--provider-runtime-machine antigravity=hawk` next to `antigravity=ovh` in `machines/hawk/nixos/services/cowboy/default.nix`; `claude-code=ovh` unchanged.

## Release and acceptance (dispatcher)

Merge p1+p2, foreground `check-compact`, push Matrix `main`. Release Controller and Web; the Machine release needs the worker-pin maintenance boundary (owner approval requested separately with its impact). Activate the Columbus change. Run `accounts.promote_native_login` for Husky from OVH, then verify: a Hawk direct-native session and an OVH split session both work, usage refresh works, and no sign-in was requested.
