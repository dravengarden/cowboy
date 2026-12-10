---
description: Session lifecycle admission, Cargo incremental-only reclamation, and host-wide safety limits.
---

# Session lifecycle and Cargo incremental state

The Machine broker treats confirmed hibernation and terminal deletion as
additional **opportunities** to reclaim Cargo incremental state. Neither an
idle process's cwd nor the age of a directory grants deletion authority. This
policy is independent of native runtime and conversation cleanup.

## Admission and order

- Hibernation still uses the existing prompt/permission/worker-pin fence and
  requires confirmed systemd worker exit. The additional reclamation clock
  starts at an observed idle snapshot, resets on runtime activity or unknown
  state, and is lost on reconnect. Native background activity must be known
  zero. The threshold is `retention.cargo_incremental_idle_after` (default
  two hours). A terminal stop uses the existing exit proof without an idle
  threshold; a managed worktree can be located even when the session was
  already dormant.
- The Device's live `retention.cargo_incremental_reclaim` switch disables
  lifecycle Cargo reclamation, including on terminal deletion. These
  settings are discoverable via `configuration.schema("device")` and
  `cowboy config explain --scope device`. Device file editing remains
  operator-owned; there is no remote Device config writer.
- Use offline, no-dependencies Cargo metadata from the original managed
  worktree. The metadata workspace root and final target must be session
  local. A separate build directory is admitted only from the host's
  workspace-path-hash template, expanded by Cargo itself. An arbitrary
  external directory named by checkout configuration is not admitted.
- The broker no longer empties entire marked targets during terminal
  deletion. Only an immediate profile's `incremental` subtree (including
  target-triple profiles), with Cargo marker and lock evidence, is eligible.
  Gate profiles come first. Source, transcript, dependency and final output
  paths are not traversed for removal. This narrower rule also applies to
  resumed terminal cleanup continuations.

## Safety and operational limits

One asynchronous pass at a time per resident broker. Root identity is captured
at the lifecycle transition; the hibernation ACK is sent before metadata or
cache observation. A new declaration/hibernation invalidates an outstanding
opportunity; the per-session lifecycle gate is taken without waiting and is
not held during cache observation. Cargo
metadata and observation have time and entry limits. A matching session wake
or terminal stop cancels a pending observation, while the final rename is
serialized with lifecycle admission. Unrelated session workers do not acquire
this gate.

On Linux, the reclaimer opens directories without following symlinks or
crossing descendant mount boundaries. It first attempts nonblocking exclusive
flock and OFD locks on existing Cargo build and artifact lock files. A busy
or missing required lock refuses that profile. It observes every regular
file and directory by device/inode, probes regular files with momentary
read leases, and checks host-wide process descriptors, cwd, root, executable,
maps and relevant path variables. Incomplete process inspection is a
refusal. The original worktree, directories and lock identities are
revalidated before an atomic, same-parent, no-replace quarantine rename.
Only the observed entries in that quarantine may be unlinked. Locks are
released before unlink, which runs on a blocking worker rather than the
lifecycle task. A failed or interrupted unlink leaves the quarantine for
operator inspection; the arbitrary contents of old quarantines are never
replayed. Logged byte counts are estimates of observed allocated blocks,
not a filesystem free-space receipt.

**An ordinary user Machine cannot prove host-wide process visibility on a
host that restricts other users' `/proc` entries.** It must fail closed and
does not acquire extra privileges. On such a host the structured
`Session lifecycle requested Cargo incremental reclamation` log event
carries the observed worktree identity and reason for a host-owned collector
even when the resident lane is busy. A successful metadata observation emits
`Session lifecycle nominated Cargo incremental reclamation` with the
resolved target/build paths as well. It is advisory, not a deletion grant: the
collector must re-observe the workspace and its live ownership, obtain the
same Cargo locks, perform its own complete process/lease checks, and
quarantine while fenced against renewed work. No elevated service or host
collector integration is installed by this change. A host rollout therefore
requires a separately accepted collector integration where the Machine
cannot inspect all processes; never relax the observation rule or run
workspace-controlled Cargo commands as root.
