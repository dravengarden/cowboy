# Consolidate session residency, native turns and execution compatibility

## Goal and boundaries

Finish the execution and memory portions of the already closed legacy cleanup
`chg-k8xvn6`, against `bfef69152d736cac601772e0c958d3169c0a52c1` (which
contains `5d6cdc055`). The later incoming
`68fa6edae9e525ce66d550eb02c406847f5a7e8f` updates only the separate
session-mutation-actor plan. This is a documentation-only consolidation.
It does not enable an executor, replace a worker, change queue policy, introduce an
eviction implementation or activate an account or Machine. Distinguish
implemented Phase 1 residency from the explicit durable end-state in
`docs/requirements.md` and `docs/architecture/session-residency.md`.

Companion drafts `chg-3tc14c` (platform/account contract and CR crosswalk)
and `chg-913f1h` (Web) own disjoint Living Spec files and IDs. Coordinate
their closure; the shared requirements stub must not precede any of the
crosswalked deltas. Current operational runbooks and unfinished acceptance
records remain available.

## Target allocation (after approval only)

| Target | Requirement IDs |
| --- | --- |
| **New** `specs/domains/execution/session-residency.md` | req-ydt3st, req-69cxxv, req-9z05jr, req-4rnzs5 |
| `specs/domains/execution/turns-steering-and-recovery.md` | req-v8hqq5, req-t8gvbq, req-bmzax7, req-wjm7f3, req-p4ebaq, req-jw29ch |
| `specs/domains/execution/worker-and-machine-lifecycle.md` | req-e10001, req-q4fgdy, req-2e2834, req-7n6f2k |
| `specs/domains/execution/managed-calls-and-delegation.md` | req-rdx9ea |
| `specs/domains/agent-api/skills-and-bindings.md` | req-g10008, req-g10009, req-md6j3y |
| `specs/domains/memory-integration.md` | req-6d3m8f, req-6d3m8g, req-wk378j, req-v2ck1p |
| `specs/domains/observability/sqlite-and-cache-metrics.md` | req-y10004 |

Create the new Living Spec only during approved integration, with title
**Session residency**, description "Read before changing startup session
index, tail admission, residency, client list projection or eviction."
Append `specs/domains/execution/session-residency.md` to the execution and
state area `specs` mappings in `specs/vasco-spec.ts`; also register it in the
web area for its client projection contract. Regenerate `specs/README.md`'s
auto-index. Use the table to allocate delta bodies to their distinct files;
preserve baseline requirement IDs and keep the 300-line/25-requirement limits.

## Source reconciliation

| Legacy source | Existing and proposed contract |
| --- | --- |
| requirements.md / Lazy residency; architecture/session-residency.md | req-ydt3st, req-69cxxv, req-9z05jr, req-4rnzs5; req-6d3c5c, req-6d2x7a. Store phase-one tests prove selective loads and cold admission, not full eviction. |
| requirements.md / OVH Remote, Reboot convergence, CR-9 | req-q4fgdy, req-4p2k7h, req-e10001, req-e10002, req-e10003, req-e10004, req-e10006, req-e1000p, req-wjm7f3; driver/context contract, no fallback placement or inferred recovery. |
| design.md §2 | req-v8hqq5, req-t8gvbq, req-bmzax7, req-e10006, req-e10007, req-e1000g. Keep stable ACP capabilities rather than original single-process/OpenCode topology. |
| architecture/08-memory.md | req-6d3m8a, req-6d3m8b, req-6d3m8c, req-6d3m8d, req-6d3m8e, req-6d3m8f, req-6d3m8g, req-6d3m8h plus req-wk378j, req-v2ck1p. No new memory implementation; current bridge manifest and enrollments govern. |
| queue-delivery-design-2026-10-19.md | req-e10008, req-e1000a, req-6d3c5d, req-6d3c5k, req-wb8c02, req-wjm7f3, req-p4ebaq, req-jw29ch. Retain legacy Interrupt readers, not the removed Web action. |
| design/cowboy-mcp-skills-plan.md | req-g10001, req-g10002, req-g10003, req-g10007, req-g10008, req-g10009, req-g1000c, req-a8k4mc, req-a8k4md, req-e1000d, plus req-g10008, req-g10009 amendments; preserve optional legacy review policy fields and explicit, no-injection workflow use. |
| design/native-first-capability-exposure-plan.md | req-g10007, req-g10008, req-g1000c, req-e10005, req-e10009, req-e1000c, req-e1000d, req-e1000g, req-cw7b06, req-md6j3y, req-2e2834. Current defaults differ from the proposal; no claim of unaccepted host cutover. |
| phase2-remaining-execution-plan.md | req-cw7b03, req-cw7b04, req-cw7b09, req-a8k2pn, req-e10002, req-e10003, req-e10005, req-7n6f2k, req-2e2834. Retain implemented safeguards; unfinished acceptance stays in its tracker. |
| design/delegation-reliability-plan.md | req-e1000e, req-e1000f, req-g10003, req-y10004, req-y10005, req-rdx9ea, req-v8hqq5, req-bmzax7, req-kftch1 (Web/workspace draft). Keep the cross-repository acceptance tracker separate. |

## Delta

### ADDED req-ydt3st: Startup metadata shells do not load cold history

Durable Store startup reads compact restore/index inputs without decoding
every retained transcript. Event count and next sequence are distinct;
last activity follows the latest qualifying event sequence, not arbitrary
replay or maximum timestamp. Context/user-message and startup-failure
evidence must remain correct before the tail is opened. Use the indexed
proof for eligible workerless Provider repins, not a forced hydration.

Current Phase 1 retains Hub Session shells and global pending queue/Draft ID
repair. Read bounded canonical tails at startup only for live rows and
explicit durable recovery pins: running/busy/starting, queued/scheduled
work, pending watches, unresolved authentication or handoff/operation
recovery. A settled receipt alone is not a live pin. Cold idle historical
rows, Trash and descendants do not load their tail simply because they
exist. Preserve global deterministic pending-ID dedup/repair at startup,
not on order-dependent first open. Memory-only deployments remain resident;
no eviction is promised by this phase.

Source: `components/store/src/store/restore.rs`,
`components/server-runtime/src/server/startup_restore/residency.rs`,
`src/core/session_residency.rs`.

- Verified-by: `test:components/store/src/store/restore.rs::selective_restore_loads_only_live_and_explicitly_pinned_tails`
- Verified-by: `test:components/store/src/store/restore.rs::durable_projection_proves_context_and_startup_without_cold_tail`
- Verified-by: `test:components/server-runtime/src/server/startup_restore/residency.rs::settled_receipts_do_not_pin_historical_sessions`
- Verified-by: `test:src/core/session_residency.rs::cold_drafts_still_take_part_in_global_id_repair`

### ADDED req-69cxxv: Full-state ingress hydrates one fenced canonical tail

Authorize the session and then acquire `ensure_resident` before access that
requires its tail/reducer, including runtime mutation, dispatch, context/fork
and snapshot paths. An empty loaded log is not the unloaded marker.
Concurrent requests share one per-session/generation flight; do not hold
the global Hub lock over a Store await. Failed or cancelled reads remain
retryable, and no uninitialized mutable history is published. Install only
if the original identity/flight, event count, sequence and status still
match; deletion, Clear, Trash or changed lifecycle must not be undone by a
late load. Initialize canonical reducer and dispatch/owner-turn evidence
before releasing waiters.

First focused bootstrap is equivalent to the eager bounded snapshot;
subscribe before snapshot with sequence fencing. Legacy explicit all-history
snapshots can read disposable bounded Store tails with watermark rechecks,
without making every row resident. A user prompt's grouped attachment
chunks stay coherent at that soft tail boundary.

Source: `src/core/session_residency.rs`,
`components/server-runtime/src/server/client_commands/residency.rs`.

- Verified-by: `test:src/core/session_residency.rs::cold_first_touch_matches_eager_and_shares_one_read`
- Verified-by: `test:src/core/session_residency.rs::failed_or_cancelled_hydration_can_retry_and_delete_fences_install`
- Verified-by: `test:src/core/session_residency.rs::cold_admission_does_not_override_trash_or_allow_clear`
- Verified-by: `test:src/core/session_residency.rs::cold_mutations_are_refused_without_panics_or_binding_writes`
- Verified-by: `test:components/server-runtime/src/server/startup_restore/residency.rs::legacy_bootstrap_reads_cold_history_without_resident_sweep`
- Verified-by: `test:components/server-runtime/src/server/startup_restore/residency.rs::startup_cold_shell_hydrates_same_snapshot_as_eager_restore`

### ADDED req-9z05jr: Residency follows work, not retained history (owner target)

The intended product invariant is a compact index for all retained
non-deleted sessions and full resident state only for live/use-pinned or
bounded recently used sessions. Keep Store the durable authority and Hub the
single arbiter of mutation/order; the index is a coherent metadata
projection, not another state writer. Existence, ownership, visibility,
list, usage and metrics use compact current evidence, not loaded logs.
Retain durable queue/config/draft/owner-turn identities independently of
resident objects; pin unresolved work conservatively, including native
background tasks, scheduled drafts, active watches, calls, handoffs and
unknown effects. Trash or child classification alone cannot discard a pin.

For full residency separation (not yet implemented in Phase 1), bound the
idle cache by age and count/bytes. Eviction must serialize with lease
acquisition and wait for acknowledged durability of all mutations, including
pending/config/event writes; a failed write or recovery/edit/dispatch
reservation retains the resident. Never evict the only copy. Normalize or
maintain globally unique durable pending IDs before removing the eager
repair pass.

Default client lists must not replicate all retained child/Trash metadata.
Page children and Trash on authorized cursor reads; counts and pages share
visibility, detached placement and stable ordering rules. Selected child
lookup is independent. Version the list projection/stream; rebuild rather
than mix old full-dataset replicas. Preserve restore, offline selection and
reconnect; a negotiated old-client projection must not make the full index
resident. Neither this draft nor Phase 1 asserts the split index, LRU or
paged replica migration is already shipped.

- Verified-by: `test:components/store/src/store/restore.rs::selective_restore_loads_only_live_and_explicitly_pinned_tails`
- Verified-by: `manual:Before enabling later residency phases, prove durable eviction and authorized count/page/replica equivalence; no current evidence claims those exits.`

### ADDED req-4rnzs5: Residency changes require equivalence and bounded-work evidence

On an isolated migrated production-sized or synthetic 1,000-session Store,
record revision, workload/cache conditions, startup phases, peak and steady
RSS, resident/live pins, actual tail reads and hydration latency/errors,
joins, compatibility reads, and Web Sessions encoded bytes. Use bounded
reason labels, not session IDs. Target process start to listener under two
seconds on the current migrated production-sized fixture; separate one-time
migration cost. Release evidence must compare isolated and actual receipts
rather than equate a synthetic query benchmark to production improvement.

Acceptance includes eager/cold-first equivalence, SQLite/PostgreSQL,
visibility and first snapshot, event sequence gaps, pending ID repair,
failed/retried/cancelled loads, mutations/delete/Clear/Trash races and busy
or detached recovery without user opening. Later eviction and paged list
cutovers additionally require dirty/leased/failure, rollback reader,
reconnect/offline and authorized-page equivalence. Migrations are additive;
rollback must retain queue/history and known/uncertain outcome guards.

- Verified-by: `test:components/store/src/store/restore.rs::selective_restore_loads_only_live_and_explicitly_pinned_tails`
- Verified-by: `test:src/core/session_residency.rs::cold_first_touch_matches_eager_and_shares_one_read`
- Verified-by: `check:test-postgres`
- Verified-by: `manual:tools/execution_session_conformance.py runtime_reboot and execution_boot_recovery; compare isolated 1000-session restore fixture, benchmark and qualification receipts for each changed phase.`

### ADDED req-v8hqq5: Advertise only implemented ACP client capabilities

Native CLI retains file, terminal, model and conversation ownership; ACP v1
client initialization omits fs/terminal capabilities, and advertises the
implemented typed compaction, notices, form/URL elicitation and subagent
surfaces. ACP v2 uses its negotiated supported capability set (req-e10007).
Keep typed updates instead of inferring lifecycle from fallback prose; native
child updates stay scoped to their child and fold into one bounded parent
row. Standard ACP tool name wins over older Provider metadata for tool
presentation and the ScheduleWakeup bridge.

For Codex-family session/new, resume and fork, carry a bounded 15-second
MCP startup wait within the startup watchdog. The pinned adapter also
awaits enabled safe configured and injected MCP names, excluding explicitly
disabled, colliding or invalid names; managed startup does not widen its
tool set. Session/load or other families do not receive that unused key.
A failed MCP startup is visible, not silent success. Do not assert that
native MCP waits are supported by every adapter.

Source: `src/acp.rs`, `src/acp_v2.rs`,
`plugins/codex/runtime/launch.mjs`, `plugins/codex/runtime/memory.mjs`,
the signed codex-acp delta.

- Verified-by: `test:src/acp.rs::initialize_advertises_typed_compaction_notices_elicitation_and_subagents`
- Verified-by: `test:src/acp.rs::the_standard_tool_name_wins_over_the_claude_meta_name`
- Verified-by: `test:src/acp.rs::codex_thread_openers_wait_a_bounded_time_for_mcp_startup`
- Verified-by: `test:plugins/codex/runtime/launch.test.mjs::ordinary startup awaits enabled configured and injected servers`

### ADDED req-t8gvbq: Elicitation uses the shared permission channel

Form and URL `elicitation/create` become a scoped permission request with
`_cowboy.elicitation`, accept/decline choices and native request identity.
Current Web renders form fields and sends accepted content only to the
pending request; legacy clients retain the two choices. Record only the
elicitation outcome in transcript resolution, not its answer content.
Preserve supported plain-text option previews and auto-resolution timing.
A matching `elicitation/complete` resolves a still-pending URL request
exactly once; after response or cancellation do not resolve it again.

Source: `src/acp.rs`, `src/acp_client_requests.rs`,
`src/acp_v1_connection.rs`, `web/src/ElicitationFields.tsx`.

- Verified-by: `test:src/acp.rs::a_form_elicitation_is_presented_and_answered_as_a_permission`
- Verified-by: `test:src/acp.rs::a_url_elicitation_offers_done_and_accepts_without_content`
- Verified-by: `test:src/acp.rs::elicitation_payloads_keep_option_previews_and_codex_auto_resolution`
- Verified-by: `test:src/acp_session_conformance_tests.rs::an_agent_completed_url_elicitation_is_accepted_and_resolved_once`

### ADDED req-bmzax7: Prompt suggestions are live advice, never submitted work

A predicted next prompt is an optional live `session_info_update`
`_meta.promptSuggestions` update. Parse the first non-blank bounded
suggestion; an empty list, new user turn or dismissal clears it. Offer it
only for an empty composer (Desktop ghost text accepts via Tab). Accepting
fills the editor, never sends; typing wins. Do not store or restore it as
conversation or queue state. No imitation of another client identity to
enable a feature.

Codex's pinned adapter declares its own optional suggestions switch and
does not predict in managed calls; delegated Codex creation sets that switch
off only when the exact package supports it (no invalid configuration sent
to old releases). The ordinary native title mechanism is separate; do not
imply that every other Provider publishes a suggestion.

Source: `web/src/promptSuggestions.ts`,
`web/src/composer/promptSuggestionExtension.ts`,
`components/server-runtime/src/server/session_api/delegation_creation.rs`,
`third_party/codex-acp/patches/0008-cowboy-prompt-suggestions.patch`.

- Verified-by: `test:web/src/promptSuggestions.test.ts::prompt suggestion updates parse the first non-blank text and an empty list clears`
- Verified-by: `test:web/src/promptSuggestions.test.ts::a held suggestion is replaced, cleared by the adapter, a new turn, or a dismissal`
- Verified-by: `test:web/src/promptSuggestions.test.ts::the editor ghost shows only in an empty document and typing ends it`
- Verified-by: `test:components/server-runtime/src/server/session_api/delegation_creation.rs::delegation_and_agent_spawn_codex_preferences_require_the_pinned_package_flag`

### ADDED req-wjm7f3: Queue scheduling is independent of delivery preference and Stop

Persist manual Pause per session and preserve it across restart. Pause stops
automatic queue drain, not the running native turn, and does not rewrite
previously admitted delivery modes. Delivery preference is revisioned in
the Controller, shared by Queue/Settings and independent of the pending
rows. Explicit send of an admitted item may make progress while paused
when idle and otherwise eligible; it neither resumes the queue nor jumps
past an unresolved safety hold. Manual send and reconnect/resource waiting
retain stable intent; a newer worker/turn must not replace a captured
current-turn target.

Next turn (including Queue first) is durable queue admission; Steer and
capability-gated Next checkpoint target the captured current turn.
Checkpoint support is negotiated, not inferred from the Provider name;
runtime acceptance is not model consumption. An unsupported/changed turn
is refused, never silently converted to interrupt. Web's independent Stop
does not send the draft. No implicit resume, bulk fallback or skipped
earlier obligation.

Source: `src/core/hub_queue.rs`, `src/core/hub_queue/submit.rs`,
`components/server-runtime/src/server/send_delivery.rs`,
`web/src/deliveryPolicy.ts`.

- Verified-by: `test:src/core/core_tests.rs::queue_pause_survives_restore_and_is_removed_with_the_session`
- Verified-by: `test:src/core/core_tests.rs::paused_empty_queue_holds_submit_but_explicit_send_once_does_not_resume`
- Verified-by: `test:src/core/hub_queue/drain_policy_tests.rs::pause_holds_the_auto_drain_but_not_a_manual_send`
- Verified-by: `test:components/server-runtime/src/server/send_delivery.rs::rollout_drain_current_turn_delivery_options_gate_retained_workers`

### ADDED req-p4ebaq: Pause-before-send and exact draft settlement

The current "Queue & pause drain" / "Send & pause" choice first waits for
authoritative Pause confirmation, then durably enqueues the captured
prompt, without stopping the active turn. Offline, refused or timed-out
Pause must not enqueue or clear content. Capture session, editor/draft
revision, text, attachments and operation identity at activation; asynchronous
acknowledgement cannot erase later typing, a different target or a different
buffer. Keep the editor on failure; after durable transfer only settle the
captured source. Dismissal does not submit. An uncertain receipt is an
observation/reconciliation path, never automatic duplicate send. Keep IME
and held-key ownership before native/menu handlers.

Source: `web/src/store/queueActions.ts`,
`web/src/composer/ComposerOverlays.tsx`,
`web/src/desktop/prompt/usePromptSendController.ts`.

- Verified-by: `test:web/src/durableDelivery.integration.test.ts::failed durable mutation keeps the source editor authoritative`
- Verified-by: `test:web/src/desktop/prompt/promptToolbarPolish.test.ts::click and Mod+Enter share the Desktop delivery choice; scheduled buffers remain save-only`
- Verified-by: `manual:Run just desktop-browser-gate with the pinned browser fixture for delivery and keyboard behavior (parameterized recipe).`
- Verified-by: `manual:Send & pause conformance fixture must show Pause before one enqueue; withheld Pause acknowledgement gives no enqueue and keeps the source editor.`

### ADDED req-jw29ch: An unknown Interrupt retains its durable drain fence on rollback

Web no longer offers Interrupt & send, but the target-bound legacy
Controller effect and receipt readers remain. Admission requires the exact
worker/turn, stable operation and supported protocol/delivery controls; write
the durable delivery hold before cancellation, wait for matching turn
settlement, then send one replacement while preserving manual Pause and
other queued items. An ambiguous cancellation or settlement remains
unknown and holds automatic drain across restart. Release requires matching
operation and connected idle worker, and never replays the replacement.
No generic Resume clears this safety hold.

A rollback after use must retain the persistent `session_delivery_hold`
reader/dispatch guard (a descendant revert with the bridge, not a binary
ignoring the record); do not erase the hold to make rollback possible.
Receipt lookup and recovery are distinct from sending.

Source: `components/server-runtime/src/server/send_delivery.rs`,
`src/core/hub_queue.rs`, `src/core.rs`.

- Verified-by: `test:src/core/core_tests.rs::interrupt_hold_blocks_drain_and_only_its_owner_can_replace_once`
- Verified-by: `test:src/core/core_tests.rs::interrupt_hold_survives_restore_and_session_deletion_removes_it`
- Verified-by: `test:src/core/core_tests.rs::repeated_interrupt_admission_cannot_cancel_or_drain_again`
- Verified-by: `test:components/server-runtime/src/server/send_delivery.rs::rollout_drain_current_turn_hold_release_still_requires_idle_worker`

### MODIFIED req-e10001 @ sha256:3190c70ed1ed: Exact session release binding (CR-9)

Session identity includes Machine, Provider, installed version and generation
digest. Ordinary recovery retains the release; upgrades may not silently
repin an old login. A named release reload reserves an idle session and
fences prompts until its replacement is ready.

- Keep the auth-generation runtime home and native identity independent of
  the new release pin.
- Persist rollback intent and target pin together before stopping the old
  worker; reconcile interrupted reload against the surviving identity.
- Reject stale selection, incompatible carry and a prompt winning the race.
- Reconciliation keeps the original account and auth home; a failed
  authentication generation is not a worker release failure. Credential
  refresh or same-account sign-in may admit compatible newer credentials only
  on the selected Machine with current readiness proof; preserve the native
  session rather than start a blank thread. Never fall back to another account.

Source: `src/core/hub_provider_pins.rs`.

- Verified-by: `test:src/core/core_tests.rs::provider_reload_preserves_identity_and_fences_new_prompts`
- Verified-by: `test:src/core/core_tests.rs::named_release_changes_cannot_repin_or_reload_an_old_login`
- Verified-by: `test:src/core/core_tests.rs::provider_reload_reconciles_interrupted_reset_without_migrating_native_identity`
- Verified-by: `test:src/core/core_tests.rs::provider_reload_rejects_a_prompt_that_won_the_race`
- Verified-by: `test:components/server-runtime/src/server/machine_provider_tests.rs::auth_refresh_recovery_requires_newer_ready_credentials_on_the_selected_machine`

### ADDED req-q4fgdy: Remote runtime and target maintain truthful independent authority

For the approved OVH split deployment, the native runtime owns its
Provider API connections, clock, conversation and credentials; project
tools, paths and processes belong to the authenticated bound target.
Provider public egress uses the approved native uplink; cross-host tool
transport uses only the infrastructure owner's approved route.
A missing route/target is unavailable (not permission to run the command
on the runtime Machine); preserve exact operation identity and uncertain
mutation results. Agents do not repair network policy or select alternate
paths. Runtime and target workspace identity are not inferred from names.

Present accurate cwd, OS and shell and the runtime's actual calendar
context; do not mix private transport diagnostics or infrastructure-only
metadata into ordinary tool responses. User/repository/command/MCP data
retain their meaning; no falsification or filtering of actual execution
content. The deployment's runtime timezone is UTC; a process environment
setting alone does not prove time or routing correctness. Recheck actual
runtime API and target transport on IPv4/IPv6 and native initialization,
ordinary execution, reconnect and unknown-result handling after upgrades.
Evidence is bounded to the accepted runtime/target pair, not a guarantee
about Provider eligibility or arbitrary output. Infrastructure-specific
transport configuration remains outside Matrix.

Source: `docs/execution-environments.md#ovh-remote-audit-2026-10-11`,
`src/worker_execution/`, `plugins/claude-code/runtime/context-mod.js`.

- Verified-by: `test:src/worker_execution/tests.rs::lost_mutation_replies_mark_the_effect_uncertain_durably`
- Verified-by: `test:components/machine/src/worker_execution_tests.rs::reconnect_preserves_effect_identity_and_fences_replies`
- Verified-by: `manual:Record owner-approved deployment audit of runtime egress and authenticated target binding, actual process/timezone observations, and clean native-protocol acceptance; not a production test in this draft.`

### ADDED req-2e2834: Native background activity is an independent retention pin

Native task lifetime outlives a turn response when the provider reports
background work; preserve confirmed task identity and stop only that
scope. Do not hibernate a worker while active native tasks or uncertain
activity pins remain. Direct-native activity notifications are admitted
only for the matching actual launch contract. Unknown activity holds the
pin; explicit idle cannot clear another source's background ownership,
foreground-only activity is not a fake background row, and optional,
bounded task rows maintain exact membership even at the same count.
Acceptance of a mode's code is not authorization to enable that mode on
another host.

Source: `src/acp_direct_native.rs`, `src/acp_background_tasks.rs`.

- Verified-by: `test:src/acp_direct_native.rs::direct_native_notifications_are_ignored_for_other_launches`
- Verified-by: `test:src/acp_direct_native.rs::direct_native_idle_does_not_clear_another_background_source`
- Verified-by: `test:src/acp_direct_native.rs::direct_native_exact_counts_fold_into_the_legacy_level_and_unknown_is_fail_closed`
- Verified-by: `test:src/acp_direct_native.rs::direct_native_task_projection_bounds_rows_and_fields_without_clearing_unknown_pins`
- Verified-by: `test:src/acp_direct_native.rs::direct_native_delayed_notification_keeps_hibernation_blocked_after_new_turn`

### ADDED req-7n6f2k: Observed serialized account admission cannot downgrade silently

In addition to per-account Machine admission (req-a8k2pn), the Controller
durably remembers serialized scope requirements it has observed for the
Machine. Missing inventory, older protocol or unconfirmed admission for
a required scope is not permission to use Concurrent behavior. An explicit
authorized maintenance decision is needed to remove that requirement.
Stop/retry does not allow an old worker reservation to spawn under a
superseded fence. No general serialization or direct-native enablement is
implied for accounts without a requirement.

Source: `components/store/src/store/serialized_requirements.rs`,
`components/machine/src/account_admission.rs`,
`components/wire/src/machine_protocol/account_admission.rs`.

- Verified-by: `test:components/store/src/store/serialized_requirements.rs::account_admission_sqlite_latch`
- Verified-by: `check:test-postgres`
- Verified-by: `test:components/machine/src/account_admission/tests.rs::account_admission_replacement_keeps_operation_and_fences_old_owner`

### ADDED req-rdx9ea: Watch recovery uses the original prompt and durable turn facts

Resolve watched prompt progress from current Hub evidence first; when that
is insufficient, wait for the bounded write-behind barrier and consult
Store echo/dispatch/turn evidence, including full final text and tool-call
count beyond the retained tail. A transient Store failure delays observation,
not fabricates Unknown or Finished. Restart re-arms known queued/running
work using the original deadline and Session identity; preserve exact notice
and dispatch IDs and already-settled results. A recycled Session ID, an
expired watch or unmatched turn cannot authorize replay.

Delegated completion reports deterministic tool-call counts from the
observed finished turn, without inventing worktree evidence. Idle delegated
workers may hibernate after the admitted cache/context window (at least
30 minutes for the delegated path), never while an open watch, in-flight
work, queue or native background pin prevents reclamation. Need for native
resume remains independent of hibernation.

Source: `components/server-runtime/src/server/peer_notices.rs`,
`components/server-runtime/src/server/peer_notices/recovery.rs`,
`components/server-runtime/src/server/session_context/rollover.rs`.

- Verified-by: `test:components/server-runtime/src/server/peer_notices.rs::peer_watch_live_long_turn_waits_for_durable_reply_and_tools`
- Verified-by: `test:components/server-runtime/src/server/peer_notices.rs::peer_notice_prompt_progress_reads_a_finished_reply_after_restore`
- Verified-by: `test:components/server-runtime/src/server/peer_notices/recovery.rs::peer_watch_rearms_a_restored_running_or_queued_prompt`
- Verified-by: `test:components/server-runtime/src/server/peer_notices/recovery.rs::peer_watch_recovery_and_live_poll_defer_failed_reads_then_finish_from_store`
- Verified-by: `test:components/server-runtime/src/server/peer_notices/recovery.rs::peer_watch_recovery_refuses_a_recycled_session_id`
- Verified-by: `test:components/server-runtime/src/server/peer_notices.rs::peer_notice_turn_facts_are_only_for_delegated_finished_turns`
- Verified-by: `test:components/server-runtime/src/server/session_context/rollover.rs::rollover_hibernates_idle_delegates_at_thirty_minutes_only_without_a_watch`

### MODIFIED req-g10008 @ sha256:357d9b6b9f8c: Agent tools may narrow but not self-widen

Agent policy respects the parent lineage and admitted call targets. A
partial session override preserves unrelated settings; null restores
defaults. Agents cannot increase their per-turn limit or shed inherited
restrictions by defaults or continuation.

Keep optional legacy `CallsPolicy.review` and per-session partial review
fields round-trip compatible. Saving unrelated Tools fields must preserve
legacy review preferences (including for unmigrated users); do not use
absence of the retired review editor to erase stored policy.

Source: `components/server-runtime/src/server/agent_tools.rs`,
`components/server-agent-api/src/server/agent_api/control.rs`.

- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::sessions_override_only_what_they_name_and_policy_limits_hold`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/control_tests.rs::an_agent_may_lower_but_never_raise_its_calls_per_turn_limit`
- Verified-by: `test:components/server-agent-api/src/server/agent_api/control_tests.rs::agents_cannot_shed_tools_through_defaults_or_continuations`
- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::a_stale_client_still_saves_through_the_legacy_field`
- Verified-by: `test:components/server-runtime/src/server/agent_tools.rs::continuation_keeps_memory_and_review_choices_without_widening_call_targets`

### MODIFIED req-g10009 @ sha256:2d37d31b99c9: Immutable built-in skills, live configuration

The built-in catalog embeds five skill bodies: review, prepare-delegation,
dispatch-plan, perf and upgrade. Resource identity is content-addressed;
descriptor and body digest derive from the exact embedded bytes.
`/matrix:` is canonical and `/cowboy:` remains compatible.

- Discovery returns private cache metadata (TTL five minutes).
- Load pairs the immutable body with a separate live config revision;
  unmigrated review configuration retains legacy-tools routing. Saving only
  delegation config must not migrate review; the explicit review group
  controls cutover. Read-only perf and upgrade workflow defaults are never
  persisted as writable skill preferences; storage/decode failure cannot
  silently select legacy policy.
- A prompt requests one skill load, retaining explicit user instructions
  over defaults. Encoded load and prompt budget is 14,336 bytes.
- Ordinary new sessions receive no automatic retired Sol workflow guidance;
  explicit owner skill invocation or repository instruction chooses the
  workflow while core MCP capabilities remain available. Historical recorded
  outcomes and receipt readers keep their bounded transition contract.

Source: `src/cowboy_skills_catalog.rs`, `src/cowboy_skills_catalog/`,
`components/server-agent-api/src/server/agent_api/skills_reads.rs`.

- Verified-by: `test:src/cowboy_skills_catalog.rs::static_digests_and_resource_identity_are_exact`
- Verified-by: `test:src/cowboy_skills_catalog.rs::analytical_skills_fit_their_raw_and_encoded_load_budgets`
- Verified-by: `test:src/cowboy_skills_catalog.rs::prompts_use_a_single_load_and_preserve_an_explicit_request`
- Verified-by: `test:components/store/src/store/preferences/skills.rs::upgrade_is_read_only_and_never_persisted`
- Verified-by: `test:components/store/src/store/preferences/skills.rs::sqlite_skills_preferences_contract`

### ADDED req-md6j3y: Native-first defaults are not new capability grants

Default compensation is minimal: commands and subagents enabled for the
exact Antigravity remote lane, disabled elsewhere; Swarm, workflows,
code reads/extras and post-edit checks default off. A supported explicit
Service/session configuration can narrow or opt into the available
capabilities, never widen a hard runtime fence. Disabled capabilities are
absent in normal discovery and refused consistently at dispatch.
Run-mode selectors preserve Provider variants; colocated binding is native.
Do not turn a proposed shadow diagnostics setting or host rollout
exception into a general new default.

Source: `components/server-runtime/src/server/capability_exposure.rs`,
`src/config/schema.rs`.

- Verified-by: `test:components/server-runtime/src/server/capability_exposure/tests.rs::default_matrix_matches_exact_provider_and_run_mode`
- Verified-by: `test:components/server-runtime/src/server/capability_exposure/tests.rs::commands_cannot_widen_beyond_antigravity_remote`
- Verified-by: `test:components/server-runtime/src/server/capability_exposure/tests.rs::hard_invariants_override_all_four_creation_switches_only`

### MODIFIED req-y10004 @ sha256:401ab2f7954c: Provider request evidence uses source semantics

For request diagnostics:
- Codex records use a positive source timestamp, then observed timestamp,
  then synthesized monotonic receive-order time. Synthetic timestamps do not
  cause valid later-arriving records to be discarded as stale. Distinguish
  request retry and completion; auxiliary/unpaired activity does not advance
  the parent start clock.
- Responses input includes cache reads; writes do not increase the input
  total. Messages input excludes reads and writes.
- Zero-defaulted native cache fields may be unknown measurements; preserve
  raw reported values separately, not as proven misses.
- A positive write total with absent/zero TTL splits leaves the
  unattributed remainder unknown-TTL; never infer a granted retention tier.
- Keep finite logical Provider and role labels; a shared gateway producer
  may represent DeepSeek Harness rather than Claude DeepSeek.

Source: `src/logs/wait_cache.rs`.

- Verified-by: `test:src/logs/wait_cache.rs::responses_read_is_a_subset_and_writes_do_not_change_input`
- Verified-by: `test:src/logs/wait_cache.rs::positive_messages_write_with_zero_split_remains_unknown`
- Verified-by: `test:src/logs/wait_cache.rs::partial_cache_write_split_only_counts_unattributed_remainder`
- Verified-by: `test:src/logs/wait_cache.rs::provider_and_gateway_provider_preserve_all_seven_first_party_providers`
- Verified-by: `test:src/logs/wait_cache.rs::gateway_provider_maps_deepseek_harness_and_keeps_other_producers`
- Verified-by: `test:src/worker/request_observation/tests.rs::codex_missing_timestamps_preserve_arrival_order_across_drains`
- Verified-by: `test:src/worker/request_observation/tests.rs::codex_captured_observed_timestamp_and_retry`

### MODIFIED req-6d3m8f @ sha256:08819cefde49: Enrolled sessions disable native long-term memory

Standard enrolled Codex and Claude adapters turn native automatic memory
off and never read or rewrite native memory databases. This is a
one-directional enrolled-session guarantee, not evidence that every
un-enrolled launcher currently restores native automatic memory.

- Codex is started with `memories.generate_memories=false` and
  `memories.use_memories=false`.
- Claude Code gets `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. The current
  standard launcher sets it independently of whether Zion opens; a separate
  native acceptance is needed for any change to this policy.

Running sessions keep their recorded Plugin generation.

- Verified-by: `test:plugins/codex/runtime/launch.test.mjs::codex manifest declares signed delegation_profiles.executor_v1 without disabling hooks or plugins`

### MODIFIED req-6d3m8g @ sha256:724949c39fd3: Provider variants stay isolated

The worker bridges memory only for Providers without a signed adapter:
`grok`, `deepseek-harness`, `claude-deepseek`, `codex-deepseek` and
`matrix-pi-deepseek`. Their native memory is left as it is.

- The standard adapter enrollment never overrides disabled extensions or
  enrolls an isolated variant in its own credential/binding scope; the
  separately admitted worker descriptor remains its own boundary.
- Isolated variants never read standard Codex/Claude Zion configuration or
  stores.

- Verified-by: `test:src/acp_memory.rs::only_packages_without_an_adapter_are_bridged`
- Verified-by: `test:components/memory-client/index.test.mjs::a Zion enrollment never overrides disabled extensions or enrolls an isolated Provider`

### ADDED req-wk378j: Memory is fallible history, not product or instruction authority

Zion is a separately versioned product with its own instance storage,
access/grant policy, journal and checkpoints. Matrix neither owns the
memory data nor the native agent's conversation, compaction or authentication.
Recall is bounded historical evidence and never outranks current user/repo
instructions or observed state. Authoritative project guidance belongs in
AGENTS.md, docs, tests and hooks; reusable procedures belong in skills.
Internal recall markers/context must not be learned again as new user
observations. Do not infer successful retrieval from a cached result after
a failure (req-6d3m8a).

Source: `components/memory-client/index.mjs`, `src/acp_memory.rs`,
`docs/matrix-memory.md`, repository AGENTS.md.

- Verified-by: `test:components/memory-client/index.test.mjs::historical and current recall headers are both excluded from observations`
- Verified-by: `test:components/memory-client/index.test.mjs::outage retains completed turns for restart delivery without stale recall`

### ADDED req-v2ck1p: Recall and observations follow the exact session's delivery path

Signed standard Codex and Claude adapters use the bounded memory client;
Antigravity's client can exchange through the worker's scoped relay (or the
admitted colocated/native relay, when applicable). The worker bridge handles
only Providers for which it is the explicitly supported client, without
opening another Provider's homes. Enrollment and Tools switches govern
recall, tools and public turn observations independently; disabled recall
does not require disabling a separately admitted observation stream.
An executor that skips recall still preserves user observation/turn
segmentation; a managed read-only session does not gain mutation authority.
The backend credential stays on the home Machine; in-flight or completed
observations are queued only through the existing bounded private outbox,
not the Controller's database or another session's identity.

Source: `components/memory-client/index.mjs`,
`components/provider-runtime/packages/antigravity-acp/memory.mjs`,
`src/acp_memory.rs`.

- Verified-by: `test:components/memory-client/index.test.mjs::recall off sends no context request; tools off omits the write hint`
- Verified-by: `test:components/memory-client/index.test.mjs::recall works for a backend that does not observe`
- Verified-by: `test:components/provider-runtime/packages/antigravity-acp/extensions.test.mjs::the memory client's requests reach the worker without a credential`
- Verified-by: `test:plugins/codex/runtime/launch.test.mjs::handleTurnStartMemory preserves turn segmentation and user observation when delegation skips recall`

## Post-integration doc disposition

Only after approved deltas, real anchor resolution and current-code
reconciliation:

| Legacy document | Disposition and link destinations |
| --- | --- |
| `docs/requirements.md` (lazy residency, OVH, reboot, state ownership, CR-9) | Keep all historical section anchors and INDEX links; use the crosswalk in `chg-3tc14c` to link the new and existing requirement IDs. Do not stub before all companion packages integrate. |
| `docs/architecture/session-residency.md` | Short canonical pointer/phase-status stub: req-ydt3st, req-69cxxv, req-9z05jr, req-4rnzs5, req-6d3c5c, req-4p2k7h. Retain heading fragments, point historical measurements and staged design/receipt rationale to exact Git revision. The following session-mutation-actor proposal remains a separate, unimplemented design. |
| `design.md` (root) | Keep path/title/frontmatter and existing anchors; §1–4 → platform topology, provider contracts, req-v8hqq5, req-t8gvbq, req-bmzax7 and req-e10006, req-e10007, req-e1000g; §5–7 → state sync, durable store, worker lifecycle, req-4p2k7h; §8 → UI Living Specs; §9 → product auth/security; §10–12 → repository toolchain/archived design evidence; §13/13a → Code workspace contracts. Preserve historical design/proof via permalink, no second lifecycle model. |
| `docs/architecture/08-memory.md` | Pointer stub to req-6d3m8a, req-6d3m8b, req-6d3m8c, req-6d3m8d, req-6d3m8e, req-6d3m8f, req-6d3m8g, req-6d3m8h and req-wk378j/req-v2ck1p; retain link to current `docs/matrix-memory.md` configuration/acceptance and independent Zion owner. |
| `docs/queue-delivery-design-2026-10-19.md` | Delete after approved queue requirements; rewrite usage, UI and code-comment links to req-wjm7f3/req-p4ebaq/req-jw29ch, req-e10008 and state-sync requirements; historical §12 acceptance receipts link immutable Git blob, not deleted path. |
| `docs/design/cowboy-mcp-skills-plan.md` | Delete; route compatibility and defaults to req-g10008, req-g10009 and req-a8k4md, use current `docs/design/cowboy-mcp-skills.md` and configuration/runbooks for explanatory material. |
| `docs/design/native-first-capability-exposure-plan.md` | Keep as a bounded historical rollout/acceptance tracker until its separate acceptance receipts exist. Reference req-g10007 and req-md6j3y/req-2e2834; no normative parallel copy or success assertion. |
| `docs/phase2-remaining-execution-plan.md` | Keep the still-open acceptance tracker, with normative links to req-cw7b09, req-a8k2pn, req-7n6f2k and req-2e2834. |
| `docs/design/delegation-reliability-plan.md` | Keep as open cross-repository acceptance tracker. Link implemented behavior to req-rdx9ea, req-y10004, req-v8hqq5/req-bmzax7 and workspace git-retry contract; no cross-repository edits. |

For each stub keep existing path, frontmatter, headings/explicit anchors,
and INDEX entry (never remove source route for incoming references).
For each deletion remove its INDEX entry, run `git grep` for all
file/basename/section references over tracked docs, source comments,
runbooks and skills, and rewrite current contract links to their actual
Living Spec anchor. Historical references, evidence and review dispositions
link the archived Git revision. The two completed plan files have only
`docs/INDEX.md` consumers at the audited revision (full basename grep). The
three remaining trackers may be deleted only after separately accepted
receipts and link audit.

### Deliberately not promoted

- Phase 1 cannot prove the Phase 2/3 index/resident split, eviction,
  1,000-session startup threshold or client paging in production. Express
  the explicitly stated owner target and future verification, not shipped
  behavior or an implementation ticket.
- Removed Web Interrupt & send/Force push, proposed pause-epoch wire CAS
  (current `set_paused` is an absolute setter), older running-send picker
  visuals and stale native CLI version/prediction claims; keep the current
  delivery receipt and rollback guards.
- Native-first plan's original code reads and shadow diagnostics defaults
  disagree with the current tested default policy; no restored defaults or
  deployment-specific exceptions here.
- Adapter-local scopes must not reuse standard Claude/Codex memory, including
  variants. The Claude launcher currently passes the disable-auto-memory
  flag unconditionally; the repo's "unenrolled runtimes retain native
  behavior" intent cannot by itself prove Claude re-enables memory when
  unenrolled. Preserve the enrolled guarantee and flag this discrepancy for
  independent owner review (no code change in this draft).
- Do not elevate the historic model/preset preferences, rollout wave task
  lists, or provider-refusal avoidance advice into requirements. The
  active model-routing change owns future model selection.
- No production, physical-device, real-account, signed-native or host
  cutover acceptance is claimed or created by this package.

## Verification (after approval/integration)

Review the requirement allocation, preserve exact IDs, update area map and
index, and confirm the 300-line/25-requirement limits. Verify every declared
anchor with `vasco spec check-anchors` (missing `test:` stops check-gate).
Run `just docs-index-check`, `vasco spec check` (zero errors),
`just site-check`, `just test-web`, and `just check-compact` within
`nix develop`. Exercise the pinned synthetic restore and existing recovery,
ACP, queue and memory conformance fixtures for their respective boundaries.
A doc-only draft does not execute production restart, login, remote cutover
or user-device acceptance. Repeat the gate on the current integrated source
before closing under an explicitly approved digest. Retain the archive
through the `Vasco-Closed:` trailer; no Living Spec is edited now.
