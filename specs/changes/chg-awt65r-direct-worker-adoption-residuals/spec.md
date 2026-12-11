# Direct worker adoption residuals from S1-R2 review

Records the residual findings that the round-4 reviews of chg-scbq5x
S1-R2 (Sol `call-tsay6p3q`, Neon `call-gwf605tm`, both on fix commit
`02266084c`) left open after the owner accepted shipping S1. chg-scbq5x
closed at `f29f8e143`; its session-agent requirements are now Living Specs
(`specs/architecture/session-agents.md`), and the baselines below are
stamped against that HEAD.

Scope (owner decision): **R1** and **R3**. R1 is a hard prerequisite for
enabling session-agent advance (chg-y04py9 S2) on `SpawnMode::Direct`
Machines. **R2 is a recorded non-goal** (fail-closed by design) and is out
of scope. All items are `SpawnMode::Direct` only; Linux production Machines
use `SpawnMode::SystemdUser` and are unaffected. Production Direct Machines
are macOS; named-account Direct workers need cgroup containment, so R3 is
Linux Direct only.

## Symptom & Reproduction

Each claim was re-checked against `main` at `11c7fc7fe`. No drift was found.
The line numbers below are current; the draft's wording stands, with the
evidence path made exact.

**R1 — Fresh launch certifies absence of an unobserved rollback worker
(S2 gate).** After a rollback, a predecessor broker can start a
default-account Direct worker without writing the launch-owner journal, so
the durable owner record stays absent or `exited` from before the rollback.
The current broker restarts with an empty in-memory
`direct_agent_observations` set (`machine_broker.rs:530`), which by itself
fails closed. Nothing in the Direct launch path looks for an unregistered
process: `await_previous_direct_worker` (`worker_launch.rs:646-675`) waits
only on the in-memory `direct_worker_pids` entry, and
`confirm_direct_launch_absence` (`session_agents.rs:460-481`) accepts an
`exited` or absent owner. So `launch_worker_process`
(`account_unit/serialized.rs:5-112`) spawns a fresh worker, and
`note_agent_launch_pid` (`session_agents.rs:209-223`) inserts the session
into `direct_agent_observations`. Once the reaper marks the fresh owner
`exited`, `verify_advance_exit` (`session_agents.rs:483-570`) passes its
Direct guard (`session_agents.rs:510-516`: observation plus an owner record)
and `confirm_direct_launch_absence`. The unregistered predecessor-era worker
is still alive, so the advance receives a false Rule A receipt. Only an
advance can reach this. The existing regression
`rollback_gap_refuses_advance_until_current_direct_owner_exits`
(`session_agents.rs:1029-1088`) covers only the case where the
predecessor-era worker reconnects and is adopted before it exits. It never
launches a fresh worker while that process is alive.

**R2 — Adopted Direct worker cannot be stopped after another broker restart
without a reconnect (non-goal, out of scope).** In-memory PID ownership and
the exit observer for an adopted worker are installed only at registration
(`session_agents.rs:353-436`). If the broker restarts again and the worker
never reconnects, `direct_worker_pids` is empty. Stop and replacement
(`recycle.rs:145-158`, `worker_launch.rs::await_previous_direct_worker`)
then skip termination, and `confirm_direct_launch_absence` refuses every
replacement while the recorded group exists. This is the existing
fail-closed Direct design (broker-launched Direct workers behave the same).
It is recorded, not scheduled.

**R3 — Adopted named-account Direct worker exit does not settle the
containment receipt.** `observe_adopted_direct_exit`
(`session_agents.rs:26-67`) records only `LaunchOwner.exited` and removes
the PID entry. `WorkerExit.tree_exited` stays false, so ordinary
replacement is refused by `verify_previous_worker_exit_locked`
(`machine_plugins/account_stop/worker_exit.rs:1129-1189`, "previous worker
tree exit unconfirmed"), and advance is refused by `verify_advance_exit`
(`session_agents.rs:518-523`). That lasts until an explicit recycle runs
`terminate_account_worker_tree` (`recycle.rs:163-175`,
`worker_exit.rs:1513-1526`). A broker-launched named worker instead settles
in its reaper through `Containment::finish` and
`record_account_worker_exit_current`
(`account_unit/serialized.rs:607-629`). This happens only on Linux
`SpawnMode::Direct`, with a named-account worker that survived an unclean
broker restart.

## Root Cause

Legacy (pre-S1-R2) Direct workers carry no launch-owner record. S1-R2 adopts
them on reconnect, but adoption establishes ownership only from the live
peer:

- **R1.** The absence proof for the predecessor era is an in-memory set that
  any current-era launch fills (`note_agent_launch_pid`). A launch record
  proves only that launch; it says nothing about processes started before
  this broker incarnation without a record.
- **R2.** Adoption cannot reconstruct ownership without a peer.
- **R3.** The adoption observer has no binding to the named launch's
  `WorkerExit` receipt or its containment identity, so it cannot take the
  exact-launch containment path that the reaper uses.

## Fix & Regression Guard

### R1 design: durable Direct worker custody and a predecessor-era fence

1. **Socket custody record.** Every broker of this release (in any spawn
   mode) keeps one durable record,
   `<machine-root>/session-agents/direct-custody.json`:
   `{ schema: 1, boot, socket: { dev, ino, ctime_ns }, era, fence }`.
   `fence` is `None` or `{ era, boot }`. Every broker release binds its
   worker socket the same way, by unlinking the configured path and binding
   it again (`bind_runtime_listener`, `machine_broker.rs:3713-3724`). Any
   other broker that listened on this path since therefore replaced the
   socket inode.
2. **Startup custody check**, before `remove_stale_socket`:
   - *Continuous*: the record exists, its `boot` equals the current boot,
     and the existing socket's `(dev, ino, ctime_ns)` equals the recorded
     identity. The fence state carries forward unchanged.
   - *Boot changed*: every process of the recorded boot has ended. The
     broker clears `fence`.
   - *Broken*, which covers anything else: the record is missing (first
     start of this release), unreadable or mismatched, or the socket is
     missing or replaced, all on the same boot. The broker increments
     `era` and raises `fence = { era, boot: current }`.

   The broker persists any fence change before it unlinks the socket. It
   persists the new socket identity only after `bind` succeeds and only if
   the fence write succeeded. A crash anywhere in that sequence leaves a
   mismatch, which the next start treats as broken. If custody I/O fails,
   the broker still starts (reboot convergence, req-4p2k7h) and holds a
   raised fence in memory for this incarnation.
3. **Advance gate.** For a default-account source agent on a Direct
   Machine, `verify_advance_exit` replaces the
   `direct_agent_observations` guard with a check: the fence is not raised,
   or an at-advance predecessor-era proof succeeds for the session. The
   named-account branch keeps its exact `WorkerExit.tree_exited` proof, now
   reachable after adoption through R3. `confirm_direct_launch_absence`
   and every other existing check are unchanged.
4. **Predecessor-era proof.** The broker holds the session lifecycle gate
   and the `direct_worker_pids` lock; Direct spawn and PID registration run
   under that same lock. It enumerates the platform process table (Linux
   `/proc`; macOS `sysctl` `KERN_PROC` / `KERN_PROCARGS2`) for live,
   non-zombie processes owned by the broker's uid whose argv carries this
   Machine's worker identity (`--socket <configured socket>` together with
   `--session-id <session>`, which every supported release passes; see
   `push_worker_args`, `worker_launch.rs:300-312`). The proof holds when
   every match is a PID that this broker incarnation owns in
   `direct_worker_pids`. A same-uid process whose argv cannot be read is
   not evidence of absence. If the scan finds no unowned identity process
   for **any** session on this socket, the broker also clears the fence
   durably. A platform without an enumerator never proves absence.
5. **Not evidence.** None of these clears the fence: a fresh launch record
   or its PID, that launch's reap or exit, an `exited` or absent
   launch-owner record, the process-group absence of any recorded PID, or
   the adoption of a reconnecting peer. Adoption binds that one peer; the
   proof still runs at advance. `note_agent_launch_pid` and adoption stop
   writing observation state, and `direct_agent_observations` is removed.
6. **Rollback compatibility.** The custody record is a new file in the
   Machine store. The `LaunchOwner` and `WorkerExit` schemas (both
   `deny_unknown_fields`) are unchanged, so the previous Machine release
   reads every record it knows and ignores the new file. Rolling back to
   it and then forward again breaks custody, so the forward release raises
   a new fence. The previous release still has the R1 defect, so the
   Controller must never send an advance to it. The Controller therefore
   plans a new advance only for a Machine at
   `DIRECT_ERA_FENCE_PROTOCOL_VERSION` or later (the next free Machine
   protocol number, expected 74, advertised by releases with this fix). It
   does this by replacing the `SESSION_AGENTS_PROTOCOL_VERSION` check at
   `src/remote_runtime/session_agent_advance.rs:267-271`. Advances that are
   already planned keep their recover-or-abort path. The Machine wire
   format is unchanged.

**Known limit (recorded).** Argv identity finds the predecessor-era
*worker* process. Descendants that outlive their worker carry no session
identity, and default-account Direct workers have no containment, so the
proof does not cover them. Current-era default-account Direct proof is also
leader-group based. Only a boot change covers them.

**Alternatives considered.**

- *Keep the in-memory observation and stop filling it on launch.* This is
  sound, but after every broker restart a Direct session that is not
  reconnected could never advance until the next reboot.
- *Always scan at advance, with no custody record.* This is simpler, but
  scan imperfections (an unreadable process) would then block every Direct
  advance indefinitely, not only after an observed custody break.
- *Persist a per-session clearance for each era.* This adds a per-session
  durable namespace that session deletion would have to clean. The scan is
  cheap, and the Machine-wide clearance in step 4 already retires the fence.
- *Mark the era from the Machine component activator's receipts.* This
  depends on an external component and misses a manual or failed
  predecessor start. Socket custody observes every broker that could have
  accepted workers.

### R3 design: exact-launch containment settlement for adopted named workers

1. **Bind at adoption.** In `adopt_direct_registration`, under the
   `direct_worker_pids` lock and for a named-account current agent, the
   broker reads the current `WorkerExit`. It binds settlement only when
   all of these hold:
   - the receipt is `!tree_exited`, belongs to the current agent's account,
     and carries a `containment` identity;
   - the peer PID's cgroup v2 membership (`/proc/<pid>/cgroup`) names
     exactly that identity's directory;
   - that directory's device, inode and root inode match the identity on
     the identity's boot.

   The observer then carries `(key, account, launch, identity)`. Adoption
   with no receipt, no containment, or no matching membership proceeds as
   today, with no binding; the receipt stays unsettled and an explicit
   recycle remains the recovery path.
2. **Settle on exit.** When `observe_adopted_direct_exit` finds the leader's
   process group gone and settlement is bound, it calls the passive
   `ContainmentIdentity::confirm_empty`, which never signals. It then calls
   `record_account_worker_exit`, which rechecks account and exact launch
   under `auth_candidates`. Only then does it mark the `LaunchOwner`
   exited and release the PID entry.
3. **Descendants survive.** If the cgroup is still populated, process-group
   absence is not subtree proof (req-e10005). The observer releases the PID
   entry, so stop and recycle are not deadlocked on a gone leader, and
   leaves the receipt `!tree_exited`. That receipt is the durable fence for
   replacement and advance. The observer keeps polling passively. It stops
   once the exact launch's receipt reads `tree_exited` (set by itself or by
   an explicit `terminate_account_worker_tree`), or once the receipt names a
   different launch, which is not its receipt to write.
4. No schema change. A broker restart while polling loses only the
   observer. The receipt stays unsettled, and recovery is the existing
   explicit containment stop, the same as for a reaper lost across a
   restart.

**Alternatives considered.**

- *Bind through a new launch ID field in `LaunchOwner`.* This breaks
  `deny_unknown_fields` readers on rollback, and pre-S1-R2 named workers
  would still lack it.
- *Treat leader process-group absence as tree exit.* This contradicts
  req-e10005.
- *Signal the containment group from the observer.* This needs explicit
  stop authority, which a passive exit observation does not have.

### R2

No change is planned. Revisit only if Direct mode gains a durable process
incarnation identity that makes signalling an unreconnected PID safe.

## Delta

### ADDED req-dx7e2a: Direct worker absence proof covers predecessor-era workers

On a Direct Machine, Rule A exit proof for a default-account source agent
must also cover workers that an earlier broker started without a
launch-owner record. Brokers keep a durable socket-custody record. A
same-boot start whose worker socket the previous record no longer
identifies, including a first start or a missing or unreadable record,
raises a durable predecessor-era fence. The broker persists the fence before
it replaces the socket. A boot change clears the fence. Custody I/O failure
never stops the broker; it holds the fence raised in memory.

- While the fence is raised, an advance needs an at-advance proof. Under the
  session lifecycle gate and the Direct PID lock, the process table must
  show no live process owned by the broker's uid, other than this
  incarnation's owned PID, whose arguments name this Machine's worker socket
  and the session.
- An unreadable same-uid process, or a platform without enumeration, is not
  proof. A scan that finds no unowned worker for any session clears the
  fence durably.
- A fresh launch, its PID, its exit, an exited or absent owner record, the
  absence of a recorded process group, and adoption of a reconnecting peer
  never clear the fence or satisfy the proof.
- Launch-owner and worker-exit record formats stay unchanged, so the
  previous Machine release can run on the same store. Returning from it
  raises a new fence.

Source: `components/machine/src/machine_broker/session_agents.rs`,
`components/machine/src/machine_broker.rs`.

- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::rollback_gap_refuses_advance_until_current_direct_owner_exits
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::direct_custody_break_raises_a_durable_era_fence
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::era_proof_ignores_other_sockets_and_fails_closed_on_unreadable_processes
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::machine_wide_era_proof_clears_the_fence_across_restart
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::custody_write_failure_starts_the_broker_with_a_raised_fence

### ADDED req-dx7e2b: An adopted contained Direct worker's exit settles its exact launch receipt

When a broker adopts a reconnecting named-account Direct worker, it binds
exit settlement to the current agent's unsettled worker-exit receipt. It
does so only when the peer process is a member of exactly that receipt's
containment group (same directory and inode on the recorded boot). After
the worker's process group is gone, the broker settles the receipt for
that exact launch only through passive containment-empty confirmation. It
never signals during that confirmation, and process-group absence alone is
never subtree proof.

- While the containment group is still populated, the broker releases the
  leader's PID ownership but leaves the receipt unsettled. Replacement and
  advance stay fenced until the group is confirmed empty or an explicit
  containment stop records the exit.
- Adoption without a receipt, containment or matching membership binds no
  settlement, and the receipt stays as it was.
- A receipt that names a different launch is never written.

Source: `components/machine/src/machine_broker/session_agents.rs`,
`components/machine/src/machine_plugins/account_stop/worker_exit.rs`.

- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::adopted_named_direct_exit_settles_exact_containment_receipt
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::adopted_named_direct_exit_with_live_descendant_stays_fenced_until_containment_stop
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::adopted_named_direct_without_matching_membership_binds_no_settlement

### MODIFIED req-sg1a07 @ sha256:b6201576d161: Agent identity changes only through a recoverable advance of a fully stopped agent

The Machine refuses a declaration or ensure whose agent number, Provider or
account differs from the session's recorded current agent. A declaration
without an agent number matches the current agent when its Provider and
account do, and is accepted as today while agent 1's identity is unrecorded.

`AdvanceSessionAgent` carries the source and target agent references: agent
number, Provider and account, never auth generation or release pins, which
change within an agent. Agent-1 sessions have no advance journal; the first
advance creates it from the Controller-supplied source, and an abort for a
session without a journal writes only the abort tombstone. Without a
journal, the source must be agent 1; no declaration, worker or exit receipt
is required, so hibernated, default-account and never-launched sessions
advance too.

**Rule A.** The source agent must be fully stopped: its worker tree exit
confirmed, every account stop or quiesce for it settled, and no admission
held. On a Direct Machine a default-account source's exit proof also covers
predecessor-era workers (req-dx7e2a). A named-account source's proof is its
exact launch receipt, which an adopted worker settles as req-dx7e2b
describes. The Machine journals the exit proof with the advance, and the
Controller stores it with the retired agent. A retired agent is therefore
permanently stopped.

The Machine refuses an aborted operation, answers an exact replay with the
same receipt, and answers pre-effect refusals distinctly. A committed
advance clears the session's in-memory and staged reset declarations, and
only the quiescence entries created by stops of the source agent.

The Controller holds an asynchronous per-session advance reservation and
persists the planned and stop-requested phases before writing the command.
It plans a new advance only on a Machine at the Direct era fence protocol or
later, so a Machine without the predecessor-era proof never receives one;
an already planned advance keeps its recovery and abort paths.
It persists the Machine receipt on arrival. It aborts only from the planned
phase or through a durable Machine abort tombstone, never from a read-only
query, and otherwise commits forward after disconnect or either side's
restart. The commit flushes buffered writes, then in one transaction
allocates the marker sequence and writes the new agent, the retirement with
its exit evidence, the segment, the projection, the `agent_switched` marker
and the committed phase. Below protocol 73 the Controller launches no
session whose active agent is not 1.

- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::declare_refuses_agent_identity_change_without_advance
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::advance_requires_exited_tree_is_idempotent_and_survives_restart
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::advance_refuses_an_unsettled_stop_and_records_exit_evidence
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::first_advance_creates_the_journal_and_abort_without_journal_writes_only_a_tombstone
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::abort_tombstone_refuses_a_late_advance_from_an_old_connection
- Verified-by: test:components/machine/src/machine_broker/session_agents.rs::advance_after_an_in_place_auth_transition_matches_the_current_agent
- Verified-by: test:src/remote_runtime/session_agent_advance.rs::advance_recovers_after_disconnect_and_either_restart
- Verified-by: test:components/store/src/store/session_agents.rs::advance_commit_is_atomic_on_both_backends
- Verified-by: manual:planned for chg-awt65r implementation — test:src/remote_runtime/session_agent_advance.rs::advance_is_not_planned_below_the_direct_era_fence_protocol

## Verification

Regression tests to add or extend. The Delta anchors above are declared as
planned until the implementation lands; implementation replaces each with a
`test:` anchor.

**R1**

- `rollback_gap_refuses_advance_until_current_direct_owner_exits` (extend).
  It now runs as follows:
  1. A predecessor-era process whose argv carries
     `--socket <broker socket> --session-id fixture` stays alive while the
     next broker launches a fresh Direct worker through
     `launch_worker_process`.
  2. That fresh worker exits and is reaped, and its owner record reads
     `exited`.
  3. Advance is `Refused`.
  4. After the predecessor-era process is killed, advance is `Advanced`.

  The existing adopt-then-exit path keeps passing.
- `direct_custody_break_raises_a_durable_era_fence`:
  - A missing record, or a socket rebound by another binder on the same
    boot, raises the fence before the socket is replaced.
  - A restart with continuous custody keeps it raised.
  - A changed boot identity clears it.
- `era_proof_ignores_other_sockets_and_fails_closed_on_unreadable_processes`,
  with an injected process enumerator:
  - A process for another socket or session does not block.
  - An unreadable same-uid process blocks.
  - A PID owned by this broker incarnation does not block.
- `machine_wide_era_proof_clears_the_fence_across_restart`: an advance
  whose scan finds no unowned identity process clears the fence durably,
  and a restart with continuous custody then advances without a scan.
- `custody_write_failure_starts_the_broker_with_a_raised_fence`: an injected
  custody write failure still starts the broker (reboot convergence), with
  the fence raised in memory and the socket identity not advanced.
- `advance_is_not_planned_below_the_direct_era_fence_protocol`
  (`src/remote_runtime/session_agent_advance.rs`): a Machine at protocol 73
  gets `machine_runtime_upgrade_required` for a new plan, and an already
  planned advance still recovers or aborts.

**R3** (Linux, using the delegated-cgroup fixture of the existing
containment tests; skipped where delegation is unavailable, as they are)

- `adopted_named_direct_exit_settles_exact_containment_receipt`: a
  named-account Direct worker is launched in containment, the broker
  restarts, and the worker reconnects and is adopted. Its leader exits
  with no descendants. The receipt for that exact launch reads
  `tree_exited`, the owner reads `exited`, and a replacement passes
  `verify_previous_worker_exit_locked` without an explicit recycle.
- `adopted_named_direct_exit_with_live_descendant_stays_fenced_until_containment_stop`:
  the leader exits while a descendant stays alive in the group.
  - The receipt stays unsettled, the descendant is not signalled, and
    replacement and advance are refused.
  - `terminate_account_worker_tree` then settles the receipt, and the
    observer stops.
- `adopted_named_direct_without_matching_membership_binds_no_settlement`:
  a peer outside the receipt's group is adopted without settlement, and its
  exit leaves the receipt untouched.

**Kept passing**: `direct_legacy_adoption_survives_restart_and_rollback_epoch`,
`legacy_adoption_serializes_verify_and_publish_against_replacement_launch`,
`adopted_direct_exit_retries_transient_read_and_releases_gone_group`,
`adopted_direct_peer_disconnect_is_stopped_and_reconciled_before_replacement`,
and the `advance` test helper, which now raises and clears the fence instead
of inserting an observation.

- Verified-by: check:check-compact
