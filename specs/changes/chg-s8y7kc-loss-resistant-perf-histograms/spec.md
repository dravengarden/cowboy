# Bound main-thread stall evidence by histogram cells instead of raw completions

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

The subsequent independently activated Web descendant
`cowboy-v1796983765` (same drain/capture source) continues the pattern:
10:24:17–about 10:52 UTC, mobile WebKit stalls 143/200 = 71.5%,
29 buffer drops and 28 pending; mobile UI response 65/69 = 94.2%,
four pending, no drops. Both have zero observed missing ends/gaps.
The latter's valid view/touch paint cohort (57 samples) has p95 upper
bucket 250 ms (warn against PERF-PROD-06); overlay/touch has only
eight samples and no percentile. This is evidence for separate
view-flow reproduction, not a cause attribution or physical-device
acceptance.

Reproduce the original arrival counts and the observed shortage of
successful idle opportunities with a disposable fake-clock fixture:
158 stall completions in approximately 18 minutes, with only thirteen
successful four-sample fallback turns (52 ends). Also exercise the
166-in-12-minute workload, including at least 32 distinct admitted
stall contexts, concurrent raw interaction collection, and delayed
idle/hidden/offline periods. Fix the arrival and eligibility schedule
in each paired trial, including a final success after at least 80% of
arrivals. The deployed raw queue must fail the delivery assertion;
the new stall representation must deliver at least 80% of the primary
ends in the same successful opportunities. No representation can
deliver arrivals after the last eligible successful turn: keep that
tail pending/unknown, not a synthetic success.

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

The most recent interaction cohorts demonstrate useful delivery with
the current raw drain; repeated sustained loss is established for
`main_thread_stall`. Restrict the follow-up to that measured operation.
Do not change the interaction collector merely to generalize a
representation, and do not infer that its earlier failed windows or
q9hvcn's acceptance have passed.

The emitted stall evidence is already a closed fixed-bucket histogram; raw
sample custody grows with the number of observations even when thousands
of observations map to the same few histogram cells. Separate memory
cost from the number of represented observations. A larger raw array or
forced background flush would postpone loss or add work at the worst
time.

## Fix & Regression Guard

### Bounded aggregate representation

Keep the active operation handle cap of 32, original detection
thresholds, surface and boot/active boundaries. Only the already
admitted `main_thread_stall` collector uses the new representation;
`recordMainThreadStall` ends with the single outcome `completed`.
All other operations retain q9hvcn's raw representation, limits,
fairness and scheduling. In the aggregate stall collector preallocate
three independent primary cells (`end`, `boot`, `active`), each
with the existing 22 bins, count and finite sum. Every valid retained
completion adds its end and the corresponding phase, with the existing
duration validity and bucket rules. A completion adds at most its
existing finite phase count using indexed closed labels and bounded
bucket search; no DOM/storage reads, per-completion timers, network,
serialization, string-key allocation or unbounded map growth. No raw
completed samples. Keep a raw reference for parity, exercise the
actual admitted representation in the regression.

**Primary custody is never partitioned by stall context.** The
three cells are drained in full on every eligible new-envelope slice,
regardless of how many different contexts occurred or how many detail
groups are pending. Bound logical unsent primary completed ends at
4,096; count actual primary buffer drops on that cap. Preserve
the existing finite page counters and report actual invalid/unreceived
histograms as loss, not invented durations.

Separately, retain at most 32 exact closed WebKit stall-context groups,
each with only the `context` histogram and its >=500 ms `observed`
subset. At most 4,096 logical detail ends can be pending separately.
Count attributed valid context ends even when the primary buffer is
full; if the primary drops that end, the detail cap fills or a new
context cannot acquire a free detail group, count the detail as lost.
Never replace/evict a dirty group to conceal loss; never fabricate a
context for Blink or for a context-free measurement. Retain exact
context cells in fixed slots, not a cache of arbitrary labels.
The maximum is 67 histogram cells (three primary plus two times 32
detail cells) per aggregate stall collector. Counts have independent
pending/loss custody; detail backpressure cannot affect primary
retention or delivery. No new persistent client store.

### Idle delivery and versioned admission

Retain q9hvcn's 30-second periodic check, at most four callbacks per
collector/check, two collectors per admitted page, one callback and one
immutable transport envelope per collector, WebKit quiet/late timer and
recent interaction/stream/visibility/offline gates, no page-exit flush,
15-minute transport age, five-attempt bound and sign-out/principal
cancellation. The aggregate stall slice first includes **all** dirty
primary cells (at most three points). Then drain up to six whole
dirty context groups (reserve two points each even if an observed
subset is empty), starting at a retained round-robin slot cursor.
Advance the cursor across selected slots; do not restart at the lowest
index while a group is re-dirtied. Every continuously dirty retained
group gets a turn within six successful new-envelope slices absent
backpressure. Detail-only and coverage-only batches remain eligible;
zero-count coverage is emitted only when no histogram point is needed.
One envelope has at most 16 histogram points, measured worst-case
<=24 KiB, no double serialization. The native/fallback idle gates
remain unchanged. Represented counts do not increase per-slice visits
or serialization. Retry/expire the exact immutable queued bytes and
sequence before draining newer cells. Never credit transport failure as
delivery or replenish a quota to spin on network backpressure.

Use the closed `delivery_variant=stall_aggregate_v2` wire discriminator
and live principal-bound capability `main_thread_stall_aggregate_v2`,
in addition to the existing stall admission. Controller first: preserve
the old variant's individual point count <=16 and pending <=64, and
all raw operation rules. Admit the aggregate variant only for
`main_thread_stall`, outcome `completed`, under the same admitted
principal/pilot/engine/surface and exact closed phase/context schema.
Bound to 16 unique points in one operation/sequence envelope, <=4,096
primary ends and <=4,096 context ends independently per batch/point,
and primary pending <=4,128 (4,096 completed plus 32 active). Validate
fixed buckets, counts and finite sums, bounds across the full envelope,
primary end buckets equal to combined boot/active buckets,
context/observed subset consistency and shared snapshots. The variant
and full point identity are part of deduplication/conflict checks.

Every aggregate stall snapshot carries the existing primary counters,
monotone finite cumulative `context_attributed`/before and
`context_lost`/before, and the finite gauge `context_pending`/before
(which may decrease). Before values describe the previous attempted
snapshot, never an inferred successful receipt. Validate
lost <= attributed <= ended, pending <=4,096 and lost + pending <=
attributed (including before-snapshot constraints). Attributed counts
eligible context observations, not all primary ends or both detail
milestones. Pending counts detail still in the live cells, not the
immutable attempted envelope. For a requested observed-time window
and each private page, the detail denominator is
last.attributed + first.pending_before - first.attributed_before;
detail loss is last.lost - first.lost_before; delivered is the sum
of unique received `context` point counts, not the `observed`
subset again. Missing is denominator - delivered - loss -
last.pending, with checked arithmetic and conflict/incomplete
coverage semantics. A refused/expired attempted envelope therefore
leaves missing evidence, not a fabricated local drop. Zero attributed
is no detail coverage denominator; no context-free/Blink row is
fabricated. Both the bounded Controller overview and daily aggregate
report must use this separate detail ratio/eligibility for context
histograms, never the primary end coverage. Unknown page tails remain
separate; never expose private page keys.

Pin representation for each collector lifetime and private page
sequence. The live principal-bound capability is chosen at creation,
never substituted into an existing page's counters. When policy or
capability changes, retire/seal the old owner and cancel its queued
work under the existing lifecycle; do not flush on exit, convert
cells to raw or claim a clean tail. A new collector uses a fresh page
identity and a fresh eligible live policy observation. Withdrawal,
sign-out or a 400/403 refusal stops the aggregate stall owner; no
repeated aggregate emission or fallback on the stale capability.
Old Controllers and older clients remain on the existing raw variant;
the interaction collector does not emit aggregate envelopes.

Keep retention and scope unchanged. Add the existing closed local
query filters for `ui.response` and tablet to allow exact admitted
cohorts to be selected before response caps; no new capture. Do not
edit other owners' signal, API transport or spool work.

### Verification

- Decode actual emitted OTLP and compare every primary bucket, count,
  sum within the existing floating-point precision, phase and valid
  detail with a raw reference. Reproduce both paired sparse workloads
  above; varied contexts (>=32), overflow and continually re-dirtied
  low slots must not reduce primary delivery or starve retained detail.
  Old q9 raw FIFO fails; aggregate primary delivers >=80% with the
  same successful turns. Test the exact logical/cell/point/body caps,
  independent pending/overflow, context-free/Blink outcomes, middle-of-
  page requested-time windows, coverage-only/detail-only batches,
  conflicts/missing/retry/expiry and both report projections. Exercise
  the original interaction path concurrently and prove its quotas and
  raw bounds unchanged. Test live capability appearance, withdrawal,
  Controller rollback/refusal and principal/sign-out cancellation;
  no mixed wire identities, no extra callbacks, hidden/offline and a
  saturated no-idle case reporting actual loss. Do not count local
  removal or an unknown page tail as received evidence.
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
  implementing, obtain owner approval of this capability-bound alternative.
  Keep q9hvcn's approval and package bytes intact here. Before this
  follow-up can close, explicitly resolve the failed original with the
  owner (approved amendment or supersession) and commit the corresponding
  req-qqtn73 scope: raw completed-sample and sample-slice caps apply
  to the legacy raw variant; common retention, admission, cadence and
  quiet gates apply to both. No conflicting normative limits or stale
  five-minute living cadence at archive time. Never close the original
  as passing on current evidence.

## Delta

### ADDED req-h7g5kd: Capability-bound stall evidence separates represented count from memory

Only the explicitly capability-admitted `main_thread_stall` aggregate
variant replaces req-qqtn73's raw completed-sample representation and
per-sample slice limit; all other operations and legacy stall owners
remain raw. Keep MAX_ACTIVE=32, no DOM/storage reads, timers,
serialization or network work on the measurement path. Three fixed
primary finished-stall cells are independent of at most 32 exact
two-cell detail groups (67 cells total); unsent primary and context
ends each have a separate 4,096 logical cap. Preserve valid primary
end/boot/active bins and explicitly count buffer loss and independent
context attributed/lost/pending counters before/current. Never use
primary coverage to claim complete context detail. The variant is
admitted Controller-first with its finite count/pending ceilings,
exact closed labels and live principal capability.

An admitted aggregate collector checks every 30 seconds, at most four
idle callbacks/check and one outstanding bounded envelope/flush per
collector, two collectors per page. Each eligible new-envelope slice
includes the entire dirty primary set plus up to six retained detail
groups using a fair rotating cursor. Keep at most 16 points and 24 KiB
under the existing native deadline or quiet on-time WebKit timer and
interaction/stream/visibility/offline gates. Report delivered context
ends, not the severe subset twice, with independent requested-window
loss/pending/missing and validity. Pin representation to the collector
page sequence; stop on withdrawal or refusal, start any new owner with
fresh eligible policy and fresh page identity. No forced idle, page-exit
transmission, persistence or new capture on sign-out. Retry immutable
queued bytes before draining more; keep independent 15-minute expiry,
five-attempt limit, truthful sequences/loss/pending and unknown tails.
Require valid paired Chromium/WebKitGTK overhead acceptance and both
separate WebKit field delivery receipts; isolated WebKit does not
certify physical devices. Archive only after the approved raw-path
scope/cadence disposition of req-qqtn73.

- Verified-by: manual:Planned actual-wire aggregate parity, count limits, field-rate regression, valid paired A/B and both WebKit field receipts.

## Verification

Proposal only. Design-review findings in call-pr2a7948 addressed in
this draft; pending explicit owner approval. q9hvcn remains unchanged
and open. No product code changes.
