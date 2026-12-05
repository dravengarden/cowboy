# Native-first capability exposure rollout — 2026-12-05

Delivers [the native-first capability exposure plan](../design/native-first-capability-exposure-plan.md)
(T1–T7) to production: Controller, eight Plugins, the Hawk worker pin and
both resident Machines.

## Controller

- Release of `f9c7994d5` (T1–T7 integrated, complete gate passed): component
  receipt `succeeded`, `committed`; `/healthz` 200. Live `status` omitted the
  disabled capabilities and shadow post-edit telemetry was flowing.
- The converge fix `de04de26a` (below) and the Machine diagnostic `816d538b4`
  are on `main` and ship with the next Controller and Machine releases. They
  were not activated on their own: by then `main` also carried the unreleased
  Phase 2 work (Machine protocols 65–67, new store migrations), whose rollout
  belongs to that plan.

## Plugins

Published through the immutable Catalog with signed receipts:

| Plugin           | Version  | Digest          |
| ---------------- | -------- | --------------- |
| review           | 1.0.23   | `c3917544f87c…` |
| antigravity      | 0.2.65   | `eb9e87512a7a…` |
| codex            | 3.6.67   | `ffc0c37a3e3f…` |
| claude-code      | 3.20.107 | `4b0d72e92b50…` |
| claude-deepseek  | 3.1.124  | `de6cdd06a3cd…` |
| codex-deepseek   | 3.1.123  | `08fda37f51bb…` |
| deepseek-harness | 1.0.80   | `81fef0b3e731…` |
| grok             | 3.2.65   | `7066adfee10b…` |

Installation (`cowboy operator converge`):

- Hawk: converged by `cowboy-plugin-converge.timer`.
- OVH: antigravity 0.2.65, claude-code 3.20.107, codex 3.6.67, grok 3.2.65,
  review 1.0.23 — every operation `completed`, Machine receipt `applied`.
- Falcon: claude-deepseek, codex, codex-deepseek, deepseek-harness, grok and
  review to the versions above, all `completed`.
- macbook-air: refused without effect (`plugin_sdk_unsupported`: the releases
  require Plugin SDK 1.22.0). Its Machine must be refreshed on the Mac first;
  the bounded run kept the undeclared deepseek-harness 1.0.15 as the
  [SDK 1.17 rollout](sdk-1-17-rollout-2026-11-18.md) did.

Every applied run exited non-zero although each installation had completed:
the final re-read of the inventory raced the Machine's own report, so the last
Plugin (review 1.0.23) still read as 1.0.22. Hawk's `cowboy-plugin-converge`
unit failed the same way at 05:10 (its next timer run succeeded and cleared
it). `de04de26a` makes the re-read wait up
to 30 seconds while everything left is work the run completed.

## Connected Code conformance

The pin acceptance's `code-buffer-connected-conformance` first failed with
`wrong_observation`: its relay whitelist predated two legitimate maintenance
frames (`MachineEvent::WorkflowCapability`, an empty
`BackgroundCommand::Reconcile`). `3d391af9d` admits them only under the
negotiated protocol; the unchanged release then accepted 38 checks.

## Hawk worker pin and Machine

- Pin commit `468307878`: `cowboy-workers` `79fe332ee` → `f9c7994d5`, worker
  generation `worker-c7e701b14acc6023eca0`. Only that input moved; every other
  root input locks the same content.
- Acceptance: complete gate on the pin commit; native production conformance
  45 cases (writers of `468307878` and the fixture `07ebf1312`, reader-only
  fallback), receipt sha256 `b65a04b5…`; connected Code 38 checks.
- `.#cowboy-machine-writer-host-release` `nxn69d3g…`, `--maintenance`: receipt
  `succeeded`, `committed`, `published: true`.
- Machine PID `2924962` → `3761994`, desired generation
  `worker-4c97a0cf7f14f758ba74` → `worker-c7e701b14acc6023eca0`; protocol 64;
  deletion journal, incarnation namespace and installation journal
  `writer_enabled=true`. Controller PID `1274760` unchanged; all 87 execution
  keepers retained with identical PIDs.
- Idle workers cut over at once; busy ones keep their worker until their turn
  boundary.

### Finding: one idle named-account cutover crashed

`sess-1796440666827` (an idle Codex executor whose work was already merged)
ended `crashed`. Its new-generation launch failed within 200 ms of the old
worker unit's exit with only the outer context "starting transient worker
unit"; the fallback worker on the old generation resumed the thread and was
stopped 2 seconds later, before readiness. The named-account launch journal
refuses a launch while the previous worker tree's exit is unconfirmed, and the
cutover is triggered by the socket disconnect, so the refusal underneath was
most likely that race, but the warning dropped the error chain. `816d538b4`
logs the full chain on the next Machine release. Opening a crashed session
does not revive it; its next message does. Six other idle sessions cut over
cleanly.

## OVH Machine

Host-only release of `.#cowboy-machine-release` `1av565v4…` (`468307878`) with
`tools/ovh-machine-host-release.sh`: receipt
`/var/lib/columbus/ovh-machine-468307878479-20261205T060643Z` with
`committed.json`, rollback timer disarmed. Host PID `3740054` → `3899871`,
protocol 64, all 11 workers retained on `worker-4c97a0cf7f14f758ba74`.

The worker bundle was deliberately not rolled: OVH runs only Claude Code and
Antigravity sessions, so the new worker's Codex background-task guard has no
effect there, and `--workers` would have cut over the owner's busy sessions at
their turn boundaries through the race above. Roll it after the cause is
named. The host with the previous pin's worker is the pair the gate verified
before the pin advance.

## Pre-existing, unchanged by this rollout

- OVH logs `account sandbox unit stop unconfirmed` for `sess-1795107755038`
  (`cowboy-accounts-a2b7caa47d14df3e.slice` still active) about twice a minute
  since at least 03:12, before either release.
- macbook-air's Machine predates Plugin SDK 1.22.0 (codex 3.6.44 installed).

## Gate flakes met during this rollout

Both are pre-existing Antigravity tests inside the `cowboy.provider-runtime`
component digest, so a fix needs a component release and a version for every
Provider that bundles it:

- `facade-forgotten.test.mjs` held a read for a fixed 600 ms and assumed the
  helper closed and was forgotten within it; under gate load the helper
  reported normally. A deterministic fix (hold until the fake executor reports
  the process forgotten) is parked on `cowboy/agy-forgotten-test-deterministic`.
- `launch.test.mjs` "a managed binding, its target and the launch profile must
  agree" registers its directory removal before its session cleanup; node runs
  `after` hooks in registration order, so the removal can race a live fake
  `agy` (`ENOTEMPTY`), the later cleanup never runs and the leaked child keeps
  the test file alive. One complete gate hung for 54 minutes on it.
