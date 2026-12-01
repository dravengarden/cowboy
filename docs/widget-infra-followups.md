# Widget infrastructure follow-ups

Sections 1 and 2: findings of the fourth review of HTML widgets step 2
(docs/widget-html.md §12.2) that are not specific to `html_app`: they exist on `main`
(b947550970) in the generic widget, transcript and artifact machinery,
independent of the HTML redesign, and are left for their own change. Each
entry gives the evidence on `main`, the impact, a proposed fix and a test.
Line numbers are `main`'s.

## 1. A committed widget can lose its transcript notice and its images

**Finding (review M4).** A widget write commits its row, then pushes its
transcript notice as a separate, best-effort event; the artifact collector
roots only event payloads, so an image named only by a live widget can be
collected.

**Evidence on `main`.**

- `components/server-agent-api/src/server/agent_api/widgets.rs:89-96`
  (publish) and `:204-211` (update): `publish_session_widget` /
  `update_session_widget` commit, then `push(...)` runs after the commit.
- `components/server-runtime/src/server/agent_api_bridge.rs:60-89`:
  `push_widget` builds the notice and calls `state.hub.push`, which queues an
  `AppendEvent` on the store writer. A crash between the commit and that
  write, or a refused enqueue (full persistence queue), loses the notice;
  nothing replays it.
- `components/store/src/store/session_lineage/pg.rs:800-833` and
  `components/store/src/store/session_lineage/sqlite.rs:780-808`: the
  collector's roots are `/api/artifacts/` strings in `events`,
  `archived_lineage_events` and managed-call results. `session_widgets.document`
  is not scanned, so an `image`/`gallery`/app image or a poster whose only
  reference is the live widget document (its notice lost, or the event that
  carried it pruned) is deleted after the 24-hour grace period.

**Impact.** The operation's receipt says committed while the transcript
never shows the widget (until the next write to it); the widget can render
a broken image once the collector removes an artifact only it names. Not
an isolation or durability-of-HTML issue: HTML sources are rows, not
artifacts.

**Fixed in this branch (fifth review, M4): images.** Live (not cleared)
`session_widgets.document` rows are collector roots in both backends'
reference scans (`session_lineage/{pg,sqlite}.rs` `prune_*_artifacts`), so
an image or HTML poster named only by its widget survives; test
`storage_contract_tests::widget_clears::{sqlite,postgres}_live_widget_documents_root_their_artifacts`.

**Still open: the notice.** Persist a notice outbox row (session, widget,
revision, transcript generation) in the widget write's transaction; a
dispatcher pushes unpublished rows under the session's widget write order
(skipping rows of an older generation) and deletes them once their
`AppendEvent` is acknowledged; startup replays the outbox. It needs a
migration, a dispatcher and a replay path of its own, so it stays a separate
change.

**Test idea (notice).** Server test: commit a write with the store writer's
queue closed, restart the Hub over the same store, assert the notice is
replayed exactly once and not into a transcript cleared since.

## 2. Decision retirement after an update is not atomic with the update

**Finding (review M9).** An update commits the new document before
obsolete decisions are retired in a separate write.

**Evidence on `main`.**

- `components/server-agent-api/src/server/agent_api/widgets.rs:204-211`:
  `update_session_widget` commits, then `widget_interactions::refresh` runs.
- `components/server-agent-api/src/server/agent_api/widget_interactions.rs:95-119`:
  `refresh` reads the active records, computes the obsolete ones and calls
  `retire_widget_interactions` in its own transaction; an error is only
  logged (`widget decisions not retired`).

**Impact.** A crash or store error between the two leaves a decision
active for an input the new revision removed. If a later revision restores
that input, the stale decision settles it again and the person cannot make
a fresh choice. No data loss or isolation impact.

**Proposed fix.** Compute the retirement set from the document being
written and retire it inside `update_session_widget`'s transaction (an
extra in `WriteExtras`, like the HTML version), under the same generation
check; `refresh` then only reports the decided state.

**Test idea.** Store test: record a decision on input `a`, update to a
document without `a` with the retirement in the same call while a trigger
fails the retirement statement; assert the update is rolled back too. Then
update successfully, restore `a`, and assert no decision settles it.

## 3. Before `widgets.html_apps` is turned on

`html_app` ships dark: the Service setting `widgets.html_apps` defaults to
`false` (docs/configuration.md "Widget HTML", docs/widget-html.md §12.2).
The sixth review round (call-56b0b995d04c3ba90cf39b05) ended the review
loop of step 2; its findings are fixed on the branch. **A full-feature
review of html_app (staging, versions, Clear ordering and fences, the
reads, the Web poster and the conformance gate) is required before the
setting defaults to `true` or is enabled on any production Controller.**
The items below were consciously left for that review or later.

### 3.1 A Clear of unknown outcome holds its session until a restart

**Evidence.** `components/server-runtime/src/server/background_jobs/clear_settlement.rs`
`commit_clear` returns `ClearOutcome::Unknown` when an unconfirmed COMMIT
cannot be settled within its bounded reads; `store_writer.rs`
`apply_clear_events` then quarantines that session (`PendingQueue::quarantine_session`)
and acknowledges `CLEAR_OUTCOME_UNKNOWN`.

**Impact.** Only after the database lost a COMMIT reply and then refused
the session's generation read for about 6 s: that session's later writes
are refused until the Controller restarts and reloads it from the database.
Other sessions and the writer are unaffected (the finding R6-M4 this
replaces blocked the whole writer).

**Proposed fix.** A per-session settlement task that keeps reading the
generation with backoff and, once it learns the outcome, lifts the
quarantine (resetting the reducer if the Clear committed) through a writer
message.

**Test idea.** Store writer test with a hook that loses the reply and
fails the settlement read N times, then succeeds: the session's writes
resume after the settlement, and the reducer is reset exactly when the
Clear committed.

### 3.2 The Controller cannot see a session's pinned CLI

**Evidence.** `help("widgets")` (`components/server-runtime/src/agent_api.rs`
`HTML_APP_UPLOAD`) tells the agent that an execution environment keeps the
CLI it was pinned with and to send the `widgets.html_stage` steps itself
when `cowboy widget html-upload` is unknown. Nothing in the grant or the
execution environment names the pinned CLI's version or commands.

**Impact.** An agent in an older environment may try the CLI first and
fall back after an "unrecognized subcommand"; with no shell it sends the
steps itself (its tokens carry the bytes, 22 KiB per call).

**Proposed fix.** Advertise the CLI's commands in the execution
environment's capabilities (or the call gateway context) and let help
choose the text per session.

**Test idea.** Help for a session whose environment lacks `widget
html-upload` names only the staged steps; one that has it names the CLI.

### 3.3 Route-level test of the flag

**Evidence.** The §4.3 routes return 404 while the flag is off
(`components/server-agent-api/src/server/agent_api/widget_html_http.rs`
`retained`, which reads `widgets::html::enabled`). Unit tests cover the
setting, the write refusal, the staging refusal and help for both states;
no test drives the HTTP routes, which need a full `AppState`.

**Proposed fix / test idea.** An Axum-level test with a Controller test
harness: publish with the flag on, read the source (200), turn the flag off
live, read again (404), turn it on (200).

### 3.4 Step 3 (Desktop scripted) follow-ups

Left by step 3 (docs/widget-html.md §12.4) for the full-feature review or
the step that owns them:

- **Trusted-input Desktop keyboard acceptance of the stage.** The stage
  keys (`1`–`3`, `0`, `t`, `r`, `s`, `y`, `f`, `i`/`Enter`, `Esc`) are a
  `[data-desktop-keys='own']` region handler with no automated test yet;
  `just desktop-browser-gate` with the stage open in the real app (inside
  the Conversation pane's `conversation.transcript` region) has not been
  run. Test idea: a keyboard-acceptance fixture that opens a fixture
  `html_app` in the panel and drives each key with trusted input.
- **The row toggle keys.** §8.2 says the row's widget toggle opens the
  stage with `Enter` or `l`; the toggle now opens the stage (instead of the
  inspector) where scripted HTML runs, but no test drives it by key.
- **Out-of-view stop in the product.** The store stops a frame left
  without a visible slot or on a hidden page after 1.5 s (unit-tested
  state, IntersectionObserver wiring untested in a browser); the suite's
  product rows (no frame before Run, one live frame, out-of-view stop,
  theme and viewport context updates) still run only in the html-widget
  scene, not against a disposable Controller.
- **Controller-side flag for sends.** An `html_app` send
  (`html_app:<version>:<sha256>`) is accepted by the interaction route
  whatever `widgets.html_apps` says; the Web never offers it while the
  flag is off. Decide whether the route refuses it too.

## Pre-existing, fixed in this branch

Two other findings also predate the redesign but were small and safe enough
to fix here (docs/widget-html.md §12.2):

- **Ambiguous Clear commit (review H4).** On `main`,
  `components/server-runtime/src/server/client_commands.rs:486-503` treated a
  Clear the store writer reported failed as not saved and resumed the old
  transcript, although PostgreSQL may have committed it. The branch settles
  the outcome from the transcript generation Clear advances
  (`client_commands/clear.rs`).
- **Image discovery beyond rendered edges (review M7, discovery part).** On
  `main`, `components/server-runtime/src/widgets/images.rs:165-248` walked
  every object field. Discovery now follows only the edges the validator
  checks; the in-memory budget and deduplication are specific to the
  branch's prepared images.
