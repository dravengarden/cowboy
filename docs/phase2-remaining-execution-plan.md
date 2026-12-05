# Phase 2 remaining execution plan

Status: proposed, revision 2 (2026-12-05). Parent design: [phase2-antigravity-direct-tasks-acpv2-plan.md](phase2-antigravity-direct-tasks-acpv2-plan.md) (Rev 4 + §3.8 amendment). Revision 1 was reviewed by `call-e39541f89ecce7c02c872274` (Gemini 4 Neon Extra, `needs-attention`, 11 findings); the disposition table is at the end. Where this plan and the parent disagree, the parent's safety rules win and the executor stops.

## Goal

Finish the Phase 2 work that the §3.8 single-account amendment allows locally, with `direct-native` still refused at launch, so that only owner-gated acceptance and the supervisor implementation remain:

- Colocated binding: Machine worktree preparation and attestation, Controller recovery and publication (§3.4).
- Serialized single-account admission in the Machine broker for every credential-owning operation (§3.8).
- Antigravity Provider enforcement for `direct-native` only: approval binding, plan-mode refusal, hook-configuration validation, orchestration deny set, child refusal, start-correlated pins (§3.3, §3.5, §3.6).
- Controller plumbing for direct-native pins and observed task rows (§3.6).
- A decision-ready design for the Linux `[R3-3]` supervisor (§3.2.2) with the host-privilege choice left to the owner.

## Non-goals

- **No behaviour change for Antigravity remote modes.** Owner decision 2026-12-05: `split-execution` and `managed-read-only` are frozen; nothing in this plan changes their tools, prompts, hooks or tests.
- Enabling `direct-native`, adding any `--provider-runtime-machine` value, changing OVH placement, concurrency or `agy` version.
- Capability-gated help/MCP demotion (§3.7.2): deferred to the owner's pending unified "Provider × run mode native capability" plan, which must be designed and reviewed together with the `code` surface changes.
- Darwin Gates 2 and 4 (§4.2, §4.4): deferred. They change the tracked `plugin-sdk`/`provider-sdk` components and every plugin's closure while Gates 1 and 5 are blocked on accounts, so they bring no admission progress now.
- Repeated `--provider-runtime-machine` validation (§3.7.1): deferred to the admission change that adds the first new value.
- Live canaries needing a dedicated or disposable account: P4 signed-in 1.5.22, A1–A5, Darwin Gates 1 and 5.
- Implementing the supervisor, a read-only plan-mode worker process, or Tier A/B separately confined children.
- Pushing, merging to `origin/main`, building releases, or activating anything on any host.

## Baseline

- Repository: Cowboy (`harness-cli project path cowboy`), branch `task/acp-upgrade-and-native-bg`. `BASE` is the commit that adds this revision; the dispatcher passes its full SHA. `BASE` already merges `origin/main` `1f2ab4890`.
- Each executor works in its own Cowboy worktree created from the SHA the dispatcher names (BASE, or an integration SHA for dependent tasks), commits there and reports the SHA plus a per-decision followed/deviated list. The dispatcher integrates into `task/acp-upgrade-and-native-bg`.
- Parent §0.2 rules apply: foreground `nix develop -c just check-compact` (never a Cowboy `background: true` command), start `nix develop -c just warm` in the background first, iterate with `just test-rust-filter` / `just test-postgres`, never ad-hoc `cargo test -p`.

## Global decisions

D1. **`direct-native` stays refused.** `launch.mjs` keeps refusing `--cowboy-execution-mode=direct-native`; no Controller path creates a `ColocatedPendingV1` outside tests; no signed `direct-native` profile is added to `plugins/antigravity/provider.json`. New direct-native code is reached by unit/integration tests that construct the mode explicitly.

D2. **Protocol gating.** Each new Machine command/event or reply field gets a named `*_PROTOCOL_VERSION` constant in `components/wire/src/machine_protocol.rs` (template: protocol-56 `PurgeNativeConversation` and its gate test). `MACHINE_PROTOCOL_VERSION` is bumped to the highest new constant. The Controller never sends a gated command to a Machine below that version; it reports a typed `capability_unavailable` refusal with no fallback. Exhaustive matches in `src/machine_control/{site.rs,reply.rs}` and `components/machine/src/lib.rs` are updated by the task that adds the variant.

D3. **Unknown means retained.** Uncertain spawn, exit, commit or transport results retain ownership, reservation or pin and are retried under the same operation/request ID. Nothing converts unknown into success, release or deletion.

D4. **Releases and maintenance boundary.** `components/registry.json` tracks Provider runtime packages and the Rust `plugin-sdk`/`provider-sdk` crates. Only t3 changes a tracked component (`components/provider-runtime/packages/antigravity-acp/**`); it appends exactly one release following parent §0.2.4 and commit `6ad67aaa2` (append-only registry entry, closures via `bun tools/check-plugin-components.ts --print-closure`, `bun tools/worker-registry-input.ts --write`, plugin patch bumps for every plugin the checker requires, `Cargo.lock`/`flake.nix` only if they change). t1, t2, t4 must not edit `components/plugin-sdk/**`, `components/provider-sdk/**` or `plugins/**`; if one would need to, it stops. Changes under `components/wire/src` (already true since `2abafe832`) make `retained-worker-interface-compatible` false: any future Machine release needs the full `.#cowboy-machine-release` maintenance boundary. That is owner-gated and outside this plan.

D5. **Structure ratchet.** Never raise `tools/structure-baseline.json`. When a task must touch a baseline offender (`machine_broker.rs`, `machine_cli.rs`, `src/core.rs`, `src/machine_control.rs`, `src/supervisor.rs`, `components/server-agent-api/src/server/agent_api.rs`, `proxy.mjs`, and any other listed file), put the logic in a new submodule and add only a call site; run `nix develop -c just structure-check`.

D6. **Migrations.** Store schema changes add forward migrations for both PostgreSQL (`migrations/`) and SQLite (`migrations/sqlite/`) and obey `src/migration_policy.rs` (including its rule for folding migrations not yet on `origin/main`; `0112`/`0087` are such migrations). Readers tolerate the column being absent-or-NULL.

D7. **Errors and tests.** New refusals use typed snake_case codes listed per task, added to existing error enums. Store changes are tested on both backends (`just test-postgres` for PostgreSQL). Concurrency scenarios use deterministic harnesses (fake units, `tokio::time::pause`, injected clocks), never sleeps.

D8. **Docs.** Each task updates the docs it owns, adds new pages to `docs/INDEX.md`, and runs `nix develop -c just docs-index-check`. Tasks do not edit the parent plan or this plan.

## Tasks

### t1 — Colocated workspace preparation, attestation, recovery and publication (§3.4)

```text
id: t1
goal: A ColocatedPendingV1 row (created only by tests) is driven to a finalized ColocatedBindingV1 through a new
      gated Machine command that prepares and attests an isolated session worktree; the Controller resumes pending
      rows on Controller start and Machine reconnect, persists known failures, publishes cwd + binding + Code
      incarnation atomically, makes queued dispatch wait, and refuses launch/revival of both phases.
owns: components/wire/src/{machine_protocol.rs,machine_command_protocol.rs,execution_environment/**},
      components/machine/src/colocated_workspace.rs (new), components/machine/src/lib.rs (dispatch arm),
      components/machine/src/machine_cli.rs (call site only),
      src/machine_control/colocated.rs (new), src/machine_control/{site.rs,reply.rs}, src/machine_control.rs (mod line),
      src/core.rs and src/supervisor.rs (call sites only; logic in src/core/colocated_publication.rs (new)),
      components/server-runtime/src/server/colocated_preparation.rs (new),
      components/server-runtime/src/server/{machine_connection.rs,server.rs,session_trash.rs,session_api.rs,
        background_jobs/dispatch.rs} (call sites), components/server/src/server.rs (startup registration),
      components/store/src/model.rs, components/store/src/store/{colocated_binding.rs,colocated_binding/tests.rs,
        session_metadata.rs,sqlite.rs (colocated queries only)}, components/store/src/store.rs (forwarders),
      migrations/<next>.sql, migrations/sqlite/<next>.sql, src/migration_policy.rs,
      docs/execution-environments.md
depends_on: []
context: parent §3.4; components/wire/src/execution_environment/colocated.rs; components/store/src/store/colocated_binding.rs
      (+ tests: outcomes Finalized/Superseded/GenerationChanged/Trashed/Gone);
      components/store/src/session_workspace.rs `prepare` (~line 212) and WorktreeRoots::for_source;
      components/machine/src/machine_cli.rs ~2834-2860 (configured-workspace allowlist);
      components/server-runtime/src/server/machine_connection.rs ~1272 (spawn_machine_reconnect_sync);
      components/server/src/server.rs ~386 (startup recovery registration);
      src/core.rs ~3498-3536 (CodeIncarnation publication), components/store/src/model.rs ~811-861
      (require_runtime_launch rejects colocated records — keep it that way).
decided:
  - Wire: MachineCommand::PrepareColocatedWorkspace { request_id, pending: ColocatedPendingV1 };
    MachineEvent::ColocatedWorkspacePrepared { request_id, preparation_id, session_id, outcome } with
    outcome = Prepared { workspace: WorkspaceLocation, worktree_incarnation: String }
            | Refused { code } where code ∈ { workspace_not_configured, shared_root, foreign_worktree,
              cwd_overlaps_source, source_not_canonical, worktree_conflict, io_error }.
    Gate: COLOCATED_WORKSPACE_PROTOCOL_VERSION (D2).
  - Machine preparation reuses session_workspace::prepare (remote default-branch fetch, WorktreeRoots routing,
    cowboy/<session_id> branch). Before calling it: the source must be a configured Machine workspace, and
    canonicalize(pending.source_path) must equal pending.source_path exactly (else source_not_canonical — aliases
    are resolved before a pending row is created, by a future writer). prepare returning isolated=false →
    shared_root. Reject cwd equal to, below or above the source (cwd_overlaps_source).
  - Attestation marker: atomic write (tmp + rename + dir fsync) of JSON
    { "schema": 1, "session_id", "preparation_id", "worktree_incarnation" } to
    `<git rev-parse --git-dir>/cowboy-colocated.json`; incarnation = 128-bit random hex.
    Retry with same preparation_id and matching marker → same Prepared reply. Different preparation_id → worktree_conflict.
    Worktree present but marker missing (crash between add and marker) → if the worktree branch is
    cowboy/<session_id> and the worktree is clean, write a new marker and reply Prepared; otherwise worktree_conflict.
  - Failure persistence: new nullable column sessions.colocated_failure (JSON { preparation_id, code, at_ms }) in both
    backends (D6). Set on a Refused reply or GenerationChanged; cleared by explicit Retry, Reload or Send on that
    session (those handlers call the driver with a fresh request_id). A row with colocated_failure set is never
    auto-resumed.
  - Driver (server-runtime colocated_preparation.rs): read durable row → Finalized/Superseded: publish, done;
    Trashed: pause; Gone: drop; pending: check Machine protocol (D2), send command, then Store::prepare_colocated_binding
    with the candidate. Transport loss or uncertain commit → re-read the row before resending with the same request_id.
  - Recovery: Store query `pending_colocated_sessions(machine_id, after_session_id, limit=32)` keyset-paginated, both
    backends, excluding rows with colocated_failure. Run it in a loop until exhausted on Controller start (registered
    next to existing startup recovery) and in spawn_machine_reconnect_sync for that Machine. Sessions in status
    Exited are included.
  - Dispatch/revival: background_jobs/dispatch.rs leaves prompts queued while the binding is pending (no error);
    revival/launch of either phase returns colocated_admission_unavailable (D1). require_runtime_launch is unchanged.
  - Publication: one Hub publication carrying cwd, binding and a new CodeIncarnation, under the closure fence used by
    permanent deletion; it does not call require_runtime_launch.
  - Trash/Restore: session_trash::restore stays synchronous; after it returns, the caller spawns a task that awaits
    the Hub store barrier and then runs the driver for that session.
verify: nix develop -c just test-rust-filter colocated; nix develop -c just test-postgres;
        nix develop -c just structure-check; nix develop -c just docs-index-check;
        foreground nix develop -c just check-compact
stop_only_if: session_workspace::prepare cannot be called from the Machine command path without moving it across
              crates (report the dependency edge); src/migration_policy.rs forbids adding the column (quote the rule).
executor: codex/sol-6-2-medium — owner choice.
```

### t2 — Serialized single-account admission (§3.8)

```text
id: t2
goal: Under AdmissionPolicy::Serialized, every credential-owning operation for one (provider, native account) —
      worker launch, usage, login, logout — holds one durable Machine reservation; contention returns a typed busy in
      that operation's own reply; logout and explicit owner stop are stop-and-confirm; reservations survive broker
      restart until whole-tree exit of the exact holder is confirmed; the holder is queryable and stoppable.
owns: components/machine/src/account_admission.rs (new) + account_admission/{store.rs,reconcile.rs,tests.rs} (new),
      call sites in components/machine/src/{machine_broker.rs,machine_cli/command_login.rs,
        machine_cli/command_provider_auth.rs,machine_plugins/native_usage/named_native.rs} and the native
        login/logout modules (native_login.rs, native_logout.rs),
      components/machine/src/machine_cli.rs (MachineHello capability call site),
      components/wire/src/{machine_protocol.rs,runtime_wire.rs} (busy variants, query command, gate constant),
      src/machine_control/{site.rs,reply.rs}, components/server-accounts/** (Controller compatibility + busy
      surfacing; not browser/**), docs/architecture/04-providers.md (Antigravity admission section)
depends_on: [t1]   (dispatcher passes an integration SHA containing t1; both edit machine_protocol.rs and machine_cli.rs)
context: parent §3.8 paragraphs 3–4; src/cgroup/containment.rs; systemd_exit::confirm_replaced_unit,
      TransientUnitGuard, DirectUsageUnitRecord; Machine auth store session-account-stops/ (pattern for durable
      intent files); existing account_fence_gates (held across awaits in command_login.rs ~188),
      session_lifecycle_gate, native_observation_guard, account_quiesced_sessions, direct_worker_trees.
decided:
  - Policy source: Machine-local typed enum AdmissionPolicy { Concurrent, Serialized } resolved by a pure function
    admission_policy(provider, execution_mode) that returns Serialized only for ("antigravity", direct-native).
    No provider-sdk or provider.json change (D1, D4). All existing modes resolve to Concurrent → today's behaviour
    is unchanged; tests exercise Serialized directly.
  - Reservation file: Machine auth store `account-admissions/<sha256(provider "\0" account_id)>.json`
    { schema:1, provider, account_id, operation_id, fence:u64 (monotonic per key, persisted), holder_kind:
      worker|usage|login|logout, session_id?, launch_id?, boot_id, containment: ContainmentIdentity?,
      systemd_unit?, state: reserved|spawned|stopping }. Atomic write + dir fsync before spawn.
  - Lock hierarchy: admission fence (per key) → existing account_fence_gates → auth state → launch journal.
    Admission fence is never awaited while holding any later lock. Release auth/journal locks before any stop/wait.
  - Busy: AccountBusy { provider, account_id, holder_kind, operation_id } is carried inside each operation's existing
    correlated reply (runtime_wire StartSession failure for workers; NativeUsageObserved, NativeLogoutObserved,
    LoginState, CommandAck error for the others), so waiters always resolve. Gate:
    SERIALIZED_ACCOUNT_ADMISSION_PROTOCOL_VERSION (D2). Usage never preempts.
  - Stop-and-confirm: logout and an explicit owner stop transition the holder to stopping, stop it, and require
    whole-tree exit evidence — cgroup `populated 0` via containment for direct children, systemd_exit confirm for
    transient units — then release. A replacement worker inherits the reservation only after confirmed exit.
  - Restart reconciliation: on broker start, for each record: boot_id differs → release (proven reboot); exact
    holder confirmed exited → release; otherwise keep (D3) and retry confirmation in the background.
  - Fencing: every step compares the stored fence; a cancelled or stale operation cannot advance or spawn.
  - Holder query/stop: MachineCommand::QueryAccountAdmission { request_id, provider, account_id } → holder view;
    explicit owner stop reuses the existing session stop path, which consults admission.
  - Controller: when a session's resolved policy is Serialized, require the Machine capability at bind, reconnect
    and rollback; else refuse with broker_capability_missing. Surface AccountBusy as retryable account_busy.
    Competing same-account managed calls and Tier B starts are refused by the same Machine busy reply.
  - Deterministic scenarios: simultaneous claimants; cancel between reserve and spawn; broker restart with each
    state; unresolved exit; surviving background work; logout while pinned; reboot (boot_id change).
verify: nix develop -c just test-rust-filter account_admission; nix develop -c just test-rust-filter machine_broker;
        nix develop -c just structure-check; nix develop -c just docs-index-check;
        foreground nix develop -c just check-compact
stop_only_if: a holder kind has no whole-tree exit evidence on Linux (name it and the code path); a needed change
              would touch provider-sdk, plugin-sdk or plugins/** (D4).
executor: codex/sol-6-2-medium — owner choice. Concurrency-heavy: the dispatcher reviews this result closely.
```

### t3 — Antigravity Provider enforcement for direct-native only (§3.3, §3.5, §3.6, P1–P3)

```text
id: t3
goal: When the proxy runs in direct-native (constructed by tests; launch still refuses it), the hook never rewrites
      tool arguments, each ACP permission request is answered at most once and only for the current mode generation,
      plan mode refuses mutating native tools without prompting, a writable→plan switch is refused, the hook
      configuration is validated before native tools are enabled, the orchestration/communication tool set is
      denied, children needing separate confinement are refused, and a worker pin is held from the first turn until
      worker reap. split-execution and managed-read-only behaviour and tests are unchanged.
owns: components/provider-runtime/packages/antigravity-acp/** (new logic in new modules direct-native-policy.mjs,
        direct-native-pins.mjs with tests; call sites only in proxy.mjs, launch.mjs, hook.mjs),
      plugins/antigravity/relay/src/hook.rs (direct-native branch only),
      components/provider-runtime/{lock.json,package.json}, components/registry.json,
      components/worker-registry-input.json, plugins/*/plugin.json, plugins/*/provider.json (version bumps only),
      docs/antigravity-real-accounts-design.md (direct-native enforcement section)
depends_on: []
context: parent §3.3, §3.5, §3.6; docs/experiments/antigravity-1.5.22-native-preflight.md (P1 unparseable hook config
      fails open; P2 PreToolUse runs before the ACP permission request and an overwrite is executed while the
      permission shows the original; manage_task gets no permission request; P3 Stop executionNum is always 0 and a
      daemon can run while fullyIdle is true; cancel/disconnect emit no Stop); hook.mjs ~99-116 and relay hook.rs
      ~54 (remote-mode unconditional denies — keep), plan-gate.mjs, launch.mjs ~1034 (mode parsing) and ~1100-1130
      (checkPolicy and agy-hook shim ordering), commit 6ad67aaa2 (release pattern).
decided:
  - Mode guard: every new rule is behind `mode === "direct-native"`; existing tests for other modes must pass
    unmodified.
  - Arguments: in direct-native both hooks never emit an argument overwrite (deny or allow only). Hence the ACP
    permission input equals the executed input (P2).
  - Permission answers: the proxy keeps Map<requestId, {toolCallId, argsDigest(input), modeGeneration}>; it answers a
    request once; an answer whose recorded modeGeneration ≠ current is converted to reject with
    mode_generation_stale; a duplicate answer for an already-answered requestId is ignored.
  - manage_task in direct-native: hook allows read actions (list, status, output) and denies any action that changes
    task state (manage_task_mutation_denied), because it has no permission request (P2).
  - Plan mode (direct-native): write_file, edit_file, run_command and any mutating manage_task are denied by the hook
    with plan_mode_refused and no prompt. A session/set_mode from a writable mode to plan returns ACP error
    mode_switch_requires_confinement and leaves the mode unchanged; modeGeneration increments only on accepted
    changes and revokes pending permission requests (answered as reject).
  - Hook validation (direct-native only, P1): after the agy-hook shim is created, launch.mjs parses the generated
    hooks.json and invokes the hook once with a synthetic write_file request; any parse failure or non-deny result →
    ACP startup error hook_configuration_invalid, exit 64. Existing checkPolicy behaviour for other modes unchanged.
  - Deny set (direct-native, hook-enforced; "hidden" is not claimed): invoke_subagent, define_subagent,
    manage_subagents, send_message, swarm, run_workflow, schedule, plus every tool currently in the remote-mode
    orchestration/browser deny lists in hook.mjs ~99-116 → builtin_orchestration_disabled.
  - Children: pure function childConfinement({write, mcp}) → {fs: writable|read_only_separate, mcp:
    full|read_only_filtered|disabled} per parent §3.5; in direct-native, any child needing read_only_separate is
    refused with child_confinement_unavailable before work is created.
  - Pins: in direct-native the proxy emits ACP ext notification `_cowboy/direct_native_activity`
    { sessionId, state: "active" } before forwarding the first session/prompt and whenever an agy session/update
    arrives with no prompt in flight (quiet auto-resume). It never emits a release; Stop callbacks are ignored for
    pin purposes. Release happens only via worker reap (t4).
  - Release: exactly one component release (D4).
verify: nix develop -c just provider-antigravity-check; nix develop -c just provider-runtime-scripts;
        the relay's test recipe as listed by `nix develop -c just --list` (antigravity relay);
        nix develop -c just plugin-check; nix develop -c just structure-check;
        nix develop -c just docs-index-check; foreground nix develop -c just check-compact
stop_only_if: an existing non-direct-native test fails and the fix would change remote-mode behaviour.
executor: codex/sol-6-2-medium — owner choice.
```

### t4 — Controller plumbing for direct-native pins and observed rows (§3.6)

```text
id: t4
goal: The Controller turns `_cowboy/direct_native_activity` into an unsynchronized worker pin for that session that
      blocks hibernation until worker reap or explicit reconciliation, and projects direct-native observed task rows
      honestly.
owns: src/acp_background_pins.rs, src/acp.rs (call site only; logic in src/acp_direct_native.rs (new)),
      components/wire/src/worker_task.rs, components/store/src/store/worker_tasks.rs,
      components/server-runtime/src/server/session_tasks.rs,
      components/server-runtime/src/server/session_tasks/projection.rs, docs/background-tasks.md
depends_on: []   (the notification shape is fixed in t3's decisions; t4 tests send it directly)
context: parent §3.6; src/acp.rs ~3590 (Claude background_tasks_changed handling, Source::NativeAcp),
      src/acp_background_pins.rs ~74-190; projection.rs ~231-252 (hard-coded output_capability "transcript").
decided:
  - Accept `_cowboy/direct_native_activity` only from sessions whose provider is antigravity and whose launch mode is
    direct-native (otherwise ignore and log once). It sets that session's pin entry to unsynchronized (None) with a
    source of DirectNativeObserved; nothing but worker reap or explicit owner reconciliation clears it.
  - Projection for DirectNativeObserved rows: stop_capability "none", output_capability "none", and when settled
    without task-specific exit evidence outcome_detail "ended (exit status unknown)", reporting_freshness
    "unreported". Other sources unchanged.
  - Test: a delayed old activity notification racing a new turn and hibernation admission keeps the pin.
verify: nix develop -c just test-rust-filter background_pins; nix develop -c just test-rust-filter session_tasks;
        nix develop -c just structure-check; nix develop -c just docs-index-check;
        foreground nix develop -c just check-compact
stop_only_if: the Controller cannot tell the session's launch mode at notification time (report where it is lost).
executor: codex/sol-6-2-medium — owner choice.
```

### t5 — Linux `[R3-3]` supervisor design (§3.2.2), docs only

```text
id: t5
goal: A design document that lets the owner choose the host-privilege mechanism and a reviewer approve the rest:
      separate identities, protected policy and credentials, role-appropriate workspace mounts, closed IPC/process
      boundaries, verified egress, the read-only plan-mode worker transition (§3.3) and separately confined Tier A/B
      children (§3.5), plus an evidence plan for A1/A2 marking what can be proven without a dedicated account.
owns: docs/antigravity-linux-supervisor-design.md (new), docs/INDEX.md (one link)
depends_on: []
context: parent §3.0–§3.5; docs/antigravity-real-accounts-design.md (esp. ~90-112 why same-user confinement failed on
      Hawk Landlock ABI 7 / OVH ABI 8, and ~454-463 retirement of cowboy-account-sandbox in 0.2.44);
      docs/host-isolation-design.md; docs/architecture/04-providers.md ~177; src/cgroup/containment.rs;
      components/machine/src/background_commands/init.rs.
decided:
  - Do not pre-select a mechanism. Compare at least: (a) system-manager transient units started through a narrow
    privileged helper (polkit rule or dedicated root service) with fixed per-account users or DynamicUser;
    (b) unprivileged user namespaces (bubblewrap) plus network namespace with a userspace egress proxy;
    (c) keep Option 2B-style mediation without native tools. For each, a table of which [R3-3] guarantees it
    meets on Hawk, OVH and Falcon kernels (Landlock ABI, cgroup BPF egress, mount isolation, UID separation,
    signal/abstract-socket isolation), what it costs, and the NixOS changes it needs.
  - End with an explicit "Owner decision required" section; recommend one option with reasons but do not treat it as
    chosen.
  - List open questions instead of guessing.
verify: nix develop -c just docs-index-check
stop_only_if: never.
executor: codex/sol-6-2-medium — owner choice.
```

## Execution order and integration

1. Start t1, t3, t4 and t5 in parallel from `BASE`.
2. The dispatcher merges accepted results onto `task/acp-upgrade-and-native-bg` in the order t5, t3, t4, t1 and runs foreground `check-compact` on the result. That merged head is the integration SHA for t2.
3. Start t2 from that integration SHA. Merge it, rerun foreground `check-compact`, and update the parent plan's status.

## Still owner-gated after this plan

P4 signed-in `agy 1.5.22` evidence; A1–A5 canaries; Darwin Gates 1, 2, 4, 5; choosing and implementing the supervisor mechanism (after t5); read-only plan-mode worker and Tier A/B separately confined children (after the supervisor); the unified Provider × run-mode capability plan (including §3.7.2); enabling `direct-native`; any runtime-machine flag; the OVH 1.5.22 upgrade; the full Machine maintenance release needed after `components/wire` changes; push/merge to `origin/main`, releases and activation.

## Review disposition (call-e39541f89ecce7c02c872274)

| # | Severity | Disposition |
| --- | --- | --- |
| 1 | critical | Fixed. Grant model replaced: direct-native hooks never overwrite args, permission answers are once-only and mode-generation bound, manage_task mutations denied; remote-mode hooks unchanged; relay `hook.rs` added to t3. |
| 2 | critical | Fixed. Serialization is a Machine-local `AdmissionPolicy` keyed on (provider, mode); no provider-sdk or manifest change; t2 no longer depends on a provider-sdk task. |
| 3 | critical | Fixed. Pin taken before the first prompt and on quiet auto-resume, never released by Stop; Rust plumbing and projection moved to new t4 with a fixed notification shape. |
| 4 | critical | Fixed. t5 no longer pre-decides the mechanism; it compares options per guarantee and ends with an owner decision. |
| 5 | high | Fixed. t2 owns login/logout/usage call sites, busy is carried in each correlated reply, gate constant named, reservation stores boot_id/containment/unit, lock hierarchy and holder query/stop specified, Controller checks on bind/reconnect/rollback. |
| 6 | high | Fixed. Reuse `session_workspace::prepare`, exact canonical equality, JSON marker with crash rule, durable `colocated_failure` column with migrations, keyset-paginated recovery. |
| 7 | high | Fixed. Real hook and wiring files listed; CodeIncarnation clarified; `require_runtime_launch` untouched; async restore handoff specified. |
| 8 | high | Fixed. All t3 rules are direct-native only (owner froze remote modes); full deny set; child refusal direct-native only; Tier B and competing calls handled by t2 busy replies, separate confinement listed as owner-gated. |
| 9 | high | Resolved by deferral. Help demotion goes to the owner's unified capability plan; Darwin Gates 2/4 and flag validation deferred (see Non-goals). |
| 10 | high | Fixed. D4 rewritten: only t3 touches a tracked component; SDK/plugin edits are a stop condition; retained-worker maintenance boundary recorded as owner-gated. |
| 11 | medium | Fixed. D5 structure rule, explicit integration SHA for t2, docs-index-check in every task that edits docs. |
