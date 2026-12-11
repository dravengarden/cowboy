# Client memory budgets, ownership and evidence

## Context

Owner report, 2026-12-11: the Matrix Desktop client on a 16 GiB MacBook Air
occupied about 7 GB. Is this a leak, an intentionally retained working set,
or WebKit/graphics/process memory? The present observability surface cannot
answer. `web/src/clientRuntimeMetrics.ts` reads Chromium's optional
`performance.memory` only when the Info panel is opened; its storage usage,
quota and cache-bucket count are not RAM. The live Clio performance pilot was
enabled for all engines at 12:14 UTC, but records timing/coverage, not client
memory. Controller RSS/cgroup memory is a different measurement.

Read-only macOS 26.6.2 inspection, 2026-12-11 (UTC), found a **new** Matrix
shell launched at 12:10:55. No app was restarted or interacted with by the
investigation. The old 7 GB observation is not recoverable from this sample.

| UTC / age | Shell footprint | Launch-correlated WebContent footprint / process peak |
| --- | ---: | ---: |
| 12:11:48–51 / ~1 min | 63.9 MiB | 752.1 / 916.4 MiB |
| ~12:13–14 / ~3 min | 64 MiB | 874 / 1,355 MiB |
| 12:16:03 / ~5 min | 64 MiB | 948 / 1,355 MiB |
| 12:26:47 / ~16 min | 64 MiB | 973 / 1,527 MiB |

WebKit GPU, Networking and a second content process started within two
seconds of the shell. At the five-minute sample their footprints were
89, 11 and ~8.3 MiB; the sum of contemporaneous launch-correlated process
charges was ~1,120 MiB, **not a verified unique coalition charge**.
The OS summary at one minute included ~103 MiB resident and ~442 MiB
compressed/swapped WebKit Malloc, ~134 MiB owned-unmapped graphics and
~19 MiB resident+compressed JIT code. These categories do not isolate
reachable JavaScript allocations. Virtual address reservation (72.8 GiB,
7.2 GiB excluding reserved address space) is not footprint. An unrelated app
was using ~8 GiB; we do not attribute that process to Matrix. The system
was under very heavy load and compression. This is a point observation, not
a controlled workload, leak proof or device acceptance.

Synthetic Desktop fixture, revision
`0773d882974e965c6b4e817be6e906a9dd4a242b`, Chrome 148.0.7778.178, 500
sessions, 32 busy, 600 events per synthetic opened timeline, disposable
context, bundle SHA-256
`5788642f4c84555f9a81386186c6f050731bb20a3feaecde43ba310ee4f7f10c`:
post-GC heap 162.1 MiB at boot, 192.1 MiB after 40 warm switches;
187.9, 200.7, 202.0, 202.8, 200.9 MiB after five further 20-switch
cycles; 202.3 MiB after three busy-status churn windows and 202.7 MiB after
three growing-content stream windows. DOM nodes oscillated 16,843–19,199
during switches and fell to 13,660 after streaming; document count was one.
Node count and useful mounted content changed together. This short run
does not establish a monotonic leak, a 60-minute plateau, a physical
WebKit result or an accepted latency/heap receipt (Hawk load was >4).

One definite retention defect was separately corrected under the existing
bounded-display contract: lifetime shell-formatter memo and oversized
source keys in the collapsed preview memo. Synthetic Bun/JSC forced-GC
diagnostic (96 distinct 1 MiB collapsed inputs followed by 512 ~59 KiB
expanded inputs using formatter fallback): heap 126.7 MiB before versus
3.2 MiB after. This is a focused retention proof, not a claim that this
cache explains the 7 GB or that actual formatting/whole-client memory
fell by the same amount. Regression tests are tied to req-wb8c07.

Remaining candidate owners, to attribute independently before changing:
- Resident transcript/derived rows, ancestor/observed-child history and
  Diff/Review/Draft caches, including byte-heavy entries in count-limited
  caches. A retained history window or a truly larger input is not a leak.
- Image registry, local send-preview map and individual Blob/object URL
  lifetimes. `inlineImages.ts` intentionally supports Undo and multiple
  editor surfaces; `sendImagePreviews.ts` preserves the optimistic-to-echo
  handoff. They retain data without page-wide byte/owner bounds. Do not
  sacrifice authored bytes or handoff continuity to reduce a counter.
- Native renderer/decoded image/compositor memory, detached editor/DOM,
  observer/listener/timer/task ownership and queued WebSocket/telemetry
  work. Distinguish retained reachable objects from allocator high-water,
  compression, graphics, legitimate active payload, and disk caches.

## Options & Trade-offs

| Approach | Decision |
| --- | --- |
| Report browser heap alone or storage quota | Reject: different quantity and WebKit blind. |
| Guess WebContent ownership by name/parent PID; use private WebKit process APIs, grant task ports or privileged system scanning | Reject: incorrect attribution, unsupported distribution/security boundary. |
| Force reload/GC or globally clear caches at threshold | Reject: hides growth, destroys continuity and can lose local intent. Forced GC is diagnostic-only in isolated Lab. |
| Shared resource ownership/count gates, engine-specific footprint evidence and bounded capability-negotiated aggregates | Adopt; explicit incomplete coverage when OS/browser does not expose a metric. |

Public API constraints: Apple documents the separate WebContent process
and termination callback (not an OOM-specific signal), and advises measuring
footprint rather than virtual size. The installed macOS 27.2 SDK exposes
`proc_pid_rusage` but the public WKWebView header has no content process ID
API. Native self measurement alone cannot stand in for the content process.
Chromium's Measure Memory API is an asynchronous implementation-specific
estimate that needs cross-origin isolation; do not change product isolation
headers merely to obtain memory readings. Sources: [Apple memory
measurement](https://developer.apple.com/documentation/xcode/gathering-information-about-memory-use),
[WebContent termination](https://developer.apple.com/documentation/webkit/wknavigationdelegate/webviewwebcontentprocessdidterminate%28_%3A%29),
[Measure Memory draft](https://wicg.github.io/performance-measure-memory/),
[Chromium measurement guidance](https://web.dev/articles/monitor-total-page-memory-usage).

## Decision & Invariants

The standard is a **product budget**, not an OS jetsam limit, JS allocator
limit, or permission to use all available RAM. Proposed initial values below
are deliberately lower than the measured Desktop resident footprint; they
are goals to optimize toward, not assertions of current conformance.
MiB = 1,048,576 bytes. A budget breach triggers attribution, not a reset.
Retain the five existing independent verification tracks (req-0nj8ry,
req-msws1v, req-3hc0rg, req-9f6aka, req-qqtn73, req-cwqqab); add a separate
memory contract rather than changing the in-flight idle delivery spec.

## Migration / Compatibility

1. Baseline and bounded deterministic guards: fixed synthetic workloads,
   resource owner inventory and retention diagnosis. Land independently
   proven, existing-contract corrections with fail-before/pass-after
   tests; use this package for new retention/eviction contracts.
2. Introduce typed numeric budgets, count/weight limits and isolated memory
   Lab. Attribute each failing workload, implement one owner fix at a time,
   preserve equivalent visible and recovered content, and repeat until the
   release targets hold. No unapproved deletion or durable schema changes.
3. Add a versioned client-memory capability, Controller admission, bounded
   local Clio aggregation/report and explicit coverage first (new capture
   off). Web emission and per-device Info/observability thereafter; old
   Controller or bridge means no emission for its unsupported source.
   Reuse the accepted idle delivery/transport contract after the separate
   chg-q9hvcn change is integrated; do not fork or edit its open package.
   Validate on exact same-build quiet off/on Chromium and WebKit runs before
   admitting field capture; roll back using the live memory kill switch.
4. Add the Apple native sample/event bridge in a separately accepted native
   maintenance/release slice. First verify public API feasibility for
   attributable macOS process-group measurement on supported OS versions.
   Measure self only if group attribution is not supported; report the
   unresolved group coverage gap and propose separate owner acceptance for
   any OS-side sampler (not a Machine deployment in this change). No
   privileged helper or distribution exception. Physical iPhone/iPad and
   Desktop WebKit receipts remain mandatory. Native publication/install
   requires separate explicit owner acceptance and exact build/distribution
   receipts; Controller/Web release does not update the native executable.
5. Verify live cohorts against the exact loaded Web and native builds over
   1–7 days. Keep incomplete or breached cohorts open until measured; neither
   absence of a warning nor Chromium alone proves Mobile/WebKit acceptance.
   Recalibration, raised limits, new collection scope or a retention change
   that affects durable intent requires review of the ensuing normative delta.

## Delta

### ADDED req-cm6m01: Client memory sources and coverage are explicit

Keep separate series for OS-attributed physical footprint (including
compressed dirty memory), native self footprint, browser-estimated JS heap,
and application-owned payload weights/counts. Never use virtual size,
RSS alone, disk caches or quota as a substitute. A whole-client process
measurement covers one Matrix window/page and its attributable allocated
renderer/GPU/network services; record the OS attribution method, no double
counting of shared charges, and mark a nonexclusive or partial group as
incomplete. Never attribute processes merely by executable name or process
birth time. Lab forced-GC heap and ordinary field heap are distinct metrics.

Use supported OS APIs with the caller's own authority and closed scope.
No process scans into unrelated apps, private selectors, task ports, raw
heap dumps or forced GC in production. On Apple, a self-footprint reading,
available-memory advisory/pressure signal and WebContent termination event
are distinct; a termination is not necessarily memory-related. For ordinary
WebKit pages (including iOS/iPadOS PWA), report whole footprint unavailable
unless an OS-attributed device measurement exists; continuous app resource
proxies and separate physical-device tests are required. Never claim zero
or whole-client memory from unsupported/partial metrics.

- Verified-by: manual:planned — test source capability/attribution and explicit unavailable/partial states; physical device and OS process group receipts.

### ADDED req-cm6m02: Per-surface steady, peak and growth budgets

Reference one visible window/page, the 500-session multi-folder workload and
a 32-busy/600-event tool-heavy stress variant, plus transcript scrollback,
reconnect, active/background stream, image paste/send/delete/Undo, Draft
and Code/Review open-close. Fixed synthetic data and viewport, no signed-in
production profiling. Return to identical reference state after each cycle.

| Source / platform | Steady target | Steady hard ceiling | Peak hard ceiling | Fixed-workload hard growth / hour |
| --- | ---: | ---: | ---: | ---: |
| Desktop attributed OS footprint (WKWebView/Safari or exclusive browser renderer group) | 512 MiB | 768 MiB | 1,024 MiB | 32 MiB |
| iPhone/iPad attributed OS footprint (native or PWA) | 256 MiB | 384 MiB | 512 MiB | 16 MiB |
| Apple native shell self footprint (separate, never total) | 64 MiB | 96 MiB | 128 MiB | 8 MiB |
| Desktop Blink isolated JS heap, post-GC | 256 MiB | 320 MiB | 384 MiB at post-GC checkpoints | 8 MiB |

After initial warm-up (first two identical cycles and at least 10 minutes),
steady is the median of the settled checkpoints (30s of quiet after
returning to reference state); peak is the observed OS peak during the
workload or the largest post-GC heap checkpoint as labeled. Fixed-workload
growth is the difference of last versus first five-minute checkpoint medians
separated by at least one hour. Do not discard bad samples, restart the page,
or reset the resource count to pass. New input volume/changed workload
buckets must remain separate from leak-like same-state growth. Require
target for the reference workload; any hard ceiling/growth breach fails
acceptance even on the stress workload. No memory pressure termination
in the physical workload. Android/Gecko or shared-process browser results
without the relevant source stay explicitly uncalibrated; no cross-engine
numerical comparison.

Machine-readable memory thresholds and named Lab/CI/device/prod checks must
agree with this table. Field non-GC heap and partial footprint are advisory
signals only, never proof of the post-GC or whole-footprint release budget.
Keep observed peaks distinct from unobserved peaks; a sample maximum is
not an OS high-water measurement.

- Verified-by: manual:planned — clean repeated synthetic memory and device receipt with measured source, start/peak/settled/growth and all workload metadata.

### ADDED req-cm6m03: Recoverable caches are byte-and-owner bounded

Maintain a classified resource inventory with owner, release transition,
count and conservative payload weight: raw/derived transcript windows,
ancestor/observed history, code/diff/document display caches, image/Blob
and decoded-media leases, editors/mounted trees and tasks, subscriptions,
observers, timers, sockets and telemetry. Estimate retained text by UTF-16
bytes and byte-array/Blob payload by length; include keys and duplicate
display copies, bound object counts as well. Record decoded-media pixel
counts separately (estimated RGBA bytes where appropriate, not OS graphics
charges), and define enforceable per-owner limits within the page budgets. Count shared ownership
explicitly, never present estimated payload as measured OS heap.

Page-wide disposable recoverable **inactive** payload caches together cap
at 64 MiB Desktop / 32 MiB Mobile; recoverable active transcript/code/doc
resident windows together cap at a further 64 / 32 MiB. Keep at most 16
MRU transcript tail entries, inclusive of pinned entries unless more
actually visible owners are required; excess pins are explicit pressure,
not speculative retention. Evict cold recoverable entries before admitting
more; evicted view is rebuilt on demand from the existing canonical source
or durable replica. Preserve active/peeked view, native scroll anchors,
pending plans/permissions, keyboard/IME, input and exact copy/source.
Page long content with the existing bounded readers rather than keeping
all historic pages mounted. Retire replaced/closed editor/DOM and associate
leases with the real owner, not a forever registry; a completed stale
async request cannot restore retired data.

Never evict the only copy of authored text/images, Undo needed by a live
editor, unacknowledged outbox, active delivery or unsaved code. Release
durably acknowledged data only with verified recovery; prefer cold metadata
and lazy restore. Oversized single visible items and outstanding authored
obligations may exceed a payload cap only while genuinely owned and
explicitly accounted as pressure (still count toward footprint).
No destructive storage trim, dropped-input optimization or forced reload.

- Verified-by: manual:planned — deterministic repeated owner cycles, byte and entry limits, actual durable recovery and equivalent view/Undo/send behavior.

### ADDED req-cm6m04: Continuous memory evidence is bounded and capability negotiated

Default off, independently live-disableable, typed Service configuration
and scoped AI discovery/read/apply within the existing configuration
authority. The approved memory surface/source scope is independent of the
latency pilot and never silently widens it.
Require live principal-bound `client_memory_v1` admission and explicit
surface/source capability, not a cached status or implicit scope expansion.
Offer at most one idle sample per visible eligible page per five minutes
(jittered), one native read and one sample in flight; skip busy/scrolling/
composing/hidden/offline or stale callbacks. Do not scan DOM/storage or
serialize whole payloads at sample time; obtain O(1) counters at owner
transitions and measure native self asynchronously. No always-running
idle animation loop; no work on hot paths beyond existing owner bookkeeping.
Bound native warning/termination counters and clear on source lifetime
change; do not force exit/upload. No retry loops or persistence of samples.

Emit only closed bounded current/peak bucket counts, observation attempts,
unsupported/skipped/dropped/transport coverage, and a same-workload growth
classification through a versioned local-only aggregate. Separate engine,
platform, native/installed/tab, loaded Web build, supported native build,
metric source and closed workload-count/weight buckets; finite validated
labels. Use MiB bucket edges at 16,32,64,96,128,192,256,320,384,512,768,
1024,1536,2048,4096,8192 plus overflow for byte observations. No process IDs,
session IDs, URLs, content, per-object memory or raw native diagnostics
cross this boundary. Use existing authenticated page epoch/sequence and
immutable retry dedup; no persistent profiling identity. Separate metrics
from duration histograms, retain only bounded local Clio aggregates within
the existing storage and transport caps; no external metric egress.
Account coverage for each source, including missing/unobserved tails.

Compute growth locally from a bounded ring of at most 16 numeric samples
per source over a 75-minute observation window (no raw sample series sent).
Compare first/last three-reading medians whose midpoint timestamps are at
least 60 minutes apart; normalize the delta to one hour. Require a stable
source/build/workload cohort and >=10 valid readings, with >=80% of eligible
opportunities sampled; the aggregate admits a verdict only with >=80%
observed delivery and complete, non-conflicting evidence. Reset the window
when the workload bucket/source/epoch changes; a visibility gap is not
observed growth time. If these checks fail, growth is unknown/observed.
Only send a fixed growth class (within/breach/unknown) and coverage, not raw
values. Three consecutive eligible readings above a measured footprint
steady hard ceiling, an observed peak above its hard ceiling, a reliable
footprint growth breach or native memory-pressure warning / WebContent
termination triggers bounded memory triage; distinguish pressure, termination
and unsupported source (termination is not an OOM claim). Approximate live
Blink heap is advisory: three readings >512 MiB, observed >768 MiB, or
same-workload growth >32 MiB/hour triggers investigation, not a post-GC
release verdict. Any >2x hard footprint observation escalates immediately.
Aggregated percentile claims require valid complete cohorts and >=20 samples,
not pooled engines or incomplete evidence. Do not turn a missing tail into
a pass. Expose coverage, current/peak, trend, source limits and budget
status in the existing Info and Clio dashboard/MCP diagnostics. Unknown is
visible; no automatic reload, worker action or secret collection.

- Verified-by: manual:planned — deterministic fake clock and transport/admission tests; same-build bounded overhead and field cohort receipts.

### ADDED req-cm6m05: Memory verification prevents regression without flaky CI

Block `just check-compact` through deterministic CI tests of byte/entry
admission, eviction/lifetime ownership, late completion, balanced observer/
editor/socket/URL release and exact durable recovery. Drive at least 100
repeat cycles against fixed synthetic payload owners, with no growth in
retired-owner resources and all recoverable bounds enforced; no test that
merely checks the existence of a limit. Count fixtures verify DOM and
mounted-window bounds, not process heap equivalence. Require fail-before /
pass-after evidence for each repaired owner.

Quiet separate isolated browser Lab: synthetic server payloads are kept
outside the measured renderer or generated without persistent fixture-side
retention; exclude no product owner from the measurement. At least five
independent 20-cycle post-warm runs (post-GC delta <=8 MiB and DOM nodes <=5% increase at the
same reference state), and a >=60-minute fixed-state soak for the memory
contract and memory-sensitive release changes. Record exact revision,
bundle/executable, engine/OS, surface, dataset and workload, heap/native
metrics, counts, host noise, warm-up and sampling gaps. Report independent
timing and memory verdicts, invalid noise or missing sources as invalid;
do not substitute forced-GC measurements for ordinary physical footprint.
Require physical iPhone/iPad and Desktop WebKit device workload acceptance
in an isolated synthetic app/page lifetime (not signed-in production),
including continuity and native pressure/termination observation. Simulator,
Chromium and WebKitGTK shared-logic tests do not certify those devices.
Field capture has the existing same-build quiet paired A/B overhead gate
and live rollback; not valid merely because its cadence is low. Release
only the affected components, Controller admission before Web emission;
preserve exact complete gate/integration and native receipt boundaries.

- Verified-by: manual:planned — independent deterministic memory contract suite, quiet memory soak and device acceptance; replace with exact regression/test/check anchors before close.

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:planned — same-build disabled/enabled Chromium and WebKitGTK quiet A/B; physical mobiles and macOS native/Browser footprints separately.
- Verified-by: manual:planned — check live memory coverage, resource counters and breach/growth alerts for loaded Web/native builds over ordinary usage; no claim of full coverage without evidence.
