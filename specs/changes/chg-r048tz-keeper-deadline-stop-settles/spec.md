# Native-deadline stops settle keeper tasks

## Symptom & Reproduction

Live evidence, 2026-12-11 (claude-code, ACP v2, OVH worker, Hawk target):

- `sess-4ba5q9zk` ended its last turn (lifecycle back to `running` at
  seq 755–757) yet `background_tasks` stays 1 and the Web UI shows
  "Waiting on 1 background task…" indefinitely.
- `GET /api/sessions/sess-4ba5q9zk/tasks`: native task `237bd1c9…`
  (`source: remote_claude_keeper`) is `status: "stopping"`,
  `stop_capability: "none"`, last updated 2026-12-10 06:13 UTC (~28 h).
  Its target process on Hawk no longer exists. Six sibling tasks are
  `done`/`stopped`.
- The task was a backgrounded remote Bash wait loop
  (`while pgrep -f "…" …; do sleep 15; done`) that never exits naturally
  (`pgrep -f` matches its own command line). Claude's native runtime killed
  it at its 30-minute background time limit. A sibling stopped by the
  model's own `TaskStop` (`3d33816d…`) settled correctly to `stopped`.
- `sess-jftwhnkk` currently runs the same self-matching wait loop
  (`71322af8…`, `running`); it will hit the same path at its deadline.

Reproduce (runtime unit level): bind a mirrored background job
(`/task-bind`), deliver a native task notification with
`<status>killed</status>` and "was stopped after reaching its background
time limit", let the target confirm exit, then poll `keeperTaskList`:
the job reports `stopping` forever and `taskMirrorState` stays
`confirmed_cancelled`.

## Root Cause

In `plugins/claude-code/runtime`:

1. `context-mod.js` `stopAtDeadline` deletes `jobMirrors[jobId]` and posts
   `/task-deadline`; `mod-bridge.mjs` maps it to `tools.cancelTasks([id])`,
   which persists `stopped: true, terminationCause: "owner_cancelled"`.
2. `tools.mjs` `keeperTaskList` reports a stopped job as
   `nativeStopAcknowledged ? "stopped" : "stopping"`.
3. `nativeStopAcknowledged` is set only by `/task-mirror-stop-ack`
   (`stopMirror`, which runs only right after a model `TaskStop` and needs
   the deleted `jobMirrors` entry) or `/keeper-task-ack` (an explicit
   keeper Stop from Matrix). The deadline path triggers neither: the native
   task was already ended by native itself, so nothing ever acknowledges it.
4. `src/acp_v2/keeper_tasks.rs` counts `stopping` as active; the
   Controller projects an active worker-task row, so the UI spins forever.

Two adjacent stuck-forever paths share the same state machine:

5. `tools.mjs` `settleUnknownCancellation` returns early for any job with
   `mirror`. When the executor no longer knows the target process
   (`unknown process|not found|no such process`), a mirrored job keeps
   `cancelRequested: true`, retries terminate+read every second forever,
   never sets `targetExitConfirmed`, and reports `stopping` with
   `can_cancel_terminal: false` — no UI Stop either.
6. A model `TaskStop` whose target exit is confirmed later than the 10 s
   `collect` window leaves `taskMirrorState` at `cancel_requested` when
   `stopMirror` runs once; it returns without native `TaskStop`. The row
   stays `stopping` until a human presses Stop.

Provider audit (read-only, 2026-12-11):

- **claude-deepseek** shares the same runtime (`adapter_slot: "claude"`)
  but runs ACP v1 (no `COWBOY_CLAUDE_ACP_V2`), so no keeper report reaches
  Matrix today. It is fixed by the same code and must stay fixed if v2 is
  enabled.
- **codex / codex-deepseek** (v1 `cowboyBackgroundTasks`, v2
  `StateUpdate.background`) recompute from the live terminal inventory:
  self-healing, not affected.
- **Claude SDK `background_tasks_changed`** replaces the whole set:
  self-healing, not affected.
- **grok, matrix-pi-openai/deepseek, deepseek-harness** report no
  background tasks: not affected.
- **antigravity direct-native** (`direct-native-pins.mjs`) keeps a
  background `run_command`/daemon row `running` until a late terminal
  `tool_call_update`, `manage_task`, swarm kill, timer deadline or session
  release. Whether the native binary always sends that late update is not
  established; 0 of 164 Antigravity sessions currently show a background
  task. Out of scope here; tracked as a follow-up requiring evidence before
  a fix (see Follow-up).

## Fix & Regression Guard

All changes are inside the claude-code runtime; Matrix's Rust keeper
projection and its fail-closed pin rules are unchanged (no time-based
release of an unproven pin).

**A. Native-ended deadline stops acknowledge themselves.**
`/task-deadline` calls a new `tools.stopAtNativeDeadline(id)` that, in the
same persisted save that records cancel intent, marks the mirrored job
`nativeEnded: "deadline"`. A native-ended job needs no native `TaskStop`:
whenever its target exit becomes confirmed (in `cancelTasks`'s immediate
reconcile, in a later `reconcileCancellation`, or already confirmed),
the same save that sets `targetExitConfirmed` also sets
`nativeStopAcknowledged: true`. Until the target confirms exit the row
stays `stopping` (the remote process may still run). For native-ended jobs
`keeperTaskList` reports `can_cancel_terminal: false` and `stopKeeperTask`
refuses ("This task already ended"), so no `query.stopTask` is ever sent
for a native task native already killed. Jobs that were not mirrored or
already ended naturally are unchanged.

**B. Unknown mirrored targets settle with the same proof as unmirrored ones.**
`settleUnknownCancellation` no longer returns early for mirrored jobs.
After `UNKNOWN_PROCESS_SETTLED_MS` (15 min) of continuous unknown process
identity, a mirrored job is not deleted; it keeps its mirror and records
`cancelRequested: false, targetExitConfirmed: true` (and, if
`nativeEnded`, `nativeStopAcknowledged: true` per A). The same
"executor forgot it beyond its retention" proof already settles
unmirrored jobs.

**C. A confirmed owner cancellation completes its native stop.**
When a mirrored `owner_cancelled` job reaches `confirmed_cancelled`
without acknowledgement and is not native-ended, the runtime completes
the native half itself instead of waiting for a human Stop: the keeper
observer in the v2 session (patch 0002 `observeKeeperTasks` publisher)
single-flights `stopKeeperTask` for each such row it reports with
`can_cancel_terminal: true`, at most once per (task, generation) per
connection, with exponential backoff (2 s → 60 s cap) on failure. A
failure leaves the row `stopping` (still honest), never `stopped`.

**Existing stuck rows.** A runtime restart (session reload, hibernate or
worker replacement) gives a new incarnation; `verifyKeeperTask` fails and
the Controller projects the row `interrupted`, releasing the pin. No
persisted-state migration is added; already-stuck sessions are healed by
reload after deploy.

**Regression tests** (`plugins/claude-code/runtime/tools.test.mjs`,
`context-mod` tests, `src/acp_v2/tests.rs` as needed):

- deadline-killed mirrored job → target confirms → `stopped`, pin 0, no
  native `stopTask` call;
- deadline-killed job whose target confirms only on a later reconcile →
  `stopping` then `stopped`;
- deadline-killed job whose target never confirms → stays `stopping`;
- mirrored cancel with unknown process for < 15 min → `stopping`;
  ≥ 15 min → `targetExitConfirmed`, mirror retained;
- model `TaskStop` with late target confirmation → observer completes
  native stop once → `stopped`; a failing native stop backs off and stays
  `stopping`;
- naturally exited and non-mirrored jobs keep their current statuses.

## Follow-up (not in this change)

- Antigravity direct-native: collect evidence (transcripts of background
  `run_command`/daemon that end on their own) on whether a late terminal
  `tool_call_update` is always sent; fix only if a stuck path is observed.
- Agent guidance: `pgrep -f` wait loops match themselves; prefer
  `Monitor`/notifications or `pgrep -f '[b]ash …'`.

## Delta

### ADDED req-k7dl0s: Provider-ended background tasks settle without user action
A background task that the provider runtime ended itself (native time
limit, kill, or a confirmed owner cancellation) must reach a terminal task
status once its target exit is proven, without a human Stop. It stays
active (`stopping`) only while target exit is unproven. A task the
provider already ended must never be sent another native stop.
- Verified-by: manual:claude-code runtime regression tests for deadline, unknown-target and late-confirmation stops (`node --test plugins/claude-code/runtime/tools.test.mjs`)

## Verification

- Verified-by: check:check
- Verified-by: manual:after deploy, reload sess-4ba5q9zk and confirm background_tasks 0; observe sess-jftwhnkk's deadline-killed loop settle to stopped
