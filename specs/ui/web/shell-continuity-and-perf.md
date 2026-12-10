---
description: Read before changing boot, update coordination, layout continuity, shared design tokens or frontend performance gates.
---

# Shell continuity and deterministic performance

### req-wb8a01: Cached shell starts without network readiness

Navigation serves the cached shell while refreshing in the background. Promote deployed HTML only after its boot assets are cached; a new worker generation can open the previous generation shell.

Source: `web/public/sw.js`.

- Verified-by: `test:web/src/serviceWorkerShell.test.ts::a cached shell answers a navigation while the network is still hanging`
- Verified-by: `test:web/src/serviceWorkerShell.test.ts::the deployed shell is promoted only once its boot assets are cached`
- Verified-by: `test:web/src/serviceWorkerShell.test.ts::a new worker generation opens from the previous generation's shell`

### req-wb8a02: Failed client upgrade can return to known shell

If the deployed build fails to start, the previous cached build can be restored; subsequent refreshes must not silently reinstate the rejected build. Explicit retry lifts rejection; no fallback cache means rollback refuses.

Source: `web/public/sw.js`.

- Verified-by: `test:web/src/serviceWorkerShell.test.ts::a build that did not start is put back to the one that did`
- Verified-by: `test:web/src/serviceWorkerShell.test.ts::a rolled-back device stops being handed the build it rejected`
- Verified-by: `test:web/src/serviceWorkerShell.test.ts::asking again is what lifts a rejection`
- Verified-by: `test:web/src/serviceWorkerShell.test.ts::with nothing cached to fall back to, the rollback refuses`

### req-wb8a03: Boot snapshots are static and cancellable

A static snapshot carries no script surface; capture yields cooperatively and abandons newly focused editors. Old snapshots must not display stale editor text. Inline loader and live boot skeleton agree on static shell markup.

Source: `web/src/bootSnapshot.ts`, `web/index.html`.

- Verified-by: `test:web/src/bootSnapshot.test.ts::a static copy carries no script surface`
- Verified-by: `test:web/src/bootSnapshot.test.ts::cooperative capture yields before styles and abandons a newly focused editor`
- Verified-by: `test:web/src/bootSnapshot.test.ts::the document declines old snapshots before showing stale editor text`
- Verified-by: `test:web/src/bootSnapshot.test.ts::the static boot shell and BootSkeleton render the same markup`

### req-wb8a04: Bootstrap publishes complete layout at once

Per-socket bootstrap buffers sessions, machines and sync patches until bootstrap_complete. Admission controls bypass this buffer; a replacement socket cannot inherit a failed socket baseline.

Source: `web/src/bootstrapPresentation.ts`.

- Verified-by: `test:web/src/bootstrapPresentation.test.ts::initial and reconnect layouts publish one complete baseline`
- Verified-by: `test:web/src/bootstrapPresentation.test.ts::admission controls bypass the baseline and a failed socket drops its buffer`

### req-wb8a05: Updates defer during actual editor engagement

Focused open composition holds updates indefinitely. A focused window holds for recent input (<20 s), or focused editable input within 60 s. Resting caret alone is not ongoing engagement.

Source: `web/src/updateIdleGate.ts`.

- Verified-by: `test:web/src/updateIdleGate.test.ts::clicking another session right after typing does not open the gate`
- Verified-by: `test:web/src/updateIdleGate.test.ts::a caret resting in the Desktop composer does not hold an update forever`
- Verified-by: `test:web/src/updateIdleGate.test.ts::an open IME composition holds an update however long it has been idle`

### req-wb8a06: Logical navigation avoids hot-path layout scans

PERF-CI-07/08: ordinary vertical sidebar navigation uses DOM order without row geometry reads; visual sorting measures each row once. Paging samples nearby rows, not the entire sidebar.

Source: `web/src/desktop/commands/desktopCommandHelpers.ts`, `web/src/desktop/commands/desktopSurfaceKeydown.ts`.

- Verified-by: `test:web/src/desktop/commands/desktopCommandHelpers.test.ts::[PERF-CI-07] sidebar navigation keeps DOM order without forcing row layout; other regions measure once`
- Verified-by: `test:web/src/desktop/commands/desktopSurfaceKeydown.test.ts::[PERF-CI-08] paging samples nearby rows rather than measuring the entire sidebar`

### req-wb8a07: Layer observation does not react to its own paint

PERF-CI-09: layer focus observers consume their own paint records without rescanning unrelated root style or class mutations. Disconnected or explicitly hidden layers must not reach layout reads.

Source: `web/src/desktop/desktopLayerFocusStore.ts`.

- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::[PERF-CI-09] paint projection consumes only its own style records, not queued layer changes`
- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::[PERF-CI-09] root scroll-lock and theme mutations do not invalidate an open layer`
- Verified-by: `test:web/src/desktop/desktopLayerFocusStore.test.ts::disconnected and explicitly hidden layers never reach browser layout reads`

### req-wb8a08: Use shared tokens for surface-specific hit geometry

Frequent mobile controls use 44 CSS px targets (48 primary bottom navigation/workbench); Desktop icon and row targets use 28 and 32 design px respectively. Dense drawn controls may extend their hit area rather than change layout; avoid sideways slop where it would steal neighbouring clicks.

Source: `web/src/ui/tokens/designTokens.ts`.


### req-wb8a09: Storybook preview mirrors real app geometry

Safe-area custom properties, standalone mode and hover media rules have review equivalents; emulated keyboard geometry uses the app unreliable-viewport threshold. Use actual app theme and surface providers rather than separate mock styling.

Source: `storybook/.storybook/preview.tsx`, `web/index.html`.

- Verified-by: `test:web/src/storybookReview.test.ts::every safe-area custom property in index.html has a review counterpart`
- Verified-by: `test:web/src/storybookReview.test.ts::every standalone rule in index.html has a review counterpart`
- Verified-by: `test:web/src/storybookReview.test.ts::preview standalone and hover media rules are mirrored for review`
- Verified-by: `test:web/src/storybookReview.test.ts::the review keyboard detect ratio is the app's unreliable-viewport ratio`

### req-wb8a10: Public site catalog derives from manifest inventory

Every first-party Plugin is represented with its manifest identity, version and component release. Published output is a self-contained Pages artifact; deployment-specific content is rejected.

Source: `site/build.ts`.

- Verified-by: `test:site/build_test.ts::website catalog follows every first-party Plugin manifest`
- Verified-by: `test:site/build_test.ts::website privacy guard rejects deployment-specific content`
- Verified-by: `test:site/build_test.ts::website build produces a complete self-contained Pages artifact`

### req-wb8a11: Sidebar selection and row memoization isolate updates

PERF-CI-01/02/03: ordinary session switching preserves the tree memo key;
folded child selection can change it. In the 524-row test only the previous
and next active row dependencies change. Order mode, unrelated session
updates and callback identity do not invalidate unrelated folder chrome.

Source: `web/src/sessionTree.ts`, `web/src/sessions/sessionListRowFacts.ts`,
`web/src/sessions/sessionListRowStyles.ts`.

- Verified-by: `test:web/src/sessionTree.test.ts::[PERF-CI-01] ordinary session switches have the same tree memo key, folded children do not`
- Verified-by: `test:web/src/sessions/SessionListRows.test.ts::[PERF-CI-01] [PERF-CI-02] ordinary switches and Order mode only invalidate the two selected rows in a 524-row list`
- Verified-by: `test:web/src/sessions/SessionListRows.test.ts::[PERF-CI-02] [PERF-CI-03] unrelated sessions, callbacks and Order mode do not invalidate folder chrome`

### req-wb8a12: Large destination pickers bound mounted rows

PERF-CI-06: initial rendering of 350 session choices mounts fewer than 60
rows in the default viewport fallback, while preserving one tab stop.
Logical navigation traverses unmounted rows and skips disabled targets;
a focused row can remain mounted outside the visible window.

Source: `web/src/SessionDestinationTree.tsx`.

- Verified-by: `test:web/src/SessionDestinationTree.test.ts::[PERF-CI-06] 350 session rows mount a bounded initial window and preserve a distant tab stop`
- Verified-by: `test:web/src/SessionDestinationTree.test.ts::[PERF-CI-06] logical cursor traverses unmounted rows and skips disabled targets`
- Verified-by: `test:web/src/SessionDestinationTree.test.ts::scrolling a long list changes the window, retaining a focused row as a disjoint range`

### req-wb8a13: Static performance findings require exact expiring waivers

PERF-ST-01 forbids layout reads in sort comparators; no waivers. PERF-ST-02
flags height transitions and MUI Collapse; findings require one-for-one
waivers with rule, scope, owner, reason and future expiry. Invalid, expired
or unused waivers fail the gate; remove unused entries rather than retaining
a historical budget.

Source: `tools/check-perf-antipatterns.ts`, `web/perf-waivers.json`.

- Verified-by: `test:tools/check-perf-antipatterns_test.ts::height transitions and aliased Collapse; not comments or unrelated properties`
- Verified-by: `test:tools/check-perf-antipatterns_test.ts::waivers are consumed one-for-one, expire, and cannot waive layout reads`
- Verified-by: `test:tools/check-perf-antipatterns_test.ts::named arrow comparator and global layout call`
