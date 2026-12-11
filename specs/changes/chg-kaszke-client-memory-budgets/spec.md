# Client resource budgets: memory, CPU, I/O, ownership and evidence

## Context

Owner report, 2026-12-11: the Matrix Desktop client on a 16 GiB MacBook Air
occupied about 7 GB. Is this a leak, an intentionally retained working set,
or WebKit/graphics/process memory? The present observability surface cannot
answer. `web/src/clientRuntimeMetrics.ts` reads Chromium's optional
`performance.memory` only when the Info panel is opened; its storage usage,
quota and cache-bucket count are not RAM. Read-only follow-up on the same Mac at 13:09:51–13:10:51 UTC
(uncontrolled workload, no app interaction): cumulative process CPU
deltas were 2.42s shell (~4.0% of one core), 23.77s launch-correlated
WebContent (~39.6%), 14.06s GPU (~23.4%) and 0.65s Networking (~1.1%).
The latter three remain correlation only, not a verified unique group;
no idle/stream verdict is inferred. The live Clio performance pilot was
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

## Owner direction: maximum useful evidence without UX cost

Collect analytically useful memory, CPU **and I/O** evidence on every supported
client, with source-specific coverage and bounded context. Measurement itself
is a resource consumer: it must yield to input, scroll, streaming, composition,
delivery and app continuity. Unsupported, shared or uncertain evidence remains
valuable as a labeled partial observation, never a fabricated total.

## Options & Trade-offs

| Approach | Decision |
| --- | --- |
| Report browser heap alone or storage quota | Reject: different quantity and WebKit blind. |
| Guess WebContent ownership by name/parent PID, acquire task ports or scan unrelated processes | Reject: incorrect attribution and excessive authority. Permit a capability-checked WebKit PID SPI only in the direct-distribution macOS build; never in iOS or App Store builds. |
| Force reload/GC or globally clear caches at threshold | Reject: hides growth, destroys continuity and can lose local intent. Forced GC is diagnostic-only in isolated Lab. |
| Shared resource ownership/count gates, engine-specific memory/CPU/I/O evidence and bounded capability-negotiated aggregates | Adopt; explicit incomplete coverage when OS/browser does not expose a metric. |

Public API constraints: Apple documents the separate WebContent process
and termination callback (not an OOM-specific signal), and advises measuring
footprint rather than virtual size. The installed macOS 27.2 SDK exposes
`proc_pid_rusage` but the public WKWebView header has no content process ID
API. The owner permits a macOS-only direct-distribution SPI probe; native self measurement alone cannot stand in for the content process. Apple MetricKit supplies daily app metrics and diagnostic events, not a live WebContent meter.
Chromium's Measure Memory API is an asynchronous implementation-specific
estimate that needs cross-origin isolation; do not change product isolation
headers merely to obtain memory readings. Sources: [Apple memory
measurement](https://developer.apple.com/documentation/xcode/gathering-information-about-memory-use),
[WebContent termination](https://developer.apple.com/documentation/webkit/wknavigationdelegate/webviewwebcontentprocessdidterminate%28_%3A%29),
[Measure Memory draft](https://wicg.github.io/performance-measure-memory/),
[Chromium measurement guidance](https://web.dev/articles/monitor-total-page-memory-usage),
[Long Animation Frames](https://developer.chrome.com/docs/web-platform/long-animation-frames),
[MetricKit](https://developer.apple.com/documentation/MetricKit),
[OTel process metrics](https://opentelemetry.io/docs/specs/semconv/system/process-metrics/),
[OTel system metrics](https://opentelemetry.io/docs/specs/semconv/system/system-metrics/),
[OTel HTTP metrics](https://opentelemetry.io/docs/specs/semconv/http/http-metrics/).

The server-side resource telemetry task owns Controller/Machine/worker/host
instrumentation separately. Its brief uses OTel process.*, system.*,
network.*, db.*, and matrix.* app-level naming. Keep one shared semantic
dictionary and closed common attributes; do not edit its in-flight files
or duplicate its server metrics. Resolve shared naming/units before either
implementation emits a common instrument (req-cm6m08).

## Decision & Invariants

The standard is a **product resource budget**, not an OS jetsam limit, JS allocator
limit, or permission to use all available RAM. Proposed initial values below
are deliberately lower than the measured Desktop resident footprint; they
are goals to optimize toward, not assertions of current conformance.
MiB = 1,048,576 bytes. CPU percentages use 100% = one logical CPU core. A budget breach triggers attribution, not a reset.
Retain the five existing independent verification tracks (req-0nj8ry,
req-msws1v, req-3hc0rg, req-9f6aka, req-qqtn73, req-cwqqab); add a separate
resource contract rather than changing the in-flight idle delivery spec.

## Migration / Compatibility

1. Baseline and bounded deterministic guards: fixed synthetic workloads,
   resource owner inventory and retention diagnosis. Land independently
   proven, existing-contract corrections with fail-before/pass-after
   tests; use this package for new retention/eviction contracts.
2. Introduce typed numeric memory, CPU and I/O budgets, count/weight limits and isolated resource
   Lab. Attribute each failing workload, implement one owner fix at a time,
   preserve equivalent visible and recovered content, and repeat until the
   release targets hold. No unapproved deletion or durable schema changes.
3. Add a versioned client-resource capability, Controller admission, bounded
   local Clio aggregation/report and explicit coverage first (new capture
   off). Web emission and per-device Info/observability thereafter; old
   Controller or bridge means no emission for its unsupported source.
   Reuse the accepted idle delivery/transport contract after the separate
   chg-q9hvcn change is integrated; do not fork or edit its open package.
   Resource evidence is a bounded subqueue of the existing interaction capture owner,
   not a third page collector, callback quota or flush owner. Keep its local
   observation store and query budgets separate from latency evidence.
   Validate on exact same-build quiet off/on Chromium and WebKit runs before
   admitting field capture; roll back using the live resource kill switch.
4. Implement the Apple native sampler/event bridge within this approved
   change, with separate direct-distribution macOS and public-API iOS
   builds. Verify identity, availability, cost and non-privileged access on
   supported OS versions. macOS may use the WKWebView process-ID SPI
   only in its notarized non-App-Store build. No Machine/worker changes.
   On iOS use public APIs and MetricKit; do not read WebContent by PID.
   Require exact successful build and notarized/distribution receipts for
   macOS, and exact successful archive plus App Store Connect/TestFlight
   upload receipts for iOS. Source/simulator checks do not prove release.
   Physical iPhone/iPad and Desktop WebKit acceptance remain mandatory;
   shared Safari/PWA acceptance uses measurable criteria with gaps explicit.
5. Verify live cohorts against the exact loaded Web and native builds over
   1–7 days. Keep incomplete or breached cohorts open until measured; neither
   absence of a warning nor Chromium alone proves Mobile/WebKit acceptance.
   Recalibration, raised limits, new collection scope or a retention change
   that affects durable intent requires review of the ensuing normative delta.

The Living Spec targets are deliberately split at integration: source
semantics and CPU/memory budgets (req-cm6m01/02/06), ownership and
deterministic verification (req-cm6m03/05), capture/overhead
(req-cm6m04/07), and client I/O/dictionary (req-cm6m08). Keep stable IDs;
manually integrate the approved additions into their mapped target files
before Vasco close, rather than folding all additions into one oversized
Living Spec.

## Delta

### ADDED req-cm6m01: Client memory and CPU sources and coverage are explicit

Keep separate series for OS-attributed physical footprint (including
compressed dirty memory), native self footprint, browser-estimated JS heap,
and application-owned payload weights/counts. Never use virtual size,
RSS alone, disk caches or quota as a substitute. A whole-client process
measurement covers one Matrix window/page and its attributable allocated
renderer/GPU/network services; record the OS attribution method, no double
counting of shared charges, and mark a nonexclusive or partial group as
incomplete. Never attribute processes merely by executable name or process
birth time. Lab forced-GC heap and ordinary field heap are distinct metrics.

Native production memory/CPU sources, separately labeled (I/O sources follow in req-cm6m08):

| Platform | Memory sources | CPU and diagnostic sources |
| --- | --- | --- |
| macOS direct native shell | Own task_info(TASK_VM_INFO) phys_footprint; owned WKWebView WebContent ri_phys_footprint via proc_pid_rusage(RUSAGE_INFO_V4); GPU/Networking separately labeled shared in authorized Lab, unavailable in production absent verified scoped public attribution | Own cumulative user+system rusage/task CPU and WebContent ri_user_time+ri_system_time; shared helper series separate under the same restriction |
| iOS/iPadOS native | Own phys_footprint, public os_proc_available_memory headroom, app memory warnings; WebContent footprint unavailable | Own CPU; WebContent termination and MetricKit app-scope daily peak memory, cumulative CPU, foreground/background time, responsiveness/hangs and typed crash/CPU/memory diagnostic counts/durations |
| Any WebKit page / Safari / PWA | Owned cache/attachment/Blob/URL bytes, decoded-pixel estimates, bounded mounted DOM/CM6/transcript-row counts | Existing stall attribution; unclean-reload candidate with preceding available estimates, not an OOM verdict |
| Blink | Same owned resources; optional performance.memory estimate and measureUserAgentSpecificMemory only when already supported/isolated and acceptance proves its cost | Existing stalls and Long Animation Frames duration/blocking/script-vs-render categories; not process CPU |

macOS may obtain the currently owned WKWebView PID by capability-checked
`_webProcessIdentifier` SPI. A supported scoped OS attribution source may
replace it only after feasibility and acceptance; no additional private
helper-discovery API or system-wide scan is authorized.
The SPI is compiled/linked only for the directly distributed macOS build,
never App Store or iOS builds. Resolve it on the owned view in an idle
turn, then sample off the UI thread. Fence PID reuse, view navigation,
process birth/exit and generation; verify the same live identity before
and after reading rusage. No guessed attribution from name, launch time
or PPID, no task-port acquisition, elevated helper, unrelated-app scan or
arbitrary page-selected PID. Shared GPU/Networking are not included in a
unique total; their production source stays unavailable unless a scoped
public OS relationship is verified. Lab/Instruments can report shared
helper charges separately. Missing or shared attribution makes total
incomplete.
Unsupported selector, denied sample, stale identity or missing field
returns unavailable/partial, never a fabricated zero.

All native resource bridge handlers obey req-n9s002: trusted configured
Matrix origin, main-frame-only, scoped Tauri capability, no opaque
subframe or arbitrary page-selected process/read/clear authority. Bind
to live authenticated admission and a local principal/dataset generation.
Use supported public native APIs on iOS. Observe
webViewWebContentProcessDidTerminate through Wry-compatible delegate
forwarding without replacing existing navigation/IPC admission. Record
coarse event time, closed context and most recent valid estimate with age;
unknown when missing. Termination is not necessarily memory-related.
Subscribe through public MetricKit: use MXMetricPayload/MXDiagnosticPayload
on older supported OSes, MetricReport/DiagnosticReport on iOS 27+ where
available. Upload sanitized scalar/count/histogram summaries of reports,
not raw JSON, stack trees, paths or identifiers. Preserve OS reporting
interval and mixed-build/unknown status; daily app metrics do not prove
per-page CPU or WebContent memory. macOS system-wide pressure and iOS
headroom are advisory, not measured renderer footprint.

For WebKit page recovery maintain one bounded sessionStorage epoch marker
with coarse previous valid estimate/context, written at idle. Background/
pagehide (including bfcache) marks suspended, never assumes clean exit;
pageshow restores active without taking a new sample. Only explicit
sign-out or known app-controlled clean navigation/reload retires it.
An unclean reload/navigation with prior active/suspended marker is a
**candidate**, not proof of process kill; absent marker or unavailable
storage is unknown. Do not force reload.
For Blink, distinguish legacy approximate heap from separately negotiated
agent-specific memory. Do not change isolation headers or force collection
to acquire it. LoAF evidence reuses the existing admitted live LoAF owner and a bounded
ring of summaries (never the finite page-lifetime buffered history as
a sliding window). If that owner is not already installed/admitted, report
LoAF unavailable on resource-only pages. No additional observer callback
on input/stream paths, raw URL/function or script-body attribution. Classify only closed own-script/render/
other/unknown categories; shared/worker CPU is not inferred from LoAF.

Developer-authorized isolated Instruments/xctrace or browser tools may
observe disposable process sets; no increased authority ships. Report
per-source coverage, measured and advisory metrics separately. Shared
Safari/PWA group footprint/CPU is unavailable unless exclusive OS evidence
exists; physical device-flow acceptance and proxy counts remain required.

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

Define `contracts/client-resource-budgets.json` and named memory/CPU/I/O
Lab/CI/device/prod checks matching this table. Map its path and the new
Living Spec to the relevant Vasco areas on integration; split the living
requirements into focused resource-source, ownership and evidence modules
without changing normative IDs if needed for repository bloat limits; preserve the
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

### ADDED req-cm6m04: Continuous resource evidence is bounded and capability negotiated

Use typed, live Service setting `telemetry.client_resource_scopes`: a
unique subset of desktop-blink, desktop-webkit, mobile-webkit (tablet
included), empty by default (off), all three for all. A closed, unique
scope/source disable list `telemetry.client_resource_disabled_sources`
(default empty, <=64 pairs) independently removes a source without
removing its other cohorts. Existing configuration authority exposes
scoped AI discovery/read/apply; AuthStatus projects current admitted
scope/source capability. This kill switch does not enable or widen
the latency pilot.
Require live principal-bound `client_resource_v1` admission and explicit
surface/source capability, not a cached status or implicit scope expansion.
Offer at most one resource sample per eligible page per five minutes
(small positive jitter), one sample/native read in flight. JS and SPI view
lookup only idle and foreground; native measurements/report parsing may
run off the UI thread on background-safe paths when the app is already
awake and admitted, without waking a hidden/suspended page. Skip
input/scroll/composition/streaming or stale main-thread callbacks. Reduce
cadence under load as defined in req-cm6m07; record skips and unknown
coverage. The existing
interaction capture owner hosts the memory subqueue even when its latency
capture is disabled; the stall owner is unchanged. Resource sampling consumes a
spare existing idle turn, never replenishes or increases the approved
two-collector/callback/flush quotas (req-qqtn73 as updated by chg-q9hvcn),
and does not start a separate transport request in flight. Use separate
latency/resource pending envelope families within the one owner, never
mix them in a batch. Existing pending latency retry and dirty latency
operations have priority even over a queued resource retry; resource
backoff may not block them. Preserve immutable retry identity and the
overall queue/body/age/flush limits. A resource 400/403/refusal, old
Controller rollback or disabled scope purges only affected resource
pending envelopes and disables those sources, never stops latency capture;
latency refusal likewise does not disable separately admitted resources.
Fence an already-sent result to its original admission epoch; no replay
after disable. Defer/skip resources honestly if no spare turn. A resource-only admitted page
uses the same bounded owner without latency instrumentation. No DOM/storage scans or
serialize whole payloads at sample time; obtain O(1) counters at owner
transitions and measure native self asynchronously. No always-running
idle animation loop; no work on hot paths beyond existing owner bookkeeping.
Bound native warning/termination counters and clear on source lifetime
change; do not force exit/upload. No retry loops or persistence of raw samples. A native-only bounded queue of sanitized MetricKit summaries/termination events may survive a page/process restart (see req-cm6m07), never an unauthenticated transport.

Emit only closed bounded current/peak bucket counts, observation attempts,
unsupported/skipped/dropped/transport coverage, closed breach/streak
counters and a same-workload growth classification through a versioned
local-only aggregate. Separate engine, platform, form factor
(desktop/mobile/tablet/other), container (native/installed/tab), loaded
Web build and supported native build. Byte-source enum: attributed_os_footprint,
native_self_footprint, native_webcontent_footprint, shared_gpu_footprint,
shared_network_footprint, ios_headroom, blink_heap_estimate,
blink_agent_memory_estimate, inactive_payload, active_payload,
authored_payload, undo_payload, blob_payload, decoded_pixels_estimate.
CPU source enum: native_self_cpu, native_webcontent_cpu, shared_gpu_cpu,
shared_network_cpu, exclusive_group_cpu; proxy sources loaf_duration,
loaf_blocking, main_thread_stall. MetricKit report source and event groups
are separate from interval samples. Owner count kind enum: tails, pages,
editors, attachments, blob_urls, observers, listeners, timers, sockets,
workers, pending_tasks, mounted_dom_nodes, transcript_rows. Derive counts
at existing owner boundaries; mounted DOM counts are known-owner counts
with lower-bound/unknown coverage unless exact ownership already exists.
No production DOM scan or extra streaming observer; complete DOM node
count belongs to isolated Lab/CI. Use
exact exogenous workload buckets: session metadata count (0–100, 101–500,
501–1,000, >1,000) and visible mode (single conversation, single document,
single code/review, multi-pane, other). These bounded enums plus the
existing bounded build/engine/platform vocabularies define the cohort.
Attach context to sample/report aggregates: open transcripts (0,1,2–4,5+),
uptime (<10min,10–59min,1–6h,>=6h), foreground/background/mixed/unknown,
low-power on/off/unknown, thermal nominal/fair/serious/critical/unknown
where public sources provide it, network path/interface and constraints
(req-cm6m08), and workload phase idle/streaming/typing/mixed/unknown. Context is closed, no device fingerprint, session IDs or paths.
Growth reset key stays source/build/exogenous session-count/visible-mode;
open-transcript count is an observation (never retained-cache reset),
uptime/power/temperature and measured retained counts do not erase growth.
Use primary histogram cohort source/engine/platform/form factor/container/
Web+native build, phase and bounded exogenous workload. Other context is
a bounded marginal count per named dimension, not a cross-product or
additional histogram fan-out. If a query needs an unavailable joint
distribution, report unavailable, never synthesize it from marginals.
Keep <=64 active primary series per page per aggregate window, with
bounded marginal enums, explicit overflow/coverage and no eviction of
latency evidence. Keep foreground/background CPU intervals and
mixed/unknown state separate.
Retained/cache byte weight and object count are *observed values*, never
cohort/reset keys; a leaking cache must not reset its growth evidence.
Field growth within an exogenous bucket is a candidate, not proof that
logical input volume stayed fixed. Byte histogram boundaries use integer **bytes**, not MiB on the wire:
small I/O edges 0,256,1024,4096,16384,65536,262144,1048576,4194304,
then 16,32,64,96,128,192,256,320,384,512,768,1024,1536,2048,4096,8192
multiplied by 1,048,576; use relevant closed subsets per instrument.
Counts use 0,1,2,4,8,16,32,64,128,256,512,1024,4096,16384,65536;
duration seconds use .001,.002,.005,.01,.016,.02,.05,.1,.25,.5,1,
2,5,10,30,60,300,900,1800,86400; fractions 0,.01,.05,.1,.25,.5,.75,1;
core-percent has req-cm6m06 edges. All have overflow, finite maxima
and exact extrema where supported; no fabricated percentile in overflow.
Registry declares each allowed subset, unit, temporality and source
numeric ceiling (bytes <=2^40; counts <=2^32; seconds <=2^24 for OS
report totals; ordinary duration <=86400; fractions <=1; core-percent
<=12800). Above-ceiling or nonfinite input is unavailable/overflow
with explicit coverage, never a silently clamped pass. No process IDs,
session IDs, URLs, content, per-object memory or raw native diagnostics
cross this boundary. Use existing authenticated page epoch/sequence and
immutable retry dedup; no persistent profiling identity. Controller admission uses a separate
`client_resource_v1` instrument/label/unit allowlist (bytes `By`, counts/fractions `1`, CPU and
duration seconds `s`, core-percent `%`), with resource-specific bounds
without weakening the latency decoder; old
Controllers do not admit it. Persist resource points in a separate
Hawk-local size/time-rotated store or partition: 30 days, 1 MiB segments,
8 MiB total; daily resource aggregate reports 90 days, 8 MiB total,
1 MiB max/report. Keep separate bounded query scan/response budgets so
resource evidence cannot consume latency's 16 MiB store, eviction budget, point
window or scan deadline. Reports use the existing bounded Clio diagnostic
surface (separate Client Resources section/query), not raw per-page queries.
No external metric egress. Keep the existing overall transport body,
age, retry and page-wide queue/flush bounds. Chunk summaries on the same
idle turns: <=2 KiB per native summary, each resource request <=8 KiB
body and total wire <=4 KiB per awake minute averaged over >=5min,
including retries/envelope. Never exceed the existing 24 KiB hard
transport body cap; no catch-up burst. Account coverage for each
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
change. A verified macOS native_webcontent_footprint alone or nonoverlapping
self+WebContent lower-bound sum exceeding Desktop thresholds proves a
breach/2x escalation even with unavailable shared helpers; a partial
measurement never certifies a whole-client pass. Similarly, a reliable growth breach or a measured peak above its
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

### ADDED req-cm6m06: CPU has platform-specific budgets and honest interval semantics

CPU cost is cumulative **user + system CPU seconds** / monotonic elapsed
wall seconds × 100; 100% is one logical core, may exceed 100% on multicore.
Convert OS units explicitly. Pair only same process birth, generation,
source/build and complete interval; reject negative/reset counters, sleep,
process replacement or mixed phase as unknown for phase-specific verdicts.
Sample endpoint deltas, not instantaneous ps percentages or unrelated
system load. Sum only unique attributable processes; never add native
self twice or charge a shared GPU/Networking total to one app. Report
those helpers separately when known. Daily MetricKit CPU and proxy
duration are distinct from interval CPU.

Initial budgets (proposed engineering targets, not measured compliance):

| Platform / exclusive measured source | Idle target / hard | Sustained stream target / hard |
| --- | ---: | ---: |
| Desktop native attributable process set / exclusive browser renderer group | 2% / 5% | 30% / 60% |
| iPhone/iPad attributable process set / exclusive renderer where device tools permit | 1% / 3% | 20% / 40% |
| Apple native shell self, separately | 0.5% / 2% | 3% / 8% |

Rationale: an idle client must relinquish a core and minimize battery/
thermal cost; sustained rendering must leave substantial core capacity
for input and native work. These are intentionally conservative initial
single-core-normalized goals. Calibrate with exact physical device/model/
OS/build evidence before field admission; no silent threshold raise.
Keep thermal/low-power cohorts visible; compare like workloads.

Use >=5 min settled foreground idle and >=5 min fixed-rate sustained
stream epochs (500-session reference plus existing 32-busy stress,
record exact fixture event rate/bytes) on physical devices and isolated
browser/native Lab. Divide each into >=60s valid contiguous windows;
median must meet target on reference, p95 and every valid window must
remain <= hard on both workloads. Record background separately; no
idle pass from hidden/suspended time. Use external process accounting
in Lab to avoid the observer changing workload. UI proxy budgets remain
the existing PERF-LAB/DEV/PROD contracts: no conversion of stalls or
LoAF into OS CPU. Shared PWA/Safari without an attributable renderer
gets proxy/device-flow verdict only, not a CPU pass.

Field cumulative deltas may span streaming. Phase-pure verdicts require
continuously same phase, known coverage and >=60s interval, from
off-main-thread native safe endpoints using already verified identity
(with no UI-thread lookup during streaming), or admitted idle endpoints.
Idle-gated intervals spanning a stream are mixed, not a streaming pass.
Publish mixed/unknown distinctly; mixed CPU >2x the larger applicable
idle/stream hard ceiling triggers advisory triage. Lab/device phase-pure
streaming receipts remain mandatory. A verified macOS WebContent CPU
or unique self+WebContent lower bound over the applicable Desktop
hard ceiling is a breach (or 2x escalation), never a whole-client pass. Use fixed core-percent histogram
edges 0.5,1,2,3,5,8,10,20,30,40,60,100,200,400 plus overflow.
Three consecutive valid same-phase over-hard intervals (local streak;
missing resets) or any >2× phase hard ceiling flags triage. Daily OS
reports are advisory and separately aggregated; no inference of
continuous foreground intervals from OS reporting period.

- Verified-by: manual:planned — CPU interval fixtures, quiet isolated and physical device CPU receipts, coverage and alert tests.

### ADDED req-cm6m07: Observation overhead is itself a release budget

No added sampling/serialization/DOM traversal/bridge call on input,
scroll, IME, streaming or navigation hot paths. Only bounded O(1)
counts and existing-operation timestamp/byte-length accounting in
already-executing owners may be needed; where a duration needs a clock
pair, prove the incremental cost under the same A/B gate or mark that
source unavailable. No extra encoding, parse, cloning or I/O.
Existing O(1) ownership bookkeeping may maintain counters; optional idle work rechecks priority
and cancels/suspends before the next slice. Do not add an independent
flush/observer loop. Native read/MetricKit mapping and aggregate
serialization run off UI thread; only capture bounded owned view identity
and transfer a small typed result in an existing idle turn. Native
background-safe work must not wake suspended apps. If thermal serious/
critical, low-power or recent stalls/busy idle misses, double next
interval (5,10,20,40 minutes max); reset gradually after two quiet
eligible opportunities. Explicitly label backoff/skips, no catch-up burst.
Unsupported expensive memory APIs or unbounded DOM/LoAF capture stay off.

Deterministic counts: one sample/read in flight, <=20 opportunity records
per source and fixed enums, no more than existing idle callbacks/flushes,
no production DOM traversal. The existing admitted LoAF owner may keep
at most 32 newest bounded scalar summaries with dropped counter;
resource reads at idle, no stale buffered reread, no raw entries or
new observer on independent resource-only pages. At most 32 sanitized
native report/event summaries and 64 KiB total in a native-local queue,
max age seven days, partition by admitted scope/build and opaque local
principal/dataset generation issued only on live trusted main-frame
admission; on overflow retain
explicit dropped counts, no duplicate replay or orphaned raw report.
Bind delivery to live authorized page/principal, clear on sign-out/
dataset change or disabled scope; queued offline/old principal data
cannot cross into another principal. An OS report spanning an unknown
or changed principal/admission interval is not attributed to the newly
signed-in owner: omit it from principal-scoped upload and mark report
coverage unavailable. Do not store raw lifecycle identity in telemetry. No raw diagnostics persist/upload.
Reuse immutable submission and dedup receipts; bounded retry, no new
background wake. A killed lifetime leaves an unknown tail.

| Same-build observer cost (on minus off) | Target | Hard acceptance |
| --- | ---: | ---: |
| Additional exclusive process CPU, each idle/stream cohort | <=0.25 core-percent points | <=0.5 points |
| Additional settled measured footprint/heap at matched workload | <=2 MiB | <=5 MiB |
| Main-thread own idle slice | p95 <=1 ms | no slice >=4 ms |
| Additional resource evidence transport (including retries/envelope), per awake admitted page-minute across >=5 minutes | <=1 KiB/min | <=4 KiB/min |
| Additional synchronous localStorage writes on typing/scroll/stream paths | 0 | 0 |
| Added long tasks >=50 ms, lost input/scroll anchors, blank/flicker, native UI/main-thread sampling during interaction | 0 | 0 |

Prove paired same-build off/off control and off/on with >=5 paired trials and existing
quiet-window browser gates on Chromium and WebKitGTK; include native
macOS/iOS on physical devices, test sampling success, backoff/hidden,
pressure and OS report availability separately, measure observer overhead
with external accounting and explicit observer-owned CPU/allocation
instrumentation. Preserve existing paired latency/long-task thresholds
(stricter bound wins). For noisy whole-process CPU/memory, retain every
valid pair, require off/off p95 absolute paired noise <=0.25 core-percent
points and <=2.5 MiB (else invalid, not a pass), then median on-minus-off
<= target and median plus off/off noise bound <= hard. No silent bound
raise or cherry-picked rerun. Deterministic hard invariants (slice >=4ms,
added long task, lost input/anchor, flicker, interaction sampling, added
sync write) fail any trial. Invalid/noisy receipts rerun.
Keep product resource verdict and observer overhead verdict distinct.
No field activation before both valid existing timing A/B and resource
overhead acceptance on its admitted platform/source; disable only the
offending source/scope if it fails, report coverage. Measure actual app experience, not only observer callback timing.
Include observer transport and native report-queue persistence in I/O
accounting; no added probe request, no write of a raw sample series.
At most one bounded <=256-byte sessionStorage epoch marker update per
idle/lifecycle opportunity, no localStorage traffic from the observer.
Native sanitized queue persistence <=64 KiB plus bounded envelope per
accepted batch, at most one flush per five awake minutes, except no
forced write on suspend/termination; unknown tail remains honest.

- Verified-by: manual:planned — deterministic scheduling/queue/ownership tests, quiet paired browser and native resource overhead receipts.

### ADDED req-cm6m08: Client I/O evidence uses passive ownership boundaries and common names

**WebSocket and HTTP.** Measure application messages (not TCP/WebSocket
fragmentation or control frames the browser cannot observe), directions,
known payload byte lengths and closed message categories at existing
send/receive serialization/parse boundaries. Use only already known
encoded bytes or binary byteLength; text UTF-16 weight if exact UTF-8
length is unavailable, labeled estimate. No new encode, parse, clone,
per-message allocation, packet capture or payload retention for metrics.
Use fixed protocol category enum: lifecycle/control, heartbeat, bootstrap,
session metadata, transcript/update, delivery/sync, tool/task, other;
map only from already decoded known types, unknown to other. Observe
existing application ping/pong/probe RTT, reconnect count, cause
(offline, transport error, close, timeout, explicit reconnect, unknown),
duration and bootstrap admitted bytes/time/completion; partial/failed
bootstrap separate. No new probe, retry, reconnect or traffic for
measurement. Sample existing pending send depth/known byte weight and
WebSocket.bufferedAmount at safe idle turns; never count a sampled
maximum as an actual peak or cap/drop a durable send to meet telemetry.

Reuse the passive PerformanceObserver Resource Timing owner; consume
at most 32 entries per idle opportunity, bounded callback work, report
buffer/coverage loss. Record transferSize, encodedBodySize, duration,
available DNS/connect/TLS/request/TTFB/response phases and
nextHopProtocol in closed h1/h2/h3/other/unknown cohorts. Redaction,
missing phase, connection reuse, unsupported timing or zero transfer
are not proof of cache hit. SW involvement and cache hit/miss use
explicit delivery evidence or existing SW lookup outcome counters;
never infer hit solely from transferSize or workerStart. Match only
known bounded request classes (bootstrap, history, attachment, code/
review, metadata, shell asset, other); no raw resource names, URL,
query, header, IP, host or bodies retained. No extra HTTP fetch.
Record browser cache/Service Worker (SW) hits, misses, stale/fallback/
unknown separately at existing SW decisions. SW shared counters are
one build/epoch-scoped owner, not replicated per page; attribute a
page only with existing owner evidence, otherwise shared/incomplete.
CacheStorage size from existing manifest/size metadata or supported
storage estimate usageDetails.caches, not body reads or cache walks.

**Browser storage.** Measure localStorage writes/count, logical UTF-16
key/value bytes and synchronous duration around the actual existing
set/remove operation (not disk write bytes); no value/key contents or
extra serialization. Measure IndexedDB transaction count, known logical
read/write bytes (unknown if no cheap existing length), admission wait
and native terminal complete/abort/error latency by mode and bounded
owner class. Do not use IDB request success as commit evidence, add an
await within a transaction, retry a committed mutation, weaken the
strict outbox barrier or introduce a new connection/lease. Use the
existing state-sync-idb owner terminal path (req-rp93va, req-2gefm1,
req-4hwrbe, req-z9prpc); failures mapped to closed categories, no raw
exception. Distinguish browser owner bytes from OS physical I/O.
Offer storage.estimate() at most once per 30 awake minutes in an
already admitted idle slice, one read in flight; usage/quota are disk
estimates, not RAM. OPFS if used: existing owned read/write operation
counts, known bytes and completion/error, no new OPFS store, scans,
benchmark or background writes. Report unsupported/not-used explicitly.

**Native/platform.** Extend the same macOS rusage V4 snapshot for
verified app and WebContent identities with ri_diskio_bytesread/
ri_diskio_byteswritten (OS-accounted cumulative bytes, not logical
IDB or HTTP bytes); separate shared GPU/Networking and unavailable
sources. iOS own process public supported rusage disk counters only,
no WebContent PID and no guessed conversion of block operations to
bytes. Delta counters use req-cm6m06 identity/epoch/interval fences.
MetricKit public versioned reports additionally admit available disk
I/O, network transfer, CPU, memory, app responsiveness/hangs,
animation/hitch ratio, app launch and cellular condition metric
groups (legacy MXDiskIOMetric, MXNetworkTransferMetric, MXCPUMetric,
MXMemoryMetric, MXAppResponsivenessMetric, MXAnimationMetric,
MXAppLaunchMetric, MXCellularConditionMetric or public successors).
Do not treat daily app-scope, mixed-build metrics as per-WebContent/
page/transport observations. Sanitize to bounded counts, durations,
byte/ratio buckets and coarse report-age/build scope only; no raw
diagnostics or cell/network/device identities. Native public thermal,
low-power and NWPathMonitor latest path snapshot uses closed interface
type (wifi, wired, cellular, loopback, other, unknown), constrained/
expensive yes/no/unknown. No active network probes, SSID, interface
name, IP, location or persistent device fingerprint. Blink optional
navigator.connection effectiveType, saveData, coarse advisory RTT/
downlink buckets at idle; not measured throughput or actual socket RTT.

**Shared semantic dictionary.** Coordinate with the separate server
resource telemetry owner before code emission. Use pinned OTel semantic
conventions for real OS metrics and attributes with matching types/units:
process.cpu.time (s, cpu.mode user/system), process.disk.io (By,
disk.io.direction read/write), process.network.io (By, network.io.direction
receive/transmit) only when actually OS measured; system.* reserved for
host-wide OS measurements, never client page proxies. Use OTel
process.memory.usage/virtual only with their actual quantity; Apple
physical charge including compressed memory is a distinct
matrix.process.memory.footprint (By), not silently pooled with RSS.
Use process.cpu.utilization only for the semconv all-available-CPU
normalized ratio (1), matrix.client.cpu.core_percent (%) for the
one-core budget. http.client.request.duration (s) only for equivalent
full HTTP durations, Resource Timing's distinct phases/body/transfer
estimates under matrix.client.http.*. network.transport and
network.protocol.name/version only where semantically available;
logical direction is matrix.direction (in/out), not OS io direction.

App-level measurements have fixed matrix.client.* names, not aliases
of process/system/db quantities:

Each listed suffix is appended to the **exact prefix** in its row.
Bytes are By, durations s, counts 1, core-percent %, fractions 1.
Counter-like totals are nonnegative deltas over a fenced interval;
instantaneous backlog/usage are sampled gauges, durations histograms.
The local aggregate encoding remains bounded and explicitly typed.

| Exact prefix | Byte suffixes | Count suffixes | Duration suffixes / other |
| --- | --- | --- | --- |
| matrix.client.ws. | payload.bytes, backlog.bytes, bootstrap.bytes | messages, backlog.messages, reconnect.count | rtt, reconnect.duration, bootstrap.duration |
| matrix.client.http. | transfer.bytes, encoded_body.bytes | — | phase.duration |
| matrix.client.cache. | storage.bytes | requests | — |
| matrix.client.storage.local.write. | bytes | count | duration |
| matrix.client.storage.idb. | bytes | transactions, failures | duration |
| matrix.client.storage. | usage, quota | — | — |
| matrix.client.storage.opfs. | bytes | operations, failures | duration |
| matrix.client.memory. | payload.bytes | — | — |
| matrix.client.resource. | — | count | — |
| matrix.client.cpu. | — | — | core_percent (%) |
| matrix.client.loaf. | — | — | duration, blocking |
| matrix.client.native.report. | memory.bytes, disk.bytes, network.bytes | event.count | cpu.time, hang.duration, launch.duration, hitch.ratio, cellular.condition.ratio |
| matrix.client.native.event. | — | count | — |

Common resource attributes: service.name, service.version, os.type
and closed matrix.component (client/controller/machine/worker/host),
matrix.resource.source and matrix.resource.coverage (complete/partial/
unsupported/unknown), plus shared standard cpu.mode and I/O direction
where applicable. Client-only context uses matrix.client.surface,
container, engine, build, native_build, workload and the closed
enums in req-cm6m04. No per-process PID or per-session user metric label.
Use standard instruments only with matching aggregation semantics;
bounded local histogram/count projections are typed matrix.client.*
aggregate instruments with a fixed canonical source/metric enum,
not a standard monotonic counter emitted as a histogram. Retain
one name/type/unit/label registry across client/Server; if the other
task changes a shared name, coordinate before integration, never ship
two meanings under one name. This change does not publish host telemetry.

**Initial I/O budgets and workload.** These are proposed resource
engineering ceilings, not guarantees on arbitrary networks/storage.

| Fixed reference measurement | Target | Hard ceiling |
| --- | ---: | ---: |
| Settled idle, 500 retained sessions, no active agents/user edits/bootstrap/reconnect: logical WS payload both ways per awake minute | 16 KiB | 64 KiB |
| Same idle interval: application WS messages both ways/minute | 12 | 60 |
| Typing fixture 2,048 UTF-16 char starting draft, 120 single-char edits over 60s, no send/save: localStorage logical write bytes/minute | 256 KiB | 1 MiB |
| Same typing fixture: logical localStorage write count/minute | 12 | 120 |
| Same typing fixture: synchronous write p95 | 2 ms | 5 ms |
| Quiet fixed 4 KiB IDB read/put transactions, measured to native terminal | p95 20 ms | p95 50 ms |
| Reference idle/stream: added observer transport bytes (req-cm6m07) | 1 KiB/min | 4 KiB/min |

Rationale: no idle traffic churn, no write amplification on the typing
path and small durable transactions should not block prompt feedback.
Any sync write >=16ms in the quiet typing fixture is an additional
hard fail; unexpected IDB failures fail the fixture. Measure exact or
labeled conservative logical byte weights, not guessed wire/disk bytes.
Use >=5min settled idle, >=5 paired 60s typing trials and >=20
transactions per mode/size cohort, fixed browser/version/device. Require
targets for reference, no hard violation in valid trials; test stress
with separate larger payload cohorts. Explicit send/save/durable
transactions always take precedence; never throttle, coalesce across
commit barrier, drop authored data or skip work just to meet a budget.
Persistent WS backlog (three valid idle observations >256 KiB or nonzero
pending send after fixture settles) triggers attribution, not a discard.
Network RTT/HTTP/MetricKit/disk I/O on real uncontrolled devices are
advisory cohorts with coverage and trend, not arbitrary latency
guarantees. For field budget breaches use closed local streak/count and
known denominator rules; no pooled hidden/mixed intervals. Report all
valid I/O sources and gaps in Info/Clio alongside memory, CPU and
observer cost; no separate unbounded series or external client export.

- Verified-by: manual:planned — deterministic message/storage/transaction/SW owner accounting with absence/coverage, no payload retention, native API compatibility and quiet paired CPU/I/O overhead acceptance.

## Design review disposition

Completed Neon High design review `call-h70q9c8c` on the previous draft:
addressed all five high and two medium findings in this revision:
exclusive versus shared Apple/device attribution and native delegate
ownership; feasible timed growth windows; exogenous cohort/reset keys;
local streak/escalation rules; shared page collector quotas with isolated
Controller memory storage; active trim/Undo and preview handoff ownership;
and exact soak/cycle/numeric contract criteria. The completed CPU-scope Neon High review `call-zymd5v1t` (superseded
pre-I/O snapshot) found six high, six medium and one low findings.
This revision addresses principal-bound native bridge/queue, mixed CPU
and partial WebContent breach evidence, transport-family isolation,
bounded live LoAF/owner counts, independent scope/source control,
cohort cardinality, unit/body bounds, A/B noise calibration, recovery
markers and living-spec split. The expanded I/O review remains separate.
This is a revised draft,
not Owner approval or a second review verdict.

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:planned — same-build disabled/enabled Chromium and WebKitGTK quiet A/B; physical mobiles and macOS native/Browser footprints separately.
- Verified-by: manual:planned — check live memory/CPU/I/O coverage, resource counters and breach/growth alerts for loaded Web/native builds over ordinary usage; no claim of full coverage without evidence.
