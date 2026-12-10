# Consolidate Desktop, frontend budgets, navigation and client ownership contracts

## Goal and boundaries

Move the remaining normative Web/UI and local-state rules into their
Living Spec owners, using the implementation at
`bfef69152d736cac601772e0c958d3169c0a52c1`, including changes since the
2026-12-07 plans and the 2026-12-10 WebKit/UI-response budget additions.
The later incoming `68fa6edae9e525ce66d550eb02c406847f5a7e8f` updates
only the separate session-mutation-actor plan. No redesign, production
Web/native rollout, schema edit, new widget capability, test weakening or
deletion of legacy files in this draft.

The companion drafts `chg-3tc14c` and `chg-2naya1` cover the platform,
execution, queue and memory contracts. They do not modify these target
files. Close the coordinated changes individually after approval; only
retire common history after the referenced requirements exist.

## Target allocation (after approval only)

| Target | Requirement IDs |
| --- | --- |
| `specs/ui/web/desktop-cockpit-and-shortcuts.md` | req-wb8b01, req-qgg26n |
| **New** `specs/ui/web/desktop-layout-and-controls.md` | req-dngjnt, req-8dgx91, req-jhp2e8, req-3n64vq, req-dzh24j, req-j1g22h, req-m2xt83, req-e74smp, req-n5dfb8 |
| `specs/ui/web/shell-continuity-and-perf.md` | req-wb8a06, req-wb8a07, req-wb8a11, req-wb8a12, req-wb8a13, req-tdvf1a, req-fmj463, req-30a54c |
| `specs/ui/web/composer-transcript-and-mobile.md` | req-wb8c06 |
| **New** `specs/ui/web/performance-budgets.md` | req-0nj8ry, req-msws1v, req-3hc0rg, req-9f6aka, req-qqtn73, req-cwqqab |
| `specs/ui/web/background-work-and-navigation.md` | req-etq43n, req-qc4hfz |
| `specs/domains/code-workspace/workspaces-and-artifacts.md` | req-cw7b01, req-6dgp04, req-kftch1 |
| `specs/domains/client-state-sync.md` | req-6d3c5f, req-6d3c5g, req-6d3c5h |
| **New** `specs/domains/client-resource-lifetimes.md` | req-2gefm1, req-rp93va, req-4hwrbe, req-z9prpc |
| `specs/domains/native-client.md` | req-n9s002 |
| **New** `specs/ui/web/widget-rendering.md` | req-4083bv, req-kmv9f2, req-934h0v, req-ytv13c |

Create only on approved integration, with description frontmatter and
titles below. Register each new path in the listed existing
`areas.*.specs` arrays in `specs/vasco-spec.ts` and regenerate the
Living Spec index. Use the table to assign additions to their intended
targets; do not apply the whole delta to the first file. Preserve
existing IDs/text except MODIFIED blocks. The new files keep sizing,
quantitative budgets, local ownership and widget contracts independently
readable under 300 lines and 25 requirements; do not increase either limit.

| File / title | Description / areas |
| --- | --- |
| `specs/ui/web/desktop-layout-and-controls.md` — Desktop layout and control presentation | Read before changing Desktop geometry, design scale, chrome, modal/toolbar presentation or attention. / web |
| `specs/ui/web/performance-budgets.md` — Frontend measurement and acceptance budgets | Read before changing frontend lab workload, capture, production cohorts, budget verdicts or verification policy. / web, observability |
| `specs/domains/client-resource-lifetimes.md` — Client resource and persistence lifetimes | Read before changing outbox observation, local connection lease, store owner disposal or sign-out ordering. / state, web |
| `specs/ui/web/widget-rendering.md` — Structured widgets and retained compatibility | Read before changing widget admission, rendering, retired app receipts or signed MCP view compatibility. / web, providers, agent-api |

## Evidence crosswalk, including Desktop owner decisions

Rows in `docs/desktop-cockpit-v4-requirements.md` are a chronological log,
not all simultaneously current. Preserve the most recent confirmed
behavior; keep historical design decisions, rejected prototypes, visual
iteration and acceptance receipts as Git history.

| Legacy rows / topic | Current or proposed requirement | Reconciliation |
| --- | --- | --- |
| P1–P9 | req-wb8a09, req-4p2k7f, req-dngjnt, req-cwqqab; AGENTS.md and spec skill | Desktop-first review, use real typed fixture world, static snapshot and visual gate. Wave order and provider/model-specific executor choices are historical process, not product contract. |
| L1–L5, L8, L10, L16, L22, L25, L32, L38, L41–L44, L75, L82 | req-jhp2e8, req-3n64vq, req-wb8b03, req-wb8b07, req-cw7b07, req-cw7b08, req-7h3m2k, req-7h3m2r, req-7h3m2s | Five layouts, splitters, Prompt focus/target, centered overlays, real Draft/Doc artifacts. Do not restore fake standalone DB/browser tiles or retired artifact metadata type. |
| L6/7/15/23/26–30/33/39/40/46–48/51/57/61–63/66–68/70/74/79/84 | req-8dgx91, req-jhp2e8, req-j1g22h, req-m2xt83, req-wb8b03, req-wb8b04, req-wb8b05 | Full inline keycaps on surviving keyed controls; real region ownership; no corner badges, no duplicate closes. L47 keycap shedding is superseded; rich formatting is exempt. |
| L9/11–14/20/31/34/36/37/48/52 | req-j1g22h, req-n5dfb8, req-wb8a08, req-8dgx91 | Status glyphs, semantic fill/paint-only focus, quiet metrics and adaptive quotas; later focused layout wins. |
| L17–19/35/53/54/73/78/81/83 | req-dzh24j, req-e74smp, req-qgg26n, req-j1g22h, req-wb8b06, req-wb8d02, req-wjm7f3/req-p4ebaq (execution draft) | Current delivery popup, reader dock and agent membership. Deferred/dead BTW button and older split-Send/standalone Steer/duplicate chrome must not be reintroduced. |
| L21 | req-wb8b01 (clarified) | **Nine visible top slots**, not ten. `MAX_VISIBLE_DESKTOP_TABS = 9` in `desktopTabWorkingSet.ts:7`; `DesktopTabStrip.tsx` caps measured capacity to that limit and draws digits `index + 1`. `useDesktopTabActions.ts` still registers ten fallback paths, but each `when` requires `index < visible.length`. Legacy `workspaceTabs.ts` and overflow/card helpers retain modulo-ten grammar; this does not produce a tenth top tab. Keep nine; do not repurpose 0 or change shortcuts in this draft. |
| L45, L49, L50, L66, L80; 12-07 scaling and polish plans | req-dngjnt, req-wb8a08, req-wb8a09 | Explicit concrete length immune to root minimum-font-size clamp; nine text steps, five icon steps, fixed 1.6 reading line height. Current display range is **70–125%, default 100% = old physical 65%**, not 50–100% physical. Stored legacy scales migrate once. Full actual-preset/viewport render acceptance is required, not inferred from the historical audit's 10.4/13/15.6px matrix. |
| L56/65/71/72/79 | req-m2xt83, req-qgg26n, req-ytv13c, req-wb8b03, req-wb8b04 | Confirm interruption/cache loss; semantic answer/dismissal ownership, same request and receipt. Unknown cache policy breaks conservatively; no made-up billing rate. |
| L58–60/85 | req-n5dfb8 | Shared semantic theme, typography and contrast; preserve brand and preview/commit/restore behavior. |
| L69/76/77/86/87/88 | req-jhp2e8, req-3n64vq, req-qgg26n, req-ytv13c, req-7h3m2k, req-7h3m2p, req-7h3m2r, req-7h3m2s | Current 10-section Settings, sticky groups, stable review and widget kit. Old 8-section design is not the current layout. |
| N1–N6, Q2–Q4, T1–T4 | req-wb8b03, req-wb8b04, req-wb8b05, req-wb8b06, req-wb8b07, req-wb8c03, req-wb8c04, req-wb8c05, req-wb8c06, req-wb8c07, req-wb8c08, req-wb8c09, req-wb8c10, req-wb8c11, req-wb8d02, req-wb8d03, req-8dgx91, req-jhp2e8, req-qgg26n | Focus/cursor, IME, compact navigation, live transcript/background. Historical cleanup lists are not a new task. |
| `docs/frontend-performance-budgets.md` | req-wb8a03, req-wb8a06, req-wb8a07, req-wb8a11, req-wb8a12, req-wb8a13, req-wb8c06, req-tdvf1a, req-fmj463, req-30a54c, req-0nj8ry, req-msws1v, req-3hc0rg, req-9f6aka, req-qqtn73, req-cwqqab | Preserve current PERF-ID table and machine-readable contract, including latest CI-14/15 and PROD-06. Do not claim unmeasured or device track passes. |
| `docs/atomic-idb-outboxes.md`, `owned-idb-connections.md`, `owned-component-scopes.md` | req-6d3c5a, req-6d3c5b, req-6d3c5c, req-6d3c5d, req-6d3c5e, req-6d3c5f, req-6d3c5g, req-6d3c5h, req-2gefm1, req-rp93va, req-4hwrbe, req-z9prpc | Preserve commit/lease/handoff/sealing rules; product database already migrated to dataset version 2. Old generic v1 format compatibility is not a product authorization or old-tab lifetime fence. |
| `docs/design/sidebar-tasks-fold-mvp-plan.md` | req-etq43n/req-qc4hfz, req-wb8b02, req-6d2x7c, req-6d2x7d, req-e1000g | Replace-resolved surviving roots, explicit placements, durable detach and device-local expansion; current ordering puts live work before stale errors. |
| `docs/project-picker-hidden-design.md` | req-cw7b01, req-6dgp04 | Presentation-only hiding, search/reveal, first-seen default visibility; no admission/filter change. |
| `docs/desktop-global-scaling-and-stop-plan-2026-12-07.md`, `desktop-ui-polish-and-spec-plan-2026-12-07.md`, `desktop-v4-original-realignment-plan-2026-12-07.md` | req-dngjnt, req-8dgx91, req-jhp2e8, req-dzh24j, req-j1g22h, req-qgg26n | Preserve no-jitter scaling, single chrome, one lifecycle control owner and no reflow, not historical intermediate placements, split menus or task waves. |
| `docs/design/vasco-sdd-and-spec-review.md` | req-7h3m2k, req-7h3m2m, req-7h3m2n, req-7h3m2p, req-7h3m2q, req-7h3m2r, req-7h3m2s, req-rr1c01, req-rr1c02, req-rr1c03, req-rr1c04, req-rr1c05, req-rr1c06, req-rr1c07, req-9d4t6a, req-9d4t6b, req-9d4t6c, req-9d4t6d, req-9d4t6e; repo spec skill | Already migrated: finite read-only bundle, canonical server digest, pin/first-parent archive, EN anchoring, translation safety and deployed ReviewExtension boundary. The old assumed built-in-only driver, API-v2-only transition and revision-keyed notes are superseded. No new governance copy or change to approval. |
| `docs/widget-apps.md`, `widget-apps-dom.md`, `widget-apps-mcp.md` | req-4083bv, req-kmv9f2, req-934h0v, req-n9s002, req-ytv13c, req-a8k3sm, req-g1000a | Executable runtimes and frame routes retired. Keep remaining defensive frame/native gates, signed contract decode/visibility and inert records/receipt compatibility, not historical runtime or browser admission. |

## Delta

### MODIFIED req-wb8b01 @ sha256:a14f46818017: Desktop working set keeps stable numeric slots

At most nine visible top tabs (digits 1–9), fewer on a narrow strip;
overflow remains open and accessible by the Tabs menu. The legacy
10-slot lookup/registration does not create a live tenth top tab. The
registration must test the committed visible working set. Preserve active tab even if nine or more tabs are pinned. Active work and pins outrank idle frecency; promoting overflow replaces the coldest idle slot without renumbering peers.

Source: `web/src/desktop/desktopTabWorkingSet.ts`,
`web/src/desktop/DesktopTabStrip.tsx`,
`web/src/desktop/shell/useDesktopTabActions.ts`.

- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::keeps all tabs visible when within the 9-tab working set`
- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::reserves a visible slot for an unpinned active tab even when 9 or more tabs are pinned`
- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::the current tab, pins and live work outrank even the hottest idle tabs`
- Verified-by: `test:web/src/desktop/desktopTabWorkingSet.test.ts::promoting an overflow tab replaces exactly the coldest idle slot and leaves all other digits unchanged`

### ADDED req-dngjnt: One explicit Desktop sizing and type system (L45, L49, L50, L66, L80)

Author chrome lengths, gaps, radii, icons and keycaps in the default
design pixels using shared `uiSize` / `desktopSize` / `glyphSize`
helpers. Publish a concrete `--cowboy-ui-unit` from the selected global
font scale before paint, independent of the browser's minimum root font
size; do not double apply it. The UI/mono/reading roles use their canonical
families, weights and sizes (including portal/menu content). Text uses
`UI_TYPE_STEPS`: 9.5, 10.5, 11.5, 12.5, 13.5, 15, 18, 22, 28 design px;
functional icons use 11.5, 13.5, 15, 18, 22. Compact 24px chrome slots
contain bare MUI icons at 13.5, not their ambient 18px. Use the canonical
loading, skeleton and progress primitives rather than fixed-pixel clones.

User display scale is 70–125% in 5% steps, default 100% (physical
0.65 x 16px = 10.4px). Invalid stored values fall back to default; migrate
older physical values once to the nearest supported preset. Reading line
height is fixed at 1.6. Streaming, settled and optimistic transcript prose
use the same reading role and concrete scale; code/paths use mono, controls
use UI. The unscaled Markdown unit is applied once so a stream settling
does not resize its text. Touch layout and viewport margins remain fixed
where intended, not shrunk with Desktop chrome.

At every supported scale and viewport, keep shell exactly the window, no
unintended clipping, unreadable truncation, overlap, or overflow. Strips
respect a readable title/control minimum; fold whole items or scroll
deliberately. Modal content scrolls inside fixed viewport limits. Use actual
production-like Storybook fixtures and inspect screenshots/geometry and
keyboard slots (`v4-scale-audit`, `v4-key-audit`); historical audit uses
three physical-root points. Reconcile its fixture input to the current
display-scale contract at verification if needed; source-only assertions
are not all-scale acceptance.

Source: `web/src/readingSettings.ts`,
`web/src/ui/tokens/designTokens.ts`, `web/src/Transcript.tsx`.

- Verified-by: `test:web/src/readingSettings.test.ts::default font scale is 100 percent (0.65 physical) and presets span 70%–125%`
- Verified-by: `test:web/src/readingSettings.test.ts::the UI scale reader follows the selected font scale even when the root is clamped`
- Verified-by: `test:web/src/ui/designSystem.test.ts::compact chrome slots constrain bare MUI icons to the 13.5px step`
- Verified-by: `test:web/src/ui/designSystem.test.ts::typography defines every text role from the canonical family, size and weight tokens`
- Verified-by: `test:web/src/transcriptFontScale.test.ts::streaming, settled and optimistic chunks use concrete scaling without CSS-var transform math`
- Verified-by: `manual:Run just v4-scale-audit over supported scale/viewport combinations and inspect rendered screenshots; use current display-scale mapping.`

### ADDED req-8dgx91: Every visible keyed control retains its honest keyboard slot (L6, L51, L63, L70, L74)

Keyboard-first chrome uses one visible icon/data + inline keycap and named
tooltip; solid buttons retain legible on-solid caps. A multi-choice switcher
presents the current choice, not all options in permanent chrome.
Under width pressure first yield text/detail, then fold secondary whole
controls into a menu with its own slot; never hide the surviving control's
keycap, stack caps or add corner badges. A row's ghost actions expose the
item verbs when its cursor owns the row. Rich-text formatting/insert buttons
are the explicit icon-only exception, with tooltips and command paths.
The true dropdown caret denotes an in-place dropdown, not an opener;
modal/inspector opens use the common OpensChevron.

Key availability is truthful: inactive/disabled/pending and out-of-region
scoped caps are inactive; only declared global/leader chords ignore region.
An innermost active KeyClaim wins, with top exclusive layer above depth;
covered caps (including global) dim. Leader spotlight lights only the
reachable control, not unrelated content; IME and native text/editor
ownership win over application keys. Use shared primitives, not
per-component key routers. No hidden shortcut for an unmounted action.

Source: `web/src/ui/workbench/`, `web/src/ui/primitives/KeyClaim.tsx`,
`web/src/desktop/commands/desktopKeyOwnership.ts`.

- Verified-by: `test:web/src/ui/primitives/KeyClaim.test.ts::the innermost claim wins over its enclosing modal claim`
- Verified-by: `test:web/src/ui/primitives/KeyClaim.test.ts::an active cap still dims outside its focused region (L70)`
- Verified-by: `test:web/src/ui/primitives/KeyClaim.test.ts::every cap dims, global and self-focused ones too`
- Verified-by: `test:web/src/ui/primitives/LeaderSpotlight.test.ts::every leader slot is reachable right after ␣`
- Verified-by: `test:web/src/desktop/prompt/promptToolbarPolish.test.ts::PaneControlDock wraps at narrower widths while keeping every shortcut keycap visible`
- Verified-by: `check:v4-key-audit`

### ADDED req-jhp2e8: One compact shell and no transient reflow

The Desktop cockpit has one full-width 32-design-px top bar above the
Sidebar/Work stage, not a second session-control bar. Keep command and
dialog owners mounted without duplicated chrome. Navigator, Prompt and work
tab headers share one 32px design vocabulary, dense row and title geometry.
Do not merge mobile/touch chrome into Desktop. Core transient connection,
update, recovery and attention state changes an existing fixed slot or a
bounded out-of-flow overlay; never displace editor/caret, resize a steady
strip or overlap a message. A notification's loading/error representation
is not a new source of session state.

Use shared focus paint, glyphs, surfaces and dividers. No edge-stripe
selection or status highlight; cursor and open/selected state remain
distinct without layout shift. Sidebar view switching uses the title
dropdown and the Sessions group, not a permanent competing activity/search
bar. Global modals center both axes and own internal scrolling.

Source: `web/src/desktop/tiling/DesktopCockpitShell.tsx`,
`web/src/desktop/DesktopTopBarControls.tsx`, `web/src/desktop/FOCUS.md`.

- Verified-by: `test:web/src/ui/designSystem.test.ts::Desktop sidebar and prompt chrome keep the v4 frame and directional affordances`
- Verified-by: `test:web/src/desktop/desktopTopBarSessionActions.test.ts::desktop top-bar surfaces have one mutually exclusive owner`
- Verified-by: `test:web/src/desktop/desktopFocusPrimitives.test.ts::desktopFocusPrimitives applies one paint-only perimeter frame to every Desktop region with zero exclusions`
- Verified-by: `test:web/src/desktop/commands/cockpitShortcuts.test.ts::one Sessions group and nested layout paths; no action advertises an unmounted surface`

### ADDED req-3n64vq: Tiling, target, artifact and Settings scopes stay independent

Provide five layout presets (single, left/right, top/bottom, master plus
stack, grid), with mouse and keyboard splitters, stable hidden slots, Zoom
and independent Zen restore. Reserve 360 design px for Work Stage; normal
Sidebar and Prompt minimums are 240 and 340. In narrow windows proportionally
shrink, auto-fold Sessions when needed, and allow explicit reopening while
preserving the stage minimum. Shell geometry is device-local across
workspaces; pane ratios, tabs and focus are workspace-specific.

Prompt target follows the last eligible writable region unless pinned;
pinning follows the exact session across slot moves and fails closed when
that identity disappears. Read-only focus is not a new target. File/Draft/
Doc views keep their real ownership and focus-scoped file opener.
Do not give standalone read-only artifacts a session Prompt or invent
placeholder capabilities. Settings uses the current ten-section keyboard
workbench, including distinct Agents & Skills and Upgrades surfaces; group/
section sticky headers and collapse preserve scroll context. Mobile retains
its real routes.

Source: `web/src/desktop/stage/tilingStore.ts`,
`web/src/desktop/stage/promptTargetStore.ts`,
`web/src/desktop/controlCenterTabs.ts`.

- Verified-by: `test:web/src/desktop/stage/tilingStore.test.ts::all five presets expose the expected stable slots; shrinking does not drop other surfaces`
- Verified-by: `test:web/src/desktop/stage/tilingStore.test.ts::narrow windows reserve 360 design px, auto-fold and allow explicit reopen`
- Verified-by: `test:web/src/desktop/stage/tilingStore.test.ts::pane presets, tabs, ratios, focus and zoom remain independent of shell edits and other workspaces`
- Verified-by: `test:web/src/desktop/stage/promptTargetStore.test.ts::follow last writable, lock pin, reject read-only focus and fail closed when the target disappears`
- Verified-by: `test:web/src/desktop/controlCenterTabs.test.ts::desktop settings center renders the v4 10-section workbench while keeping mobile routes`
- Verified-by: `test:web/src/desktop/controlCenterTabs.test.ts::desktop v4 settings center keeps two-level sticky section and card headers`

### ADDED req-dzh24j: Prompt, queue and reader controls have one owner and stable geometry

The Prompt footer has one paper-plane Send control with Mod+Enter and
a delivery dropdown; click and keyboard share admission. Save and the
cache glance have stable slots. Keep visible Stop (disabled and muted
when idle, error tone when running) in the visible bound reader dock,
with a Prompt fallback only when that dock is absent. Compact/Clear and
other session-lifecycle commands follow the focused reader, not whichever
Prompt is visible. One owner registers each command/confirmation; no
duplicate stop, split primary Send or independent overlapping overflow.
Use current queue delivery, not historical interrupt UI.

Read-only pending previews and truncating Text constrain their width;
long queue/draft content cannot widen the companion pane. Rich-format
and insert controls stay icon-only with real handlers. Transient IME
composition fences action dispatch but does not flash disabled opacity,
remeasure an unchanged strip or shift the status line on each keystroke.

Source: `web/src/desktop/DesktopComposerToolbar.tsx`,
`web/src/desktop/prompt/`, `web/src/MessagePreview.tsx`.

- Verified-by: `test:web/src/desktop/prompt/promptToolbarPolish.test.ts::Prompt has one Send dropdown with the paper plane and its Mod+Enter keycap`
- Verified-by: `test:web/src/desktop/prompt/promptToolbarPolish.test.ts::only the Prompt owns command registrations and confirmation requests`
- Verified-by: `test:web/src/desktop/prompt/promptToolbarPolish.test.ts::Prompt footer moves lifecycle chips to the visible bound dock and falls back when it is absent`
- Verified-by: `test:web/src/desktop/desktopTopBarSessionActions.test.ts::desktop Stop stays visible and disabled while idle`
- Verified-by: `test:web/src/desktop/prompt/promptToolbarPolish.test.ts::desktop pending cards and their read-only previews cannot widen the companion list`
- Verified-by: `test:web/src/desktop/prompt/promptToolbarPolish.test.ts::transient composition does not drive toolbar disabled paint but still gates dispatch`

### ADDED req-j1g22h: Dense status communicates identity without pill clutter

Use common status glyphs and named hints rather than repeated status words
or duplicated provider badges; data counts/versions remain data.
Keep row titles first, quiet aligned metric/meta slots, first-line
alignment for multiline leading glyphs, and stable hover/focus actions.
Rows retain distinct selected/cursor paint and the hit geometry in
req-wb8a08. Show only the applicable run configuration summary.
Read-only status must not resemble a mutation control.

Quota strips retain actual window labels, balances, reset times and full
canonical vendor/account context in the tooltip. Use distinctive compact
account labels (not repeated vendor prefixes) and the tightest meaningful
windows only when room is short; do not invent percentages or hide the
essential mode segments. The Antigravity compact quota projection follows
the current Gemini pool rule. Typing and composition do not reflow quota
and mode controls. Keep real metrics and richer detail available.

Source: `web/src/ui/workbench/QuotaStrip.tsx`,
`web/src/desktop/useDesktopShellChromeController.ts`,
`web/src/ui/primitives/StatusGlyph.tsx`.

- Verified-by: `test:web/src/ui/primitives/hoverStyles.test.ts::MicroBadge has canonical numeric geometry, optional tooltip, and inheriting LoadingMark ring`
- Verified-by: `test:web/src/desktop/shell/quotaReadings.test.ts::metered balances are not invented percentages and unknown data remains absent`
- Verified-by: `test:web/src/desktop/shell/quotaReadings.test.ts::compact quota names retain only distinctive segments`
- Verified-by: `test:web/src/desktop/shell/quotaReadings.test.ts::Antigravity quota readings show only the Gemini pool without a Gemini label`
- Verified-by: `test:web/src/ui/workbench/QuotaStrip.test.ts::compact quota renders short windows but retains the full identity and reset in its tooltip`
- Verified-by: `test:web/src/ui/workbench/QuotaStrip.test.ts::ordinary IME phases never provide a leading status badge`

### ADDED req-m2xt83: Interruption and cache-impact confirmation preserve intent

Interrupting or discarding work (Stop, cancel, clear, reload, compact,
discard, destructive delete or close that stops work) must use one explicit
confirmation of the actual target and effects, with cancel/Esc and the
registered confirmation chord; a keyboard activation is not an exemption.
Undo is supplemental, not a substitute. Never let a stale view or
superseded request inherit a confirmation. One visible CloseAction carries
Esc; do not duplicate the Cancel footer or a hint already on a button;
a field-specific Esc remains a distinct claimed hint.

Changes that break a warm Provider cache show the shared cache-impact
confirmation, exact change/reason and observed cache/warm-age facts.
Use signed option metadata and the current Service cache-impact policy;
unknown classification is conservative. Do not invent measured tokens or
prices. A confirmed New Session default is not a live session mutation;
cold-cache cases need no cache-loss confirmation. Offer fork alternative
where the runtime supports it. Outside/backdrop click follows the owned
dismissal path (preserving unsaved data); only the top modal can act.

Source: `web/src/desktop/cacheImpactPolicy.ts`,
`web/src/ui/workbench/CacheImpact.tsx`, `web/src/ui/workbench/Overlay.tsx`.

- Verified-by: `test:web/src/desktop/cacheImpactPolicy.test.ts::only explicit manifest preservation exempts an option; unknown values fail conservatively`
- Verified-by: `test:web/src/desktop/cacheImpactPolicy.test.ts::warm-cache threshold boundaries and uncertain evidence`
- Verified-by: `test:web/src/desktop/cacheImpactPolicy.test.ts::cache facts do not fabricate measured tokens or prices`
- Verified-by: `test:web/src/desktop/cacheImpactPolicy.test.ts::dynamic Service cache-impact policy supports provider, option, model glob, and breaking overrides`
- Verified-by: `test:web/src/desktop/prompt/promptKeys.test.ts::ZQ discard confirmation needs an exact new two-stroke sequence`
- Verified-by: `test:web/src/ui/workbench/Overlay.test.ts::Desktop Overlay always presents a modal status strip and deduplicates header Esc`

### ADDED req-e74smp: Work stage Agents grouping is presentation-only

Each work-pane strip reserves Main first; attached forks, background
conversation-bearing tasks, calls and delegations share the Agents roster,
not additional root tabs. Render visible agents inline if there is room;
fold excess into the Agents menu, retaining active/selected work before
old settled history and other tab identities. Individual child pins move
presentation out of the group without duplicating a second active reader
or altering provenance. Keep working/attention/done counts disjoint,
completed history reachable and failed-but-delivered history quiet.
Explicit clear suppresses only the recorded finished projection; renewed
work returns. Session/folder placement changes use the exact sidebar root
and typed commands, not provenance parent guesses.

Source: `web/src/desktop/tiling/agentsModel.ts`,
`web/src/desktop/tiling/DesktopWorkTabStrip.tsx`.

- Verified-by: `test:web/src/desktop/tiling/DesktopCockpitShell.test.ts::Main stays first and outside the fold allocator in every strip width with a child selected`
- Verified-by: `test:web/src/desktop/tiling/inlineAgentTabs.test.ts::inline agent expansion fills free strip width and yields first to other open work tabs`
- Verified-by: `test:web/src/desktop/tiling/inlineAgentTabs.test.ts::Agents badge counts are disjoint, folded-only, and keep failed history separate from human attention`
- Verified-by: `test:web/src/desktop/tiling/stageModel.test.ts::Agents pin is presentation only; the same child is not duplicated as a second active reader`
- Verified-by: `test:web/src/desktop/tiling/agentsModel.test.ts::clear markers suppress observed completed and failed results, never a resumed or revised task`

### ADDED req-n5dfb8: Design roles and contrast are semantic, not component-local

All production UI paint uses shared semantic theme tokens. Keep the full
dark/light/system theme contract, independent dark and light selections,
contrast against actual painted surfaces (including tinted accent fill),
and brand assets with their own intended colors. Theme previews are
reversible until selected; switching appearance must not introduce
layout reflow or change semantic state. Text links/accent/keycap
foreground retain the accessible contrast contract (at least 4.5:1
against their intended text surfaces). Use paint-only focus/status
effects and canonical type/spacing/motion rather than a new styling
system; Storybook uses the real providers.

Source: `web/src/ui/themes/`, `web/src/ui/tokens/designTokens.ts`.

- Verified-by: `test:web/src/ui/themes/colorGuard.test.ts::all production UI paint comes from the semantic theme`
- Verified-by: `test:web/src/ui/themes/resolve.test.ts::every registered theme has every token, deterministically, and passes the contrast matrix`
- Verified-by: `test:web/src/ui/themes/resolve.test.ts::accent text is measured on its own composited tint (D-03)`
- Verified-by: `test:web/src/ui/primitives/focusStyles.test.ts::all resting and focused paints keep their geometry and animate only paint`

### ADDED req-qgg26n: Reader follow and request attention never become duplicate actions

Reader Follow/Held mode is view state, not agent Pause/Stop. One bounded
floating reader dock holds Follow and message actions in the corresponding
mode; it reserves space without in-flow banner shifts or covering a bubble.
A request draws once by exact origin: in the visible owning dock, elsewhere
through the attention banner/Peek; no foreign request in another
session's dock. Answer paths use actual Provider option kinds (AY/AA/
AN/AC/AX, bounded mnemonic fallback excluding reserved letters and
tab digits); changing the request disables stale armed keys. A question
does not inherit a write-risk tier; conservative classification for
unknown permission effect. Form submission is a distinct action.

Go to request and return only after its matching answer receipt; manual
navigation, changed request or disappearance without confirmation cannot
auto-return. A Change course answer declines first, then stages guidance
for that target. One authoritative request/receipt remains independent of
which surface is visible.

Source: `web/src/desktop/attention/`,
`web/src/ui/workbench/PaneControlDock.tsx`.

- Verified-by: `test:web/src/desktop/prompt/promptToolbarPolish.test.ts::PaneControlDock is a single out-of-flow row with a bounded overlay anchor`
- Verified-by: `test:web/src/desktop/attention/attentionQueue.test.ts::one draw per origin across tiled panes, child vs parent and identical wire ids`
- Verified-by: `test:web/src/desktop/DesktopApprovalCommands.test.ts::actual ACP kinds, not wording or order, choose semantic Answer letters`
- Verified-by: `test:web/src/desktop/DesktopApprovalCommands.test.ts::a request replacement cannot inherit a leader already aimed elsewhere`
- Verified-by: `test:web/src/desktop/attention/attentionJump.test.ts::Go pushes the exact origin, focuses the request and returns only on its confirmed answer`
- Verified-by: `test:web/src/desktop/attention/attentionJump.test.ts::a disappearance without an answer receipt cannot auto-return`

### MODIFIED req-wb8a06 @ sha256:6e65df4a8783: Logical navigation avoids hot-path layout scans

PERF-CI-07/08: ordinary vertical sidebar navigation uses DOM order;
require 0 rect reads, for visual sort <= N total (one per item). Paging
samples <=3 nearby rows, never scans the entire sidebar.

Source: `web/src/desktop/commands/desktopCommandHelpers.ts`, `web/src/desktop/commands/desktopSurfaceKeydown.ts`.

- Verified-by: `test:web/src/desktop/commands/desktopCommandHelpers.test.ts::[PERF-CI-07] sidebar navigation keeps DOM order without forcing row layout; other regions measure once`
- Verified-by: `test:web/src/desktop/commands/desktopSurfaceKeydown.test.ts::[PERF-CI-08] paging samples nearby rows rather than measuring the entire sidebar`

### MODIFIED req-wb8a07 @ sha256:4d3e72bf370f: Layer observation does not react to its own paint

PERF-CI-09: exclusive-layer and layer focus observers consume their own paint records without rescanning unrelated root style or class mutations. Disconnected or explicitly hidden layers must not reach layout reads.

Source: `web/src/desktop/desktopLayerFocusStore.ts`,
`web/src/desktop/commands/desktopKeyOwnership.ts`.

- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::[PERF-CI-09] paint projection consumes only its own style records, not queued layer changes`
- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::[PERF-CI-09] root scroll-lock and theme mutations do not invalidate an open layer`
- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::disconnected and explicitly hidden layers never reach browser layout reads`
- Verified-by: `test:web/src/desktop/commands/desktopKeyOwnership.test.ts::[PERF-CI-09] layer observer ignores ordinary content mutations but tracks candidate ancestors and marker removal`

### MODIFIED req-wb8a11 @ sha256:638d23602d17: Sidebar selection and row memoization isolate updates

PERF-CI-01/02/03: ordinary session switching preserves the tree memo key;
folded child selection can change it. In the 524-row test only the previous
and next active row dependencies change (0 ordinary tree rebuilds, <=2
changed rows of 524). Order mode, Move pick, drag, unrelated session
updates and callback identity produce 0 unrelated row changes; isolate
folder chrome and unchanged session rows.

Source: `web/src/sessionTree.ts`, `web/src/sessions/sessionListRowFacts.ts`,
`web/src/sessions/sessionListRowStyles.ts`.

- Verified-by: `test:web/src/sessionTree.test.ts::[PERF-CI-01] ordinary session switches have the same tree memo key, folded children do not`
- Verified-by: `test:web/src/sessions/SessionListRows.test.ts::[PERF-CI-01] [PERF-CI-02] ordinary switches and Order mode only invalidate the two selected rows in a 524-row list`
- Verified-by: `test:web/src/sessions/SessionListRows.test.ts::[PERF-CI-02] [PERF-CI-03] unrelated sessions, callbacks and Order mode do not invalidate folder chrome`

### MODIFIED req-wb8a12 @ sha256:d1ba5a0fc52d: Large destination pickers bound mounted rows

PERF-CI-06: Desktop SessionDestinationTree and MobileSessionChoices
bound mounted rows to ceil(viewportHeight/minRowHeight) + overscan;
at 350 or more choices mount fewer than 60 rows in the default viewport
fallback, while preserving one tab stop.
Logical navigation traverses unmounted rows and skips disabled targets;
a focused row can remain mounted outside the visible window.

Source: `web/src/SessionDestinationTree.tsx`.

- Verified-by: `test:web/src/SessionDestinationTree.test.ts::[PERF-CI-06] 350 session rows mount a bounded initial window and preserve a distant tab stop`
- Verified-by: `test:web/src/SessionDestinationTree.test.ts::[PERF-CI-06] logical cursor traverses unmounted rows and skips disabled targets`
- Verified-by: `test:web/src/SessionDestinationTree.test.ts::scrolling a long list changes the window, retaining a focused row as a disjoint range`
- Verified-by: `test:web/src/SessionContextPicker.test.ts::[PERF-CI-06] mobile shows total selection count and pins an offscreen selected option without mounting all choices`

### MODIFIED req-wb8c06 @ sha256:8646c7f83eff: Restore has bounded seeking and a separate watchdog

PERF-CI-10/12: live desktop append defers geometry, while detached history
prepend recovers synchronously. Live-follow append performs zero synchronous
scrollHeight/clientHeight reads in the layout effect. Seek at most two
older pages, once per cursor; at <=800ms soft budget reveal non-destructive
settled/clamped offset. A separate <=1500ms watchdog works even with
stalled animation frames and no user scroll.

Source: `web/src/transcript/useTranscriptAnchorEffects.ts`.

- Verified-by: `test:web/src/transcript/useTranscriptAnchorEffects.test.ts::[PERF-CI-10] desktop live append defers geometry, but detached history prepend recovers synchronously once`
- Verified-by: `test:web/src/transcript/useTranscriptAnchorEffects.test.ts::[PERF-CI-12] older anchor seeks at most one page per cursor and two pages total`
- Verified-by: `test:web/src/transcript/useTranscriptAnchorEffects.test.ts::[PERF-CI-12] watchdog reveals transcript with no animation frames and reports once`

### MODIFIED req-wb8a13 @ sha256:52aac6030bba: Static performance findings require exact expiring waivers

PERF-ST-01 forbids layout reads in sort comparators (including named
helpers and toSorted) across all web/src; no waivers. PERF-ST-02 flags
height/max-height transitions and MUI Collapse with the same full-tree
AST ratchet; findings require one-for-one
waivers with rule, scope, owner, reason and future expiry. Invalid, expired
or unused waivers fail the gate; remove unused entries rather than retaining
a historical budget.

Source: `tools/check-perf-antipatterns.ts`, `web/perf-waivers.json`.

- Verified-by: `test:tools/check-perf-antipatterns_test.ts::height transitions and aliased Collapse; not comments or unrelated properties`
- Verified-by: `test:tools/check-perf-antipatterns_test.ts::waivers are consumed one-for-one, expire, and cannot waive layout reads`
- Verified-by: `test:tools/check-perf-antipatterns_test.ts::named arrow comparator and global layout call`

### ADDED req-tdvf1a: Idle row and context work is lazy and referentially stable

PERF-CI-04: resting sidebar/card/dock tooltip factories perform zero work
until hovered/focused. PERF-CI-05: DesktopStage, DesktopAttention,
ShellAction and Agents group context values preserve reference identity
when their effective inputs are unchanged. Unrelated fleet/session updates
may not trigger context-wide changed-reference churn; real changed
capabilities/status propagate.

- Verified-by: `test:web/src/ui/primitives/ContextDock.test.ts::[PERF-CI-04] resting dock never calls lazy tooltip content`
- Verified-by: `test:web/src/ui/tooltip/LayerTTooltip.test.ts::[PERF-CI-04] resting lazy hint does not allocate the tooltip widget or alter anchor name`
- Verified-by: `test:web/src/desktop/tiling/DesktopCockpitShell.test.ts::[PERF-CI-05] cockpit controllers retain their context values across unrelated renders`
- Verified-by: `test:web/src/desktop/attention/useDesktopAttentionController.test.ts::[PERF-CI-05] attention context is stable on unrelated renders but changes with navigation capability`

### ADDED req-fmj463: Scroll and streaming avoid speculative work

PERF-CI-11: detached onScroll performs zero per-frame storage writes or
anchor DOM probes; persist the exact settled anchor. PERF-CI-13:
incomplete Mermaid fences do not repeatedly mount loading/rendering
surfaces; keep stable identity and cooperative/cancellable bootSnapshot
work. Quiet-minute ticks stay outside row trees; single-session mutations
do not trigger speculative bootstraps, full table IndexedDB writes or
fleet-wide delivery-options refresh. No speculative cold prefetch evicts
the opened transcript; coalesce delivery reads and replica writes.

- Verified-by: `test:web/src/transcriptScrollPerf.test.ts::[PERF-CI-11] detached viewport does not observe backfill rows`
- Verified-by: `test:web/src/MermaidDiagram.test.ts::[PERF-CI-13] a streaming Mermaid fence is not laid out until it closes`
- Verified-by: `test:web/src/transcriptSessionCache.test.ts::[PERF-CI-13] prefetch rounds never evict the opened transcript`
- Verified-by: `test:web/src/replica.test.ts::[PERF-CI-13] replica coalesces bursts into one write and lands immediate checkpoints`
- Verified-by: `test:web/src/deliveryPolicy.test.ts::[PERF-CI-13] concurrent unsignaled delivery reads share one request, then refresh`

### ADDED req-30a54c: Telemetry callbacks are explicitly bounded

PERF-CI-14: WebKit stall capture has one 100 ms visible heartbeat, no idle
or hidden frame loop, deduplicates overlapping signals and holds at most
32 buffered samples within transport cap. PERF-CI-15: unclaimed input
schedules zero response work; a claimed response uses at most two frame
callbacks and one timeout, without DOM reads. Supersession, hidden state
and cancellation release the outstanding observation; synthetic input
cannot establish trusted response latency.

- Verified-by: `test:web/src/webkitStallProbe.test.ts::PERF-CI-14: one heartbeat per 100ms, no idle frames, no hidden work`
- Verified-by: `test:web/src/webkitStallProbe.test.ts::PERF-CI-14: overlapping frame and heartbeat count once with bounded context`
- Verified-by: `test:web/src/webkitStallProbe.test.ts::PERF-CI-14: stall buffer and worst-case attributed batch fit transport cap`
- Verified-by: `test:web/src/uiResponseCapture.test.ts::PERF-CI-15: unclaimed input uses no timer/frame; one response uses two frames and one timeout`
- Verified-by: `test:web/src/uiResponseCapture.test.ts::PERF-CI-15: superseded, synthetic and hidden/cancelled response lifecycle stays bounded`

### ADDED req-0nj8ry: Reference workload and five independent acceptance tracks

Lab defaults to 500 retained active non-trashed sessions, a multi-folder
120/80/80/220-unfoldered tree and tool-heavy transcripts. Preserve the
separate 250-session A/B overhead fixture via explicit session-count
parameter, not a changed baseline. Sidebar ordinary navigation uses DOM
order with paint isolation/content visibility; do not JS-virtualize the
SessionList in a way that loses keyboard/drag ownership.

Every budget has one track: ci-count (deterministic Bun), ci-static (AST),
lab (quiet, unprofiled real browser receipt), device (physical WebKit
experience) or prod (approved aggregate). Use
`contracts/frontend-performance-budgets.json` for machine-readable
numeric thresholds; the normative interpretation here must agree with
those values. Do not turn noisy lab results or physical-device timings
into host-CPU-flaky CI assertions.

Source: `web/src/desktopPerfBrowserFixture.tsx`,
`tools/desktop-performance-ab.ts`, `tools/desktop-perf-profile.ts`.

- Verified-by: `test:tools/frontend-performance-contract_test.ts::shared production threshold edges are admitted histogram bounds and Lab IDs are complete`
- Verified-by: `test:web/src/desktop/sidebar/DesktopNavigator.test.ts::desktop sidebar skips offscreen row work except during drag and preserves clickability`

### ADDED req-msws1v: Quiet unprofiled Lab verdicts measure the required scenarios

Use a profiler-off verdict pass, separate 250us CPU profile attribution
pass. Record at least five repeated trials per scenario on the 500-session
fixture. Sample loadavg1m and CPU PSI some avg10 before and after every
scenario; >=4 load or pressure beyond the configured 5 threshold invalidates
the verdict. Single-trial smoke and profiled runs are not acceptance.
Directly measure PerformanceMonitor shell/first_screen; separate prewarmed
memory/replica from network-delayed switches net of the artificial delay.
Prefer p95 frame gaps/missed vsync counts to single max-frame outliers.
Calibrate hard fails from a clean baseline median plus max(off/off 95th
paired noise bound, one frame); retain the explicit initial bounds until
accepted calibration. Measurements live in revisioned receipts.

| ID / scenario | Target | Initial hard-fail boundary |
| --- | --- | --- |
| PERF-LAB-01 idle/churn/stream/type | median 0 long tasks (>50ms), p95 gap <=16.8ms | >1 median long task or p95 >33.4ms |
| PERF-LAB-02 switch, warm | shell <=33ms, first_screen <=75ms | warm first_screen >150ms |
| PERF-LAB-03 new-from, net of synthetic delay | open <=200ms, menu <=33ms | open >400ms |
| PERF-LAB-04 type, trusted keydown | 0% >=50ms; dispatch delay <=16ms | >=1% slow keys (>=50ms) |
| PERF-LAB-05 sidebar-nav, 30 consecutive motions | p50 gap <=16ms, p95 <=25ms, 0 long tasks | p95 >33ms or >0 long tasks |
| PERF-LAB-06 sidebar-menu, five open/closes | median open <=33ms, 0 long tasks | >80ms |
| PERF-LAB-07 sidebar-drag across 15 rows | p95 gap <=16.8ms | >33.4ms |
| PERF-LAB-08 restore-deadlock with no scroll | mask <=800ms | mask visible at 1,500ms |
| PERF-LAB-09 transcript geometry | abs drift <=2px; blank gap <=16px; 0 streaming collapses | any violation on fixed viewport/DPR/font matrix |
| PERF-LAB-10 boot/reconnect/growth | boot-ready, non-increasing entry gzip ceiling, DOM growth <=5% after GC across 20 switches; report heap/catch-up | tracked gap; calibrate with workload |

A receipt uses `cowboy.desktop-perf-budget/v1`, revision, host noise
pre/post, workload, trials and per-ID pass/warn/fail/invalid. Current
interactive runner covers 01–08; 09/10 are explicitly unmeasured there,
not passes. An invalid measured scenario needs a rerun on a quiet host.

- Verified-by: `manual:Run just desktop-perf-profile on a quiet isolated browser (parameterized recipe); require a valid receipt for its measured scenarios.`
- Verified-by: `test:tools/frontend-performance-contract_test.ts::shared production threshold edges are admitted histogram bounds and Lab IDs are complete`

### ADDED req-3hc0rg: Physical-device track has its own criteria

Device budgets (not claims of completed acceptance):

| ID / flow | Target / hard fail |
| --- | --- |
| PERF-DEV-01 mobile drawer/pager on iPhone/iPad | zero missed vsyncs at actual refresh (16.67ms at 60Hz, 8.33ms at 120Hz); state write or style invalidation before first tracking frame fails (read-only clean-layout guard allowed) |
| PERF-DEV-02 mobile long-session scroll, restore and OS IME | no stuck mask or WKWebView reload under 500-session pressure; blank deadlock/content crash fails |
| PERF-DEV-03 Desktop WebKit scrollback and switch | separate engine cohort; no uncompensated prepend jump >2px or stuck restore mask |

Use actual supported device flow evidence (XCUITest/Instruments for physical
iOS/iPadOS, Safari/WebKit Desktop). Shared logic and isolated Chromium
CDP, WebKitGTK or Simulator cannot certify physical compositing/IME.
The owner still requires smooth swipe/scroll without interrupted input.

- Verified-by: `test:web/src/mobileSpatialDrawer.test.ts::mobile drawer keeps clipping and shadows off the heavy surface`
- Verified-by: `manual:Physical iOS/iPadOS and Desktop WebKit flow/geometry acceptance for PERF-DEV-01 through 03; isolated browser tests cover logic only.`

### ADDED req-9f6aka: Only eligible aggregate cohorts produce field verdicts

Closed cohorts are desktop-blink, desktop-webkit, mobile-webkit (tablet
included) and all as their union, with live principal-bound admission.
WebKit expansion requires same-build overhead acceptance first. Legacy
01–05 are Blink-calibrated; do not apply Blink criteria to WebKit by
pooling. The shared UI-response 06 applies separately by engine/surface/
kind/trigger, not as a physical-device smoothness assertion.

Percentiles are fixed histogram bucket upper bounds (5,10,16,33,50,75,
100,150,200,250,300,400,500,750,1000 ms), only if samples >=20, observed
delivery coverage >=80% and complete/non-conflicting evidence supports the
estimate. Missing/invalid/overflow-only populations are not pass.

| ID | Target / escalation |
| --- | --- |
| PERF-PROD-01 warm memory/replica switch | shell p95 <=33ms, first_screen <=100ms (75ms target after optimization); >150ms escalates |
| PERF-PROD-02 scrollback | end p95 <=400ms, mount_wait <=100ms; >750ms or >300ms escalates; source split only when admitted |
| PERF-PROD-03 long input >=50ms | compare count per active typing hour; baseline advisory until denominator available |
| PERF-PROD-04 cached viewport restore | p95 <=150ms, timeout rate <0.5%; timeout spike or >1,500ms escalates |
| PERF-PROD-05 active main-thread stall (Blink) | recurring >500ms outside cold boot = P0 triage; legacy long-task export stays advisory without correct population/denominator |
| PERF-PROD-06 shared ui.response paint | overlay/view p95 <=100ms; >250ms escalates, action observed only |

Keep production receipts and changing measurements outside specs.

- Verified-by: `test:tools/frontend-performance-report_test.ts::suppresses percentiles for losses, conflicts, incomplete, tiny or overflow-only data`
- Verified-by: `test:tools/frontend-performance-contract_test.ts::shared production threshold edges are admitted histogram bounds and Lab IDs are complete`
- Verified-by: `test:web/src/frontendPerformancePolicy.test.ts::the performance pilot requires a matching live authenticated status`
- Verified-by: `test:web/src/frontendPerformancePolicy.test.ts::closed WebKit cohorts recognize native-shell UA without a version token`

### ADDED req-qqtn73: Zero hot-path cost and bounded local aggregate evidence

Capture uses in-memory bounds (MAX_ACTIVE=32, MAX_PENDING_PER_OPERATION=32),
no DOM/storage reads in the interaction path. Drain at five-minute cadence
in idle slices <=16 samples and <=4 callbacks, or one sample per quiet
on-time timer turn on WebKit without native idle scheduling. Yield to
scroll, composition, hidden/offline state. Same-build paired A/B before
enabling or widening `telemetry.frontend_performance_pilot/scope`: zero
added long tasks and latency within the agreed paired-median bounds,
live toggle for rollback. Do not infer field admission from the isolated
WebKit microbenchmark alone.

Use only Hawk-local PerformanceMonitor histograms and closed Clio aggregate
reports or bounded UI anomaly queries; no raw per-page OTLP/principal hashes
for agent triage and no histogram export to VictoriaMetrics. Owner-ratified
dual-cap rotation (host-owned archive/timer policy distinct from code):

| Store | Retention and bounds |
| --- | --- |
| Local frontend histograms | 30 days, one-day rotation, 1MiB segment, 16MiB total (128MiB host ceiling), no runtime forwarding |
| Daily Clio aggregates | 90 days, 32MiB total, 2MiB max/report |
| UI diagnostic logs | 14 days, one-day rotation, 8MiB segment, 64MiB total, zstd level 3 |

Do not widen capture or retain raw/private content to improve measurements.

Source: `web/src/services/performanceMonitor.ts`,
`web/src/performanceCapture.ts`, `web/src/performanceIdle.ts`,
`docs/client-opentelemetry.md`.

- Verified-by: `check:desktop-performance-ab`
- Verified-by: `test:tools/frontend-performance-contract_test.ts::each frontend operation is documented, admitted, reported and exercised by a browser fixture`
- Verified-by: `test:tools/frontend-performance-contract_test.ts::the optional stall capability is live and principal-bound, and observed durations keep their phase`
- Verified-by: `manual:Inspect aggregate retention and A/B receipts for the exact admitted host/build before expanding field scope.`

### ADDED req-cwqqab: Performance policy separates deterministic gates, release evidence and triage

CI count/static contracts block the complete gate. PERF-ST-01/02
apply the AST policy over all web/src with one-for-one expiring waivers
only for the allowed static rule (never waive sort layout reads, never
carry expired or unused waivers). PERF-ST-03 keeps every PERF-CI-* ID
mapped to active not skipped/todo test title(s), with no orphan tests;
PERF-ST-04 matches each operation to docs, Controller admission,
report support and exercising fixture. New emission requires Controller
admission first or gated capability, no silent drops at old Controllers.

For hot-path changes (SessionList, Transcript, DesktopCockpitShell,
desktop/commands, SessionDestinationTree or store fan-out) require the
appropriate unprofiled lab receipt before release; invalid measured
receipts must be rerun, not marked passing. Physical device flows retain
their separate track. Production anomalies trigger aggregate triage;
when root-caused add a deterministic count or lab regression guard.

- Verified-by: `test:tools/frontend-performance-contracts.test.ts::PERF-ST-03: every documented count contract has active tests and no orphan IDs`
- Verified-by: `test:tools/frontend-performance-contract_test.ts::each frontend operation is documented, admitted, reported and exercised by a browser fixture`
- Verified-by: `test:tools/check-perf-antipatterns_test.ts::waivers are consumed one-for-one, expire, and cannot waive layout reads`

### ADDED req-etq43n: Durable Detach and device-local folding preserve surviving roots

Eligible same-owner ordinary descendants (spawned/delegated or forked)
fold under the surviving sidebar root (including the Server-resolved
Replace continuation), not merely immediate creation provenance. Use
bounded cycle protection, exclude managed/orchestrated/Trigger, closing
and trashed rows. Persist Detach through the scoped Controller writer and
broadcast it; cutting a root's own parent link preserves its subtree.
Hoist orphaned/cyclic or separately explicitly filed children to their
own row; an unplaced descendant follows its root's folder.

One visual depth; collapsed by default, expanded parent IDs device-local
(`cowboy:session-children:expanded`), auto-expand when a selected child
opens and always include it past the cap. Order by live work/actionable
inputs, then interrupted/crashed or other attention, then idle/completed,
then failed first launches; stable creation order within a bucket.
Passive-only tasks are idle. Show at least five or all live/attention
children (whichever exceeds it), with Show more/fewer; no hidden active
counts. Expansion and presentation never change lineage, delete or stop.
Top-level drag/reorder must not mistake a child/overflow row for a root.

Source: `src/core/session_parent.rs`,
`web/src/sessions/sessionChildGroups.ts`,
`web/src/sessions/useSessionChildFold.ts`.

- Verified-by: `test:src/core/session_parent.rs::session_parent_settings_priority_and_live_projection`
- Verified-by: `test:src/core/session_parent.rs::replace_chain_rehomes_children_across_trash_and_purge_and_back_on_restore`
- Verified-by: `test:web/src/sessions/sessionChildGroups.test.ts::surviving roots flatten descendants, hoist orphans and cycles, and respect detach and folders`
- Verified-by: `test:web/src/sessions/sessionChildGroups.test.ts::stable buckets retain urgent and active children and reveal the selected idle child`
- Verified-by: `test:web/src/sessions/sessionChildGroups.test.ts::working children outrank newer errors, with stable recency ordering and distinct summary counts`
- Verified-by: `test:web/src/sessions/sessionChildGroups.test.ts::detaching a group preserves its own nested sub-sessions on both surfaces`

### ADDED req-qc4hfz: Folded-child attention stays actionable without waking parent

The watches read adds `child_inputs` for accessible eligible folded
descendants, even without an explicit watch. Same-owner/visibility/root
and explicit folder placement rules match sidebar grouping. Invalidate the
surviving root on input/request/revision changes without polling.
Merge watch inputs and child projections by exact child/kind/request
identity; use newest call approval revision, no double-counting attention.
Answer the actual child's permission/question/call, not the main agent.

A parent's input strip remembers dismissed keys by session; any new pending
key reopens it, while same keys stay collapsed after manual dismissal.
Attention navigation to a folded child can reveal/answer at the owning root
in place. Keep paint-only density and bounded height, preserving mobile
swipe continuity. No parent agent wake or write authority from grouping.

Source: `components/server-runtime/src/server/peer_notices/registry.rs`,
`web/src/delegation/DelegatedInputsStrip.tsx`, `web/src/sessionAttentionModel.ts`.

- Verified-by: `test:src/core/session_parent.rs::session_parent_pending_requests_and_call_approvals_wake_the_root_without_watches`
- Verified-by: `test:components/server-runtime/src/server/peer_notices/registry.rs::folded_child_inputs_include_all_relations_without_open_watches`
- Verified-by: `test:components/server-runtime/src/server/peer_notices/registry.rs::delegated_watch_inputs_update_and_invalidate_the_parent_live`
- Verified-by: `test:web/src/delegation/delegatedInputs.test.ts::folded inputs merge with watches and retain the projected relation`
- Verified-by: `test:web/src/delegation/delegatedInputs.test.ts::the parent's action badge counts its executors' inputs`

### MODIFIED req-cw7b01 @ sha256:f71d4b227f30: Project choices retain Machine identity

Picker values encode the Machine ID and project ID, not labels or filesystem paths. Non-hosting Machines are excluded; offline locations remain labelled offline. Default workspace resolution preserves explicit device/folder choice and
current automatic eligible inventory ordering. Hidden projects remain in
the full data set; default visibility and live picker rows follow the
project hiding contract.

Source: `web/src/projectPlacement.ts`, `web/src/newSessionWorkspace.ts`.

- Verified-by: `test:web/src/projectPlacement.test.ts::projects use Machine and stable project IDs, independent of slash labels and paths`
- Verified-by: `test:web/src/newSessionWorkspace.test.ts::new sessions respect Machine workspace ordering`
- Verified-by: `test:web/src/newSessionWorkspace.test.ts::new session workspace falls back to the first available choice`

### ADDED req-6dgp04: Project hiding is only a presentation filter

Service-owned live `projects.picker_hidden` (default empty) accepts at
most 64 exact project IDs or ID prefixes with one trailing '*'; case
sensitive, never label/path, lone or embedded star/blank invalid.
MachineSummary optionally projects matching workspace IDs; missing field
means visible for older clients. On change republish inventory, retry on
failure. Never remove projects from authority or admission/Code/MCP/
preparation, session list, folder defaults or management; management labels
hidden entries.

Desktop/mobile pickers omit hidden rows by default, show current hidden
selection, include in search with Hidden label and offer local-only
Show N hidden projects toggle. Visible descendants of a hidden parent
remain reachable; Review worktrees stay accessible. Automatic new-session
fallback skips hidden projects and leaves none selected if no visible
choice; explicit device/folder/hint may select hidden. An open form
freezes first-seen visibility per id for default resolution, while
picker rows follow live visibility. Reopening uses new defaults.
Mobile Code contexts keep hidden projects with sessions (even preparing)
or explicit current selection.

Source: `src/config/schema.rs`,
`components/server-runtime/src/server/machine_connection/picker_hidden.rs`,
`web/src/useProjectPlacement.ts`, `web/src/newSessionProject.ts`.

- Verified-by: `test:src/config/tests.rs::picker_hidden_project_patterns_accept_only_exact_ids_or_trailing_star_prefixes`
- Verified-by: `test:components/server-runtime/src/server/machine_connection/picker_hidden/tests.rs::picker_hidden_summary_is_republished_after_service_reload`
- Verified-by: `test:components/server-runtime/src/server/machine_connection/picker_hidden/tests.rs::picker_hidden_summary_retries_after_a_failed_inventory_read`
- Verified-by: `test:web/src/newSessionProject.test.ts::automatic defaults skip hidden projects while explicit defaults retain them`
- Verified-by: `test:web/src/directoryUx.test.ts::hidden rows remain searchable and selected, and visible descendants stay reachable`
- Verified-by: `test:web/src/review/reviewContextModel.test.ts::a preparing session keeps its hidden project on the files Machine without opening a worktree`

### ADDED req-kftch1: Fresh project preparation retries only transient Git transport

Remote branch discovery/fetch uses the original configured identity and a
bounded retry window (2, 5, 10, 20 second backoff within the 60-second
budget). Retry transient connection/TLS/DNS/HTTP transport failure;
missing ref/repository, authentication or permission refusal are
definitive, never retried as transport noise. Failure still cannot use
local HEAD when a remote was configured (req-cw7b03). No stable checkout
mutation or re-targeting to recover.

Source: `components/store/src/session_workspace/git_transport.rs`.

- Verified-by: `test:components/store/src/session_workspace/git_transport.rs::only_transport_failures_are_retried`
- Verified-by: `test:components/store/src/session_workspace/git_transport.rs::remote_retries_fit_the_preparation_deadline`

### MODIFIED req-6d3c5f @ sha256:c5ea0b62259f: The outbox merges deltas, never blind saves

Writers sharing one outbox record (tabs, reloads) merge inside one IndexedDB
read-write transaction.

- A peer's unseen additions are kept. Only IDs this client observed are
  removed. A peer confirmation cannot be resurrected.
- The same ID with a different client, name or arguments is
  `outbox_conflict`. That record is then fenced and nothing is sent.
- A newer cached base version is kept unless this client observed an
  explicit version reset.
- The decoder rejects the record (`snapshot_invalid`) if it has more than
  4096 pending entries, duplicate IDs, or non-JSON or oversized arguments.
- A save during unresolved load handoff, exhausted failed-read recovery
  or invalid merge fences the affected record; other records keep working.
  Baseline advances only after incorporated exact load or terminal commit.
  Peer order and canonical JSON identity are retained.

- Verified-by: `test:web/src/idbOutbox.test.ts::outbox delta retains unseen peer additions and removes only observed ids`
- Verified-by: `test:web/src/idbOutbox.test.ts::outbox peer confirmations cannot be resurrected by stale saves or disposal`
- Verified-by: `test:web/src/idbOutbox.test.ts::outbox identity rejects same-id changed client, name or arguments`
- Verified-by: `test:web/src/idbOutbox.test.ts::outbox decoder rejects corrupt envelopes, duplicate ids and non-JSON identities`
- Verified-by: `test:web/src/idbOutbox.test.ts::outbox base preserves newer cache and an observed forced version reset`
- Verified-by: `test:web/src/idbOutbox.test.ts::outbox loading rejects blind save; corrupt or unavailable reads fence future writes`
- Verified-by: `test:web/src/idbOutbox.test.ts::product uses mutation-delta persistence for all replicated state, with no blind saves`

### MODIFIED req-6d3c5g @ sha256:6513c2607def: IndexedDB failures degrade, never destroy

The product opens dataset schema version 2, with one connection per
transaction. The generic owner has its own captured schema/lifetime;
borrowed persistence cannot close the dataset.

- An upgrade only creates the missing store. A schema mismatch closes
  without deleting a database or store.
- `unavailable`, `open_blocked` and `open_timeout` never start a second
  native open.
- Value reads fall back to `null` and value writes are best-effort unless
  strict. Outbox writes are always strict and never replayed.
- Only the outbox's initial failed read retries, once after the native
  request/transaction has settled. A pre-transaction InvalidStateError
  permits one fresh-open retry; never replay a submitted transaction.
- Strict key listing fails closed rather than reporting a partial or empty
  list.
- Error diagnostics carry only an allow-listed native error name, never
  data.

- Verified-by: `test:web/src/idbPersistence.test.ts::IDB schema mismatch closes without a destructive database/version migration`
- Verified-by: `test:web/src/idbPersistence.test.ts::IDB fresh upgrade creates only the configured store`
- Verified-by: `test:web/src/idbPersistence.test.ts::IDB unavailable storage preserves best-effort reads and strict writes`
- Verified-by: `test:web/src/idbPersistence.test.ts::IDB strict key inspection is bounded and never reports failure as empty`
- Verified-by: `test:web/src/idbPersistence.test.ts::IDB request error retains lease until abort and never replays a submitted transaction`
- Verified-by: `test:web/src/idbPersistence.test.ts::outbox bounds failed-read recovery and keeps writes fenced with private diagnostics`

### MODIFIED req-6d3c5h @ sha256:983f042d85cc: Local stores and owned scopes

`@cowboy/state-store` persists only through an explicit typed codec. A quota
or serializer failure still commits coherent in-memory state. A read or
decode failure falls back to the initial value without rewriting storage.

An owned scope moves from `active` to `draining` to `disposed` or
`needs_reconcile`.

- Construction is resource-free. The owner registers cleanup before
  acquisition, providers before consumers; guard fences callbacks, run
  admits tasks. Instances have separate authority and resource counts.
- Dispose seals synchronously, requests cooperative abort, returns one
  stable promise, drains admitted tasks, then releases resources in
  reverse registration order. Early release is idempotent.
- A failed finalizer stays visible as needs_reconcile without blocking
  other finalizers; pending work stays draining, not success. This is
  process-local lifetime ordering, never a distributed undo or proof of
  arbitrary external effect completion.

- Verified-by: `test:components/state-store/store.test.ts::quota and serializer failures still commit and notify coherent in-memory state`
- Verified-by: `test:components/state-store/store.test.ts::getItem/decode failures fall back without throwing or rewriting stored data`
- Verified-by: `test:components/state-store/store.test.ts::persistence requires an explicit typed codec`
- Verified-by: `test:components/state-store/owned-scope.test.ts::owned scope seals synchronously and releases consumer before provider`
- Verified-by: `test:components/state-store/owned-scope.test.ts::owned scope drains admitted tasks before releasing their dependencies`
- Verified-by: `test:components/state-store/owned-scope.test.ts::early release is idempotent and failures stay visible without preventing other cleanup`
- Verified-by: `test:components/state-store/owned-scope.test.ts::two instances have separate resources, task counts and callback generations`

### ADDED req-2gefm1: Outbox observation and commit are one owner-specific delta boundary

The owner lends one outbox handle per record; duplicate borrowing or
mixing a value-cache facade with outbox mode fails. Concurrent independent
owners may merge the same stored record through the atomic delta contract.
A private baseline advances only after the exact issued load result is
incorporated via synchronous `acceptLoadedSnapshot`, before observer
notification/corrective save, or after a successful transaction complete.
Copied/fabricated/repeated handoff (even empty load) is refused; unresolved
handoff cannot make a new durable mutation send.

Clone admitted bytes, serialize each handle's saves, enqueue get and put
in the same readwrite transaction without an intervening await. Abort
does not advance baseline; failed read/conflict fences only that record.
Preserve peers' unseen additions and order; same ID must compare exact
client/name/canonical JSON (key order irrelevant), not a lossy hash.
This is not a permanent dedup/tombstone ledger: do not recycle old IDs
as new obligations or promise protection against older blind writers.

Source: `components/state-sync-idb/`, `components/state-sync/`.

- Verified-by: `test:web/src/idbOutbox.test.ts::outbox load is one-shot with a private baseline; duplicate/mixed borrowing fails`
- Verified-by: `test:web/src/idbOutbox.test.ts::replicated hydration hands off observed data before reentrant persistence`
- Verified-by: `test:web/src/idbOutbox.test.ts::outbox get/put share a terminal lease; abort does not advance the delta baseline`
- Verified-by: `test:web/src/idbOutbox.test.ts::outbox serializes same-handle saves, clones admitted bytes and preserves v1 shape`

### ADDED req-rp93va: IndexedDB connection lease is held through native terminal evidence

Explicit `createIdbPersistenceOwner` owns captured store/schema, connection
generations and their leases; construction is resource-free, borrowed
persistence cannot dispose. Distinct owners do not share ambient mutable
registry (generic owner lifetime or configured transaction lifetime; the
product chooses transaction lifetime). Reads/writes await terminal complete
or abort, not request success. Request/clone error retains lease while
aborting. Versionchange retires synchronously; late old events cannot evict
replacement. One pre-transaction InvalidStateError can retry via fresh open;
never replay a submitted transaction.

Logical open deadline default 10s, 1–60,000ms; blocked opens fail promptly.
An abandoned native open stays owned, bounds further acquisition, closes a
late success or aborts a late upgrade without schema mutation. Dispose
synchronously seals admission, drains admitted opens/tasks then closes;
unresolved work is draining, failed close needs_reconcile. No fabricated
cancellation, timeout-as-success, destructive schema repair or global lock.
Diagnostics expose only closed error codes and resource counts, not keys,
values or native exception text.

Source: `components/state-sync-idb/idb.ts`.

- Verified-by: `test:web/src/idbPersistence.test.ts::IDB versionchange closes synchronously but drains the old transaction alongside a new generation`
- Verified-by: `test:web/src/idbPersistence.test.ts::IDB only retries InvalidStateError before transaction creation, and only once`
- Verified-by: `test:web/src/idbPersistence.test.ts::IDB abandoned open aborts a late upgrade without creating schema; later retry is fresh`
- Verified-by: `test:web/src/idbPersistence.test.ts::IDB disposal drains a write admitted before open completes`
- Verified-by: `test:web/src/idbPersistence.test.ts::IDB cleanup failure remains visible without retrying close or exposing private diagnostics`
- Verified-by: `check:idb-conformance-check`

### ADDED req-4hwrbe: Replicated and mirrored owners drain, not compensate

Replicated clients keep coherent local recovery state and distinct
`pending()` and `pendingForSend()`. After sealing, refuse new mutations,
subscriptions/hydration/connections; observer reentrancy cannot bypass a
durability barrier or send after close. Drain admitted durable confirmations
and final persistence in order; ambiguous/pending obligations retain their
original ID for the new owner. Independent duplicate subscriptions and
observer exceptions cannot suppress durable delivery.

Mirrored `connect` is idempotent for the current observation; disconnect
retires old callbacks/loads without closing the writable store. Pre-register
unsubscribe cleanup even if subscribe calls back synchronously. Serialize
local and remote saves independently; late hydration cannot undo a newer
edit/observation. Dispose cancels unsubmitted remote timers, drains admitted
writes and persists local value, not a new remote write or compensation.
Explicit flush is the remote write barrier. Await the stable dispose
promise before replacing same-key writer; zero owned resources/tasks is
success, final write failure remains needs_reconcile.

Source: `components/state-sync/`, `components/state-store/`.

- Verified-by: `test:web/src/stateSyncLifecycle.test.ts::sync close drains admitted persistence but never sends after the owner is gone`
- Verified-by: `test:web/src/stateSyncLifecycle.test.ts::replicated subscriptions are independent and observer failure cannot suppress committed delivery`
- Verified-by: `test:web/src/stateSyncLifecycle.test.ts::mirror connect is idempotent and disconnect fences late loads and retired callbacks`
- Verified-by: `test:web/src/stateSyncLifecycle.test.ts::mirror releases an unsubscribe returned after synchronous disconnect during subscribe`
- Verified-by: `test:web/src/stateSyncLifecycle.test.ts::mirror dispose cancels only unsubmitted remote timers and flushes its local value`
- Verified-by: `test:web/src/stateSyncLifecycle.test.ts::mirror writes serialize and disposal drains already-submitted remote effects`

### ADDED req-z9prpc: Permanent product sign-out seals before releasing persistence

The product owns one dataset-scoped database. On permanent sign-out fence
the socket and new clients first, synchronously seal all existing
writers (including late queue enumeration), share the reentrant
shutdown barrier, settle every admitted writer even after failure, then
dispose the owner. Auth navigation awaits the typed local sign-out
cleanup barrier at most one second; report pending/failure distinctly
from success. Server logout is not blocked by a stuck browser I/O.
No session, native worker or worktree is stopped or deleted by local
cleanup. Reconnect, view unsubscription, temporary reauth and pagehide
flushes do not dispose the shared owner. Abrupt navigation can interrupt
local cleanup; existing pre-send durability is still required.

Dataset identity version 2 (req-6d3c5a) governs current product records.
Legacy v1 unowned bytes remain read-only recovery/export input, not
implicitly imported/deleted. Generic v1 schema readability is not a
cross-tab lifetime/authentication proof; no physical power-loss claim.

Source: `web/src/productSyncDatabase.ts`, `web/src/syncShutdown.ts`.

- Verified-by: `test:web/src/syncShutdown.test.ts::sync shutdown seals every writer synchronously, then drains before releasing database`
- Verified-by: `test:web/src/syncShutdown.test.ts::sync shutdown aggregates failures, still seals other writers, and shares reentrant barrier`
- Verified-by: `test:web/src/syncShutdown.test.ts::real sync client drains its IDB outbox before database closure; a new owner resumes the same obligation`
- Verified-by: `test:web/src/syncShutdown.test.ts::product uses one explicit database owner only at permanent sign-out`
- Verified-by: `test:web/src/productSyncDatabase.test.ts::legacy recovery is bounded read-only export, never importing into an owned dataset`

### MODIFIED req-n9s002 @ sha256:29a8139cd9e0: Scoped native IPC and desktop links

Local loader Settings access is distinct from remote UI haptics and link
opening; foreign pages must not inherit those capabilities. Desktop
new-window requests go through the native opener and deny the new window;
ordinary navigation remains available. The native origin/protocol checks
must agree with the intended page capability boundary.

Native bridge handlers are main-frame gated: Apple WebKit script handlers
(including Wry IPC registration, Passkey requests and browser close) refuse
subframe messages; Android listeners require the trusted origin and main
frame. Tauri capability origin scopes remain distinct from frame identity.
No same-origin subframe, opaque sandbox or provider document inherits
Product-native authority. Any sandbox capability marker describes the
installed native gate, not eligibility to run a retired widget app.

Source: `apps/native-shell/tauri/capabilities/`, `apps/native-shell/tauri/src/links.rs`.

- Verified-by: `test:apps/native-shell/tauri/src/links.rs::links_preserve_service_navigation_and_restrict_browser_handoffs`
- Verified-by: `test:tools/native-shell-probe_test.ts::remote settings access cannot inherit the local loader permission`
- Verified-by: `test:tools/native-shell-probe_test.ts::local loader, foreign origin and wrong port cannot pass remote acceptance`
- Verified-by: `test:tools/check-native-shell_test.ts::bundled Settings opener uses the actual URL argument and a closed scope`
- Verified-by: `manual:Native conformance (apps/native-shell/apple/Conformance/main.mm) proves Wry IPC and other bridge main-frame behavior on the actual supported build; component source check alone is not device acceptance.`

### ADDED req-4083bv: Widget documents are typed JSON, never executable apps

Admit bounded nested `cowboy.widget/1` and flat
`cowboy.widget/json-render/1` publish/replace input through the same
canonical validator, raw and canonical 24KiB bounds. Read and patch the
canonical representation. Render host-owned component keys and validated
data props; no executable control/style/state-binding channel.
Report/table/choice rendering retains the visible authored data and
explicit human decision semantics, not hidden instructions/remote fetches.

Executable `app`, `dom_app`, `mcp_app`, `html_app` are not new publish
inputs and never start a runtime; historical documents show inert fallback.
Do not restore app frame routes, DOM/QuickJS/Worker runtime, tool dispatch
or old browser version enrollment. An old browser retry may observe the
exact recorded user-prompt occurrence via the retained app receipt path;
changed occurrence content conflicts, previously unrecorded sends return
`app_retired`, never a newly admitted app message.

Source: `components/server-runtime/src/widgets.rs`,
`components/server-runtime/src/widgets/json_render.rs`,
`components/server-agent-api/src/server/agent_api/widget_app_messages.rs`,
`web/src/widgets/widgetDocument.ts`.

- Verified-by: `test:components/server-runtime/src/widgets.rs::retired_widgets_cannot_be_created_and_patch_keeps_their_fallback`
- Verified-by: `test:web/src/widgets/widgetDocument.test.ts::retired executable widgets parse as their inert fallback`
- Verified-by: `test:web/src/widgets/WidgetView.test.ts::choices render their question and option labels, never option values`
- Verified-by: `test:web/src/widgets/WidgetView.test.ts::images in the inline carrier show their alt text, never a remote fetch`

### ADDED req-kmv9f2: Retained signed MCP view contracts do not confer executable authority

The retained `mcp_server` SDK can decode optional signed static
`apps` metadata for compatible releases: bounded ui:// resources whose
exact HTML bytes are signed (at most eight, 512KiB each, 2MiB aggregate),
closed declared tool visibility (model/app/both), read-only hint and
resource references. Reject unsafe, dangling, duplicate or unknown
declarations; packages without `apps` keep the old shape. An app-only
tool is never granted to the model; signed discovery and Machine preparation
enforce the exact model-visible subset. Signature or metadata alone
does not grant a view capability, start a frame, authorize dynamic
server-generated HTML or widen an existing MCP binding.

Source: `components/plugin-sdk/src/mcp_server.rs`,
`components/machine/src/machine_plugins/mcp_servers.rs`.

- Verified-by: `test:components/plugin-sdk/src/mcp_server.rs::apps_declare_signed_views_and_visibility`
- Verified-by: `test:components/plugin-sdk/src/mcp_server.rs::apps_reject_unsafe_or_dangling_declarations`
- Verified-by: `test:components/machine/src/machine_plugins/mcp_servers.rs::app_only_tools_are_never_granted_to_the_agent`

### ADDED req-934h0v: Retained frame defenses are not retired-app admission

The live editor extension sandbox (not a widget runtime) is opaque
`sandbox="allow-scripts"`, hash-authorized static boot, frame-source-bound
handoff and owned MessagePort/Worker lifetime. Never grant app document
origin, storage or native IPC to untrusted content. Preserve
req-a8k3sm document isolation and req-n9s002 main-frame native gates.
Retained app-shell/signed-view header helpers remain deny-by-default with
their own hashed scripts, response sandbox, empty connection allowlist,
no-store and independently disabled powerful features. They are not a
live route or browser admission claim. Any future executable surface would
require a separately reviewed, supported-engine/profile isolation and
explicit scoped consent design, not resurrection of historic Phase A/B/C
admission flags, leases or network capabilities.

Source: `web/src/editorPlugins/sandbox.ts`,
`components/server-auth/src/server/web_security.rs`.

- Verified-by: `test:web/src/editorPlugins/sandboxBoot.test.ts::the sandbox boot text survives as one inline block`
- Verified-by: `test:components/server-auth/src/server/web_security.rs::the_app_shell_denies_every_destination_and_hashes_its_script`
- Verified-by: `test:components/server-auth/src/server/web_security.rs::a_signed_view_runs_only_its_own_inline_code_and_reaches_nothing`

### ADDED req-ytv13c: Shared widget/request kit has one dense presentation vocabulary

Permission/questions/call cards, delegated inputs and published report
widgets compose the shared host kit. UI face (not reading font); compact
option/field rows 28px, answer chips 24px with honest disabled keycaps,
max request/report widths 760/960 design px and bounded internal scrolling.
Risk tone on the relevant kind/status glyph, not the whole card;
question has no risk tier. Option lists keep stable 1–9 keys scoped to the
focused list, not global tab numbers. Mod+Enter submits a focused form,
never a permission approval; reserved Answer letters keep their grammar.
Mobile keeps shared touch targets, overlays and explicit consent.

Source: `web/src/ui/workbench/WidgetFrame.tsx`,
`web/src/ui/workbench/OptionList.tsx`,
`web/src/ui/workbench/WidgetChip.tsx`.

- Verified-by: `test:web/src/ui/workbench/widgetKit.test.ts::widget frame geometry, surface and evidence measure are the canonical kit`
- Verified-by: `test:web/src/ui/workbench/widgetKit.test.ts::chips retain the same geometry and inactive keycaps when disabled, across all variants`
- Verified-by: `test:web/src/ui/workbench/widgetKit.test.ts::option list has native radio/checkbox controls, stable selection and scope, and touch targets`
- Verified-by: `test:web/src/desktop/commands/widgetFormKeys.test.ts::digits act only inside their list, use physical codes and focus the picked input`

## Post-integration doc disposition

Only after approved deltas and validated source/anchor coverage:

| Existing document | Disposition and link rewrite destination |
| --- | --- |
| `docs/desktop-cockpit-v4-requirements.md` | Short pointer stub; preserve heading/L-row references as decision-to-req pointer index above, date/status history via immutable Git link; canonical current keyboard reference `web/src/desktop/FOCUS.md` and Desktop Living Specs. |
| `docs/frontend-performance-budgets.md` | Keep path, frontmatter, INDEX entry, all incoming section fragments and machine-readable CI ID/test paths (below); link quantitative/eligibility rules to the new Living Spec and the existing machine-readable JSON. Preserve `client-opentelemetry.md` operation registration and capture/runbook details. |
| `docs/atomic-idb-outboxes.md`, `docs/owned-idb-connections.md`, `docs/owned-component-scopes.md` | Short canonical pointer stubs to req-6d3c5a, req-6d3c5b, req-6d3c5c, req-6d3c5d, req-6d3c5e, req-6d3c5f, req-6d3c5g, req-6d3c5h and the client-resource-lifetimes IDs. Keep existing headings and links to component implementation, isolated acceptance and historical receipts, not old v1 product authority. |
| `docs/widget-apps.md`, `docs/widget-apps-dom.md`, `docs/widget-apps-mcp.md` | Stub with explicit retired status; keep path, heading/section fragments, frontmatter and INDEX. Route current callers/comments (native bridges, header helpers, signed SDK metadata, app receipt compatibility) to the appropriate widget or native req. Preserve A/B/C experiment/review evidence as immutable Git history; keep `docs/widgets.md#json-only-widget-rendering` as current operational/authoring guide. |
| `docs/design/sidebar-tasks-fold-mvp-plan.md` | Delete after req-etq43n and req-qc4hfz integration; rewrite current links to background-work-and-navigation and Session Trash contract, historical references to pinned Git blob. |
| `docs/project-picker-hidden-design.md` | Delete after req-6dgp04; route current config/native-projects/picker links to workspace contract; retain operational config guide. |
| `docs/desktop-global-scaling-and-stop-plan-2026-12-07.md` | Delete; rewrite active links to req-dngjnt/req-dzh24j, keep exact browser evidence in history. |
| `docs/desktop-ui-polish-and-spec-plan-2026-12-07.md` | Delete; rewrite active links to req-dngjnt/req-j1g22h/req-dzh24j, current design-system primitives guide remains. |
| `docs/desktop-v4-original-realignment-plan-2026-12-07.md` | Delete; rewrite links to req-jhp2e8/req-qgg26n/req-8dgx91 and current toolbar/scale contracts; historical visual target archived at reviewed revision. |
| `docs/design/vasco-sdd-and-spec-review.md` | Delete after verifying existing spec-review, doc-translation, reviewable-resources and spec skill coverage; route current links to those Living Specs and Vasco interface docs. History/review rationale uses immutable Git blob. No external Vasco code change. |

For all stubs preserve route, title, any existing frontmatter and
`docs/INDEX.md` entries; use pointer headings/anchor tables, not another
normative log. For deleted plans remove INDEX links and rewrite all incoming
links and source/skill comments with `git grep` / `vasco doc refs`, keeping
historical release/acceptance links immutable. At the audited revision
each of these six completed Web plan basenames has only an INDEX
consumer; delete those entries and recheck after main moves. The
retained stubs have real incoming clients: native bridge source/comments,
`web/public/sw.js`, `components/plugin-sdk/src/mcp_server.rs`,
`tools/cdp-v4-keyboard-conformance.ts`, `web/AGENTS.md`,
`src/cowboy_skills_catalog/perf/SKILL.md`, and historical IDB receipts.
Keep those path/heading routes and redirect active authority links; do not
rewrite historical evidence into current behavior. Do not delete actual
runbooks or acceptance artifacts. Never modify a parser fixture, test skip
or threshold to make a doc-retirement gate green.

### PERF-ID table retained by the performance pointer stub

The existing `tools/frontend-performance-contracts.test.ts` reads
`docs/frontend-performance-budgets.md` directly and expects row starts
`| \`PERF-CI-XX\` |` and backticked `web/src/...test.ts[x]` paths.
Keep all current rows as pointers with those exact IDs/path cells and
same section anchors (§2.1–2.2); only replace the invariant text with a
link to its canonical requirement. The following are the intended
IDs/test cells (materialize links when targets exist):

| ID | Canonical requirement | Enforcing tests |
| --- | --- | --- |
| `PERF-CI-01` | req-wb8a11 | `web/src/sessionTree.test.ts`, `web/src/sessions/SessionListRows.test.ts` |
| `PERF-CI-02` | req-wb8a11 | `web/src/sessions/SessionListRows.test.ts` |
| `PERF-CI-03` | req-wb8a11 | `web/src/sessions/SessionListRows.test.ts` |
| `PERF-CI-04` | req-tdvf1a | `web/src/ui/primitives/ContextDock.test.ts`, `web/src/ui/tooltip/LayerTTooltip.test.ts` |
| `PERF-CI-05` | req-tdvf1a | `web/src/desktop/tiling/DesktopCockpitShell.test.ts`, `web/src/desktop/attention/useDesktopAttentionController.test.ts` |
| `PERF-CI-06` | req-wb8a12 | `web/src/SessionDestinationTree.test.ts`, `web/src/SessionContextPicker.test.ts` |
| `PERF-CI-07` | req-wb8a06 | `web/src/desktop/commands/desktopCommandHelpers.test.ts` |
| `PERF-CI-08` | req-wb8a06 | `web/src/desktop/commands/desktopSurfaceKeydown.test.ts` |
| `PERF-CI-09` | req-wb8a07 | `web/src/desktop/commands/desktopKeyOwnership.test.ts`, `web/src/desktop/desktopLayerFocusStore.test.ts` |
| `PERF-CI-10` | req-wb8c06 | `web/src/transcript/useTranscriptAnchorEffects.test.ts` |
| `PERF-CI-11` | req-fmj463 | `web/src/transcriptScrollPerf.test.ts` |
| `PERF-CI-12` | req-wb8c06 | `web/src/transcript/useTranscriptAnchorEffects.test.ts` |
| `PERF-CI-13` | req-fmj463 | `web/src/MermaidDiagram.test.ts`, `web/src/transcriptSessionCache.test.ts`, `web/src/replica.test.ts`, `web/src/deliveryPolicy.test.ts` |
| `PERF-CI-14` | req-30a54c | `web/src/webkitStallProbe.test.ts` |
| `PERF-CI-15` | req-30a54c | `web/src/uiResponseCapture.test.ts` |

Retain ST/LAB/DEV/PROD section anchors as pointers. Do not change the
contract parser or `contracts/frontend-performance-budgets.json` merely
for relocation. The actual parser test must pass after stubbing.

### Deliberately not promoted

- The ten-visible-tab log, old physical-percent scale range, 8-section
  Settings, old L47 keycap shedding/corner badge, previous split-Send,
  duplicate in-flow banners/controls, explicit Web Interrupt action and
  earlier quota labels: superseded by the current tested implementation.
- Past QuickJS/DOM/MCP Apps Run buttons, frame URLs, per-app VM/credit
  quotas, capability leases and old browser admission matrix: executable
  widgets retired; remaining compatibility metadata/receipts and active
  editor/native frame boundary only. No new capability or Web fake.
- Older product v1 shared database identity, blind snapshot writers and
  local scopes as distributed compensation/authority: incompatible with
  current dataset ownership or outside their proven scope.
- Historical benchmark receipts and unexecuted acceptance cases are
  evidence or separate acceptance work, not new requirements or current
  pass results.
- Legacy design role/preset selection, the prototype work-item syntax,
  wave schedules and external Vasco implementation roadmap are
  historical; current policy/governance and active model-routing package
  stay authoritative.

## Verification (after approval/integration)

Confirm exact target allocation, no requirement lost, area registration
and frontmatter/index regeneration, 300 lines/25 requirements per Living
Spec, and every link/section/incoming reference. Run
`vasco spec check-anchors` for all changed/added anchors: any missing
`test:` blocks check-gate. Verify all PERF-CI rows still parse using
`tools/frontend-performance-contracts.test.ts` and all operation/threshold
checks, not merely the stub's existence. Within the pinned shell run
`just docs-index-check`, `vasco spec check` (zero errors),
`just site-check`, `just test-web` and `just check-compact`.
For changed view contracts the owning full acceptance includes
`just v4-key-audit`, `just v4-scale-audit`, browser gates and applicable
isolated lab/IDB browser conformance. These tests are not physical-device
or production receipts. Repeat full gate on new integrated revision
before close; archive with the approved digest and emitted
`Vasco-Closed:` trailer. No integration or activation in this draft.
