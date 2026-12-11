# Client resource budgets and optional signed resource Providers

> Coordinated optional-Provider review candidate. The owner superseded
> the earlier approval digests; this revision is not an approval
> candidate until the requested Neon High re-review and disposition.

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

## Owner direction: optional resource Providers, maximum value without UX cost

The owner superseded the prior mandatory resource-telemetry design on
2026-12-11. CPU, memory and I/O resource observation beyond what Matrix
needs to operate must be **optional signed Matrix Plugins**. Collect useful
evidence on supported clients only with an explicitly installed, enabled,
compatible Provider. Core retains product correctness, resource-lifetime
ownership, existing self-healing/connection/delivery/failure and
responsiveness signals, the minimal shared Provider extension point,
bounded delivery/admission and unified query/UI. None depends on an
optional Provider. Observation must yield to input, scroll, streaming,
composition, delivery and UI continuity; unsupported, shared, absent,
disabled or uncertain evidence is never a fabricated pass.

The previous review and measurements still inform the numeric resource
targets, source semantics and bounded ownership rules. They do not
approve an earlier digest or authorize mandatory telemetry.

## Options & Trade-offs

| Approach | Decision |
| --- | --- |
| Report browser heap alone or storage quota | Reject: different quantity and WebKit blind. |
| Guess WebContent ownership by name/parent PID, acquire task ports or scan unrelated processes | Reject: incorrect attribution and excessive authority. Permit a capability-checked WebKit PID SPI only in the direct-distribution macOS build; never in iOS or App Store builds. |
| Force reload/GC or globally clear caches at threshold | Reject: hides growth, destroys continuity and can lose local intent. Forced GC is diagnostic-only in isolated Lab. |
| Mandatory resource sampler in Core, hidden behind a single pilot flag | Reject: installation/enable must be independently controlled through the signed Plugin lifecycle; no resource observation or additional sampling cost with all Providers off. |
| Arbitrary downloadable same-origin JS or native executable module as a resource Plugin | Reject: resource observation must not grant general page/OS authority; iOS cannot use a downloadable native module as an app extension. |
| Optional signed data-only Provider contract, versioned typed host adapters, Core ownership/count gates and shared bounded delivery | Adopt. Browser adapters are lazy optional code/artifacts; native adapters are signed, dormant, closed capabilities of the exact app build. Independent compatible install/enable/update/disable within that ABI; new primitives require an explicit compatible build. |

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
implementation emits a common instrument (req-cm6m08). The unified
Trace/Perf UI and federation session owns presentation/query integration;
Matrix owns client and server app producers, Columbus host exporters,
Clio bounded query/storage/federation rather than host collection.
Core extension point, signed resource Provider kind/selection/lifecycle,
shared interface/catalog and projection/query/UI are owned by chg-5h0k2d
(sess-j4hwyt44). Server resource source Providers are owned by chg-tcfw39
(sess-9w3615m6). The shared Core lead's proposal (sess-j4hwyt44 event 5278, observed
2026-12-11) and server coordination checkpoint
aea301176b9fe1c9e98cefebf8ed042a030bdd6a agree on the common
resource_evidence_provider v1 kind, outer release decoder floor,
exact generation/target/cost admission and activation states. Client
bindings use the serving Service's existing signed Machine lifecycle,
with a live principal-bound descriptor selecting exact Web/native
build-compatible host adapter from plugins/* source. Lazy Web and
signed build-time Apple adapters, no downloaded/evaluated code or
per-client installer. The shared Core query contract consumes the
existing Clio requirements (chg-pvqg8d); no Clio change here. This package
owns only client-specific source adapters,
resource budgets, correctness/lifetimes and their verification; it must
use the one agreed interface and not edit or duplicate peer packages.

Repository evidence at the superseded client base: req-5r8c2a/b/c/e/g and
components/plugin-sdk/src/lib.rs define a single exact immutable signed
Plugin lifecycle, but no resource-sampler kind. TelemetryBackend
(components/plugin-sdk/src/telemetry.rs) is a data-only destination
contract, not a source sampler. Reuse the generic Catalog, release
compatibility, component pin, install/upgrade/rollback/uninstall and
Service authority; do not introduce a second installer or treat a
browser/native client as a registered Machine. The existing review
Plugin is a precedent for signed data-only host capability selection,
not arbitrary executable page code. The native shell is a remote UI
loader with closed scoped bridges (apps/native-shell/README.md,
req-n9s001/02/03); it has no general downloaded Plugin runtime.
Apple's [App Review Guidelines §§2.5.1–2.5.2](https://developer.apple.com/app-store/review/guidelines/#software-requirements)
and [platform code signing](https://support.apple.com/en-gb/guide/security/sec7c917bf14/web)
reinforce the static iOS design: use public APIs and explicitly reviewed
app-contained diagnostics; no remotely downloaded executable modules or
hidden functionality.
Existing client operational sources are web/src/store/connection.ts,
store/inbound.ts, deliveryUiTelemetry.ts, otel.ts, network/bandwidth.ts
and frontendPerformanceSignals.ts. Keep their behavior/ownership and
read-only projections independent of the optional source Plugins.
Existing user-triggered Info inspection is not a continuous collector;
do not add a scan or require a Provider for baseline behavior.

## Decision & Invariants

The standard is a **product resource budget**, not an OS jetsam limit, JS allocator
limit, or permission to use all available RAM. Proposed initial values below
are deliberately lower than the measured Desktop resident footprint; they
are goals to optimize toward, not assertions of current conformance.
MiB = 1,048,576 bytes. CPU percentages use 100% = one logical CPU core. A budget breach triggers attribution, not a reset.
Retain the five existing independent verification tracks (req-0nj8ry,
req-msws1v, req-3hc0rg, req-9f6aka, req-qqtn73, req-cwqqab); add a separate
resource contract rather than changing the in-flight idle delivery spec.
Resource lifetime correctness and deterministic/Lab/device budgets are
product requirements whether or not a field Provider is installed.
Disabled/absent Providers cannot certify compliance or gate Core
operation on telemetry delivery; isolated verification observes the
product independently without enabling production collection.

Provider activation is a distinct signed lifecycle decision, never a
Web build, native install, Service boot, Catalog publication or account
login side effect. A compatible signed release can be staged/selected, explicitly enabled,
updated, disabled, rolled back or removed without restarting/releasing
Core. A different installed generation does not inherit enablement or
an old cost receipt. New adapter code/ABI requires its exact compatible Web/native
build, not arbitrary loaded code. No provider-owned network sink,
scheduler/flush quota, durable user state or arbitrary OS scope.

## Migration / Compatibility

1. Baseline and Core correctness gates: fixed synthetic workloads,
   resource owner inventory and retention diagnosis. Independently
   proven existing-contract corrections use Vasco-Sync fail-before /
   pass-after tests; new resource lifetime/eviction obligations require
   this approval. They apply even with all resource Providers absent.
2. Freeze shared resource Provider ABI/manifest/lifecycle and UI projection
   with chg-5h0k2d; coordinate the server owner chg-tcfw39 and the one
   instrument manifest writer over both approved tables and the accepted
   Core schema. Require the
   complete exact-digest approvals; no competing registry, collector,
   telemetry destination or enablement policy. No emission until the
   compatible Core extension point and common manifest gates are in place.
   Any new Plugin SDK decoder/host or protected worker-interface
   maintenance belongs to the separately accepted Core rollout; this
   client package never advances Machine/worker pins.
3. Ship Controller admission and bounded local client-resource lane
   through the shared extension point, then the compatible Web host
   (dormant adapters), with no installed/enabled resource source by
   default. Reuse the existing accepted idle delivery contract after
   chg-q9hvcn, not a new page timer/flush. Legacy Controllers/clients or
   missing/unsupported adapters mean unavailable/disabled evidence;
   ordinary delivery, latency, reconnect and recovery continue.
4. Build/sign/install client Provider packages under the existing generic
   Plugin Catalog/lifecycle, including exact adapter/component bindings.
   Select and enable compatible sources explicitly after per-source and
   combined overhead/behavior acceptance; verify no core release needed
   to activate an already compatible Provider. All-off, rollback,
   disable, uninstall and old-build tests are required. Uninstalled or
   disabled providers capture/upload nothing; report absence distinctly.
5. Native adapters are optional dormant components of an exact app build:
   macOS direct-distribution and public-API iOS are separate. Verify
   capability negotiation, identity, non-privileged access, cost and
   native bridge compatibility; enable only the matching signed Plugin.
   No Machine/worker changes in the client package. Require exact build
   and notarized/distribution receipts on macOS and exact archive plus
   App Store Connect/TestFlight upload receipts on iOS. Simulator/source
   checks cannot certify physical device flows or native acceptance.
6. Measure same-build off/pre-extension and off/on Chromium, WebKit and
   native cost before activation. Optimize proven owner defects one at a
   time and lock in deterministic and isolated Lab/device budgets. Verify
   loaded Web/native builds in admitted field cohorts for 1–7 days;
   absent/disabled/incomplete/breached cohorts stay uncertified. Changes
   to normative limits, collection authority/ABI or durable intent
   require approval of the new delta. Existing latency pilot is not
   enlarged by resource Plugin installation or enablement.

The Living Spec targets split source semantics and CPU/memory budgets
(req-cm6m01/02/06), ownership and deterministic verification
(req-cm6m03/05), client capture (req-cm6m04), I/O and dictionary
contributions (req-cm6m08), and optional Provider bindings/overhead
(req-cm6m09/07). Keep stable IDs; manually integrate additions to
their mapped files before Vasco close rather than folding them into an
oversized Living Spec. Shared lifecycle/ABI is the Core change's
normative contract, not a second client-defined kind.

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

Optional production memory/CPU sources (req-cm6m09 installed, enabled
and admitted; I/O sources in req-cm6m08), separately labeled:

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

Only an enabled admitted native Provider may invoke resource measurement
handlers. All native resource bridge handlers obey req-n9s002: trusted configured
Matrix origin, main-frame-only, scoped Tauri capability, no opaque
subframe or arbitrary page-selected process/read/clear authority. Bind
to live authenticated admission and a local principal/dataset generation.
One native process adapter/subscriber and bounded report queue per
app process, bound to the eligible owned view; never duplicate app-scope
self/report counts per page. Nonexclusive views remain partial/shared.
Use supported public native APIs on iOS. Keep the existing Wry navigation,
IPC and renderer-loss recovery independent of Plugins. While admitted, the
optional iOS adapter observes webViewWebContentProcessDidTerminate through
Wry-compatible delegate forwarding; disabling it removes only diagnostic
observation, never the renderer-recovery path. Record
coarse event time, closed context and most recent valid estimate with age;
unknown when missing. Termination is not necessarily memory-related.
Subscribe to public MetricKit only for the active admitted iOS Provider;
unsubscribe on retirement, with no always-on app-launch subscriber: use MXMetricPayload/MXDiagnosticPayload
on older supported OSes, MetricReport/DiagnosticReport on iOS 27+ where
available. Upload sanitized scalar/count/histogram summaries of reports,
not raw JSON, stack trees, paths or identifiers. Preserve OS reporting
interval and mixed-build/unknown status; daily app metrics do not prove
per-page CPU or WebContent memory. macOS system-wide pressure and iOS
headroom are advisory, not measured renderer footprint.

Only while the generic browser resource Provider is admitted, maintain one
bounded sessionStorage diagnostic recovery epoch marker
with coarse previous valid estimate/context, written at idle. Background/
pagehide (including bfcache) marks suspended, never assumes clean exit;
pageshow restores active without taking a new sample. Only explicit
sign-out or known app-controlled clean navigation/reload retires it.
An unclean reload/navigation with prior active/suspended marker is a
**candidate**, not proof of process kill; absent marker or unavailable
storage is unknown. Do not force reload.
For the optional Blink Provider, distinguish legacy approximate heap from separately negotiated
agent-specific memory. Do not change isolation headers or force collection
to acquire it. Additional resource LoAF detail reuses the existing admitted Core live LoAF owner and a bounded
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
fixed-state memory fixture/result, not a second contradictory threshold. Field non-GC heap and incomplete group measurements cannot certify
the post-GC or whole-footprint release budget; trustworthy measured
lower bounds can prove a breach (req-cm6m04).
Keep observed peaks distinct from unobserved peaks; a sample maximum is
not an OS high-water measurement.

- Verified-by: manual:planned — clean repeated synthetic memory and device receipt with measured source, start/peak/settled/growth and all workload metadata.

### ADDED req-cm6m03: Recoverable caches are byte-and-owner bounded

This is a Core product-correctness invariant, never contingent on resource
Provider installation/health/admission. Maintain a classified resource
inventory with owner, release transition,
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

### ADDED req-cm6m04: Optional client resource evidence uses bounded Core delivery

Use the shared resource_evidence_provider v1 host contract (chg-5h0k2d).
No independent client control plane: shared live Service TOML
telemetry.resource_evidence_enabled=false (master) and bounded
telemetry.resource_evidence_admitted=[] (exact generation/target/
capability admissions). Only owner revision-checked configuration.service /
configuration.service_set may change admission, through Core. Client
effective grant intersects master, exact installed/accepted generation,
Plugin membership/disable, compatible loaded build/adapter/target,
accepted measured cost receipt and admitted scope/source
(desktop-blink, desktop-webkit, mobile-webkit including tablet; <=64
unique client scope/source pairs within the shared admission cap).
One active exact generation per client source/surface/lifetime; default
none. No Device-side write authority, parallel settings or unconditional
enable. New release/build/acceptance identity needs explicit new grant.

Live Core AuthStatus/typed discovery projects effective admission.
Use the shared activation states: not_installed, disabled, unsupported
(incompatible source/ABI/target carries reason), awaiting_acceptance,
active, paused_cost, unavailable. Separately retain producer measurement
coverage, query scan/availability and budget verdict; absent/disabled
coverage yields not_installed/disabled, never a metric zero or pass.
Existing latency admission is independent.

Require live principal/dataset/page-bound client_resource_v1 admission
through the Core extension point, exact Provider release and adapter
ABI, and explicit surface/source capability. A cached status is not
authority. All-off/absent has zero optional work (req-cm6m09/07); Core owner
accounting, operation, latency and recovery are unchanged.
Activate optional hooks only with a live Core grant; bind or retire at
existing owner/lifetime boundaries, with no monkey-patch. Owner
counters required for correctness remain Core; optional measurement-only
counts are not maintained when off. On mid-lifetime admission use already
known ownership evidence or newly observed transitions, no retrospective
scan; incomplete coverage is explicit.

Offer at most one overall resource opportunity per eligible page per
five awake minutes (positive jitter), one sample/native read in flight
across all active client Providers. The host, not the Provider, owns
cadence, deadline, aggregate grants and idle turns. JS/SPI view lookup
only idle and foreground, native off-thread background-safe work only
when already awake and admitted. No hidden/suspended wake. Skip input/
scroll/composition/streaming or stale callbacks; backoff under load
(req-cm6m07), record skips/unknown. The existing interaction capture
owner hosts the bounded resource subqueue only while resource admitted;
the stall owner is unchanged. Resource uses spare existing idle turns,
never increases the two-collector/callback/flush quotas (req-qqtn73 as
updated by chg-q9hvcn), and does not start a separate transport request.
Separate latency/resource pending families within the one Core owner;
never mix in a batch. Latency pending retry and dirty operations take
priority; resource backoff may not block them. Preserve immutable
retry identity, overall queue/body/age/flush bounds. Provider source
shutdown/refusal/old Controller rollback fences and removes only its
pending resource data; latency refusal does not disable independent
admitted resources. Fence already-sent results by original admission
and exact release/generation; no replay after disable/retirement.
Defer/skip when no spare turn. Resource-only admitted page uses the same
bounded owner without latency instrumentation. No enumerative DOM/
cache/storage scans or whole-payload serialization at sample time;
only supported low-frequency estimates and O(1) owner counts. No
always-running idle frame loop. No extra hot-path work beyond admitted
bounded existing-operation bookkeeping. Optional native warning/report
queue is bounded (req-cm6m07), absent when off. No raw sample persistence
or unauthenticated transport.

Emit only bounded typed aggregate observations: current/peak bucket
counts, fenced interval sums, coverage attempts/skips/drops, closed
breach/streak counters and same-workload growth class. No raw per-sample
series. The versioned local-only client_resource_v1 lane admits Delta
Histogram for sampled sizes/occupancy/durations/rates/fractions (including
one-count histograms instead of raw gauges), and Delta monotonic Sum
for nonnegative interval totals/counts; no cumulative/raw Gauge/summary
points. Manifest fixes kind/unit, producer/transport temporality and allowed
attributes; reject mismatches. Separate engine, platform, form factor
(desktop/mobile/tablet/other), container (native/installed/tab), loaded
Web build and supported native build; retain exact bounded Provider release
identity/adapter revision in the producer envelope, not a per-user or
per-page series key. Byte-source enum: attributed_os_footprint,
native_partial_footprint, native_self_footprint, native_webcontent_footprint,
shared_gpu_footprint, shared_network_footprint, ios_headroom, blink_heap_estimate,
blink_agent_memory_estimate, inactive_payload, active_payload,
authored_payload, undo_payload, blob_payload, decoded_pixels_estimate.
CPU source enum: native_self_cpu, native_webcontent_cpu, shared_gpu_cpu,
shared_network_cpu, exclusive_group_cpu, native_partial_cpu; optional
proxy sources loaf_duration, loaf_blocking. Core main-thread stall
evidence remains read-only, not a Provider grant/disable key. Only a verified exclusive
set qualifies for the attributed/exclusive sources; lower bounds use the
partial source and can only establish breaches, never certify a pass.
OS reports and native warnings/terminations (native_os_report,
native_os_event) and page recovery (page_recovery_event) are separate
from interval samples. I/O collector-source enum:
ws_io, http_resource_timing, sw_cache, local_storage, idb_storage,
storage_estimate, opfs_storage, native_disk_io, browser_network_context,
native_network_context. These and the memory/CPU/proxy/event sources above are
exact matrix.resource.source and client grant source keys (not arbitrary
metric names), together with owner_counts. observer_cost and
resource_control represent bounded active-grant cost/control evidence;
not independent source grants, recursive samplers or bypassable caps.
Lifecycle status comes from Core metadata, no sample to show absence. Owner
count kind enum: tails, pages,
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
Keep <=64 active primary series **in total across client Providers** per
page per aggregate window including coverage/breach series. I/O and
context detail use bounded marginal cells (req-cm6m08), no cross-products.
Keep <=64 pending detail cells and <=64 series per emitted resource
envelope. Reserve capacity for coverage/breach, rotate other primary
and detail source groups within the remaining cap. An opportunity
snapshots cheap owned counters at idle; chunk across existing idle
turns, never grow queues or displace latency. Explicit omitted/overflow
and per-source coverage; do not count an unscheduled group as a zero
sample. Keep foreground/background CPU intervals and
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
immutable retry dedup; no persistent profiling identity. Core Controller
admission uses a separate `client_resource_v1` release/capability and
instrument/label/unit allowlist (By, 1, s, %) without weakening the
latency decoder. Old Controllers do not admit it. Persist resource points in a separate
Hawk-local size/time-rotated store or partition: 30 days, 1 MiB segments,
8 MiB total; daily resource aggregate reports 90 days, 8 MiB total,
1 MiB max/report. Keep separate bounded query scan/response budgets so
resource evidence cannot consume latency's 16 MiB store, eviction budget, point
window or scan deadline. Reports use the unified Core Trace/Perf
projection in the separate client-resource query lane, not raw page
queries. Preserve producer revision, original monotonic covered
duration/UTC basis, interval/coverage, exact buckets and verdicts; absence/disabled are lifecycle coverage, not metric
zeros. Do not re-bin or synthesize a missing producer field.
No external metric egress. Keep the existing overall transport body,
age, retry and page-wide queue/flush bounds. Chunk summaries on the same
idle turns: <=2 KiB per native summary, each resource request <=8 KiB
body and **combined** wire <=4 KiB per awake minute averaged over >=5min
across all Providers, including retries/envelope. Never exceed the existing 24 KiB hard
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
evidence. End the growth window on hidden/offline/admission/epoch/source,
exact Provider release/adapter or exogenous cohort change; exclude
invisible intervals and never reset because retained memory grew. Insufficient span/coverage is
unknown/observed. Only send fixed growth class (within/breach/unknown)
and coverage, not exact raw values.

Evaluate streaks on the page, not across an orderless histogram. For each
source/epoch/cohort emit one closed steady-streak breach when three
consecutive valid eligible readings exceed its steady hard footprint
ceiling; reset the streak/latch on non-breach, missing/skip or cohort
change. A verified macOS native_webcontent_footprint alone or nonoverlapping
self+WebContent lower-bound sum (native_partial_footprint) exceeding
Desktop thresholds proves a breach/2x escalation even with unavailable
shared helpers; partial never certifies a whole-client pass. Reliable
growth or measured peak above its hard ceiling triggers triage. iOS app memory-warning and WebContent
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
a pass. Expose source limits, coverage/current/peak/trend/budget verdict
and installation/activation/health in Info, unified Trace/Perf and bounded MCP,
not a second client dashboard. Correlate client/server/host populations by
common time window, loaded build, platform and closed workload context;
no page/session/connection identity in metric series and no reconstruction
of an exact connection from time overlap. Unknown is visible; no automatic reload, worker action or secret collection.

- Verified-by: manual:planned — deterministic fake clock and transport/admission tests; same-build bounded overhead and field cohort receipts.

### ADDED req-cm6m05: Memory verification prevents regression without flaky CI

Core correctness is not optional. Block `just check-compact` through deterministic CI tests of byte/entry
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
Optional Provider field capture has the same-build quiet paired A/B
overhead gate, all-disabled parity and live exact-release rollback; not valid merely because its cadence is low. Release
only the affected components, Controller admission before Web emission;
preserve exact complete gate/integration and native receipt boundaries.

- Verified-by: manual:planned — independent deterministic memory contract suite, quiet memory soak and device acceptance; replace with exact regression/test/check anchors before close.

### ADDED req-cm6m06: CPU has platform-specific budgets and honest interval semantics

CPU cost is cumulative **user + system CPU seconds** / monotonic elapsed
wall seconds × 100; 100% is one logical core, may exceed 100% on multicore.
Convert OS units explicitly. Pair only same process birth, generation,
source/build/exact Provider release and admission generation, complete
interval; reject negative/reset counters, sleep,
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

Admitted optional Provider cumulative deltas may span streaming. Phase-pure verdicts require
continuously same phase, known coverage and >=60s interval, from
off-main-thread native safe endpoints using already verified identity
(with no UI-thread lookup during streaming), or admitted idle endpoints.
Idle-gated intervals spanning a stream are mixed, not a streaming pass.
Publish mixed/unknown distinctly; mixed CPU >2x the larger applicable
idle/stream hard ceiling triggers advisory triage. Lab/device phase-pure
streaming receipts remain mandatory. A verified macOS WebContent CPU
or unique self+WebContent lower bound (native_partial_cpu) over the applicable Desktop
hard ceiling is a breach (or 2x escalation), never a whole-client pass. Use fixed core-percent histogram
edges 0.5,1,2,3,5,8,10,20,30,40,60,100,200,400 plus overflow.
Three consecutive valid same-phase over-hard intervals (local streak;
missing resets) or any >2× phase hard ceiling flags triage. Daily OS
reports are advisory and separately aggregated; no inference of
continuous foreground intervals from OS reporting period.

- Verified-by: manual:planned — CPU interval fixtures, quiet isolated and physical device CPU receipts, coverage and alert tests.

### ADDED req-cm6m07: Observation overhead is itself a release budget

When absent/disabled the optional Provider path is not invoked. The
Core host offers no resource opportunity, no optional hooks/counters,
observers, native subscribers, retention or flush work. Prove the
all-disabled behavior/cost against the pre-extension baseline; existing
Core correctness/self-healing and responsiveness accounting remains.
When admitted, no sampling/serialization/DOM traversal/bridge call on input,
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

Across **all** client Providers: one sample/read in flight, <=20
opportunity records per source and fixed enums, no more than existing idle callbacks/flushes,
no production DOM traversal. The existing admitted LoAF owner may keep
at most 32 newest bounded scalar summaries with dropped counter;
resource reads at idle, no stale buffered reread, no raw entries or
new observer on independent resource-only pages. At most 32 sanitized
native report/event summaries and 64 KiB total in an admitted
native-Provider-local queue (none while absent/disabled),
max age seven days, partition by admitted scope/build and opaque local
principal/dataset generation issued only on live trusted main-frame
admission; on overflow retain
explicit dropped counts, no duplicate replay or orphaned raw report.
Bind delivery to live authorized page/principal, clear on sign-out/
dataset, exact Provider release/adapter change, disable or uninstall;
queued offline/old principal data
cannot cross into another principal. An OS report spanning an unknown
or changed principal/admission interval is not attributed to the newly
signed-in owner: omit it from principal-scoped upload and mark report
coverage unavailable. Do not store raw lifecycle identity in telemetry. No raw diagnostics persist/upload.
Reuse immutable submission and dedup receipts; bounded retry, no new
background wake. A killed/retired lifetime leaves an unknown tail; historical already
admitted aggregates retain their old Provider revision until normal
retention, never replay a retired generation.

| Same-build observer cost (on minus off) | Target | Hard acceptance |
| --- | ---: | ---: |
| Additional exclusive process CPU, each idle/stream cohort | <=0.25 core-percent points | <=0.5 points |
| Additional settled measured footprint/heap at matched workload | <=2 MiB | <=5 MiB |
| Main-thread own idle slice | p95 <=1 ms | no slice >=4 ms |
| Additional resource evidence transport (including retries/envelope), per awake admitted page-minute across >=5 minutes | <=1 KiB/min | <=4 KiB/min |
| Additional synchronous localStorage writes on typing/scroll/stream paths | 0 | 0 |
| Added long tasks >=50 ms, lost input/scroll anchors, blank/flicker, native UI/main-thread sampling during interaction | 0 | 0 |

Prove all-disabled vs pre-extension parity (no resource sample/clock/
callback/import/subscriber/queue/transport calls and baseline product
state/effects), paired same-build off/off control and off/on with >=5
paired trials, each source alone and worst combined allowed profile, and existing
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
No field enablement before valid existing timing A/B and resource
overhead acceptance on the platform/source and combined profile; disable only the
offending source/scope if it fails, report coverage. Measure actual app experience, not only observer callback timing.
Enforce declared per-Provider cost bounds intersected with the stricter
combined page/shell caps above; a Plugin cannot multiply or loosen them.
Include observer transport and native report-queue persistence in I/O
accounting; no added probe request, no write of a raw sample series.
Diagnostic sessionStorage marker only for an admitted browser Provider: <=256
bytes, at most one update per idle/lifecycle opportunity, no localStorage traffic from the observer.
Native sanitized queue persistence <=64 KiB plus bounded envelope per
accepted batch, at most one flush per five awake minutes, except no
forced write on suspend/termination; unknown tail remains honest.

- Verified-by: manual:planned — deterministic scheduling/queue/ownership tests, quiet paired browser and native resource overhead receipts.

### ADDED req-cm6m08: Client I/O evidence uses passive ownership boundaries and common names

**WebSocket and HTTP (optional generic browser Provider).** Beyond Core
operational evidence, measure application messages (not TCP/WebSocket
fragmentation or control frames the browser cannot observe), directions,
known payload byte lengths and closed message categories at existing
send/receive serialization/parse boundaries. Use only already known
encoded bytes or binary byteLength; text UTF-16 weight if exact UTF-8
length is unavailable. Separate measurements by closed byte kind:
encoded_exact, logical_utf16, logical_known, estimated, unknown. Never
combine exact encoded bytes with a UTF-16 proxy for a traffic verdict.
No extra encode/parse/clone, per-message allocation or payload retention.
Use fixed protocol category enum: lifecycle/control, heartbeat, bootstrap,
session metadata, transcript/update, delivery/sync, tool/task, other;
map only from already decoded known types, unknown to other. Existing
Core application-probe RTT, reconnect count/cause/duration, delivery/
bootstrap readiness/failure evidence remains independently available
and is a read-only projection, not a resource Plugin producer. The
optional Provider adds resource payload counts/byte weights and
actual scoped bootstrap size/time distribution where not already
provided by Core, with partial/failed bootstrap separate. No duplicate
Core instrument, probe, retry or traffic. Sample existing pending depth/
known byte weight and WebSocket.bufferedAmount at idle; never escalate a
sampled max to an actual peak or cap/drop durable sends for telemetry.

Admitted generic browser Provider: reuse the passive Resource Timing
PerformanceObserver owner (bandwidth.ts), never add another observer. Live resource admission
and trusted principal/dataset generation gate its resource branch,
independent of existing bandwidth behavior. At a safe callback boundary
classify at most 32 entries into a bounded scalar ring (<=32 summaries,
drop-oldest counter), storing no raw entry/URL. If interacting/busy or
unadmitted, do no resource classification; count observable omitted
entries or unknown loss. Drain at most 32 scalar summaries at idle,
clear/fence on sign-out, source/epoch change. No synchronous timeline
scan, no guessed buffer omission count. Record transferSize, encodedBodySize, duration,
available DNS/connect/TLS/request/TTFB/response phases and
nextHopProtocol in closed h1/h2/h3/other/unknown cohorts. Redaction,
missing phase, connection reuse, unsupported timing or zero transfer
are not proof of cache hit. Unknown/redacted byte fields are missing
coverage, not measured zero. Browser HTTP cache evidence is explicit
Resource Timing deliveryType=cache where supported, otherwise unknown;
workerStart indicates involvement, not a SW CacheStorage hit. Treat
HTTP and SW cache populations separately. Match only
known bounded request classes (bootstrap, history, attachment, code/
review, metadata, shell asset, other); no raw resource names, URL,
query, header, IP, host or bodies retained. No extra HTTP fetch.
Record SW CacheStorage hit/miss/stale/fallback/unknown only at existing
lookup decisions. SW is origin-wide and its memory may vanish when idle.
Do not upload origin-wide totals as a user's page metrics. A running SW
may keep bounded per-admitted-page delta counters (<=16 live local page
bindings; evict/mark partial on overflow) keyed privately by its existing
clientId and an opaque live principal/dataset generation, with SW epoch
and monotone sequence for exact-once delta dedup. Only bind/harvest via
already occurring owner/control exchanges, never a new SW wake or
per-fetch page message solely for telemetry. Return only that matching
page/Provider generation's counters once; no other tab/principal can
read them. Sign-out/rebind/disable/expiry fences old generation without
waking a dormant worker; lost termination,
eviction or retry evidence is partial/unknown, not zero. No persisted raw
SW counts or global counters replayed across principals. If safe existing
attribution/harvest is unavailable, source is explicitly unavailable.
CacheStorage size from existing manifest/size metadata or supported
storage estimate usageDetails.caches (origin-shared advisory, never
summed per page), not body reads/cache walks.

**Browser storage (optional generic browser Provider).** Measure localStorage writes/count, logical UTF-16 key/value bytes
and synchronous duration around actual Matrix-owned set/remove operations
through an admitted optional hook on the scoped shared owner, not
Storage.prototype monkey-patching. Disabled/absent selects the original
operation, with no optional timing/count/serialization.
No value/key contents or extra serialization; declared migrated callers
only, other callers explicitly partial/unavailable, never inferred zero. Measure IndexedDB transaction count, known logical
read/write bytes (unknown if no cheap existing length), admission wait
and terminal latency by mode (readonly/readwrite/other) and owner
(draft, outbox_queue, replica, document, preferences_cache, other).
Outcome enum complete, aborted, blocked, open_failed, request_failed,
quota, unavailable, unknown. Do not use IDB request success as commit evidence, add an
await within a transaction, retry a committed mutation, weaken the
strict outbox barrier or introduce a new connection/lease. Use the
state-sync-idb terminal path (req-rp93va, req-2gefm1, req-4hwrbe,
req-z9prpc); no raw exception or confusion with physical OS I/O.
Offer storage.estimate() at most once per 30 awake minutes in an
already admitted idle slice, one read in flight; usage/quota are disk
estimates, not RAM. OPFS if used: existing owned read/write operation
counts, known bytes and completion/error, no new OPFS store, scans,
benchmark or background writes. Report unsupported/not-used explicitly.

**Native/platform (optional native Providers).** Extend the admitted
macOS adapter's same rusage V4 snapshot for
verified app and WebContent identities with ri_diskio_bytesread/
ri_diskio_byteswritten (OS-accounted cumulative bytes, not logical
IDB or HTTP bytes); separate shared GPU/Networking and unavailable
sources. iOS own process public supported rusage disk counters only,
no WebContent PID and no guessed conversion of block operations to
bytes. Delta counters use req-cm6m06 identity/epoch/interval fences. Per-process
network bytes are unavailable unless an already authorized OS source
actually provides them; MetricKit and WS/HTTP are not such a source.
MetricKit public versioned reports additionally admit available disk
I/O, network transfer, CPU, memory, app responsiveness/hangs,
animation/hitch ratio, app launch and cellular condition metric
groups (legacy MXDiskIOMetric, MXNetworkTransferMetric, MXCPUMetric,
MXMemoryMetric, MXAppResponsivenessMetric, MXAnimationMetric,
MXAppLaunchMetric, MXCellularConditionMetric or public successors).
Do not treat daily app-scope, mixed-build metrics as per-WebContent/
page/transport observations. Deduplicate fenced report intervals;
conflicting/overlapping report totals remain partial, not summed. Sanitize to bounded counts, durations,
byte/ratio buckets and coarse report-age/build scope only; no raw
diagnostics or cell/network/device identities. Native public thermal,
low-power and NWPathMonitor latest path snapshot uses closed interface
type (wifi, wired, cellular, loopback, other, unknown), constrained/
expensive yes/no/unknown. No active network probes, SSID, interface
name, IP, location or persistent device fingerprint. Reuse a live native
path owner or an admission-scoped bounded OS callback; no background
wake, polling or unbounded path history. Blink optional
navigator.connection effectiveType, saveData, coarse advisory RTT/
downlink buckets at idle; not measured throughput or actual socket RTT.

**Shared semantic dictionary.** Coordinate with the separate server
resource telemetry owner before code emission. Use pinned OTel semantic
conventions (1.45) for real OS metrics and attributes with matching types/units:
process.cpu.time (s, cpu.mode user/system), process.disk.io (By,
disk.io.direction read/write), process.network.io (By, network.io.direction
receive/transmit) only when actually OS measured; system.* reserved for
host-wide OS measurements, never client page proxies. Use OTel
process.memory.usage/virtual only with their actual quantity; Apple
physical charge including compressed memory is a distinct
matrix.process.memory.footprint (By), not silently pooled with RSS.
Use process.cpu.utilization only for the semconv all-available-CPU
normalized ratio (1), matrix.client.cpu.core_percent (%) for the
one-core budget. Preserve an existing semconv http.client.request.duration
(s) producer only for equivalent full HTTP durations; no new duplicate.
Resource Timing total/phase/body/transfer observations stay under
matrix.client.http.* as a separate browser population. network.transport and
network.protocol.name/version only where semantically available;
logical direction is matrix.direction (in/out), not OS io direction.

The Core shared checked-in dictionary is
`contracts/resource-telemetry-instruments.json`: common standard rows
once, disjoint client/server custom rows, one coordinated integration
writer (server-resource owner after both approved tables and shared
Core schema acceptance), no duplicate
registry and no independent client emission/transport. Standard rows
share quantity/kind/unit, with allowed
producer/transport temporality explicit (never interpret cumulative
server values as client deltas). Client resource lane emits actual
standard process.cpu.time, process.disk.io, process.network.io only as
matching fenced delta Sums for an admitted native Provider
where OS measurement supports them. The canonical Apple footprint
source maps to a client-specific delta Histogram (not a raw standard
gauge). Derived/self/WebContent/lower-bound/proxy populations stay
distinct by exact source enum. App-level projections have fixed
matrix.client.* names, not aliases of process/system/db quantities:

Each listed suffix is appended to the **exact prefix** in its row.
For the client lane the table fixes OTLP type and unit per suffix: By
(bytes), s (seconds), 1 (count/fraction), % (core-percent). Histogram
observation sums do not create additional counter producers. Report
rows use OS report interval/build scope, not page sampling intervals.

| Exact prefix | Delta monotonic Sum (unit) | Delta Histogram (unit) |
| --- | --- | --- |
| matrix.client.ws. | payload.bytes (By), messages (1) | backlog.bytes (By), backlog.messages (1), bootstrap.bytes (By), bootstrap.duration (s) |
| matrix.client.http. | — | transfer.bytes, encoded_body.bytes (By), phase.duration (s) |
| matrix.client.cache. | requests (1) | storage.bytes (By) |
| matrix.client.storage.local.write. | bytes (By), count (1) | duration (s) |
| matrix.client.storage.idb. | bytes (By), transactions, failures (1) | duration (s) |
| matrix.client.storage. | — | usage.bytes, quota.bytes (By) |
| matrix.client.storage.opfs. | bytes (By), operations, failures (1) | duration (s) |
| matrix.client.memory. | — | footprint.bytes, headroom.bytes, heap.bytes, payload.bytes (By) |
| matrix.client.resource. | event.count (1; opportunity/coverage/breach/context counts) | count (1; sampled owner counts) |
| matrix.client.observer. | transport.bytes, persistence.bytes (By) | slice.duration (s) |
| matrix.client.cpu. | — | core_percent (%) |
| matrix.client.loaf. | — | duration, blocking (s) |
| matrix.client.native.disk. | block_operations (1) | — |
| matrix.client.native.report. | disk.logical_write.bytes, network.bytes (By), cpu.time (s), event.count, cellular.signal_bar.observations (1) | memory.bytes (By), hang.duration, launch.duration (s), hitch.ratio (1) |
| matrix.client.native.event. | count (1) | — |

Use native-report size/latency histograms only with supplied matching
values/buckets; report statistic (e.g. peak versus average) remains
distinct. Do not invent exact extrema or redistribute incompatible OS
buckets to pass a percentile. One canonical projection per signal.

Core `cowboy.client.websocket.reconnects` ({event}, existing reason
dimension), `cowboy.client.websocket.reconnect.duration` (s), admitted
probe RTT log (`websocket_probe_succeeded.duration_ms`) and connection/
delivery/stall/bootstrap evidence stay with their original owners
whether or not a Provider is present. The existing probe-duration call
has no admitted histogram in web/src/otel.ts; do not invent one. Resource/Trace/Perf queries
consume compatible read-only projections; no new reconnect cause,
count, duration or RTT producer. Do not sum a projection with its
original. If a legacy source lacks a field, mark unavailable rather
than adding a required Core metric here. Migration needs its own review.
For native disk interval bytes where public iOS rusage bytes unavailable,
emit only supported actual block operation counts (direction separate),
not guessed bytes. MetricKit disk.logical_write.bytes is logical writes,
not OS physical writes; network.bytes distinguishes receive/transmit
and wifi/cellular/other/unknown report groups. Cellular signal-bar
histogram is a bounded count by reported 0–5 bar bucket (unknown if
unsupported), no invented scalar fraction.

Common resource attributes: service.name, service.version, os.type
and closed matrix.component (client/controller/machine/worker/host),
matrix.resource.source and matrix.resource.coverage (complete/partial/
unsupported/unknown for observations; Core Provider absence/disable
coverage separate), plus standard cpu.mode and I/O direction where
applicable. Client-only attributes use the matrix.client. prefix:
surface, container, engine, build, native_build, workload (closed enums
in req-cm6m04), byte_kind (defined above where estimates may coexist),
statistic (current/observed_peak/os_peak/report_average), process_role
(shell/webcontent/gpu_shared/network_shared for actual process counters).
Client coverage events: opportunity/observed/skipped/unsupported/
dropped/refused/acked/unknown_tail/breach/growth/context; reasons
busy/backoff/hidden/offline/disabled/unsupported/identity_changed/
overflow/expired/transport/lifetime_ended/unknown. Context counts carry
only the named closed dimension/value, not identity. No per-process PID
or per-session user metric label.
Use standard instruments only with matching aggregation semantics;
bounded local histogram/count projections are typed matrix.client.*
aggregate instruments with a fixed canonical source/metric enum.
Primary I/O series are per instrument/source and primary cohort, not
per detail combination. Bounded detail cells: WS payload bytes and
message counts jointly direction x 8 known categories (<=32 cells);
HTTP request class/protocol/phase as separate marginals only
(phase total/dns/connect/tls/request/ttfb/response;
no class x phase x protocol product), SW/HTTP cache outcome marginals,
IDB mode/owner/outcome separately. Keep two small successful IDB duration
cohorts for the field triage budget (readonly/readwrite, known <=4 KiB),
no cross-product with owner/outcome. Rotate WS byte-kind populations
separately inside the detail cap; never multiply the 32 cells by every
context dimension. Emit closed counters/phase histograms with explicit
detail dimension, never invent joint distributions or add marginals to
primary totals. Rotate one detail group per harvest within <=64 pending
detail cells across groups and <=64 series/envelope;
coverage of omitted groups is explicit. Worst-case wire-size and
fair rotation tests must prove the <=8KiB body / <=4KiB per awake
minute observer cap without displacing latency. Keep the one shared
registry; coordinate any shared naming delta. No host telemetry here.

**Initial I/O budgets and workload.** These are proposed resource
engineering ceilings, not guarantees on arbitrary networks/storage.

| Fixed reference measurement | Target | Hard ceiling |
| --- | ---: | ---: |
| Settled idle, 500 retained sessions, no active agents/user edits/bootstrap/reconnect: logical WS payload both ways per awake minute | 16 KiB | 64 KiB |
| Same idle interval: application WS messages both ways/minute | 12 | 60 |
| Typing fixture 2,048 UTF-16 char starting draft, 12 bursts of 10 single-char edits over 60s, no send/save: localStorage logical write bytes/minute | 256 KiB | 1 MiB |
| Same typing fixture: logical localStorage write count/minute | 12 | 120 |
| Same typing fixture: synchronous write p95 | 2 ms | 5 ms |
| Quiet fixed 4 KiB IDB read/put transactions, measured to native terminal | p95 20 ms | p95 50 ms |
| Reference idle/stream: added observer transport bytes (req-cm6m07) | 1 KiB/min | 4 KiB/min |

Rationale: no idle traffic churn, no write amplification on the typing
path and small durable transactions should not block prompt feedback.
Any sync write >=16ms in the quiet typing fixture is an additional
hard fail; unexpected IDB failures fail the fixture. WS byte verdicts
require exact encoded logical bytes (external Lab accounting if needed);
localStorage uses the defined logical UTF-16 weight and IDB known logical
size, not guessed wire/disk bytes.
Use >=5min settled idle, >=5 paired 60s typing trials and >=20
transactions per mode/size cohort, fixed browser/version/device.
Typing reference: burst starts every 5s, 10 edits at 100ms spacing,
then 4.1s pause; stress separately 120 edits spaced 500ms. Preserve
existing draft persistence debounce <=400ms (and lifecycle/durable
flush barriers); no increasing the persistence-loss window to pass.
Require targets for burst reference and hard ceilings for both
cadences; size/stress cohorts separate. Explicit send/save/durable
transactions always take precedence; never throttle, coalesce across
commit barrier, drop authored data or skip work just to meet a budget.
Lab nonzero pending send after a known online ready fixture settles
fails/attribution, not a discard. Optional field quiescent idle requires
visible, enabled/admitted, online+socketReady, zero active agents/
bootstrap/reconnect/user-edit/stream for >=5 awake minutes; distinguish
from idle-with-background-work. Independently for each metric, three
consecutive valid intervals (normalized awake minutes) above 64 KiB
exact encoded logical bytes/min or 60 application messages/min flag
triage; missing/mixed coverage resets only that metric's streak (byte
estimates advisory, not a message-count miss). Three consecutive valid
quiescent ready samples of actual WebSocket.bufferedAmount >256 KiB
flag transport backlog; offline/persisted outbox/pending delivery is not a
resource failure. No forced delivery, loss or retry. Fixed-size
typing byte/count and 4KiB IDB latency budgets are Lab fixture
criteria, not arbitrary field ceilings. Field visible synchronous
write >=16ms is an advisory sampled incident; three consecutive
complete >=5min windows with >=20 valid successful IDB observations
of the same mode (readonly or readwrite), known <=4 KiB logical bytes
and p95 >50ms trigger advisory persistence triage.
Unknown mode/size/coverage resets; failures are separately counted,
never replayed. Network RTT/HTTP/MetricKit/disk I/O on uncontrolled
devices are advisory cohorts with coverage and trend, not arbitrary
latency guarantees. Report I/O and lifecycle/coverage gaps with memory,
CPU and observer cost in unified Trace/Perf/Info; no external export.

- Verified-by: manual:planned — deterministic message/storage/transaction/SW owner accounting with absence/coverage, no payload retention, native API compatibility and quiet paired CPU/I/O overhead acceptance.

### ADDED req-cm6m09: Client resource observation is an optional signed Provider binding

Use the shared typed resource_evidence_provider v1 interface/lifecycle
from chg-5h0k2d (Core owner), including its new release decoder floor. This client package supplies separate
signed Plugin families under plugins/* with exact version/component
dependencies, supported platforms, closed source/capability/instrument
references, adapter ABI compatibility, declared cost limits and
explicit selection/enable/health. The client package uses the data-only typed-host-adapter variant of
the common Plugin contract as binding policy; no downloadable page script,
general Plugin runtime or native dynamic library. A resource source is
not a TelemetryBackend or Agent Provider. Core is the installation/signature/Catalog/compatibility authority.
Install/select the signed client package through the serving Service's
existing signed Machine membership/lifecycle, not on the browser or
native device. No second client installer, unverified embedded fallback
or implicit enrollment.

| Optional client Plugin family | Admitted client sources | Adapter boundary |
| --- | --- | --- |
| resource-client-web | owned payload/owner counts, WebKit recovery candidates, logical WS/HTTP/cache/localStorage/IDB/OPFS/storage estimates and browser network context beyond Core | shared browser adapter at existing owner boundaries, lazy optional module |
| resource-client-blink | optional Blink heap/agent memory and additional bounded LoAF detail | compatible Blink adapter, consume existing Core LoAF owner only; no separate observer if Core owner absent |
| resource-client-macos | shell/verified owned WebContent footprint, CPU and OS I/O, available native context/shared coverage | directly distributed notarized native adapter, capability-checked SPI restricted to that build |
| resource-client-ios | public self footprint/headroom/CPU/I/O, termination diagnostics, MetricKit and native context | public iOS/iPadOS statically linked adapter, no WebContent PID/private SPI |

These proposed first-party package IDs and client adapter ABI are bound
to the agreed Core contract. Exact supported client surfaces/container/
engine/native platform/build/adapter closure is not a fabricated Machine
inventory. None is a mandatory built-in active Provider.
Generic Web and Blink may be selected independently on compatible
surfaces, as may either native package. Each exact source has one owner;
shared native context is not also emitted by the browser counterpart.
Core operational telemetry (including existing frontend responsiveness,
connection/reconnect/delivery, liveness/backpressure/recovery and typed
failure signals) and correctness bounds need none. Client contracts
never change Controller/worker runtime authority or install a Machine
Plugin on a browser. Keep the existing user-triggered legacy Info
inspection separate from optional continuous observation.

The Web host contains only typed hooks, lifecycle dispatch and the
shared delivery surface. A driver is never loaded/registered/called
until the matching live exact-generation grant is admitted. Provider-specific adapter implementation lives in versioned
Plugin-owned components/packages, not initial Core JS execution. Web adapter code is loaded lazily only from an immutable
artifact already bound to the trusted Web build/approved adapter ABI;
the signed Plugin selects capabilities/limits, never a URL or code to
execute. A shared capability may use an existing Core owner without
adding a new capture loop. Browser page APIs require trusted host
primitives; a signed manifest is not permission for arbitrary JS/DOM,
storage, network or process access. If a new measurement requires a
new host primitive or incompatible adapter code, ship a compatible
exact Web release first; do not pretend a data-only upgrade installs it.

Apple adapter code stays inside the exact signed app: thin Wry/Tauri
loader has no general extension runtime and iOS diagnostics must use
app-contained reviewed code. The declared capability and behavior must
be part of the native release/review, not hidden remote feature code. Compile separate platform adapters as
dormant closed capability modules, without automatic initialization,
listeners, timers, sampling, MetricKit subscription, queue or bridge
work; disclose dormant code size/footprint in acceptance. Enable through
the same signed Provider agreement and trusted
main-frame host binding, not by a different native preference or an
app launch. macOS SPI symbols/selection are excluded from iOS/App
Store artifacts. The trade-off: new adapter APIs/code need a compatible
native release; compatible signed Plugin installation, configuration,
enable, disable, upgrade/rollback and uninstall do not require another
Core/native release. Admission is exact-generation/build/cost-receipt
bound, never automatically inherited on upgrade. Never download code to work around this limit.

Core stages/verifies the exact signed package and component/ABI
readiness under the existing lifecycle. Install-time validation may
check artifact and capability metadata, never sample the client.
Controller resolves installed compatible capability before a live admission; project a closed Provider binding to the eligible
loaded Web/native build only through the shared host interface. Native
bridge validates a trusted Core-issued live grant and loaded adapter; a
page-supplied enable flag, release string or PID is not authority. If the
shared proof is unsupported, source unavailable rather than a second
native authentication/transport path. Descriptor cannot broaden Core authority,
scope, sampling budget, retention or destination. Missing/old ABI, uninstalled, disabled or unsupported source uses
the shared activation/coverage states in req-cm6m04; health checks on the absent/disabled path are selection/readiness
metadata only, never OS sample. Only active compatible Provider sources
get an aggregate grant and attach owner hooks. Activation is revocable
and fenced by release, capability, live principal/dataset, page/native
lifetime and admission generation/expiry. Offline or cached status
cannot renew a grant; Controller rejects retired generations before
late upload. On disable/uninstall/upgrade/rollback/sign-out/incompatible
reload/authority loss, revoke first, detach hooks, release optional
listener/delegate/subscription/buffer/queue ownership and cancel/join
sampling. If a read cannot stop immediately, fence its late completion
and keep replacement admission closed until settled; unresolved health,
not overlap or stopping the user's app. Never change durable authored
data, delivery or recovery. Already
admitted historical aggregates remain revision-scoped and expire by
normal retention, no retired-generation replay. No extra sampler,
scheduler, network sink, credential or Plugin-selected PID/path/URL.

Each package declares its fixed source set, minimum sample interval
(>=5min; slower where specified), maximum bounded cells/in-flight work
and measured CPU/memory/slice/wire cost allowances, subject to the
combined caps in req-cm6m04/07. Core clamps simultaneous grants to its aggregate hard caps and current
policy; reduce/rotate sources if declarations would exceed them; a signed release cannot raise limits or bypass the idle owner.
Admission failure/health backoff degrades coverage, not Core operation.
Source capability and release/adapter proof are testable via the common
typed discovery/health projection; the unified Trace/Perf shell
renders shared activation and coverage states; ineligible sources
have no current value or passing verdict. No resource sampling, clock, transport, added
persistence or module load when all Providers absent or disabled.

Require deterministic install/enable/disable/update/rollback/uninstall
and stale-generation/uncertain-stop tests, old/new Controller/Web/native combinations,
per-source and all-off zero-sampling invariants (including legacy
latency/connection/recovery), exact signature/component/ABI validation
and receipts per req-5r8c2a/b/c/e/g. Enable an already-compatible
signed Provider on the same Core build; prove no release/restart was
needed. Build/release acceptance preserves native conformance and
physical device receipts (req-n9s003/06/07). Core extension interface,
Catalog kind/SDK compatibility and shared UI/query are the companion
Core change's responsibility; no independent redefinition here.

- Verified-by: manual:planned — signed Plugin lifecycle/compatibility,
  all-off/pure-Core parity, activation generation fence, exact Web and
  native adapter receipt tests, per-provider/combined A/B/device evidence.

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
markers and living-spec split. The first I/O review `call-n8f8dnpx` failed structured output and
provided no retained findings (not acceptance). Completed narrowed
retry `call-8fnjz9p4` found three high/two medium defects. Addressed:
closed I/O source/key/cardinality and marginal policy, including
separate exact/estimated bytes and verified partial groups; delta
Histogram/Sum encoding, exact projection/legacy reconnect coexistence
and native report units; principal-fenced SW/Resource Timing ownership;
fixed typing cadence and unchanged persistence barrier; and exact
field idle/IO streak eligibility. Shared registry writer and Clio
presentation ownership separately coordinated. No second confirmation
loop. These dispositions apply to the superseded mandatory-architecture
draft. The optional signed-Provider boundary uses the coordinated Core/server
interface above; it requires the owner-requested Neon High re-review. No prior
review is acceptance of this revision.

## Verification

- Verified-by: check:check-compact
- Verified-by: manual:planned — same-build disabled/enabled Chromium and WebKitGTK quiet A/B; physical mobiles and macOS native/Browser footprints separately.
- Verified-by: manual:planned — signed Provider install/enable/disable/update/rollback/uninstall receipts on compatible builds, all-off baseline parity, live admitted memory/CPU/I/O coverage and alerts for loaded Web/native builds; no claim of full coverage without evidence.
