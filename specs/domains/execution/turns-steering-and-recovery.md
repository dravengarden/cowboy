---
description: Read before changing ACP negotiation, native turn delivery, resume, or split effect settlement.
---

# Turns, steering and recovery

### req-e10006: Native identity is authoritative on resume

An existing native thread resumes through advertised native support.
Unsupported or rejected resume/load must fail visibly without creating an
empty replacement. Replayed history must not duplicate the existing
transcript; new notifications continue. Restore authoritative configuration
before dispatching queued work.

Source: `src/acp_session_setup.rs`, `src/acp_v1_connection.rs`.

- Verified-by: `test:src/acp_session_conformance_tests.rs::rejected_resume_never_tries_load_or_creates_a_blank_session`
- Verified-by: `test:src/acp_session_conformance_tests.rs::unsupported_native_resume_fails_before_session_creation`
- Verified-by: `test:src/acp_session_conformance_tests.rs::load_drops_replayed_history_but_keeps_new_notifications`
- Verified-by: `test:src/acp_session_conformance_tests.rs::resumed_prompt_waits_for_authoritative_config_replies`

### req-e10007: ACP v2 negotiation and insertion reconciliation

A v2 downgrade requires typed unsupported-version evidence and a fresh
process; do not reuse partial v2 initialization as v1. Resume reconciles
retained insertion evidence rather than replaying the prompt. An idle
snapshot may settle its current run; historical usage cannot settle
another run.

Source: `src/acp_v2.rs`.

- Verified-by: `test:src/acp_v2/tests.rs::v2_downgrade_uses_a_fresh_process_and_does_not_reuse_initialization`
- Verified-by: `test:src/acp_v2/tests.rs::unsupported_version_requires_v1_in_typed_error_evidence`
- Verified-by: `test:src/acp_v2/tests.rs::v2_resume_reconciles_retained_insertion_without_replaying_the_prompt`
- Verified-by: `test:src/acp_v2/tests.rs::current_resume_snapshot_settles_an_open_run_and_historical_usage_does_not`

### req-e10008: Steering is not a new turn

Current-turn input must target a running native turn, without cancelling
it or opening a new prompt. A self-started native cycle requires its exact
cycle identity. Idle steering is refused.

Source: `src/acp.rs`, `src/acp_direct_native.rs`.

- Verified-by: `test:src/acp_session_conformance_tests.rs::current_turn_injects_without_cancel_or_new_prompt_and_refuses_idle`
- Verified-by: `test:src/acp_session_conformance_tests.rs::a_self_started_cycle_is_steerable_only_by_its_exact_name`

### req-e10009: Turn completion is not background activity

Native idle activity alone must not settle a pending prompt or clear
failure. Background work can survive the prompt response; it must retain
its independent activity projection and worker pins. ACP v2 terminal stop
targets the assigned terminal, not foreground or sibling work.

Source: `src/acp_prompt_finish.rs`, `src/acp_background_tasks.rs`,
`src/acp_v2/keeper_tasks.rs`, `src/acp_v2/terminals.rs`.

- Verified-by: `test:src/acp_session_conformance_tests.rs::native_idle_never_finishes_a_pending_prompt_or_clears_a_failure`
- Verified-by: `test:src/acp_session_conformance_tests.rs::native_background_tasks_project_activity_without_holding_the_prompt`
- Verified-by: `test:src/acp_v2/tests.rs::v2_terminal_stop_checks_assignment_and_leaves_foreground_and_sibling_running`

### req-e1000a: Reconcile uncertainty rather than repeat effects

Lost mutation results are durable unknown outcomes, distinct from refused
reads. Track uncertainty across worker reopen and advance its observation
sequence. Reconnect preserves effect identity and fences stale replies;
process obligations remain until closure, not merely leader exit.

Source: `src/worker_execution/ledger.rs`,
`components/machine/src/execution_host/ledger.rs`.

- Verified-by: `test:src/worker_execution/tests.rs::lost_mutation_replies_mark_the_effect_uncertain_durably`
- Verified-by: `test:components/machine/src/worker_execution_tests.rs::reconnect_preserves_effect_identity_and_fences_replies`
- Verified-by: `test:src/worker_execution/tests.rs::relayed_exit_evidence_retires_a_process`

### req-e1000b: Restored turns require matching completion evidence

A Controller-restored busy turn waits for its own worker and Machine;
a placeholder or idle snapshot cannot silently settle it. Match completion
to the restored turn. Partial stream failure can retain the native worker
but must not replay completed work.

Source: `src/remote_runtime/turn_end.rs`, `src/core/runtime_reconciliation.rs`,
`src/acp_prompt_finish.rs`.

- Verified-by: `test:src/core/runtime_reconciliation_tests.rs::connected_worker_adopts_restored_busy_turn`
- Verified-by: `test:src/core/runtime_reconciliation_tests.rs::idle_worker_cannot_silently_settle_a_restored_busy_turn`
- Verified-by: `test:src/core/runtime_reconciliation_tests.rs::persisted_completion_only_settles_its_own_restored_turn`
- Verified-by: `test:src/acp_session_conformance_tests.rs::partial_stream_failure_keeps_native_session_without_replaying_completed_work`
