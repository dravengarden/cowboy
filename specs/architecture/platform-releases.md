---
description: Read before changing component release outputs, worker retention, boot admission or host recovery.
---

# Component releases and convergence

### req-4p2k7f: Independently activated component artifacts

Build the narrowest immutable release from the exact clean verified
revision. The Nix artifact is the deployment source, not a mutable stable
checkout or a full host-system rebuild.

| Output (prefix `cowboy-`) | Activation boundary |
| --- | --- |
| `web-release` | Web root only; no process restart |
| `controller-release` | Controller service only |
| `machine-release` | Machine, worker and Code/Zed generation; explicit maintenance |
| `machine-host-release` | Resident Machine, retained accepted workers |
| `machine-host-bootstrap-release` | Resident cold-recovery input, retained workers |
| `machine-writer-host-release` | Resident Machine retaining accepted workers and installed writer capability |

The Web artifact depends on Web tests and structure checks; the Controller
artifact depends on structure checks. Release outputs carry source receipts;
`matrix-*` aliases resolve to the corresponding Cowboy artifacts. Activation
and verification of the component receipt are separate from Git publication.

Source: `flake.nix` release definitions. Operational acceptance:
[deploy and build](../../docs/architecture/10-deploy-build.md).

### req-4p2k7g: Retain worker and writer boundaries

Host-only releases bind the `cowboy-workers` input's exact worker generation
and native execution runtime. They retain its source receipt in
`retained-worker-source.json`; recovery preserves existing executor digests.

- Retention requires byte-identical native wire, SDK and dependency interface
  files. A changed interface needs a separately accepted worker maintenance
  boundary, not a forced host-only artifact.
- Ordinary and bootstrap Machine builds are reader-only. Bootstrap omits
  the desired-generation argument; ordinary builds carry it.
- The writer variant is non-bootstrap and retains workers. It declares
  Session deletion and incarnation reader/writer schema 1; other variants
  declare reader 1, writer 0. Writer startup admission is separate from
  constructing the artifact.

Source: `flake.nix` (retained-worker-interface-compatible and
machine-release-matrix).

### req-4p2k7h: Reboot convergence is a product invariant

After a successful host boot, the Controller and Machines must converge
without a human step; no production reboot is needed to test this contract.

- Service managers start host processes at boot and restart failures,
  including requested exit 75, without a permanent start-rate lockout.
  Peer readiness is retried; transient sockets and units are reconstructed.
- Preserve native identities, durable queue and workspace across loss of
  transient execution. A running turn ends interrupted; unknown outcomes
  are not replayed as new effects. Pending explicit sends resume when ready.
- A lost lifetime requires boot identity or exact unit evidence; missing
  legacy boot evidence is uncertainty, not proof of loss.
- Current macOS per-user LaunchAgent starts on login, not before login:
  pre-login convergence remains an acceptance gap.

Source: `packaging/matrix-machine.service`,
`components/cli/src/machine_install.rs`,
`components/machine/src/worker_execution_tests.rs`. Isolated recovery
scenarios: `tools/execution_session_conformance.py` (`runtime_reboot`,
`execution_boot_recovery`).

- Verified-by: `test:components/cli/src/machine_install.rs::service_managers_restart_the_machine_after_every_boot_and_host_restart`
- Verified-by: `test:components/machine/src/worker_execution_tests.rs::reconnect_preserves_effect_identity_and_fences_replies`
