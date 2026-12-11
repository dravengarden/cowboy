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

Adjacent stuck-forever paths share the same state machine:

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
7. `collectOutput`'s cursor save rewrites the record from a snapshot taken
   before a read of up to 120 s, erasing concurrently persisted
   `terminationCause`/`targetExitConfirmed`/acknowledgement (review
   finding; can strand any stopped mirror in `stopping`).
8. A restarted runtime reports any persisted stopped mirror with
   `fresh: false` forever (`verifyKeeperTask` fails on the new
   `ownerEpoch`), so a reload keeps the pin instead of healing it.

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

All changes are inside `plugins/claude-code/runtime` (shared by
claude-code ACP v2 and claude-deepseek ACP v1); the vendored
`claude-agent-acp` patches and Matrix's Rust keeper projection, with its
fail-closed pin rules, are unchanged (no time-based release of an
unproven pin).

**0. Cursor saves never clobber lifecycle fields.** `collectOutput`
(`tools.mjs`) snapshots the job before awaiting `process/read` (up to
120 s) and then writes `{ ...snapshot }`, preserving only
`cancelRequested`/`stopped`/`ended`/`cwdFile`. A concurrent deadline,
reconcile, keeper-lifetime loss or acknowledgement is erased
(`terminationCause`, `targetExitConfirmed`, `nativeStopAcknowledged`,
`nativeEnded`, `unknownSince`). The save instead returns if the record
is gone and merges only the cursor fields `collectOutput` owns
(`afterSeq`, `utf8Pending`, `endHeld`, `endLines`, `exited`, `closed`,
`exitCode`, `endRead`, and deleting `command` once closed) onto the
current record. Its existing rule that a closed unmirrored job clears
`cancelRequested` is kept.

**A. Native-ended deadline stops acknowledge themselves.** `/task-deadline`
calls a new `tools.stopAtNativeDeadline(id)`. For a mirrored job, in one
save it records `nativeEnded: "deadline"` and then:

- not stopped, keeper lifetime already lost → `finishKeeperLifetime`
  (settles `interrupted`);
- not stopped, already `closed`/`ended` with no `terminationCause` →
  `terminationCause: "natural_exit"` (reports `done` without querying a
  process the executor may forget);
- otherwise → the normal `cancelTasks` intent (`stopped`,
  `owner_cancelled`).

A native-ended job needs no native stop: every save that sets
`targetExitConfirmed` on it — `reconcileCancellation`,
`settleUnknownCancellation` (B) and `finishKeeperLifetime` — also sets
`nativeStopAcknowledged: true`, and an already-confirmed job is
acknowledged immediately. Until the target exit is confirmed the row stays
`stopping`. Native-ended jobs report `can_cancel_terminal: false`, and
`stopKeeperTask` refuses them, so no native stop is ever sent for a task
native already ended.

**B. Unknown mirrored targets settle with the same proof as unmirrored ones.**
`settleUnknownCancellation` no longer returns early for mirrored jobs.
After `UNKNOWN_PROCESS_SETTLED_MS` (15 min) of continuous unknown process
identity a mirrored job is not deleted; it keeps its mirror and records
`cancelRequested: false, targetExitConfirmed: true` (plus acknowledgement
per A when native-ended).

**C. A confirmed owner cancellation completes its native stop, in
`launch.mjs`.** When tools confirms target exit for a mirrored
`owner_cancelled` job that is neither native-ended nor acknowledged,
`launch.mjs` sends Claude an internal
`control_request { subtype: "stop_task", task_id: nativeTaskId }` on the
child's stdin (the existing `cowboy-internal-*` mechanism) and, on
`success`, calls `acknowledgeTaskMirrorStop`. One single-flight per
`nativeTaskId` is shared by this auto-stop, the model's `TaskStop`
(`stopMirror` is replaced by it), and an external keeper `stop_task`;
whichever runs first owns the stop and the others await its outcome. A
failure keeps the row `stopping` and retries from a `launch.mjs` timer
with backoff (2 s doubling to a 60 s cap) while the job remains
`confirmed_cancelled`. This works for ACP v1 and v2 alike.

**D. A restarted runtime settles rows its predecessor left.**
`keeperTaskList` reports an acknowledged job `stopped` without calling
`verifyKeeperTask` (like `done`/`interrupted`). On load, a persisted
`stopped && !nativeStopAcknowledged` mirror from a previous
`ownerEpoch` belongs to a Claude process that no longer exists, so its
native task is gone. It is settled to `interrupted`
(`terminationCause: "lifetime_lost"`) once its target exit is
confirmed by the normal reconcile, and stays `stopping` until then, so a
reload does not leave a permanently stale `fresh: false` report.

**Existing stuck rows.** After deploy, D lets a reload settle rows like
`sess-4ba5q9zk`'s. Before deploy, a reload does **not** heal them (the
runtime resumes the same `state.json` with a new incarnation, and the
stale report keeps the pin); only hibernate or worker exit lets the
Controller project `interrupted`.

**Regression tests** (`plugins/claude-code/runtime/*.test.mjs`):

- deadline during an in-flight `collectOutput` keeps `nativeEnded` and
  confirmation; reconcile during a `TaskStop` collect keeps
  `targetExitConfirmed`;
- deadline-killed mirrored job → target confirms (now or on a later
  reconcile) → `stopped`, no native `stop_task`; never confirms → stays
  `stopping`;
- deadline with keeper lifetime lost, before and after the deadline →
  settles without a native stop;
- deadline on an already-closed job without `terminationCause` → `done`;
- mirrored cancel with unknown process < 15 min → `stopping`; ≥ 15 min →
  confirmed, mirror retained;
- model `TaskStop` with late confirmation → exactly one internal
  `stop_task` → `stopped`; concurrent model `TaskStop`, auto-stop and
  keeper Stop send one native stop; failure backs off and stays
  `stopping`;
- runtime restart with a persisted unacknowledged stopped mirror →
  `interrupted` once the target confirms; acknowledged rows stay `stopped`
  with `fresh: true`;
- naturally exited and unmirrored jobs keep their current statuses.

## Follow-up (not in this change)

- Antigravity direct-native: collect evidence (transcripts of background
  `run_command`/daemon that end on their own) on whether a late terminal
  `tool_call_update` is always sent; fix only if a stuck path is observed.
- Agent guidance: `pgrep -f` wait loops match themselves; prefer
  `Monitor`/notifications or `pgrep -f '[b]ash …'`.

## Delta

### ADDED req-k7dm0s: Provider-ended background tasks settle without user action
A background task that the provider runtime ended itself (native time
limit, kill, or a confirmed owner cancellation) must reach a terminal task
status once its target exit is proven, without a human Stop. It stays
active (`stopping`) only while target exit is unproven. A task the
provider already ended must never be sent another native stop.
- Verified-by: manual:claude-code runtime regression tests for deadline, unknown-target and late-confirmation stops (`node --test plugins/claude-code/runtime/tools.test.mjs`)

## Verification

- Verified-by: check:check
- Verified-by: manual:after deploy, reload sess-4ba5q9zk and confirm background_tasks 0; observe a deadline-killed wait loop settle to stopped
