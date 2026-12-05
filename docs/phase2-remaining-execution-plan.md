# Phase 2 remaining execution plan

Status: proposed (2026-12-05). Parent design: [phase2-antigravity-direct-tasks-acpv2-plan.md](phase2-antigravity-direct-tasks-acpv2-plan.md) (Rev 4 + §3.8 amendment). This document turns the remaining §3–§4 work into executor tasks. Where the two disagree, the parent design's safety rules win and the executor stops (see `stop_only_if`).

## Goal

Finish all Phase 2 work that the §3.8 single-account amendment allows locally, with `direct-native` still refused at launch, so that only owner-gated live acceptance remains:

- Colocated binding: Machine worktree preparation and attestation, Controller recovery and publication (§3.4).
- Single-account serialized admission in the Machine broker (§3.8).
- Antigravity Provider enforcement: bound approvals, plan-mode refusal, hook-configuration validation, Tier A/B policy, start-correlated worker pins (§3.3, §3.5, §3.6).
- Capability-gated MCP help demotion, repeated runtime-machine flag validation (§3.7).
- Darwin Gate 2 (per-OS, per-operation policy) and Gate 4 (explicit MCP capability attestation) (§4.2, §4.4).
- A reviewed-ready design for the production Linux `[R3-3]` supervisor (§3.2.2).

## Non-goals

- Enabling `direct-native`, adding any `--provider-runtime-machine` value, or changing OVH placement, concurrency or the `agy` version on OVH.
- Live canaries that need a dedicated or disposable account: P4 signed-in 1.5.22, A1–A5, Darwin Gate 1 and Gate 5. The owner declined a separate account; these stay open as review-only.
- Implementing the `[R3-3]` supervisor or a read-only plan-mode worker process (t5 only designs it).
- Pushing, merging to `origin/main`, building releases, or activating anything on Hawk, OVH, Falcon or MacBook Air.

## Baseline

- Repository: Cowboy (`harness-cli project path cowboy`). Branch `task/acp-upgrade-and-native-bg`, base for every task: the commit that adds this document (call it `BASE`; the dispatcher passes the exact SHA). `BASE` already merges `origin/main` `1f2ab4890`.
- Each executor works in its own Cowboy worktree created from `BASE` (or from the predecessor SHA named in `depends_on`), commits there, and reports the SHA. The dispatcher integrates into `task/acp-upgrade-and-native-bg`.
- All rules in parent §0.2 apply. In particular: foreground `nix develop -c just check-compact` (never a Cowboy `background: true` command), start `nix develop -c just warm` in the background first, iterate with `just test-rust-filter` / `just test-postgres`, never ad-hoc `cargo test -p`.

## Global decisions

D1. **`direct-native` stays refused.** `launch.mjs` keeps throwing for `--cowboy-execution-mode=direct-native`; no Controller path creates a `ColocatedPendingV1` record outside tests. New code is reachable only from tests and from recovery of records that already exist (none in production).

D2. **Capability gating.** Every new Machine command or event bumps `MACHINE_PROTOCOL_VERSION` once per task in `components/wire/src/machine_protocol.rs` with a named constant (pattern: the protocol-56 `PurgeNativeConversation` gate and its test `native_conversation_purge_command_and_event_gate_on_protocol_56`). The Controller never sends a new command to a Machine whose negotiated version is lower; it treats that Machine as "capability unavailable" (typed refusal, no fallback).

D3. **Unknown means retained.** Any uncertain spawn, exit, commit or transport result retains ownership/reservation/pin and is retried by the same operation ID. No task may convert "unknown" into success, release, or deletion.

D4. **Releases.** Rust-only changes do not append a component release (as in `2abafe832`). Only t3 (Provider runtime JS) and t4 (provider-sdk / provider-ui) append one release each to `components/registry.json` following parent §0.2.4 (append only, recompute closures, regenerate `worker-registry-input.json`, bump plugin patch versions as `6ad67aaa2` did). Because both edit `components/registry.json`, t4 starts from t3's accepted SHA.

D5. **Docs.** Each task documents behaviour in the doc it changes (listed in `owns`) and adds new pages to `docs/INDEX.md`. Tasks do not edit the parent plan; the dispatcher updates its status during integration.

D6. **Error vocabulary.** New refusals use typed snake_case codes listed per task. They are added to existing error enums; no stringly matching on messages.

D7. **Tests.** PostgreSQL and SQLite both covered for any Store change (`just test-postgres` for PG). Concurrency scenarios use the existing deterministic test harnesses (fake units, `tokio::time::pause`), not sleeps.

## Tasks

### t1 — Colocated workspace preparation, attestation, recovery and publication (§3.4)

```text
id: t1
goal: A ColocatedPendingV1 record (created only by tests) is driven to a finalized ColocatedBindingV1 through a new
      Machine command that creates and attests an isolated worktree; the Controller recovers pending records after
      restart/reconnect, publishes cwd+binding+incarnation atomically, and refuses launch/revival of both phases.
owns: components/wire/src/machine_protocol.rs, components/wire/src/machine_command_protocol.rs,
      components/wire/src/execution_environment/** ,
      components/machine/src/colocated_workspace.rs (new) + its registration in components/machine/src/machine_cli.rs
      (only the dispatch arm and worktree-root lookup reuse of machine_worktree_roots),
      src/machine_control/colocated.rs (new) + its one-line registration in src/machine_control.rs,
      components/server-runtime/src/server/colocated_preparation.rs (new) + hook points in
      components/server-runtime/src/server/{state.rs,session_trash.rs} and the session dispatch/revival path that
      currently rejects colocated records,
      components/store/src/store/colocated_binding*.rs, components/store/src/store/session_metadata.rs,
      docs/execution-environments.md
depends_on: []
context: parent §3.4; components/wire/src/execution_environment/colocated.rs; components/store/src/store/colocated_binding.rs
      and its tests; Matrix-recorded outcomes Finalized/Superseded/GenerationChanged/Trashed/Gone;
      machine_cli.rs machine_worktree_roots (line ~3778); PurgeNativeConversation as the protocol-gating template.
decided:
  - Wire: MachineCommand::PrepareColocatedWorkspace { request_id, pending: ColocatedPendingV1 } and the reply event
    ColocatedWorkspacePrepared { request_id, preparation_id, session_id, outcome } where outcome is
    Prepared { workspace: WorkspaceLocation, worktree_incarnation } | Refused { code } with codes
    shared_root | foreign_worktree | cwd_overlaps_source | source_unresolvable | worktree_conflict | io_error.
    Gated by new constant COLOCATED_WORKSPACE_PROTOCOL_VERSION = current + 1.
  - Machine: resolve source_path with canonicalize on the Machine; worktree path = <managed worktree root>/<session_id>
    (git worktree add --detach at source HEAD); incarnation = 128-bit random hex written to the
    file `cowboy-colocated-incarnation` inside the worktree's private gitdir (`git rev-parse --git-dir`), never in
    the checkout; idempotent: a repeat with the same preparation_id and an existing marker returns the same incarnation;
    a different preparation_id on an existing path returns worktree_conflict. Reject when the canonical cwd equals,
    is below, or is above the canonical source path, or when the source is a managed shared root.
  - Controller driver: read durable row -> if Finalized/Superseded publish and stop; if pending, check machine
    capability (D2), send command, then call Store::prepare_colocated_binding with the candidate; on transport loss
    or uncertain commit re-read the row before any retry (same request_id). GenerationChanged -> mark
    preparation_failed{generation_changed} and wait.
  - Recovery: on Machine connect (existing reconnect hook in machine_control) and on Controller start, list pending
    colocated rows for that Machine (add a bounded Store query, page size 32, both backends) and resume them even if
    the session status is Exited. A known Refused outcome persists a failure marker and waits for explicit Retry,
    Reload or Send; it never auto-retries.
  - Dispatch/revival: queued prompts for a session whose binding is pending wait (no error); revival of either phase
    returns typed refusal colocated_admission_unavailable (D1).
  - Publication: one Hub publish carrying cwd, binding and incarnation; shares the existing closure fence used by
    permanent deletion. Trash pauses the driver (Store already returns Trashed); Restore awaits the Hub store
    barrier then re-reads.
verify: nix develop -c just test-rust-filter colocated; nix develop -c just test-postgres;
        nix develop -c just docs-index-check; foreground nix develop -c just check-compact
stop_only_if: the Store CAS API cannot express a needed transition without a migration (report the exact field);
              the reconnect hook does not exist in the form described.
executor: codex/sol-6-2-medium — owner choice.
```

### t2 — Single-account serialized admission in the Machine broker (§3.8)

```text
id: t2
goal: For profiles marked serialized, every credential-owning operation (worker launch, usage, login, logout) on one
      native account+provider acquires one durable broker reservation, contention returns typed busy, logout/owner
      stop are stop-and-confirm, and reservations survive broker restart until whole-tree exit is confirmed.
owns: components/machine/src/machine_broker.rs (admission call sites only), components/machine/src/account_admission.rs
      (new) and components/machine/src/account_admission/tests.rs (new), components/wire/src/machine_protocol.rs
      (capability flag + busy reply variant), components/server-accounts/** (Controller-side compatibility check and
      busy surfacing), docs/architecture/04-providers.md (Antigravity section)
depends_on: [t1]   (merge t1's accepted SHA first; both edit machine_protocol.rs)
context: parent §3.8 paragraphs 3–4; Matrix pitfalls on cgroup containment (src/cgroup/containment.rs),
      session-account-stops fence, launch journal; existing account fences in machine_broker.rs
      (account_quiesced_sessions, direct_worker_trees).
decided:
  - Serialization is a per-profile property `serialized_account_admission: bool` carried in the signed Provider
    profile; default false; set true only in the direct-native profile (which stays refused, D1). OVH profiles are
    unchanged (preserve Revision 6 policy).
  - Reservation record: Machine auth store `account-admissions/<sha256(provider|account)>.json`
    { schema, provider, account_id, operation_id, fence (u64, monotonic per key), holder_kind
    (worker|usage|login|logout), session_id?, launch_id?, state (reserved|spawned|stopping) }; atomic write + dir
    fsync before spawn, same pattern as session-account-stops.
  - Lock order: account fence -> auth state -> journal. Release auth/journal locks before any stop or wait.
  - Contention: return MachineEvent busy variant AccountBusy { holder_kind, operation_id } immediately; usage never
    preempts. Logout and explicit owner stop: stop holder, require confirmed whole-tree exit via
    src/cgroup/containment.rs evidence, then proceed. Replacement worker inherits only after confirmed exit.
  - Restart: on broker start reconcile every record against the launch journal and containment evidence; unknown ->
    keep reserved; release only on confirmed exit of that exact launch or proven reboot (boot id differs).
  - Cancellation: a cancelled operation whose fence is stale cannot advance or dispatch (compare fence on every step).
  - Controller: refuse to bind a serialized profile to a Machine lacking the capability flag
    (code broker_capability_missing); surface AccountBusy as a typed, retryable error (account_busy).
  - Synthetic scenarios required (deterministic): simultaneous claimants; cancel between reserve and spawn; broker
    restart with reserved/spawned/stopping records; unresolved exit; surviving background work; logout while pinned.
verify: nix develop -c just test-rust-filter account_admission; nix develop -c just test-rust-filter machine_broker;
        foreground nix develop -c just check-compact
stop_only_if: containment evidence is unavailable for a holder kind on Linux (report which); the signed profile schema
              cannot carry the flag without a provider-sdk change (then report — do not edit provider-sdk; t4 owns it).
executor: codex/sol-6-2-medium — owner choice (note: concurrency-heavy; the dispatcher reviews the result closely).
```

### t3 — Antigravity Provider runtime enforcement (§3.3, §3.5, §3.6, §3.7.2 guidance, P1)

```text
id: t3
goal: In the Antigravity ACP proxy, approvals are single-use grants bound to effective arguments; plan/restricted
      modes refuse mutating tools without prompting; direct-native writable-to-plan switches are refused; native tools
      are enabled only after the hook configuration is validated; built-in invoke_subagent/swarm/run_workflow are
      hidden in direct-native; child confinement policy follows the (write, mcp) matrix with refusal when separate
      confinement is unavailable; worker background pins are retained when Stop cannot be correlated; guidance is
      keyed on the session capability revision. All behind the still-refused direct-native mode except where the
      rule also applies to existing modes (listed below).
owns: components/provider-runtime/packages/antigravity-acp/** (source + tests), components/provider-runtime/packages/
      antigravity-launch/**, components/provider-runtime/{lock.json,package.json}, plugins/*/plugin.json,
      plugins/*/provider.json, components/registry.json, components/worker-registry-input.json,
      docs/antigravity-real-accounts-design.md (enforcement section only), docs/background-tasks.md (Antigravity rows)
depends_on: []
context: parent §3.3, §3.5, §3.6, §3.7.2 and docs/experiments/antigravity-1.5.22-native-preflight.md (P1: unparseable
      hook config fails open; P2: PreToolUse may overwrite args and ACP permission shows the original input;
      manage_task gets no ACP permission; P3: Stop executionNum is always 0, so Stop is ambiguous across starts);
      plan-gate.mjs (planToolPolicy, argsDigest), proxy.mjs, hook.mjs, subagents.mjs, launch.mjs (mode parsing
      ~line 1034), commit 6ad67aaa2 for the release pattern.
decided:
  - Grants: key (tool_name, invocation_id, owner_epoch, turn_id, argsDigest(effective args), mode_generation);
    stored in an in-memory Map, consumed atomically (delete-before-dispatch) on first use; the effective args are the
    ones after PreToolUse mutation — the hook computes the digest at enforcement and denies on mismatch. Applies to
    all modes (fixes P2 for existing split-execution too). manage_task status-changing actions require a grant
    even though agy sends no ACP permission (proxy synthesizes one).
  - Plan/restricted modes: mutating tools denied immediately with code plan_mode_refused; no prompt. Applies to all
    modes.
  - Mode switch: incrementing mode_generation revokes pending grants. A direct-native session switching to plan
    returns ACP error mode_switch_requires_confinement (no read-only worker exists yet). Unreachable in production
    (D1) but unit-tested.
  - Hook config validation (P1): before advertising native write/run tools, launch.mjs parses the generated
    hooks.json and runs the hook once with a synthetic denied request; on failure exit 64 with ACP startup error
    hook_configuration_invalid. Applies to all modes.
  - Direct-native tool surface: invoke_subagent, swarm, run_workflow hidden and denied
    (builtin_orchestration_disabled).
  - Child policy: pure function childConfinement({write, mcp}, tier) returning
    {fs: "writable"|"read_only_separate", mcp: "full"|"read_only_filtered"|"disabled"}; when read_only_separate is
    required and no separate confinement is available (always, today), refuse the child with
    child_confinement_unavailable before creating work. Serialized-credential guard: refuse a child needing a second
    credential-owning process (second_credential_process_refused).
  - Pins: report background as null (unsynchronized) from the first non-idle Stop or background command start until
    worker reap or explicit reconciliation; never release on a later fullyIdle Stop in direct-native.
    direct_native_observed rows: stop_capability "none", output_capability "none", outcome_detail
    "ended (exit status unknown)", reporting_freshness "unreported". Existing split-execution pin behaviour unchanged.
  - Guidance producers in launch.mjs (~line 494 in the parent plan's citation; find the current location) take a
    session_capability_revision input and are recomputed when it changes.
  - Release: one component release per D4.
verify: nix develop -c just provider-antigravity-check; nix develop -c just provider-runtime-scripts;
        nix develop -c just plugin-check; nix develop -c just docs-index-check; foreground nix develop -c just check-compact
stop_only_if: the hook cannot see effective post-mutation args on some tool (report tool + evidence); a rule marked
              "applies to all modes" breaks an existing passing OVH-path test whose expectation looks intentional.
executor: codex/sol-6-2-medium — owner choice.
```

### t4 — Help demotion, runtime-machine flags, Darwin Gate 2 and Gate 4 (§3.7, §4.2, §4.4)

```text
id: t4
goal: Default help("index") omits commands.* / subagents.* / swarm.* under the §3.7.2 conditions keyed on the session
      capability revision; repeated --provider-runtime-machine flags are validated by tests; policy is modelled per
      (os, operation) for launch/login/logout/probe/browser/usage with Darwin usage reported unavailable; Darwin
      per-launch attestation states matrix:false, user_mcp:false.
owns: components/server-runtime/src/agent_api.rs, components/server-runtime/src/server/agent_api/** (help paths),
      src/serve_args.rs (tests only), components/machine/src/{host_usage.rs,network_policy.rs,native_usage.rs,
      named_native.rs}, components/machine/src/machine_broker.rs (the per-OS policy lookup at ~3236 only),
      components/machine/src/machine_browser/network.rs, components/machine/src/connection_extensions.rs,
      components/provider-sdk/**, components/provider-ui/**, components/registry.json,
      components/worker-registry-input.json, plugins/*/plugin.json, plugins/*/provider.json, docs/agent-api.md,
      docs/configuration.md
depends_on: [t2, t3]   (merge t3's SHA then t2's SHA first)
context: parent §3.7, §4.2, §4.4; origin/main 1f2ab4890 (native_background_preferred, commands.enabled=false) already
      in BASE; agent_api.rs help_for_profile/help (~415–485).
decided:
  - Help: help("index") input gains (native_bg_commands_ready, native_subagents_ready, has_active_durable_jobs,
    swarm_active, capability_revision); cache key includes capability_revision. Explicit help("commands"),
    help("subagents") stay callable. Antigravity keeps subagents.* visible (Hybrid Tier A/B).
  - Flags: tests only — parse `--provider-runtime-machine antigravity=ovh --provider-runtime-machine antigravity=hawk`
    into two entries; reject comma-separated values; no Columbus NixOS change.
  - Policy: enum Operation { Launch, Login, Logout, Probe, Browser, Usage } x Os { Linux, Darwin }; Linux keeps
    ipv4_only_v1 fail-closed; Darwin records "prefer_ipv4" without claiming enforcement; Darwin usage returns
    unavailable. Bump PROVIDER_SDK_VERSION and add an old-host/new-manifest compatibility test.
  - Gate 4: choose explicit attestation (matrix:false, user_mcp:false) on Darwin; do not implement Darwin Unix-socket
    MCP transport.
  - No Darwin admission change: macbook-air stays absent.
  - Release: one component release per D4 if provider-sdk/provider-ui runtime sources change.
verify: nix develop -c just test-rust-filter agent_api; nix develop -c just test-rust-filter serve_args;
        nix develop -c just provider-check; nix develop -c just protocol-contract-check; foreground nix develop -c just check-compact
stop_only_if: the capability revision is not observable from the help call site without a new Hub field (report).
executor: codex/sol-6-2-medium — owner choice.
```

### t5 — Linux `[R3-3]` supervisor design (§3.2.2), docs only

```text
id: t5
goal: A design document a reviewer can approve or reject for a supported Linux platform supervisor giving
      Antigravity restricted roles separate identities, protected policy/credentials, role-appropriate workspace mounts,
      closed IPC/process boundaries and verified egress, plus the read-only plan-mode worker transition (§3.3) and
      separately confined Tier A/B children (§3.5), with the canary evidence plan (A1, A2) and what can be proven
      without a dedicated account.
owns: docs/antigravity-linux-supervisor-design.md (new), docs/INDEX.md (one link)
depends_on: []
context: parent §3.0–§3.5, docs/antigravity-real-accounts-design.md, docs/host-isolation-design.md,
      docs/architecture/04-providers.md, src/cgroup/containment.rs, components/machine/src/background_commands/init.rs,
      Hawk/NixOS systemd constraints (no system changes).
decided: systemd transient units under the Machine's delegated user manager (no new root daemon); evaluate
      DynamicUser vs fixed cga-<key> users and pick one with reason; Landlock ABI ≥ 6 required, refuse otherwise;
      list every open question explicitly instead of guessing.
verify: nix develop -c just docs-index-check
stop_only_if: never (open questions go in the document).
executor: codex/sol-6-2-medium — owner choice.
```

## Execution order

`t1`, `t3`, `t5` start in parallel from `BASE`. `t2` starts after `t1` is accepted. `t4` starts after `t2` and `t3` are accepted. The dispatcher merges accepted SHAs into `task/acp-upgrade-and-native-bg` in order t5, t3, t1, t2, t4, reruns foreground `check-compact` on the merged head, and updates the parent plan's status.

## Still owner-gated after this plan

P4 signed-in `agy 1.5.22` evidence, A1–A5 canaries, Darwin Gates 1 and 5, implementing the supervisor (after t5 review), enabling `direct-native`, any runtime-machine flag, OVH `1.5.22` upgrade, push/merge to `origin/main`, releases and activation.
