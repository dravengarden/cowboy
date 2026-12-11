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

Additional controlled owner diagnostics (separate Bun/JSC processes,
synthetic strings, no live data or actual image decoding): 64 distinct
1 MiB preview strings through `rememberSendImagePreviews` retained the
first and last preview and increased post-GC heap by ~65 MiB; 64 registered
attachments increased heap by ~64 MiB, returning to baseline after the
fixture explicitly retired them. 64 distinct 512 KiB ancestor segment
payloads increased heap by ~32 MiB, returning to baseline on explicit
cache retirement. This proves strong retention by the named owners,
not that this workload occurred on the Mac or that all those references
can be removed without a new lifetime contract.

**Image owner retirement reproduced in Chromium.** Disposable Falcon
diagnostic used unchanged shared `PlatformComposerEditor` and
`ReviewCodeEditor`, actual synthetic ClipboardEvent, `fileToAttachment`,
inline insert/delete and unmount, real theme, revision
`2f171700348c30d71e5190a4ecd4a62ac92f984d` plus diagnostic-only fixture
bundle `f818ea0c8e1fd306ee0f4eb4b078f6506425e4777ae2cc264367c0ae6a3dcb9e`.
After 20 same-document warm Draft editor-gateway reopen/close cycles JS
heap grew 18.9 → 20.7 MiB; actual Code/Review editor reopen/close grew
16.1 → 16.9 MiB; documents, nodes (15) and listeners (46) stayed constant.
After 21 distinct encoded 1024px image paste/delete/close cycles no
editor was mounted, but 21 attachments still existed in the inline
registry. CDP backing storage rose 19.9 → 33.4 MiB from the first to
last image cycle; explicitly retiring only those fixture registry
entries returned it to 19.2 MiB. The live editor Undo requirement no
longer applies after that editor retires. This isolates a real owner
retirement defect, not a physical IME test or a whole-client proof.

The independent shell-cache fix is integrated at
`0c2675a034bad5477784e33400ae4e0507932b21` with a passing complete gate.
Quiet Falcon reference timing receipts before and after had the same
pre-existing sidebar menu/drag fails (not a full Lab pass); the affected
collapsed shell preview fixture passed on Desktop and Mobile layouts in
light/dark and the reference stream/typing verdicts passed. This does
not establish the future memory contract's soak/device acceptance.
The Web-only release was published and activated on Hawk:
transaction `1796993253352286065-0c2675a034ba` succeeded/committed at
12:47:33 UTC, artifact
`/nix/store/pwvhjgskwmx2i2wlc0ixbh1yf59wv669-cowboy-web-release`.
Public /healthz and /version, SW and hashed entry cache headers verified;
Controller PID unchanged and all four Machines remained online. This is
release evidence, not proof that an already loaded page adopted the bundle.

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
   Memory is a bounded subqueue of the existing interaction capture owner,
   not a third page collector, callback quota or flush owner. Keep its local
   observation store and query budgets separate from latency evidence.
   Validate on exact same-build quiet off/on Chromium and WebKit runs before
   admitting field capture; roll back using the live memory kill switch.
4. Add the Apple native sample/event bridge in a separately accepted native
   maintenance/release slice. First verify public API feasibility for
   attributable macOS process-group measurement on supported OS versions.
   Measure self only if group attribution is not supported; report the
   unresolved group coverage gap and propose separate owner acceptance for
   any OS-side sampler (not a Machine deployment in this change). No
   privileged helper or distribution exception. Developer-authorized isolated
   device/Lab OS tools (Instruments/xctrace, attributed host footprint)
   are a separate acceptance boundary, not shipped runtime authority.
   Physical iPhone/iPad and Desktop WebKit receipts remain mandatory;
   shared-process Safari/PWA acceptance uses the available device and
   ownership criteria, with the missing byte measurement explicit. Native publication/install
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

In shipped collection use supported OS APIs with the caller's own
authority and closed scope. No inspection of unrelated apps, private
selectors, acquired task ports, raw heap dumps or forced GC in production.
Developer-authorized isolated device/Lab measurement with Instruments,
xctrace or OS-proven process attribution may inspect its disposable
test processes; no such tooling or increased authority ships in the
native bridge. On Apple, self footprint, iOS available-memory advisory or
app memory-warning signal, and WebContent termination are different
sources. macOS system-wide memory pressure is advisory host context,
not a Matrix-attributed breach. WebContent termination is not necessarily
memory-related; observe it through supported Wry-compatible navigation
delegate forwarding without replacing the existing delegate or weakening
navigation/IPC admission. For ordinary WebKit pages (including iOS/iPadOS
PWA), report whole footprint unavailable unless an exclusive OS-attributed
device measurement exists. Continuous app resource proxies and separate
physical-device tests are required. Never claim zero or whole-client
memory from unsupported/partial metrics.

- Verified-by: manual:planned — test source capability/attribution and explicit unavailable/partial states; physical device and OS process group receipts.

### ADDED req-cm6m02: Per-surface steady, peak and growth budgets

Reference one visible window/page, the 500-session multi-folder workload and
a 32-busy/600-event tool-heavy stress variant, plus transcript scrollback,
reconnect, active/background stream, image paste/send/delete/Undo, Draft
and Code/Review open-close. Fixed synthetic data and viewport, no signed-in
production profiling. Return to identical reference state after each cycle.

| Source / platform | Steady target | Steady hard ceiling | Peak hard ceiling | Fixed-workload hard growth / hour |
| --- | ---: | ---: | ---: | ---: |
| Desktop attributed OS footprint (isolated native WKWebView or exclusive browser renderer group) | 512 MiB | 768 MiB | 1,024 MiB | 32 MiB |
| iPhone/iPad attributed OS footprint (isolated native WKWebView or exclusive browser renderer group) | 256 MiB | 384 MiB | 512 MiB | 16 MiB |
| Apple native shell self footprint (separate, never total) | 64 MiB | 96 MiB | 128 MiB | 8 MiB |
| Desktop Blink isolated JS heap, post-GC | 256 MiB | 320 MiB | 384 MiB at post-GC checkpoints | 8 MiB |

After initial warm-up (first two identical cycles and at least 10 minutes),
steady is the median of the settled checkpoints (30s of quiet after
returning to reference state); peak is the observed OS peak during the
workload or the largest post-GC heap checkpoint as labeled. Fixed-workload
growth is the difference of last versus first five-minute checkpoint
medians, normalized by their center timestamps (at least one hour apart).
A soak includes at least 10 minutes warm-up and 65 minutes post-warm
sampling, with checkpoints throughout both five-minute endpoint windows. Do not discard bad samples, restart the page,
or reset the resource count to pass. New input volume/changed workload
buckets must remain separate from leak-like same-state growth. Require
target for the reference workload; any hard ceiling/growth breach fails
acceptance even on the stress workload. No memory pressure termination
in the physical workload. For shared-process Safari/PWA, run the same
physical flow, enforce mounted/resource bounds and continuity, with no
unexpected process reload/termination; when OS tools cannot attribute an
exclusive footprint, that byte verdict is unavailable rather than pass or
fail. The same rule applies to other engines without an attributable
source. This is device-flow acceptance, not whole-footprint certification;
a measurable footprint must meet its row. Android/Gecko without calibrated
sources stay explicitly uncalibrated. Never compare engine-specific
quantities as though identical.

Define `contracts/client-memory-budgets.json` and named memory
Lab/CI/device/prod checks matching this table. Map its path and the new
Living Spec to the relevant Vasco areas on integration; preserve the
existing latency contract. PERF-LAB-10's DOM <=5% growth uses the same
fixed-state memory fixture/result, not a second contradictory threshold. Field non-GC heap and partial footprint are advisory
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
not speculative retention. Evict cold recoverable inactive entries before
admitting more; then trim recoverable active pages/diff slices farthest
outside visible scroll/selection margins, preserving cursor coverage,
anchors and on-demand reload. Rebuild only from the existing canonical
source or verified durable replica. Keep every genuinely visible/peeked
pane and input owner; if their combined required minimum exceeds the
active cap, record explicit pressure rather than unmounting visible
surfaces or pretending compliance. Preserve native scroll anchors,
pending plans/permissions, keyboard/IME, input and exact copy/source.
Page long content with the existing bounded readers rather than keeping
all historic pages mounted. Retire replaced/closed editor/DOM and associate
leases with the real owner, not a forever registry; a completed stale
async request cannot restore retired data.

Never evict the only copy of authored text/images, Undo needed by a live
editor, unacknowledged outbox, active delivery or unsaved code. Own image
registry leases by actual mounted editor/token/undo history, durable draft
or active delivery references. Retire deleted-token bytes once no live
Undo entry or other owner needs them; editor retirement ends that editor's
Undo lease. Deleted but still undoable image payloads have a separate
in-memory ceiling of 16 MiB Desktop / 8 MiB Mobile. Spill beyond it only
after a verified write to the existing dataset-owned local cache, with
at most 128 MiB of temporary cold Undo payloads per page, owned by live
editor lifetimes. Undo immediately restores the exact document/token and
can show a non-destructive loading preview until its exact bytes return;
no incomplete source can be sent, silently persisted as complete or
dropped. Release cold entries on actual Undo/owner retirement. If storage
is unavailable, not supported within the existing persistence contract,
or exhausted while the history is still undoable, retain necessary bytes,
record pressure and require a separately approved storage/Undo delta if
one is needed. Do not truncate the undo stack merely to meet a budget.

The local send-preview alias may outlive optimistic echo only while needed
for continuity: prepare the canonical image on the existing protected
image path, preserve painted pixels until canonical decode/presentation
can take over, then release the preview lease. If canonical data is not
available when visible, retain the needed lease; on session/window
eviction release only when canonical or verified durable recovery exists.
No speculative fetch solely to retain cold previews, no flash or lost
local send, and no shared Blob revocation while another owner uses it.
Failed sends release only their disposable alias; the authored owner
remains. Oversized necessarily visible items, multiple visible panes and
outstanding authored/Undo/delivery obligations may exceed a payload cap
only while genuinely owned and explicitly accounted as pressure (counted
toward footprint and never a budget pass). No destructive storage trim,
dropped-input optimization or forced reload.

- Verified-by: manual:planned — deterministic repeated owner cycles, byte and entry limits, actual durable recovery and equivalent view/Undo/send behavior.

### ADDED req-cm6m04: Continuous memory evidence is bounded and capability negotiated

Use typed, live Service setting `telemetry.client_memory_scope`:
off (default), desktop-blink, desktop-webkit, mobile-webkit (tablet
included), all (their union). Existing configuration authority exposes
scoped AI discovery/read/apply. This is an independent kill switch and
does not enable or widen the latency pilot.
Require live principal-bound `client_memory_v1` admission and explicit
surface/source capability, not a cached status or implicit scope expansion.
Offer at most one idle sample per visible eligible page per five minutes
(small positive jitter), one native read and one sample in flight; skip
busy/scrolling/composing/hidden/offline or stale callbacks. The existing
interaction capture owner hosts the memory subqueue even when its latency
capture is disabled; the stall owner is unchanged. Memory consumes a
spare existing idle turn, never replenishes or increases the approved
two-collector/callback/flush quotas (req-qqtn73 as updated by chg-q9hvcn),
and does not start a separate transport request in flight. Pending
immutable transport retry and dirty latency operations have priority;
defer/skip memory honestly if no spare turn. A memory-only admitted page
uses the same bounded owner without latency instrumentation. No DOM/storage scans or
serialize whole payloads at sample time; obtain O(1) counters at owner
transitions and measure native self asynchronously. No always-running
idle animation loop; no work on hot paths beyond existing owner bookkeeping.
Bound native warning/termination counters and clear on source lifetime
change; do not force exit/upload. No retry loops or persistence of samples.

Emit only closed bounded current/peak bucket counts, observation attempts,
unsupported/skipped/dropped/transport coverage, closed breach/streak
counters and a same-workload growth classification through a versioned
local-only aggregate. Separate engine, platform, form factor
(desktop/mobile/tablet/other), container (native/installed/tab), loaded
Web build and supported native build. Byte-source labels are
attributed_os_footprint, native_self_footprint, blink_heap_estimate,
inactive_payload, active_payload, authored_payload, undo_payload and
decoded_pixels_estimate. Owner resource counts use a closed kind enum
(tails, pages, editors, attachments, blob_urls, observers, listeners,
timers, sockets, workers, pending_tasks); no global DOM scan. Use
exact exogenous workload buckets: session metadata count (0–100, 101–500,
501–1,000, >1,000) and visible mode (single conversation, single document,
single code/review, multi-pane, other). These bounded enums plus the
existing bounded build/engine/platform vocabularies define the cohort.
Retained/cache byte weight and object count are *observed values*, never
cohort/reset keys; a leaking cache must not reset its growth evidence.
Field growth within an exogenous bucket is a candidate, not proof that
logical input volume stayed fixed. MiB edges: 16,32,64,96,128,192,256,320,384,512,768,
1024,1536,2048,4096,8192 plus overflow for byte observations. No process IDs,
session IDs, URLs, content, per-object memory or raw native diagnostics
cross this boundary. Use existing authenticated page epoch/sequence and
immutable retry dedup; no persistent profiling identity. Controller admission uses a separate
`client_memory_v1` instrument/label/unit allowlist (bytes `By`, counts
`1`), independent of the latency pilot's seconds-only predicate; old
Controllers do not admit it. Persist memory points in a separate
Hawk-local size/time-rotated store or partition: 30 days, 1 MiB segments,
8 MiB total; daily memory aggregate reports 90 days, 8 MiB total,
1 MiB max/report. Keep separate bounded query scan/response budgets so
memory cannot consume latency's 16 MiB store, eviction budget, point
window or scan deadline. Reports use the existing bounded Clio diagnostic
surface (separate memory section/query), not raw per-page queries.
No external metric egress. Keep the existing overall transport body,
age, retry and page-wide queue/flush bounds. Account coverage for each
source, including missing/unobserved tails.

Compute growth locally from a bounded ring of at most 20 opportunity
records per source over a 90-minute continuously visible/admitted
monotonic-time window (no raw sample series sent). Include misses in the
opportunity denominator; busy/late skips remain skips. Compare first/last
three-valid-reading medians whose middle sample timestamps are at least
60 minutes apart; normalize the delta to one hour. Require a stable
source/build/exogenous-workload cohort and >=12 valid readings, >=80%
eligible opportunities sampled over that span; Controller admits aggregate
verdicts only with >=80% observed delivery and complete, non-conflicting
evidence. End the growth window on hidden/offline/admission/epoch/source
or exogenous cohort change; do not count invisible intervals or reset
because retained memory grew. Insufficient span/coverage is
unknown/observed. Only send fixed growth class (within/breach/unknown)
and coverage, not exact raw values.

Evaluate streaks on the page, not across an orderless histogram. For each
source/epoch/cohort emit one closed steady-streak breach when three
consecutive valid eligible readings exceed its steady hard footprint
ceiling; reset the streak/latch on non-breach, missing/skip or cohort
change. Similarly, a reliable growth breach or a measured peak above its
hard peak ceiling triggers triage. iOS app memory-warning and WebContent
termination are separate events (not necessarily OOM); macOS global
pressure alone is advisory. Approximate live Blink heap is advisory:
a page-local three-reading consecutive streak >512 MiB, observed sample
>768 MiB, or same-workload growth >32 MiB/hour triggers investigation,
not a post-GC release verdict. A single observation >2x the **steady hard**
footprint ceiling (Desktop >1,536 MiB; mobile >768 MiB; native self
>192 MiB) escalates at that observation; delivery still uses the next
allowed idle flush, no hot-path network request.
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
independent runs of 20 identical cycles, each starting with two warm
cycles and at least 10 minutes of warm-up. Each cycle reopens the same
working set of 20 sessions (including one cold and one warm read),
scrolls back and returns to its saved anchor, exercises an equivalent
fixed-payload transient active/background updates and reconnects to the
same authoritative fixture snapshot, pastes/deletes/undos the same
synthetic image workload and retires its authoring view,
opens/closes the same Draft and Code/Review documents, then returns to
the identical logical dataset, visible pane and settled state. No
append-only fixture timeline masquerades as a leak cycle; no reset hook
may clear product caches between checkpoints. Exercise genuine growing
content separately against owner/byte bounds. For **each**
valid run compare post-GC heap and DOM at identical settled baseline/end
checkpoints (delta <=8 MiB and DOM nodes <=5% increase); fail a hard
limit in any run, not merely the worst/median hidden in a distribution.
Run a >=75-minute fixed-state soak (>=10min warm-up + >=65min post-warm,
endpoint midpoint separation >=60min) for the memory contract and
memory-sensitive release changes. Record exact revision,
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

## Design review disposition

Completed Neon High design review `call-h70q9c8c` on the previous draft:
addressed all five high and two medium findings in this revision:
exclusive versus shared Apple/device attribution and native delegate
ownership; feasible timed growth windows; exogenous cohort/reset keys;
local streak/escalation rules; shared page collector quotas with isolated
Controller memory storage; active trim/Undo and preview handoff ownership;
and exact soak/cycle/numeric contract criteria. This is a revised draft,
not Owner approval or a second review verdict.

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:planned — same-build disabled/enabled Chromium and WebKitGTK quiet A/B; physical mobiles and macOS native/Browser footprints separately.
- Verified-by: manual:planned — check live memory coverage, resource counters and breach/growth alerts for loaded Web/native builds over ordinary usage; no claim of full coverage without evidence.
