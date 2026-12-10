---
description: Read before changing Machine worker admission, Provider release binding, execution placement or process containment.
---

# Worker and Machine lifecycle

### req-e10001: Exact session release binding (CR-9)

Session identity includes Machine, Provider, installed version and generation
digest. Ordinary recovery retains the release; upgrades may not silently
repin an old login. A named release reload reserves an idle session and
fences prompts until its replacement is ready.

- Keep the auth-generation runtime home and native identity independent of
  the new release pin.
- Persist rollback intent and target pin together before stopping the old
  worker; reconcile interrupted reload against the surviving identity.
- Reject stale selection, incompatible carry and a prompt winning the race.

Source: `src/core/hub_provider_pins.rs`.

- Verified-by: `test:src/core/core_tests.rs::provider_reload_preserves_identity_and_fences_new_prompts`
- Verified-by: `test:src/core/core_tests.rs::named_release_changes_cannot_repin_or_reload_an_old_login`
- Verified-by: `test:src/core/core_tests.rs::provider_reload_reconciles_interrupted_reset_without_migrating_native_identity`
- Verified-by: `test:src/core/core_tests.rs::provider_reload_rejects_a_prompt_that_won_the_race`

### req-e10002: Placement determines execution ownership

The runtime Machine hosts the Provider worker; split execution separately
binds an execution Machine, workspace and target lifetime. Native colocated
execution does not require a remote keeper. The target keeper, not the
transport connection, owns the split executor and its jobs. A lost keeper
requires a new admitted incarnation, not a restart under its old identity.

Source: `components/machine/src/execution_host.rs`,
`components/machine/src/machine_broker/worker_launch.rs`,
`src/worker/execution_launch.rs`.

### req-e10003: Recover only proven lost lifetimes

A fresh Describe on the current target connection is required to verify
a binding; reconnect invalidates prior readiness even with a reused epoch.
Recover using the saved binding and committed recovery identity. A target
not yet ready is a wait, not evidence that dispatch failed.

Source: `components/server-runtime/src/server/execution/recovery.rs`.

- Verified-by: `test:components/server-runtime/src/server/execution/recovery.rs::ready_binding_is_invalidated_by_reconnect_even_with_a_reused_epoch`
- Verified-by: `test:components/server-runtime/src/server/execution/recovery.rs::committed_recovery_replay_cannot_replace_its_lifetime_after_reboot`
- Verified-by: `test:components/server-runtime/src/server/execution/recovery.rs::a_target_that_is_not_ready_is_a_retried_wait_not_a_failed_send`

### req-e10004: Idle lifetime convergence

Controller periodically reconciles unverified idle split sessions even
without a new prompt. The pass is bounded (four recovered workers per pass,
30-second interval); fences are rechecked after asynchronous preflight.
Paused, trashed, busy, hibernating and Provider-fenced sessions do not get
replaced by this pass.

Source: `components/server-runtime/src/server/execution/reconciler.rs`.

- Verified-by: `test:components/server-runtime/src/server/execution/reconciler.rs::only_idle_unpaused_sessions_are_reconciled`

### req-e10005: Process-tree containment and exit evidence

Machine-owned process containment must precede native child execution.
Detached descendants remain owned by the containment group. A failed
pre-exec membership check must not run Provider code; leader exit alone
does not prove the tree is gone. Invalid group identity or a changed
namespace view is not evidence of successful termination.

Source: `src/cgroup/containment.rs`,
`components/machine/src/execution_host/process_tree.rs`.

- Verified-by: `test:components/machine/src/cgroup_containment_tests.rs::failed_pre_exec_membership_never_runs_provider_code`
- Verified-by: `test:src/worker_execution/tests.rs::relayed_exit_evidence_retires_a_process`

### req-e1000p: Unattended release adoption respects idle windows

Per-session opt-in defaults off; a one-shot when-idle request and a
Machine fleet maintenance policy are separate choices. Automatic adoption
requires a newer stable release and must not interrupt active work.

- Fleet updates preserve Provider cache windows. Long-unused workers can
  defer adoption until the session is next opened.
- A settled workerless exited session can be repinned without waking it.
- A failed unattended update holds that release on its Machine for 24 hours;
  explicit one-shot requests are not subject to that hold.

Source: `components/server-runtime/src/server/session_provider_updates.rs`.

- Verified-by: `test:components/server-runtime/src/server/session_provider_updates.rs::policy_is_opt_in_session_scoped_and_restored`
- Verified-by: `test:components/server-runtime/src/server/session_provider_updates.rs::fleet_idle_threshold_preserves_provider_cache_windows`
- Verified-by: `test:components/server-runtime/src/server/session_provider_updates.rs::a_worker_nobody_uses_waits_for_its_next_open`
- Verified-by: `test:components/server-runtime/src/server/session_provider_updates.rs::automatic_updates_never_downgrade_or_guess_a_version`

### req-e1000s: Worker retirement fences replacement and prompt delivery

Inspection of a crashed session preserves its failure. Explicit preparation
can recycle a crashed worker while retaining the native thread and cwd.
A crashed-worker drain fences prompt admission and replacement until
retirement evidence arrives. Unacknowledged uncertain effects block drain
admission; stale connection acknowledgements do not settle it.

Source: `src/supervisor.rs`,
`components/machine/src/machine_broker/crashed_drain.rs`.

- Verified-by: `test:src/supervisor.rs::inspecting_a_crashed_session_preserves_the_failure_without_restarting`
- Verified-by: `test:src/supervisor.rs::crashed_session_recycles_worker_and_resumes_native_thread`
- Verified-by: `test:components/machine/src/machine_broker/crashed_drain.rs::full_crashed_drain_fences_prompts_and_emits_retired_notice_on_disconnect`
- Verified-by: `test:components/machine/src/machine_broker/crashed_drain.rs::drain_refuses_legacy_worker_legacy_controller_and_unacked_uncertain_effect`
- Verified-by: `test:components/machine/src/machine_broker/crashed_drain.rs::lost_ack_replays_pending_drain_on_same_epoch_reconnect_and_rejects_stale_connection_ack`
