# Direct worker adoption residuals from S1-R2 review

Draft. Records the residual findings that the round-4 reviews of chg-scbq5x
S1-R2 (Sol `call-tsay6p3q`, Neon `call-gwf605tm`, both on fix commit
`02266084c`) left open after the owner accepted shipping S1. Item R1 is a
hard prerequisite for enabling session-agent advance (chg-y04py9 S2) on
`SpawnMode::Direct` Machines. All items are `SpawnMode::Direct` only; Linux
production Machines use `SpawnMode::SystemdUser` and are unaffected.

## Symptom & Reproduction

**R1 — Fresh launch certifies absence of an unobserved rollback worker
(S2 gate).** After a rollback, a predecessor broker can start a
default-account Direct worker without writing the launch-owner journal, so
the durable owner record stays absent or `exited` from before the rollback.
If the current broker then launches and reaps a fresh Direct worker,
`note_agent_launch_pid` marks the session as observed and the fresh exited
owner satisfies the absence guard in
`components/machine/src/machine_broker/session_agents.rs` (around
`confirm_direct_launch_absence`), although the unregistered predecessor-era
worker is still alive. A session-agent advance would then receive a false
absence receipt. Reachable only through an advance.

**R2 — Adopted Direct worker cannot be stopped after another broker restart
without a reconnect.** In-memory PID ownership and the exit observer for an
adopted worker are installed only at registration. If the broker restarts
again and the worker never reconnects, `direct_worker_pids` is empty, stop
and replacement (`recycle.rs`, `worker_launch.rs::await_previous_direct_worker`)
skip termination, and `confirm_direct_launch_absence` refuses every
replacement. This is the existing fail-closed Direct design (broker-launched
Direct workers behave the same); it is recorded, not scheduled.

**R3 — Adopted named-account Direct worker exit does not settle the
containment receipt.** `observe_adopted_direct_exit` records only
`LaunchOwner.exited` and removes the PID entry; `WorkerExit.tree_exited`
stays false, so ordinary replacement is refused by
`verify_previous_worker_exit_locked`
(`machine_plugins/account_stop/worker_exit.rs`) until an explicit recycle
runs containment reconciliation. Only on Linux `SpawnMode::Direct` with a
named-account worker that survived an unclean broker restart.

## Root Cause

Legacy (pre-S1-R2) Direct workers carry no launch-owner record. S1-R2 adopts
them on reconnect, but adoption establishes ownership only from the live
peer; it neither proves the absence of other predecessor-era workers (R1)
nor reconstructs ownership without a peer (R2), and it bypasses the
named-account containment path (R3).

## Fix & Regression Guard

- R1 (required before S2 enables advance on Direct Machines): keep an
  unresolved predecessor-era fence that is independent of new launch
  records, cleared only by evidence covering that era. Extend
  `rollback_gap_refuses_advance_until_current_direct_owner_exits` so the
  legacy process stays alive through a fresh launch and exit.
- R2: none planned. Revisit only if Direct mode gains a durable process
  incarnation identity that makes signalling an unreconnected PID safe.
- R3: route adopted named-account worker exit through exact-launch
  containment confirmation and receipt settlement, without treating group
  absence alone as subtree proof.

## Delta

To be written when this change is scheduled.

## Verification

To be written when this change is scheduled.
