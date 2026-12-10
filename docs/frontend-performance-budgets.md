# Frontend Performance Budgets & Enforcement Spec

Status: **Active (Ratified 2026-12-09; Revision 2 post-Opus-Max design review)**

Normative quantitative performance budgets, deterministic count invariants,
measurement protocols, and phased enforcement plan for the Matrix/Cowboy Web
frontend (`web/`). Specializes the Columbus cross-app charter
(`conventions/performance.md`) and integrates directly with
[`client-opentelemetry.md`](client-opentelemetry.md) (`PerformanceMonitor`),
[`mobile-spatial-presentation.md`](mobile-spatial-presentation.md),
`tools/frontend-performance-contract_test.ts`, `tools/desktop-perf-profile.ts`,
`tools/desktop-performance-ab.ts`, and `tools/check-ui-boundaries.ts`.
The user-facing principle these budgets enforce (always responsive,
progressive and never blank, stable layout, no flicker, natural pace) is the
[uninterrupted UI contract](ui-continuity.md).

---

## 1. Reference workload, tracks, and telemetry boundaries

### 1.1 Reference workload (`N = 500` active sessions)

Observed Hawk production accounts hold **500–650 active non-trashed sessions**
(605 active = 524 primary sidebar rows + 81 folded child rows; largest
unfoldered group 213 rows; largest folders 127 / 77 / 77 rows) alongside
multi-hundred-item tool-heavy transcripts.

- **Preserve the 250-session A/B baseline**: `tools/desktop-performance-ab.ts`
  and `docs/client-opentelemetry.md` calibrate pilot overhead against
  `SESSIONS = 250`. The shared fixture `web/src/desktopPerfBrowserFixture.tsx`
  MUST parameterize session count (`?sessions=250` for `desktop-performance-ab`,
  `?sessions=500` for `desktop-perf-profile`) rather than silently altering the
  A/B workload.

### 1.2 Five explicit verification tracks

Every requirement below carries a stable ID and exactly one **track**:

| Track | Gate / Tool | Blocking point (once ratified) |
| --- | --- | --- |
| `ci-count` | `just test-web` (Bun, no real layout engine) | Blocks commit / `just check-compact` |
| `ci-static` | AST ratchet check (`tools/check-perf-antipatterns.ts`, ESTree TypeScript parser) | Blocks commit / `just check-compact` |
| `lab` | Isolated unprofiled Chromium run (`desktop-perf-profile (default verdict pass)`, separate from profiled attribution run) | Pre-release gate for hot-path UI changes; emits `pass` / `warn` / `fail` / `invalid` receipt |
| `device` | Physical iOS/iPadOS XCUITest + Instruments (`client-opentelemetry.md` §Physical iPhone acceptance) & macOS Safari/WebKit | Required for Mobile swipe/scroll/IME acceptance; Chromium CDP never substitutes for physical WebKit |
| `prod` | Approved aggregate telemetry only (see §1.3) | Post-deploy observation & regression triage |

### 1.3 Approved production telemetry boundaries

Follow [`client-opentelemetry.md`](client-opentelemetry.md) §Capture, retention
and authorized aggregates strictly:

- **PerformanceMonitor histograms** (`session.switch`, `transcript.scrollback`,
  `prompt.input`, `prompt.long_input`, `transcript.stream`, `main_thread_stall`, `ui.response`) are **local-only on
  Hawk** and are NEVER exported to VictoriaMetrics. Query them only via
  `matrix-frontend-performance-report` (legacy `cowboy-frontend-performance-report`)
  or the closed daily Clio archive (`/var/lib/matrix-frontend-performance/YYYY-MM-DD.jsonl`,
  configured in `/etc/matrix/frontend-performance-clio.json`), never raw per-page
  SQLite records.
- **Valid percentile rule**: Report percentiles are upper bounds of the fixed
  histogram buckets (`5, 10, 16, 33, 50, 75, 100, 150, 200, 250, 300, 400, 500,
  750, 1000 ms`, `web/src/services/performanceMonitor.ts:1-4`) and require
  **`>= 20` samples** and **`>= 80%` observed delivery coverage**. All `prod`
  thresholds below snap to existing bucket edges.
- **Population admission**: The closed scopes are `desktop-blink`, `desktop-webkit`,
  `mobile-webkit` (including tablet), and `all` (their union). The
  2026-12-10 owner decision permits WebKit field admission conditional on
  overhead acceptance. Keep cohorts separate: Blink-calibrated operations
  remain observed evidence on WebKit; the shared UI response budget applies
  to each admitted cohort. Neither proves physical-device smoothness.
- **UI lifecycle events** (`transcript.scroll.viewport_restore`,
  `transcript.scroll.gesture`): Query `<data-dir>/ui-logs` (on Hawk:
  `/var/lib/matrix/ui-logs`) via Clio.
- **VictoriaMetrics (`cowboy.client.long_tasks`)**: Currently lacks closed
  `engine` and `phase`/`boot` labels and has no active-client-hour denominator
  (WebKit emits 100 ms timer lateness into the same series as Blink Long Tasks).
  Production long-task SLOs are **advisory** until closed `engine` + `boot`
  labels and a visible-session-hour denominator are added (Phase 2 prerequisite).

### 1.4 Zero-overhead Clio collection & auto-rotation contract

Every frontend performance telemetry stream MUST satisfy four non-negotiable
integration rules before production admission:

1. **Zero hot-path impact**: Capture uses bounded in-memory buffers only
   (`MAX_ACTIVE = 32`, `MAX_PENDING_PER_OPERATION = 32`), performs zero DOM or
   storage reads during interaction, drains every 5 minutes in bounded idle
   slices (`<= 16` samples/callback, max 4 callbacks; one sample per on-time
   quiet timer turn for WebKit without native idle scheduling), and yields immediately
   to active scroll, IME composition, hidden documents, or offline state
   (`docs/client-opentelemetry.md` §Capture).
2. **Same-build A/B overhead proof**: Enabling or expanding
   `telemetry.frontend_performance_pilot` / `telemetry.frontend_performance_scope`
   requires a passing `just desktop-performance-ab` receipt on the same build
   confirming zero added long tasks and added latency within the documented
   paired-median bounds. Live toggle (`reload = "live"`) allows immediate
   rollback without restarting `matrix.service`.
3. **Mandatory dual-cap auto-rotation on every Clio store**:
   - Local histogram store (`/var/lib/matrix/frontend-performance/store.json`):
     `retain_seconds = 2,592,000` (30 days), `rotate_seconds = 86,400` (1 day),
     `segment_bytes = 1 MiB`, `max_bytes = 16 MiB` (host ceiling `128 MiB`),
     `forward_runtime = false`.
   - Daily Clio aggregate archive (`/var/lib/matrix-frontend-performance/`):
     maintained by `matrix-frontend-performance-daily.timer` +
     `matrix-frontend-performance-observe.timer`, auto-pruned to `90 days` and
     `32 MiB` (`2 MiB` max per daily report).
   - UI diagnostic log store (`/var/lib/matrix/ui-logs/policy.json`):
     `retain_seconds = 1,209,600` (14 days), `rotate_seconds = 86,400` (1 day),
     `segment_bytes = 8 MiB`, `max_bytes = 64 MiB`, `zstd_level = 3`.
4. **Aggregate-only AI triage**: Agents read only Clio aggregate reports
   (`/etc/matrix/frontend-performance-clio.json` / `/var/lib/matrix-frontend-performance/YYYY-MM-DD.jsonl`),
   checkpoint receipts, and bounded Clio queries over `<data-dir>/ui-logs` —
   never raw per-page OTLP records or principal hashes.

---

## 2. Deterministic CI invariants (`ci-count` & `ci-static`)

These run in `just check-compact` on every commit with **zero host-CPU flake**.
Changing measurements or profile shares never belong in this section.

### 2.1 Render amplification & DOM bounds (`ci-count`)

| ID | Invariant | Enforcing Test |
| --- | --- | --- |
| `PERF-CI-01` | Ordinary `activeId` switch (non-folded-child session) triggers `0` `buildSessionTree` rebuilds and re-renders `<= 2 / N` sidebar session rows (`N = 524`) | `web/src/sessionTree.test.ts`, `web/src/sessions/SessionListRows.test.ts` |
| `PERF-CI-02` | Toggling Order mode (`O`), Move pick (`M`), or dragging across row boundaries triggers `0` React re-renders on unrelated sidebar rows (container `data-*` CSS + direct DOM drag transforms) | `web/src/sessions/SessionListRows.test.ts` |
| `PERF-CI-03` | Unrelated session status broadcast (`sessions` WS churn) triggers `0` unaffected folder-row re-renders and `0` unchanged session-row re-renders | `web/src/sessions/SessionListRows.test.ts` |
| `PERF-CI-04` | Resting sidebar rows evaluate `0` `<SessionIdentityTooltip>` / card tooltip JSX factories while not hovered or focused | `web/src/ui/primitives/ContextDock.test.ts`, `web/src/ui/tooltip/LayerTTooltip.test.ts` |
| `PERF-CI-05` | Top-level Cockpit Context Providers (`DesktopStageContext`, `DesktopAttentionContext`, `ShellActionContext`, `AgentsGroupContext`) preserve reference identity (`0` reference changes) when inputs are unchanged | `web/src/desktop/tiling/DesktopCockpitShell.test.ts`, `web/src/desktop/attention/useDesktopAttentionController.test.ts` |
| `PERF-CI-06` | `SessionDestinationTree` and `MobileSessionChoices` bound mounted DOM rows to `<= ceil(viewportHeight / minRowHeight) + overscan` (and `< 60` rows in default 0-height jsdom fallback at `N >= 350`), while logical keyboard navigation reaches offscreen rows | `web/src/SessionDestinationTree.test.ts`, `web/src/SessionContextPicker.test.ts` |

### 2.2 Hot-path layout reads, observers & restore watchdogs (`ci-count`)

| ID | Invariant | Enforcing Test |
| --- | --- | --- |
| `PERF-CI-07` | `visibleRegionItems` performs `0` `getBoundingClientRect()` calls in normal vertical sidebar navigation (`j`/`k`/Arrows/`Enter`/`gg`/`G`), and `<= N` (1 read/element) when visual sorting is required | `web/src/desktop/commands/desktopCommandHelpers.test.ts` |
| `PERF-CI-08` | Sidebar page keys (`Ctrl+D`/`Ctrl+U`/`PageDown`/`PageUp`) sample `<= 3` rows to compute page step (never `O(N)` rect scan) | `web/src/desktop/commands/desktopSurfaceKeydown.test.ts` |
| `PERF-CI-09` | Exclusive-layer and focus-layer `MutationObserver`s trigger `0` self-rescans from own `paint.sync` (`z-index` / `--cowboy-desktop-layer-top-z`) writes and `0` rescans from unrelated `html`/`body` `style`/`class` mutations | `web/src/desktop/commands/desktopKeyOwnership.test.ts`, `web/src/desktop/desktopLayerFocusStore.test.ts` |
| `PERF-CI-10` | **Desktop history mode** (`desktopNavigation && managesScrollHistory`): live-follow append updates (`stick.current === true`, no history prepend) perform `0` synchronous `scrollHeight`/`clientHeight` reads inside `useLayoutEffect` (deferred to `rAF`); actual history prepends retain synchronous prepend-jump recovery | `web/src/transcript/useTranscriptAnchorEffects.test.ts` |
| `PERF-CI-11` | Detached Transcript `onScroll` performs `0` storage writes and `0` anchor DOM probes per frame (persists exact anchor on settle) | `web/src/transcriptScrollPerf.test.ts` |
| `PERF-CI-12` | Viewport restore (`Restoring ...` mask) enforces `<= 800 ms` soft budget (max `2` older-page seeks) with non-destructive offset fallback and an independent `setTimeout` watchdog `<= 1,500 ms` (verified with fake timers; never requires user scroll to clear) | `web/src/transcript/useTranscriptAnchorEffects.test.ts` |
| `PERF-CI-13` | Streaming Mermaid diagrams mount `0` repeated spinners before fence close and keep stable component identity; `bootSnapshot` yields cooperatively and cancels when leaving resting state; `useQuietMinutes` isolates ticks from row trees; single-session mutations do not trigger speculative bootstraps, full-table IDB rewrites, or fleet-wide delivery-options refreshes | `web/src/MermaidDiagram.test.ts`, `web/src/transcriptSessionCache.test.ts`, `web/src/replica.test.ts`, `web/src/deliveryPolicy.test.ts` |
| `PERF-CI-14` | WebKit stalls: one 100 ms heartbeat while visible, no idle or hidden frame loop, overlapping observations counted once, 32 buffered samples and bounded OTLP body | `web/src/webkitStallProbe.test.ts` |
| `PERF-CI-15` | UI response: unclaimed input schedules zero callbacks; one claimed response uses at most two frame callbacks and one timeout, no DOM reads, supersession/visibility cleanup | `web/src/uiResponseCapture.test.ts` |

### 2.3 Static anti-pattern ratchet (`ci-static` — Phase 2)

Implemented via an ESTree TypeScript parser AST check (`tools/check-perf-antipatterns.ts`)
using the same non-increasing baseline ratchet pattern as `tools/check-ui-boundaries.ts`
across **all of `web/src/`** (with recorded baseline for existing offenders so
nothing is missed by directory narrowing):

| ID | Rule | Scope & Mechanism |
| --- | --- | --- |
| `PERF-ST-01` | Ban layout-read APIs (`getBoundingClientRect`, `getClientRects`, `getComputedStyle`, `offsetTop/Left/Width/Height/Parent`, `clientWidth/Height`, `scrollTop/Height`, `innerText`, `focus`, `scrollIntoView`) inside `.sort()` / `.toSorted()` callbacks (including named comparator helpers in the same file) | Full `web/src/` AST check; baseline `0` |
| `PERF-ST-02` | Ratchet CSS `transition`/`transitionProperty` animating `height`/`max-height` and new MUI `<Collapse>` usage inside scrolling/streaming surfaces | Full `web/src/` AST check with recorded non-increasing baseline for existing offenders (e.g. `App.tsx:304`, `AppTopBar.tsx:441`, `ComposerMobileCard.tsx`, `PlanDock.tsx`, `PendingPanelListContent.tsx`) |
| `PERF-ST-03` | Enforce every `PERF-CI-*` row ID in §2.1–§2.2 matches an active (non-skipped, non-todo) test title, rejecting orphan IDs | `tools/frontend-performance-contracts.test.ts` (parsing row IDs from this spec) |
| `PERF-ST-04` | Every registered `PerformanceMonitor` operation has matching docs, Controller admission (`src/otlp.rs`), report support, and browser fixture | Existing `tools/frontend-performance-contract_test.ts` |

---

## 3. Lab browser budgets (`lab` — isolated unprofiled Chromium)

### 3.1 Lab measurement protocol (required before asserting verdicts)

1. **Unprofiled verdict pass vs profiled attribution pass**: `tools/desktop-perf-profile.ts`
   MUST compute budget verdicts in a **profiler-off** run (no V8 sampling
   profiler, matching `desktop-performance-ab`). Keep the 250 µs CPU-profiled
   run solely for hotspot attribution.
2. **Host-noise preflight & postflight**: Sample `/proc/loadavg` and
   `/proc/pressure/cpu` (`some avg10`) **before and after each scenario**. If
   host contention exceeds the quiet threshold (`loadavg >= 4` or CPU pressure
   spike), emit verdict `invalid` (never `pass` or `fail`).
3. **Statistical framing**: Run `K >= 5` repeated trials per scenario at
   `SESSIONS = 500` (multi-folder tree: 120 / 80 / 80 / 220 unfoldered). Enable
   `PerformanceMonitor` pilot marks in the verdict run so `shell` and
   `first_screen` are measured directly by source (`memory`/`replica` pre-warmed
   separately from network-delayed switches, net of synthetic `delay(30)`).
4. **Calibrated Hard Fail rule**: Rather than hardcoding single-run `maxFrame`
   edges (which quantize in 16.7 ms steps at 60 Hz), derive Hard Fail ceilings
   from a clean-host 500-session baseline:
   `Hard Fail = baseline_median + max(off_off_95pct_bound, 1 frame)` (matching
   `client-opentelemetry.md:134-143`), measuring **missed vsync counts / `p95`
   frame gap** rather than a single outlier frame.

### 3.2 Lab scenario matrix (10 scenarios: 6 existing + 4 Phase 2 additions)

| ID | Scenario (`SESSIONS = 500`) | Primary Metrics | Target (clean-host unprofiled) | Hard Fail Policy |
| --- | --- | --- | --- | --- |
| `PERF-LAB-01` | `idle`, `churn`, `stream`, `type` | Long tasks (`> 50 ms`), `p95` frame gap, missed vsyncs | `0` median long tasks; `p95 <= 16.8 ms` | Calibrated from `K=5` clean baseline (`> 1` long task or `p95 > 33.4 ms`) |
| `PERF-LAB-02` | `switch` (pre-warmed replica/memory cohort vs network cohort net of fake delay) | `PerformanceMonitor` `shell` & `first_screen` median, missed vsyncs | Pre-warmed `shell <= 33 ms`, `first_screen <= 75 ms` | Calibrated from `K=5` clean 500-session baseline (initial ceiling `first_screen <= 150 ms`) |
| `PERF-LAB-03` | `new-from` (net of synthetic `delay(30)` fetch) | `openMs`, `menuMs`, missed vsyncs | `openMs <= 200 ms`, `menuMs <= 33 ms` | Calibrated from `K=5` clean 500-session baseline (initial ceiling `openMs <= 400 ms` until Phase 3) |
| `PERF-LAB-04` | `type` (trusted Prompt input) | Fraction of `N` dispatched keydowns with Event Timing `>= 50 ms`; median keydown dispatch delay | `0%` `>= 50 ms`; dispatch delay `<= 16 ms` | `>= 1%` slow keys (`>= 50 ms`) |
| `PERF-LAB-05` | `sidebar-nav` *(Phase 2)* — 30 consecutive `j`/`k`/`Ctrl+D`/`G`/`gg` keys | Per-key frame delay `p50` / `p95`, long tasks | `p50 <= 16 ms`, `p95 <= 25 ms`, `0` long tasks | `p95 > 33 ms` or `> 0` long tasks |
| `PERF-LAB-06` | `sidebar-menu` *(Phase 2)* — open/close session & folder context menus (5x) | Open latency median, long tasks | `<= 33 ms`, `0` long tasks | `> 80 ms` |
| `PERF-LAB-07` | `sidebar-drag` *(Phase 2)* — pickup + drag across 15 rows + drop | Frame gap `p95`, missed vsyncs during drag | `p95 <= 16.8 ms` | `p95 > 33.4 ms` |
| `PERF-LAB-08` | `restore-deadlock` *(Phase 2)* — detached missing/clamped anchor switch with zero scroll input | Mask clear latency, uncompensated drift | Clears in `<= 800 ms` (hard watchdog `<= 1,500 ms`) | Mask still visible at `1,500 ms` |
| `PERF-LAB-09` | Transcript geometry & streaming stability *(existing + Phase 2 fixture)* | Prepend `\|drift\|`, windowed short-row blank gap, streaming Mermaid height collapses under fixed viewport/DPR/fonts | `\|drift\| <= 2 px`, blank gap `<= 16 px`, `0` height collapses | Any violation on fixed viewport matrix |
| `PERF-LAB-10` | Boot readiness, bundle size, heap/DOM growth & reconnect catch-up *(Phase 2 tracked gap)* | `signalBootReady` latency, entry chunk gzip bytes, DOM node / JS heap delta across 20 switches, reconnect catch-up long tasks | Bounded DOM growth (`<= +5%` after GC), non-increasing bundle ceiling | Tracked gap; baseline calibrated in Phase 2 |

Lab receipts follow a versioned JSON schema (`cowboy.desktop-perf-budget/v1`,
analogous to `cowboy.desktop-performance-ab/v1`) recording revision SHA, host
`loadavg`/PSI pre+post, `SESSIONS`, trial arrays, and per-ID verdicts. Changing
measurements live in receipts, never hardcoded in this normative spec.
Run `just desktop-perf-profile` (five trials per scenario by default) or
`bun tools/desktop-perf-profile.ts http://127.0.0.1:9222 /tmp/cowboy-desktop-perf --trials 1`
for a non-authoritative smoke receipt. Add `--profile` for a separate attribution
pass. The receipt reports PERF-LAB-09 and PERF-LAB-10 as unmeasured until their
separate geometry and boot/growth workloads are integrated; the ten interactive
scenarios supply PERF-LAB-01 through PERF-LAB-08.

---

## 4. Physical device (`device`) and production (`prod`) budgets

### 4.1 Mobile & Desktop WebKit (`device` — physical hardware acceptance)

Chromium CDP conformance suites (including `session-move`) verify shared logic
and 1:1 pointer math, **not** physical 60/120 Hz compositing or WKWebView IME
latency (`docs/mobile-spatial-presentation.md:478-480`,
`docs/client-opentelemetry.md:164-182`).

| ID | Flow | Target | Hard Fail |
| --- | --- | --- | --- |
| `PERF-DEV-01` | Mobile drawer swipe & Agent↔Review pager (iPhone/iPad XCUITest + Instruments) | `0` missed vsyncs at device refresh rate (`<= 16.67 ms` @ 60 Hz; `<= 8.33 ms` @ 120 Hz ProMotion) | Any React state write or style invalidation before the first tracking frame (read-only checks against clean layout, such as `hasHorizontalScroller` in `web/src/touchGestures.ts`, remain allowed) |
| `PERF-DEV-02` | Mobile long-session scrollback, viewport restore & OS IME composition | No stuck loading masks, no WKWebView process reload under 500-session memory pressure | Visible blank deadlock or WebContent crash during acceptance script |
| `PERF-DEV-03` | Desktop Safari / WebKit scrollback & session switch | Same perceptual smoothness as Desktop Blink; separate cohort | Uncompensated prepend jump `> 2 px` or stuck mask |

### 4.2 Production SLOs (`prod` — admitted cohorts)

Evaluated only on cohorts with **`>= 20` samples** and **`>= 80%` observed
delivery coverage**; all thresholds align to existing histogram bucket edges.
Existing calibrated SLOs (01–05) retain their Desktop Blink scope. The shared
UI-response budget (06) applies separately to each admitted cohort; physical
device acceptance remains a different verification track.

| ID | Operation / Signal | Instrument | Target (Bucket Upper Bound) | Escalation |
| --- | --- | --- | --- | --- |
| `PERF-PROD-01` | `session.switch` (`source=memory` or `replica`) | Clio `cowboy-frontend-performance-report` | `shell p95 <= 33 ms`; `first_screen p95 <= 100 ms` (target `<= 75 ms` after Phase 3) | `first_screen p95 > 150 ms` |
| `PERF-PROD-02` | `transcript.scrollback` (aggregate; split by source only after Controller admits `source` label on scrollback) | Clio `cowboy-frontend-performance-report` | `end p95 <= 400 ms`; `mount_wait p95 <= 100 ms` | `end p95 > 750 ms` or `mount_wait p95 > 300 ms` |
| `PERF-PROD-03` | `prompt.long_input` (`>= 50 ms` Event Timing keydowns) | Clio `cowboy-frontend-performance-report` | Low count per active typing hour (bounded against baseline cohort) | Sustained spike above baseline cohort |
| `PERF-PROD-04` | `transcript.scroll.viewport_restore` | Clio `<data-dir>/ui-logs` | Cached `p95 <= 150 ms`; `timed_out=true` rate `< 0.5%` | Any `timed_out=true` spike or `> 1,500 ms` restore |
| `PERF-PROD-05` | `cowboy.client.long_tasks` (`> 500 ms` Blink) | Local Clio `main_thread_stall` aggregates (VictoriaMetrics remains advisory) | Recurring `> 500 ms` Blink tasks `= 0` outside cold boot | Recurring `> 500 ms` Blink tasks -> P0 triage |
| `PERF-PROD-06` | `ui.response` paint | Local Clio, distinct engine/surface/kind/trigger cohorts | Overlay/view p95 <= 100 ms | p95 > 250 ms escalates; action observed only |

---

## 5. Governance, waivers, and phased rollout

### 5.1 Governance & machine-readable waivers

- **Blocking points** (post-ratification):
  - `ci-count` + `ci-static`: block commit and `just check-compact`.
  - `lab`: required pre-release receipt for PRs modifying `SessionList`,
    `Transcript`, `DesktopCockpitShell`, `desktop/commands/`,
    `SessionDestinationTree`, or store fan-out. An `invalid` (noisy host)
    receipt must be rerun on an idle host, never treated as `pass`.
  - `prod`: triggers triage and requires a new `ci-count` or `lab` regression
    test when root-caused.
- **Waivers**: Stored in `web/perf-waivers.json` (`{ rule_id, scope, reason,
  owner, expires }`), read by `tools/check-perf-antipatterns.ts`. Expired or
  unused entries fail CI; each scope consumes one occurrence (no PERF-ST-01
  waivers).
- **Controller/Web skew for new `PerformanceMonitor` operations**: Any new
  operation (such as future `sidebar.action` or `panel.open`) MUST specify its
  milestones and closed labels in `docs/client-opentelemetry.md`, register its
  exercising fixture in `tools/frontend-performance-contract_test.ts`, and ship
  Controller admission **before** Web emission (or gate emission on live status
  capability) so older Controllers never drop samples with silent 400s.

### 5.2 Phased roadmap

| Phase | Scope | Exit Criteria |
| --- | --- | --- |
| **Phase 1 (Ratified 2026-12-09)** | Opus Max design review resolved across Columbus `conventions/performance.md` and Cowboy `docs/frontend-performance-budgets.md`; Clio auto-rotation & zero-overhead collection contract codified; owner signed off and routed into `AGENTS.md` / `web/AGENTS.md` and `.agents/skills/frontend-performance`. | Complete (`just docs-index-check` green in both repos). |
| **Phase 2 (Automated Enforcement & Clean Lab)** | 1) Parameterize `desktopPerfBrowserFixture.tsx` (`?sessions=250` for A/B, `?sessions=500` for profile);<br>2) Add unprofiled verdict pass + pre/post `loadavg`/PSI noise check + `cowboy.desktop-perf-budget/v1` receipt + 4 new scenarios (`10` total: `sidebar-nav`, `sidebar-menu`, `sidebar-drag`, `restore-deadlock`) + pre-warmed vs network `switch` cohorts;<br>3) Add AST `tools/check-perf-antipatterns.ts` + `tools/frontend-performance-contracts.test.ts` + `web/perf-waivers.json`;<br>4) Add closed `engine` + `boot` labels to `cowboy.client.long_tasks` so `PERF-PROD-05` becomes enforceable;<br>5) Record clean-host 500-session `K=5` baseline receipt and lock calibrated Hard Fail bounds. | `just check-compact` green; clean-host 10-scenario 500-session receipt committed/archived. |
| **Phase 3 (Close Target Gaps — Architecture Priority)** | Ordered per Opus Max review (do **not** JS-virtualize `SessionList` — switches already invalidate `<= 2/524` rows, keyboard nav relies on DOM order, and offscreen rows use `content-visibility: auto`):<br>1) Eliminate residual top-level Context propagation on `switch` (`DesktopWorkspaceContext` / `KeyScope`);<br>2) Eliminate modal `focus()` / `getClientRects()` cost in `new-from`;<br>3) Migrate hot Transcript and `NewSessionForm` per-row Emotion `sx` styling to static container rules / `styled()`. | Clean-host unprofiled 500-session receipt meets `switch` `first_screen <= 75 ms` and `new-from` `openMs <= 200 ms`; 7-day production cohort meets `PERF-PROD-01..05` error budgets. |
