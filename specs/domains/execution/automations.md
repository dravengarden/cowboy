---
description: Read before changing scheduled run admission, dispatch, stopping or automation recovery.
---

# Scheduled automations

### req-e1000k: Automation scheduler retains recovery when disabled

Disabling scheduling suspends due-slot processing and admitted-run dispatch,
not pending stop fences, stopping-run reconciliation or orphaned-run
recovery. Sleep is bounded by the earliest durable wake and local retry,
with a 30-second maximum and explicit wake notification.

Source: `components/server-runtime/src/server/automations/engine.rs`.

### req-e1000m: Automation admission separates owner approval and execution

Operator mutations and browser approval have distinct authority. Browser
step-up rejects stale sessions, CLI, agent and viewer callers. Run sessions
and seen-state updates are owner scoped; dispatch tokens are single-use.
Phase 1A refuses split placement and detects revoked Machines.

Source: `components/server-runtime/src/server/automations/auth.rs`,
`components/server-runtime/src/server/automations/api.rs`,
`src/worker/execution_launch.rs`.

- Verified-by: `test:components/server-runtime/src/server/automations/tests.rs::browser_step_up_boundary_rejects_cli_stale_sessions_agents_and_viewers`
- Verified-by: `test:components/server-runtime/src/server/automations/tests.rs::automation_run_sessions_and_seen_patches_are_strictly_owner_scoped`
- Verified-by: `test:components/server-runtime/src/server/automations/tests.rs::hub_prompt_fencing_and_single_use_dispatch_tokens_for_automation_runs`
- Verified-by: `test:components/server-runtime/src/server/automations/tests.rs::phase_1a_rejects_split_placement_and_detects_revoked_machines`

### req-e1000n: Stopping retains occupancy

Cancel-previous does not release a slot merely by entering stopping.
Pause preserves the circuit latch and blocks manual run until browser
resume. Keep settlement and subsequent admission separate from the
request to stop.

Source: `components/store/src/store/automations/`,
`components/server-runtime/src/server/automations/engine.rs`.

- Verified-by: `test:components/store/src/store/automations/tests.rs::cancel_previous_retains_slot_in_stopping_and_mark_seen_is_atomic`
- Verified-by: `test:components/store/src/store/automations/tests.rs::pause_preserves_circuit_latch_and_blocks_manual_run_until_browser_resume`

### req-e1000t: Checkpoint uncertainty remains recoverable

A quiet preflight commits its target-owned state checkpoint before
terminal settlement. A lost commit reply enters Settling with retry
backoff; it is not a failed or quiet result. Settling stays visible to
active-run recovery, not the stopping-run scan. Explicit checkpoint
refusal instead fails with unchanged state.

Source: `components/server-runtime/src/server/automations/engine/launch.rs`,
`components/store/src/store/automations/`.

- Verified-by: `test:components/store/src/store/automations/tests.rs::sqlite_round3_settling_defer_followup_and_machine_scoped_fences`
