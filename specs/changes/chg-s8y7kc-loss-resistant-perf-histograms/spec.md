# Bound performance evidence by histogram cells instead of raw completions

## Symptom & Reproduction

The approved, implemented chg-q9hvcn Web release
`8403c3a84b3ff6d6711121535106bee78e755e5d`
(receipt `1796982859523912269-8403c3a84b3f`, 09:54:19 UTC) improved
the per-collector idle check rate without widening capture or forcing
work while busy. Its same-build Chromium and WebKitGTK A/Bs passed,
and the deterministic 317-stall ideal-quiet fixture delivered 317/317.
The required real field acceptance is nevertheless still failing.

Closed Hawk-local aggregate windows for build `cowboy-v1796982430`:

| Window (UTC) | Population / operation | Observed begun | Delivered ends | Buffer drops | Pending | Delivery |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 09:54:25–10:12:10 | macOS desktop WebKit stall | 158 | 52 | 81 | 25 | 32.9% |
| same | iOS mobile WebKit stall | 80 | 24 | 32 | 24 | 30.0% |
| same | iOS mobile WebKit UI response | 24 | 8 | 0 | 16 | 33.3% |
| 10:12:15–10:24:22 | iOS mobile WebKit stall | 166 | 111 | 27 | 28 | 66.9% |
| same | iOS mobile WebKit UI response | 68 | 59 | 0 | 9 | 86.8% |

The sanctioned aggregate report has complete local query evidence in
these windows, zero observed missing samples or sequence gaps in these
populations, and unknown unobserved page tails. The corrected Controller
projection `e854d9fbf` agrees with the initial desktop/mobile and UI
response counts: its previous retry key omitted context labels, which
made legitimately distinct points of coalesced sequences conflict. Do
not infer actual jank percentiles from the failing coverage cohorts.
The later mobile response delivery ratio alone passes the delivery
threshold; the individual response duration groups still need their own
sample/coverage eligibility.

Reproduce the original arrival counts and the observed shortage of
successful idle opportunities with a disposable fake-clock fixture:
158 stall completions in approximately 18 minutes, with only thirteen
successful four-sample fallback turns (52 ends). Also exercise the
166-in-12-minute workload, mixed interaction operations, diverse
admitted contexts, and delayed idle/hidden/offline periods. Keep the
same capture threshold, quiet and interaction gates, number of callbacks
and successful transport opportunities in both arms. The deployed raw
queue must fail the backlog/coverage assertion; the new representation
must preserve primary histogram counts without forcing additional turns.

## Root Cause

`web/src/services/performanceMonitor.ts::end` retains one complete raw
sample per completion and discards every further sample once the
per-operation FIFO reaches 32. The implemented `performanceDrain.ts`
drains at most four fallback samples per eligible turn. Actual arrivals
were about 9–14/minute in the measured stall cohorts, and eligible drain
service was lower (about 3 and 9 delivered/minute in the desktop and
later mobile windows). A faster ideal-quiet check remains a mitigation,
not a sufficient service guarantee under ordinary WebKit activity.
The counts attribute the observed loss to the bounded pending FIFO,
before transport, not to Controller refusal or missing retry identity.
They do not partition individual missed opportunities among busy
interaction, late timer, visibility and network gates. Do not weaken
those gates or label idle heartbeat gaps as user-visible jank without
physical/isolated evidence.

The emitted evidence is already a closed fixed-bucket histogram; raw
sample custody grows with the number of observations even when thousands
of observations map to the same few histogram cells. Separate memory
cost from the number of represented observations. A larger raw array or
forced background flush would postpone loss or add work at the worst
time.

## Fix & Regression Guard

### Bounded aggregate representation

Keep the active operation handle cap of 32, original measurement
thresholds and attribute/paint boundaries. For admitted production
collectors, replace completed raw FIFO custody with fixed histogram
cells for the existing bucket bounds. The primary grouping is the
complete closed end population: outcome, source for session switch,
kind/trigger for UI response, operation and collector surface. Preserve
all valid primary phases and interval-to-end histograms; no rounding
change or fabricated count. Per primary group use preallocated bounded
numeric buckets, count and sum. A completion adds at most its existing
finite phase count, using indexed closed labels and bounded bucket
search; no DOM/storage reads, per-completion timers, network,
serialization, string-key allocation or unbounded map growth. Keep raw
sample fixtures where needed for parity, but run deterministic regression
tests through the actual admitted production representation.

For WebKit stall context, use at most 32 exact closed context groups in
the stall collector. Each group owns its primary histograms and its
context/observed histograms together. When a new context cannot be
retained, aggregate its **primary** phases in an outcome-only group and
honestly count the separately lost context detail. Do not make up a
context or silently count incomplete context attribution as valid.
Drain retained groups whole so their primary and context counts stay
correlated. Other primary label tuples are a finite enumerated set,
not a cache of arbitrary input labels. A collector owns at most 384
histogram cells (22 bounded bins plus finite count/sum per cell), with
no raw completed samples. Bound logical unsent completed ends at 4,096
per operation, independently of cell count; on that cap use the
existing honest dropped-buffer accounting. Counts of begun, ended,
active, pending, buffer loss, context-detail loss and delivered ends
must reconcile exactly within the existing finite page counter lifetime.
No raw event history or new persistent client store.

### Idle delivery and versioned admission

Retain the q9hvcn 30-second periodic check, at most four callbacks per
collector/check, two collectors per admitted page, one callback and one
immutable transport envelope per collector, WebKit quiet/late timer and
recent interaction/stream/visibility/offline gates, no page-exit flush,
15-minute transport age, five-attempt bound and sign-out/principal
cancellation. An eligible slice selects one dirty operation fairly and
a bounded set of whole aggregate groups. Merge their matching closed
histogram labels; send at most 16 histogram points in one bounded
coalesced envelope, with measured worst-case <=24 KiB, no double
serialization. The native/fallback idle gate remains unchanged; the
number of represented ends no longer dictates the number of raw
objects visited/serialized. Retry/expire the exact immutable queued
bytes and sequence before consuming newer groups. Do not replenish a
quota to spin on network backpressure.

This requires an explicit aggregate-evidence capability and closed
wire variant, not silent reuse of the legacy count ceiling.
Controller first: preserve the old delivery variant's point count
<=16 and pending <=64; admit the new aggregate variant only under the
same current pilot/principal/engine/surface admission, with at most
16 points per batch, at most 4,096 represented ends per operation
batch/point, pending <=4,128 (4,096 completed plus 32 active) and the
existing monotone finite page counters. Validate histogram bucket
sums/counts, the complete closed labels, total end count, and cumulative
context-detail-loss snapshot (only for the stall operation); distinguish
detail coverage from primary end coverage. No arbitrary labels or
new public telemetry stream. Add the existing closed local query
filters for `ui.response` and tablet to allow exact admitted cohorts
to be selected before response caps. Retain requested-window,
deduplication, conflict and retention semantics. Expose the live
principal-bound capability through the established performance
capability discovery before enabling the Web aggregate representation;
old Controllers and older clients remain on the existing bounded raw
delivery path. Do not edit other owners' signal, API transport or spool
work. No scope expansion.

### Verification

- Decode real emitted OTLP and compare every primary histogram bucket,
  count, sum, coverage counter, sequence, and context-detail loss with a
  raw reference for diverse deterministic input. Reproduce both
  observed arrival/eligible-turn workloads; old q9 raw FIFO loses data,
  new aggregate custody retains and delivers primary ends in the same
  eligible opportunities. Test the exact logical/cell/point/body caps,
  all dirty operations and context overflow, admission and fallback to
  old Controller, immutable retry/expiry, visibility/offline/sign-out,
  and a saturated no-idle case reporting actual loss. Do not count
  local removal or an unknown page tail as received evidence.
- Use the exact same-build quiet Chromium full-product and WebKitGTK
  A/B contracts (both collectors active), with the required valid
  unprofiled/noise receipts, no extra long tasks and documented
  latency bounds. Include sustained busy and aggregate-full fixture
  work to bound the new completion path and actual uploads.
- Controller admission release before Web emission, exact integrated
  gate and narrow receipts, no Machine/worker or unrelated Web changes.
  Verify both admitted WebKit surfaces' >=80% observed end delivery
  for >=20-observation cohorts with complete local evidence; keep
  context attribution, physical-device acceptance and unknown tails
  separate. No activation for invalid or out-of-bounds A/B.
- chg-q9hvcn remains the approved, implemented open change and its
  failed field receipt is retained. This is a **follow-up proposal**,
  not a reapproval or a change to its approved digest. Before
  implementing, obtain owner approval of this design and explicit
  resolution of the overlapping living delta (formal amendment or
  supersession); never close the original as passing on current
  evidence.

## Delta

### MODIFIED req-qqtn73 @ sha256:000000000000: Zero hot-path cost and bounded local aggregate evidence

Capture keeps MAX_ACTIVE=32, no DOM/storage reads, timers, serialization
or network work on the measurement path. The admitted versioned
aggregate variant retains bounded fixed histogram cells (<=384 per
collector), not raw completed observations; at most 4,096 logical
completed ends per operation and 32 retained exact stall-context
groups. Preserve closed primary label/phase histograms, report explicit
context-detail loss independently, and count actual primary drops if
the logical cap fills. The new variant is admitted Controller-first
capability-bound with its finite count/pending ceilings; old clients
and Controllers retain the bounded raw path.

An admitted collector checks every 30 seconds, at most four idle
callbacks/check and one outstanding bounded envelope/flush per
collector, two collectors per page. Each idle slice processes one fairly
selected operation and whole bounded histogram groups, at most 16
points and 24 KiB per aggregate envelope, only under its existing native
deadline or quiet on-time WebKit timer and interaction/stream/visibility/
offline gates. No forced idle, page-exit transmission, persistence or
new capture on sign-out. Retry the immutable queued request before
draining more; keep the 15-minute transport expiry and five-attempt
limit, truthful sequences/loss/pending and unknown tails. Same-build
paired A/B for changed capture/scheduling or before enabling/widening
`telemetry.frontend_performance_pilot/scope`: zero added long tasks,
latency within the agreed paired-median bounds and live rollback
toggle. Require separate valid Chromium and WebKitGTK runs and field
delivery acceptance; isolated WebKit does not certify physical devices.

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

- Verified-by: `check:desktop-performance-ab`
- Verified-by: `check:logs-conformance`
- Verified-by: `test:tools/frontend-performance-contract_test.ts::each frontend operation is documented, admitted, reported and exercised by a browser fixture`
- Verified-by: `test:tools/frontend-performance-contract_test.ts::the optional stall capability is live and principal-bound, and observed durations keep their phase`
- Verified-by: manual:Planned actual-wire aggregate parity, count limits, field-rate regression, valid paired A/B and both WebKit field receipts.

## Verification

Proposal only. Pending design review, owner approval and resolution of
the open approved q9hvcn delta; no product code changes.
