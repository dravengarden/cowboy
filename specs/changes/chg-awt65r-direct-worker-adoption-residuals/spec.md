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

Each claim was re-checked against `main` at `11c7fc7fe` and again at
`dceb29c01` (no Machine, wire or advance code changed between them). No
drift was found. The line numbers below are current; the draft's wording stands, with the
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

Revision 2 applies all seven findings of the Neon design review
(`call-x6sz8f86`), noted inline as **[N1]**–**[N7]**.

### R1 design: durable Direct worker custody and a predecessor-era fence

1. **Socket custody record.** Every broker of this release (in any spawn
   mode) keeps one durable record,
   `<machine-root>/session-agents/direct-custody.json`:
   `{ schema: 1, boot, socket: Option<{ dev, ino, ctime_ns }>, era, fence }`.
   `fence` is `None` or `{ era, boot }`. Every broker release that binds
   its own socket does so by unlinking the configured path and binding it
   again (`bind_runtime_listener`, `machine_broker.rs:3714-3725`). Any other
   broker that listened on this path since therefore replaced the socket
   inode.
2. **Raised from construction [N5].** `Broker::new` starts the in-memory
   fence raised. The custody check below finishes before
   `durable_state.attach` (`machine_broker.rs:3587`), so no advance,
   adoption or launch can observe a cleared fence before the check has
   decided.
3. **Startup custody check**, before `remove_stale_socket`. The broker reads
   the record, the current boot identity, and an `lstat` of the socket path.
   - *Inherited listener [N5].* The broker is using a systemd-inherited
     socket (`inherited_systemd_listener`, `machine_broker.rs:3750`).
     systemd owns that inode across broker restarts, so it cannot witness
     another broker. Custody is broken: the broker raises the fence and
     persists `socket: None`. Every later start then finds no identity and
     raises again.
   - *Continuous*: the record exists with a known `socket`, its `boot`
     equals the current boot, and the existing socket's
     `(dev, ino, ctime_ns)` equals the recorded identity. The fence state
     carries forward unchanged.
   - *Boot changed [N1]*: the record's `boot` and the current boot are both
     known and differ, **and** the socket path is either absent or still
     matches the recorded identity. Every process of the recorded boot has
     ended, and no broker has bound this path since the reboot, so the
     broker clears `fence`.
   - *Broken*, which covers everything else:
     - a missing, unreadable or `socket: None` record;
     - an unknown current or recorded boot identity [N1];
     - a mismatched, missing or replaced socket on the same boot;
     - after a boot change, any other socket at the path or a failed
       `lstat` [N1].

     The broker increments `era` and raises `fence = { era, boot: current }`.

   The broker persists any fence change before it unlinks the socket. It
   persists the new socket identity only after `bind` succeeds and only if
   the fence write succeeded. A crash anywhere in that sequence leaves a
   mismatch, which the next start treats as broken. If custody I/O fails,
   the broker still starts (reboot convergence, req-4p2k7h) and keeps its
   in-memory fence raised for this incarnation.
4. **Advance gate [N3].** For any source agent on a Direct Machine,
   `verify_advance_exit` (`session_agents.rs:483-570`) replaces the
   `direct_agent_observations` guard (`session_agents.rs:510-516`):
   - If a settled `WorkerExit` exists for the source agent's account
     (`tree_exited`), it stays authoritative. This is the exact launch-tree
     proof, so named-account sources, including
     `advance_after_an_in_place_auth_transition_matches_the_current_agent`,
     keep it.
   - Otherwise, for default-account and never-launched named-account
     sources alike, the advance requires that the fence is not raised or
     that an at-advance predecessor-era proof succeeds.

   An unsettled receipt still refuses, as today (`session_agents.rs:518-523`).
   `confirm_direct_launch_absence` and every other existing check are
   unchanged.
5. **Predecessor-era proof [N2].** The broker holds the session lifecycle
   gate and the `direct_worker_pids` lock; Direct spawn and PID
   registration run under that same lock. It enumerates the platform
   process table (Linux `/proc`; macOS `sysctl` `KERN_PROC_UID`) for live,
   non-zombie processes owned by the broker's uid.
   1. **Prefilter by command name.** Read each process's `comm` (Linux
      `/proc/<pid>/comm`; macOS `kinfo_proc.kp_proc.p_comm`) and keep it as
      a candidate only when it equals a worker basename truncated to the
      OS command-name length (Linux 15 bytes, macOS `MAXCOMLEN` 16). The
      basenames are `cowboy-acp-worker`, `matrix-acp-worker`, and the
      basename of each configured worker command, including retained
      worker generations.
   2. **Read candidate arguments.** For each candidate, read argv (Linux
      `/proc/<pid>/cmdline`; macOS `KERN_PROCARGS2`). A candidate matches
      when its argv carries this Machine's worker identity: `--socket
      <configured socket>` together with `--session-id <session>`, which
      every supported release passes (`push_worker_args`,
      `worker_launch.rs:300-312`).
   3. **Decide.** The proof holds when every match is a PID that this
      broker incarnation owns in `direct_worker_pids`.
   - **Fail closed** only when a live process's `comm` cannot be read, or a
     candidate's argv cannot be read while the process is still alive. On
     macOS, `KERN_PROCARGS2` returns `EINVAL` for an exiting process, so
     recheck with `kill(pid, 0)`: `ESRCH` means gone and is skipped, and
     anything else fails closed. A PID that disappears between the steps
     is skipped. Non-candidates are never read, so unrelated same-uid
     processes with protected arguments cannot block an advance.
   - If the scan finds no unowned identity process for **any** session on
     this socket, the broker also clears the fence durably. A platform
     without an enumerator never proves absence.
6. **Not evidence.** None of these clears the fence: a fresh launch record
   or its PID, that launch's reap or exit, an `exited` or absent
   launch-owner record, the process-group absence of any recorded PID, or
   the adoption of a reconnecting peer. Adoption binds that one peer; the
   proof still runs at advance. `note_agent_launch_pid` and adoption stop
   writing observation state, and `direct_agent_observations` is removed.
7. **Rollback compatibility [N4].** The custody record is a new file in the
   Machine store. The `LaunchOwner` and `WorkerExit` schemas (both
   `deny_unknown_fields`) are unchanged, so the previous Machine release
   reads every record it knows and ignores the new file. Rolling back to it
   and then forward again breaks custody, so the forward release raises a
   new fence.

   The previous release still has the R1 defect, so it must never receive
   an advance. The fix adds `DIRECT_ERA_FENCE_PROTOCOL_VERSION` (the next
   free Machine protocol number, expected 74, advertised by releases with
   this fix).
   - `MachineCommand::AdvanceSessionAgent::minimum_protocol()`
     (`components/wire/src/machine_command_protocol.rs:11-16`) rises to that
     version. `QuerySessionAgent` and `AbortSessionAgentAdvance` stay at
     `SESSION_AGENTS_PROTOCOL_VERSION` (73), so a plan made against a
     Machine that later rolls back can still be queried and aborted.
   - The Controller's new-plan check
     (`src/remote_runtime/session_agent_advance.rs:267-271`) requires the
     new version.
   - `resume()` (`session_agent_advance.rs:305-320`) rechecks it before
     moving `planned` to `stop_requested`. On a lower protocol it leaves
     the plan in `planned`, where an abort remains possible, and reports
     `machine_runtime_upgrade_required`.

   The Machine wire format is otherwise unchanged.

**Known limit (recorded).** Argv identity finds the predecessor-era
*worker* process. Descendants that outlive their worker carry no session
identity, and default-account Direct workers have no containment, so the
proof does not cover them. Current-era default-account Direct proof is also
leader-group based. Only a qualifying boot change covers them. The `comm`
prefilter also assumes the Direct worker command execs the worker binary
directly; Direct launches spawn `worker_command` without a shell wrapper.

**Alternatives considered.**

- *Keep the in-memory observation and stop filling it on launch.* This is
  sound, but after every broker restart a Direct session that is not
  reconnected could never advance until the next reboot.
- *Always scan at advance, with no custody record.* This is simpler, but any
  residual scan refusal would then block every Direct advance indefinitely,
  not only after an observed custody break.
- *Read argv of every same-uid process, with no `comm` prefilter.* An
  unrelated process with unreadable arguments would block advances [N2].
- *Persist a per-session clearance for each era.* This adds a per-session
  durable namespace that session deletion would have to clean. The scan is
  cheap, and the Machine-wide clearance in step 5 already retires the fence.
- *Mark the era from the Machine component activator's receipts.* This
  depends on an external component and misses a manual or failed
  predecessor start. Socket custody observes every broker that binds the
  path, and inherited sockets are treated as broken.

### R3 design: exact-launch containment settlement for adopted named workers

1. **Bind at adoption [N6].** In `adopt_direct_registration`
   (`session_agents.rs:353-436`), under the `direct_worker_pids` lock, the
   broker reads the current `WorkerExit` for the session's current agent
   key. It binds settlement only when all of these hold:
   - The receipt is `!tree_exited`, carries a `containment` identity, and
     its account is named (not default).
   - The account is consistent with the agent:
     - When `journal.current` is `Some`, the receipt account equals that
       agent's named account.
     - When it is `None` (unrecorded agent 1), any declaration this broker
       holds for the session (staged or in-memory) names the same Provider
       account.
   - The peer PID's cgroup v2 membership (`/proc/<pid>/cgroup`) names
     exactly that identity's directory, and that directory's device, inode
     and root inode match the identity on the identity's boot.

   The binding is `(key, account, launch, identity, launch_owner epoch,
   pid)`. Adoption with no receipt, no containment, a default or mismatched
   account, or no matching membership proceeds as today, with no binding;
   the receipt stays unsettled and an explicit recycle remains the recovery
   path.
2. **Reconnect after a skipped binding [N6].** The observer keeps its
   settlement binding in a per-session slot that starts empty. Today a
   later registration of the same PID installs no second observer
   (`workers.insert(..).is_none()`, `session_agents.rs:426-433`). Instead,
   such a registration re-runs the binding checks under the same lock and
   fills the slot if it is still empty. It never replaces a filled slot,
   and a different PID is refused as today.
3. **Settle on exit [N7].** When `observe_adopted_direct_exit`
   (`session_agents.rs:26-67`) finds the leader's process group gone and
   the slot is filled, it calls the passive
   `ContainmentIdentity::confirm_empty`, which never signals. On success it
   calls `record_account_worker_exit`, which rechecks account and exact
   launch under `auth_candidates`. It then marks the `LaunchOwner` exited
   and releases the PID entry.
4. **Any confirmation failure [N7].** If `confirm_empty` returns any error
   (a populated group, an I/O or identity error, or an unsupported
   platform), process-group absence is not subtree proof (req-e10005).
   - The observer releases the PID entry, so stop and recycle are not
     deadlocked on a gone leader, and leaves the receipt `!tree_exited`.
     That receipt is the durable fence for replacement and advance.
   - It keeps polling passively, retrying `confirm_empty`, and stops at
     whichever comes first:
     - The exact launch's receipt reads `tree_exited`, whether set by the
       observer or by an explicit `terminate_account_worker_tree`. The
       observer then also persists `LaunchOwner.exited` if the durable
       owner still matches the bound `(epoch, pid)`.
     - The receipt names a different launch, which is not its receipt to
       write.
5. No schema change. A broker restart while polling loses only the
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

On a Direct Machine, Rule A exit proof for a source agent that has no
settled worker-exit receipt for its account must also cover workers that an
earlier broker started without a launch-owner record. This applies to
default-account and never-launched named-account sources alike. A settled
receipt for the agent's account stays authoritative.

**The fence.** Brokers keep a durable socket-custody record. A broker
starts with the fence raised in memory and decides custody before it
attaches durable state. Custody is broken, which raises a durable
predecessor-era fence, when any of these holds:

- the broker inherits its socket from systemd;
- the record is missing or unreadable, or a boot identity is unknown;
- on the same boot, the record no longer identifies the socket at the path.

A known boot change clears the fence only when the socket path is absent or
still holds the recorded socket; any other socket or a failed stat is
broken. The broker persists the fence before it replaces the socket.
Custody I/O failure never stops the broker; it keeps the fence raised in
memory.

**The proof.** While the fence is raised, an advance needs an at-advance
proof, taken under the session lifecycle gate and the Direct PID lock:

- The broker selects candidates among live processes of its uid by command
  name, against worker binary names truncated to the platform's name
  length.
- No candidate other than this incarnation's owned PID may have arguments
  naming this Machine's worker socket and the session.
- An unreadable command name of a live process, unreadable arguments of a
  candidate that is still alive, or a platform without enumeration is not
  proof.
- A scan that finds no unowned worker for any session clears the fence
  durably.
- A fresh launch, its PID, its exit, an exited or absent owner record, the
  absence of a recorded process group, and adoption of a reconnecting peer
  never clear the fence or satisfy the proof.

**Compatibility.** Launch-owner and worker-exit record formats stay
unchanged, so the previous Machine release can run on the same store.
Returning from it raises a new fence.

Source: `components/machine/src/machine_broker/session_agents.rs`,
`components/machine/src/machine_broker.rs`.

- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::rollback_gap_refuses_advance_until_current_direct_owner_exits
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::direct_custody_break_raises_a_durable_era_fence
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::boot_change_clears_the_fence_only_for_an_absent_or_recorded_socket
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::inherited_listener_breaks_custody_and_fence_starts_raised
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::era_proof_filters_by_command_name_and_fails_closed_only_on_live_unreadable_candidates
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::settled_exit_receipt_stays_authoritative_and_unreceipted_sources_need_the_era_proof
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::machine_wide_era_proof_clears_the_fence_across_restart
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::custody_write_failure_starts_the_broker_with_a_raised_fence

### ADDED req-dx7e2b: An adopted contained Direct worker's exit settles its exact launch receipt

When a broker adopts a reconnecting Direct worker, it binds exit
settlement to the session's current unsettled worker-exit receipt only
when all of these hold:

- the receipt is for a named account and carries containment;
- that account equals the current agent's account when one is recorded, or
  otherwise agrees with any declaration the broker holds;
- the peer process is a member of exactly that receipt's containment group
  (same directory and inode on the recorded boot).

A later registration of the same process may fill a binding that an
earlier one skipped, but never replaces a binding. After the worker's
process group is gone, the broker settles the receipt for that exact launch
only through passive containment-empty confirmation. It never signals
during that confirmation, and process-group absence alone is never subtree
proof.

- If confirmation fails for any reason, the broker releases the leader's
  PID ownership but leaves the receipt unsettled. Replacement and advance
  stay fenced until the group is confirmed empty or an explicit containment
  stop records the exit.
- Once the exact launch is settled, the launch owner is marked exited if it
  still matches the adopted epoch and PID.
- Adoption without a qualifying receipt, account or membership binds no
  settlement.
- A receipt that names a different launch is never written.

Source: `components/machine/src/machine_broker/session_agents.rs`,
`components/machine/src/machine_plugins/account_stop/worker_exit.rs`.

- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::adopted_named_direct_exit_settles_exact_containment_receipt
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::adopted_named_direct_exit_with_live_descendant_stays_fenced_until_containment_stop
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::adopted_named_direct_without_matching_membership_binds_no_settlement
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::adopted_binding_checks_recorded_and_unrecorded_agent_accounts
- Verified-by: manual:planned for chg-awt65r implementation — test:components/machine/src/machine_broker/session_agents.rs::reconnect_after_skipped_binding_fills_the_settlement_slot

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
held. On a Direct Machine a settled exit receipt for the source's account
is authoritative. Without one, the exit proof also covers predecessor-era
workers (req-dx7e2a), and an adopted named worker settles its receipt as
req-dx7e2b describes. The Machine journals the exit proof with the advance,
and the Controller stores it with the retired agent. A retired agent is
therefore permanently stopped.

The Machine refuses an aborted operation, answers an exact replay with the
same receipt, and answers pre-effect refusals distinctly. A committed
advance clears the session's in-memory and staged reset declarations, and
only the quiescence entries created by stops of the source agent.

The Controller holds an asynchronous per-session advance reservation and
persists the planned and stop-requested phases before writing the command.
`AdvanceSessionAgent` requires the Direct era fence protocol; query and
abort keep protocol 73. The Controller plans a new advance, and moves a
planned advance to stop-requested, only on a Machine at that protocol or
later; otherwise the plan stays abortable.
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
- Verified-by: manual:planned for chg-awt65r implementation — test:components/wire/src/machine_command_protocol.rs::advance_requires_the_direct_era_fence_protocol_while_query_and_abort_stay_at_73
- Verified-by: manual:planned for chg-awt65r implementation — test:src/remote_runtime/session_agent_advance.rs::advance_is_neither_planned_nor_resumed_below_the_direct_era_fence_protocol

## Verification

Regression tests to add or extend. The Delta anchors above are declared as
planned until the implementation lands; implementation replaces each with a
`test:` anchor. Process-table tests use an injected enumerator.
Real-process tests use fixture processes whose command name and arguments
match the worker identity.

**R1**

- `rollback_gap_refuses_advance_until_current_direct_owner_exits` (extend).
  It now runs as follows:
  1. A predecessor-era process with a worker command name and argv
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
- `boot_change_clears_the_fence_only_for_an_absent_or_recorded_socket`
  [N1]:
  - After a changed boot, an absent path or the recorded socket clears the
    fence.
  - A different socket at the path, a failed stat, or an unknown current or
    recorded boot raises it.
- `inherited_listener_breaks_custody_and_fence_starts_raised` [N5]:
  - A systemd-inherited listener persists `socket: None` and raises the
    fence.
  - A freshly constructed `Broker` refuses an unreceipted Direct advance
    before the custody check has run.
- `era_proof_filters_by_command_name_and_fails_closed_only_on_live_unreadable_candidates`
  [N2]:
  - A non-worker process with unreadable argv does not block.
  - A process for another socket or session does not block.
  - A PID owned by this incarnation does not block.
  - A live process with an unreadable command name blocks.
  - A candidate with unreadable argv blocks while alive, but is skipped once
    `kill(pid, 0)` reports `ESRCH`, which models the macOS `EINVAL` race.
  - Truncated command names (15 bytes on Linux, 16 on macOS) match.
- `settled_exit_receipt_stays_authoritative_and_unreceipted_sources_need_the_era_proof`
  [N3]:
  - With the fence raised, a named source with a settled matching receipt
    advances.
  - A never-launched named source and a default source are refused until
    the proof succeeds.
  - `advance_after_an_in_place_auth_transition_matches_the_current_agent`
    keeps passing.
- `machine_wide_era_proof_clears_the_fence_across_restart`: an advance
  whose scan finds no unowned identity process clears the fence durably,
  and a restart with continuous custody then advances without a scan.
- `custody_write_failure_starts_the_broker_with_a_raised_fence`: an injected
  custody write failure still starts the broker (reboot convergence), with
  the fence raised in memory and the socket identity not advanced.
- `advance_requires_the_direct_era_fence_protocol_while_query_and_abort_stay_at_73`
  (`components/wire/src/machine_command_protocol.rs`) [N4]: checks the
  `minimum_protocol()` table.
- `advance_is_neither_planned_nor_resumed_below_the_direct_era_fence_protocol`
  (`src/remote_runtime/session_agent_advance.rs`) [N4]:
  - A Machine at protocol 73 gets `machine_runtime_upgrade_required` for a
    new plan.
  - A `planned` record is not moved to `stop_requested` and can still be
    aborted.
  - An already `stop_requested` record refuses `Resume`
    (`AdvanceSessionAgent`) at protocol 73, recovers through `Abort`
    (`AbortSessionAgentAdvance` returning `AlreadyAdvanced` or `Aborted`),
    and still allows read-only `QuerySessionAgent`.

**R3** (Linux, using the delegated-cgroup fixture of the existing
containment tests; skipped where delegation is unavailable, as they are)

- `adopted_named_direct_exit_settles_exact_containment_receipt`: a
  named-account Direct worker is launched in containment, the broker
  restarts, and the worker reconnects and is adopted. Its leader exits
  with no descendants. The receipt for that exact launch reads
  `tree_exited`, the owner reads `exited`, and a replacement passes
  `verify_previous_worker_exit_locked` without an explicit recycle.
- `adopted_named_direct_exit_with_live_descendant_stays_fenced_until_containment_stop`
  [N7]: the leader exits while a descendant stays alive in the group, and
  a second case injects a non-populated `confirm_empty` error.
  - The receipt stays unsettled, the descendant is not signalled, the PID
    entry is released, and replacement and advance are refused.
  - `terminate_account_worker_tree` then settles the receipt.
  - The observer persists `LaunchOwner.exited` for the matching
    `(epoch, pid)` and stops. A changed owner is left untouched.
- `adopted_named_direct_without_matching_membership_binds_no_settlement`:
  a peer outside the receipt's group is adopted without settlement, and its
  exit leaves the receipt untouched.
- `adopted_binding_checks_recorded_and_unrecorded_agent_accounts` [N6]:
  - With a recorded current agent, a receipt for another account does not
    bind.
  - With agent 1 unrecorded, a default-account receipt or a declaration
    naming another account does not bind, and a consistent named receipt
    with matching membership binds.
- `reconnect_after_skipped_binding_fills_the_settlement_slot` [N6]:
  - A first adoption skips binding because its receipt is not yet present.
  - A later reconnect of the same PID fills the slot, and exit then settles
    the receipt.
  - A third reconnect does not replace the binding.

**Kept passing**: `direct_legacy_adoption_survives_restart_and_rollback_epoch`,
`legacy_adoption_serializes_verify_and_publish_against_replacement_launch`,
`adopted_direct_exit_retries_transient_read_and_releases_gone_group`,
`adopted_direct_peer_disconnect_is_stopped_and_reconciled_before_replacement`,
`advance_after_an_in_place_auth_transition_matches_the_current_agent`, and
the `advance` test helper, which now clears the fence instead of inserting
an observation.

- Verified-by: check:check-compact
