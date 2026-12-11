# Unified local-first Trace and Performance evidence

## Context

**Outcome.** An operator or authorized agent can diagnose latency, jank,
resource growth and runtime failures across Hawk, OVH, Falcon and MacBook Air,
and Desktop, iOS and PWA, from one Matrix Observability workspace. Start at a
session, anomaly, SLO bucket or build comparison; move to a correlated
waterfall and resource timeline without SSH, manually joining clocks, or
learning a different query language for each host. Make the measured
find–reproduce–fix–regression-test–observe loop permanent. Collect the greatest
useful **content-free** evidence that fits the interaction, storage and
resource budgets; neither collecting nor inspecting it may interrupt use.

This is a Tier 3 architecture change, not permission to implement new
collectors, deploy Machines, change worker pins, or enable a wider pilot.

### Inventory and gaps (2026-12-11)

Source baselines: Matrix
`0c2675a034bad5477784e33400ae4e0507932b21` (fetched origin/main),
Clio `649832791f728d4c819b2c808b491498c0165597` (upstream main),
Columbus `a10e1ccf09b7644b38d605d254cfeae09aa137ea` (tracked host
configuration). These are source observations, not proof that each release
is installed everywhere.

| Layer | Verified existing evidence / contract | Gap and decision |
| --- | --- | --- |
| Browser/native surface | `web/src/otel.ts`, `otelOperations.ts`, `store/connection.ts`; [client OTLP guide](../../../docs/client-opentelemetry.md#owned-runtime-trace-boundaries): sampled (10% roots) connect/reconnect, command ACK and first output; W3C context on submit. `src/otlp.rs`, `src/observability.rs`, `observability_api.rs` sanitize authenticated client OTLP and dedupe before admission. `req-v10005`, `req-fs5spn`. | Reuse the encoder, bounded short retry, principal-bound admission and signal spool. Add only missing owned timing/correlation boundaries; distinguish shell kind, engine and capability. Native process resources and ceilings belong to the client telemetry owner, not this change. |
| Controller → Machine → worker | `components/wire/src/runtime_trace.rs`, `src/runtime_telemetry.rs`, `src/runtime_trace.rs`, `src/worker_telemetry.rs` already encode seven linked stages: dispatch, Controller queue/delivery, Machine dispatch, worker queue, actual ACP prompt and first output. Nonce binds authorized submit to session, Machine and owner; replay/epoch fences; bounded timers. | Do not replace the trace model. Fill missing reliable origin/build/session/connection/turn attribution and return-path stages. ACP timing includes provider wait; provider internals are opaque unless a Matrix-owned adapter explicitly supports instrumentation. Existing spans returned to Controller are not proof of Machine-local origin; annotate storage versus origin. No per-token spans. |
| Matrix local evidence | `src/logs/{data,storage,source,capture}.rs` stores actual OTLP protobuf in private rotating SQLite segments per observing host; `cowboy.logs.page/v1` keyset uses observed time and record ID; `logs rpc` is a bounded, host-account CLI/SSH reader. Machine/worker captures can retain runtime spans locally (`forward_runtime: false` default). `src/ui_logs.rs` is a separate Clio LogFs record-v1 writer/reader. `req-v10001`–`req-v10004`, `req-v10012`. | Not every store is standalone Clio's filesystem. Preserve the existing formats/writers and budgets; implement source adapters over existing bounded readers. Do not remotely mount files, copy DBs, invoke arbitrary commands, require a new collector or double-write. Introduce generic Clio adapter when its versioned interface is available. |
| Generic Clio | Clio `specs/domains/query.md` req-8d7k3m/req-y9r2f6; traces req-b20010–req-b20014; metrics req-b20008/09; `rust/crates/clio-cli/src/trace.rs`, `skills/clio/references/output.md`: offline `query/trace/agg/metrics --json`, source fallback/fan-out, coverage/reasons, interval coverage, local parent/peer/link hints; newest suffix, unversioned JSON, no stable caller cursor. Server GET endpoints are `/healthz`, `/stats` in `clio-server/src/server.rs`; standard OTLP POST. | Generic versioned caller interface, bounded trace/time-window selection, stable source/record ordering and safe paging, mergeable interval statistics/metadata and source coverage. Clio never knows a Matrix Machine, product principal or clock synchronization scheme. No new forwarding; Clio remote sinks allow selected metrics/error logs, not traces (req-b20015/16). Request isolated in Clio session below. |
| Local analytical engine | `src/observability_overview.rs`, `src/analytical_query.rs`, `src/ui_logs/anomaly.rs`: rolling/exact 5m..30d windows (absolute 1m..30d), local observation clock, closed-hour cache, rate-limited reads, bounded scan/point populations, no passing incomplete cohorts. `diagnostics.observability_overview`, `diagnostics.ui_anomalies`, `diagnostics.signal_digest`, `diagnostics.incidents/logs/metrics` in Matrix control catalog. | Existing projections are excellent local adapters. No one typed trace/series/compare federation. Old reads remain compatible; new views share one projection service with these readers, not another analytics implementation. |
| SQLite / queue evidence | `components/sqlite-observe`, `src/logs/sqlite_metrics.rs`, overview SQLite section; `req-y10001/02`: holder/waiter, origin/fingerprint, SQL/idle/action, reserved-pool attribution, peak markers, missing intervals; `src/remote_runtime/pump_observation.rs` and Machine broker liveness counters/typed signals. | Read these same evidence contracts, including sampled vs observed ticks, never infer causality from coincident pressure or count a missing interval as zero. New server resource signal definitions and database scheduling are owned by neighboring sessions. |
| Clocks and transport | `components/wire/src/machine_protocol/frame.rs` heartbeat has only `sent_at_ms`; `machine_connection/frames.rs` observes arrival on Controller. Existing authenticated, connection-fenced Machine command/reply routing (`src/machine_control`); `machine_connection.rs` and Machine CLI use bounded writers. | A one-way timestamp is **not** a clock estimate. Add optional bounded four-stamp heartbeat echo using negotiated capability, no overlapping probe or new heartbeat duty. Separate low-priority read lane, never await store/diagnostic work in business readers or writers. |
| Observability UI | `web/src/observability/{ObservabilityDashboard,PerformanceSloPanel,BugsAnomaliesPanel,ClioStorageHealthPanel,useObservabilityDashboard}.tsx/ts` (hook is .ts), `web/src/api/observabilityApi.ts` and browser conformance fixture: operator-only dashboard, no ambient polling, cohort/gap-aware p95 and anomaly handoff. | One existing dashboard grows a Trace/Perf detail mode and shared scope/time state, not another console; link rows and session actions to the same workspace. Shared typed service with AI. |
| Existing skills | Built-in `src/cowboy_skills_catalog/perf/SKILL.md` already supplies `/matrix:perf`; repo `.agents/skills/frontend-performance/SKILL.md` owns Lab and frontend budgets. Clio's `skills/clio/SKILL.md` is offline/host-level diagnosis; Columbus `machines/hawk/nixos/services/victoria/skills/victoria-{logs,metrics}/SKILL.md` are host-level fallback. | Improve the existing built-in, make it the only top-level Matrix perf playbook. Reference established fixtures/contracts and lower-level skills instead of copying them. Ordinary agents use scoped Matrix reads, not raw files or host fallback to bypass authorization. |
| Host infrastructure | Hawk service listing: `matrix.service`, `victoriametrics.service`, `victorialogs.service`, `victoriatraces.service` active; `clio --version` 0.3.0; frontend daily/observe timers scheduled. Columbus `machines/hawk/nixos/docs/services/victoria.md` explicitly says Matrix no longer binds Hawk Victoria; host journal/scrapes still run. | Treat Victoria as supplementary host evidence, not a product trace warehouse or required dependency. A catalogued bounded adapter for already authorized Matrix-related host aggregate signals may expose separately labelled series; no arbitrary LogsQL/PromQL, cross-service log bodies, remote export expansion or host changes here. Host collection belongs to Columbus. |

Live Matrix MCP at inventory time: `machines.list` showed all four Machines
connected; discovery exposed the local analytical operations, not a federated
trace service. A one-hour `diagnostics.observability_overview` returned
`cowboy.observability.overview/v1`, pilot enabled/scope all,
`local_query_complete: true` but `coverage_status: incomplete`;
SQLite and UI coverage are separate. This is an example of why a successful
scan cannot be called a healthy population. It does not certify collectors
or retention on any remote Machine or physical client.

### Work ownership

Queue submissions with notify were accepted for:

| Owner/session | Boundary |
| --- | --- |
| `sess-q25qeb5x` / chg-kaszke | Desktop/iOS/PWA/native client sources, independent admission and capture/transport/report/query budgets, ownership/resource ceilings and regression gates. Provisional manifest verified at `415c4132e2622c337b12d4a2cbb7369706228151` (req-cm6m02/04/06/07/08), not an approved wire; consume only accepted semantic contract. |
| `sess-9w3615m6` / chg-tcfw39 | Server process/runtime/channel/DB and owned-unit instruments, resource budget/verdict/cohort/alert rules, host-infrastructure requirements to Columbus (not implementation). Verified provisional tracked draft `c66ab662550d76b5e48b68ccb9f12d1090795160` (req-sre001–008), under separate Neon review, not approved. This change alone owns generic Clio **query/trace** requests. No Clio host collector or mandatory profile signal. The server owner's separate `sess-g3cmw59r` / chg-rms3km is only deferred generic OTLP Profiles assessment, not an implementation dependency. |
| `sess-8xtekz5t` / chg-mtg03g, chg-q9hvcn/chg-s8y7kc | SQLite scheduling and field-evidence reliability. Completed coordination confirms exact current coverage and histogram contracts below; additional prospective fields remain unsupported until accepted/shipped. |
| `sess-ch2s8zn5` (created in Clio workspace; initial prompt `initial:sess-ch2s8zn5`, notify accepted) | Generic, versioned offline caller query/trace/metric-interval/aggregate interface: exact IDs and bounded windows, stable keys/continuations, per-source coverage and clock metadata, mergeable results; distinct output vs work caps, tests across rotation and stopped collector. Clio owner must approve its own new contracts. No consumer topology, auth, client ingest, skew algorithm, resource collection/profiling, forwarding or deployment. |

Clio dependency response: `sess-ch2s8zn5` completed its request turn,
proposing `chg-pvqg8d`, digest
`sha256:0bd00a8796d5c388dd97c548ad9205054b6de8c586e531faea332d0780099d8a`.
The proposed generic `clio read-rpc` is versioned typed stdin/stdout JSON,
local aliases only, absolute nanosecond windows, frozen bounded read snapshots
and replayable cursors (explicit expiry), stable source/record keys,
per-source coverage, raw emitter times, mergeable aggregate/metric interval
contributions and limits. The Clio owner reports baseline checks passing
(168 existing tests and doctests), **new fixture implementation and exact
owner approval pending**, plus contribution-guide issue registration blocked
by unavailable GitHub CLI auth. This is a proposal/receipt, not a shipped
wire contract or a Matrix prerequisite for A/B. Consume only a released,
verified interface. If a generic reader's snapshot lives only for a
bounded reader process/lease, keep that lease separately capped or return
typed cursor expiry; never silently re-run a newer snapshot on continuation.

Do not modify the neighbors' in-flight packages or collector code. Catalog their
accepted signals only after their own gates; unsupported signals are absent with
a reason. The resource producer owns aggregate and verdict/alert policy,
not this query plane. No invented resource thresholds or duplicate alerts. Existing frontend aggregate pilot,
retention, cohort and no-raw-page rules (`req-qqtn73`, `req-9f6aka`),
client failure spool and SQLite measurement semantics remain unchanged. This
proposal adds separate bounded timing projections, not raw frontend
PerformanceMonitor events or a widened pilot. Any further expansion outside
this digest requires another owner-approved delta.

## Options & Trade-offs

| Option | Decision |
| --- | --- |
| Central raw OTLP/trace warehouse on Hawk (VictoriaTraces, etc.) | Reject. New always-on network/storage cost, privacy/cardinality, SPOF; changes Clio's local-first and forwarding contract. |
| Query remote stores via SSH, vendor dashboards, or per-agent Clio scripting | Retain for authorized host incident recovery, not the product. No consistent principal scope, time axis, pagination or Machine-offline coverage; shell access is not an application read capability. |
| Generic Clio implements global discovery/federation/client ingest | Reject. Clio's generic standard OTLP/local bounded store/offline query charter knows nothing of Machine identity or product auth. |
| **Matrix federation over local source adapters** | Choose. Small typed queries on demand over the existing authenticated Machine connection, merge bounded projected evidence in Controller, identical UI/MCP contract. Accept partial answers and uncertainty instead of requiring availability of every host. |

## Decision & Invariants

### Boundaries and data flow

```
Desktop WebView / iOS shell / PWA
  sampled W3C trace context + bounded typed telemetry
       -> authenticated Controller intake -> standard OTLP -> local evidence
       -> existing submit / runtime wire -> Machine -> worker -> owned ACP
                                      local OTLP / Clio at each observing host
       <- live output timing (optional bounded correlation; no business replay)

Observability UI              /matrix:perf (Matrix read program)
          \                         /
           Controller typed query/projection service
              | local read adapters     | authenticated, negotiated READ request
              |                         +---- Machine A -> local adapters
              |                         +---- Machine B -> local adapters
              |                         +---- offline -> explicit coverage
              +---- Hawk-local sources / permitted host aggregates
                 bounded k-way merge, coverage, clock map, no write effects
```

Storage Machine is not necessarily emitting Machine; a browser/native client
is an independent emitter, not a pretend Machine (the Controller stores its
accepted OTLP locally). Retain the observing-host authority and original local
format. Matrix already retains OTLP protobuf (including separate frontend
histograms) and Clio-compatible logs. The same local read interface adapts
these and a configured standalone Clio source via its pinned generic read
contract. For a new standalone Clio sink, Matrix authenticates, rate-limits
and sanitizes first and emits **standard OTLP** to the configured local
endpoint; Clio requires no client-specific ingest feature. Do not move
existing evidence, replace its writer, centralize trace forwarding or depend on
Clio serve for offline reads. One authoritative source per population; any
temporary migration shadow is labelled and excluded from aggregation.
Existing optional external egress policy is unchanged. No Clio-specific client
SDK. Generic Clio's current metric interval contract (req-b20004 at 64983279)
accepts gauges, delta sums and delta explicit/exponential histograms, not
cumulative streams. Keep Matrix's retained OTLP temporality and existing
reader semantics; emit only supported standard OTLP into a generic sink,
never silently feed cumulative counts or reinterpret unsupported points.
This is an adapter compatibility boundary, not a new Clio ingest request.

Define a local read adapter (Matrix-owned typed query, result, source ID,
capabilities). Only configured source aliases; support Matrix OTLP SQLite
logs/traces/metrics, existing frontend aggregates and anomaly/incident/signal
projection, and version-matched generic Clio query when accepted. No new
SQL, shell, remote URI, filesystem locator, regex or unconstrained attribute
query from UI/AI. Only source implementation knows local paths. Supplemental
host aggregate adapters use the same bounded selection contract, explicit
scrape provenance and coverage; an overlapping mirrored source is not
independent evidence. Retain quantities/units/source semantics, not a new
event store. Querying the colocated Controller and Hawk Machine must not count
one physical store twice.

**Producer / consumer interface.** Map the accepted producer catalog into
the finite query catalog rather than prescribing a second on-disk schema:
stable metric ID and measurement revision, kind/unit/temporality and reset
identity, origin/storage/clock basis, interval endpoints and cadence,
bounded role/Machine/build/client-kind/engine/lane dimensions, mergeable
population statistics, expected/sample/observed/lost/missing interval
coverage, capability and allowed aggregation/comparison, and accepted
budget/verdict/alert rule references. A producer may expose a bounded aggregate
projection instead of raw rows. If a field or merge representation is
unsupported, preserve its limitation; do not invent a value or verdict.
Private owner-authorized span/log evidence references may identify
session/incarnation/execution/connection/turn; those identities do not label
resource metric series or enter shared aggregate cache keys as user dimensions.
Join the resource producer, chg-q9hvcn frontend aggregate evidence and
chg-kaszke client-resource evidence only at the **display/correlation** axis.
Each has its own resolved windows, expected interval/sample denominators,
capabilities, coverage and predicates; query separately where needed, report
the actual resolved interval per track. Do not force a common sampling grid,
recompute producer verdicts against another cohort, or use the RUM evidence
window as a resource ceiling denominator. The find/compare primitives consume
accepted budget/breach/alert evidence; they do not define a new alert policy.

The provisional server manifest specifies the OTel semconv 1.45 subset
only for quantities with matching semantics; preserve current/sampled-peak/
true-lifetime-peak, charge/RSS/PSS/footprint, actual monotonic same-lifetime
delta/endpoints and supported extrema separately. Distinguish runtime vs
execution placement, enrolled host, role/service, source/scope/capability/
build, and finite operation/route/device/origin/workload buckets. No exact
session/execution/connection/page/PID/trace/principal/account identities
in **metric labels or metric resources**; instance/epoch fencing remains
internal to the producer, exact unit/connection identity only scoped private
log/span detail. Do not extrapolate sampled units to full totals.
Its proposed local projection window is 5m–30d, <=1.5s/source,
4,096 records/family/day, 65,536 points/window, <=20 rows/12 trend points
per page and 12 KiB, independent of RUM/client resource budgets. Honor these
stricter producer ceilings as well as federation ceilings, not widen a
shorter window or finer step silently; catalog reports supported windows/
resolution. Preserve its proposed independent 7d raw, 30d hourly, 90d daily
retention (not a change to existing budgets). Consume its accepted verdict
and episode states, not recreate them: complete retained interval evidence,
same-generation endpoints, >=80% scheduled/source-scope coverage,
>=20 delivered histogram observations for percentiles, overflow unknown;
disabled/unavailable/incomplete/insufficient/observed/pass/warn/breach
remain distinct. Exact thresholds, episode/alert policy, capture and optional
profile limits remain entirely in the producer's own approved package.
The adapter can return nonmergeable summaries when histogram distributions
are unavailable and then withhold a global merge/rank. Use the proposed
single producer-owned `contracts/resource-telemetry-instruments.json`
name/type/unit/label manifest shared with chg-kaszke after both approvals;
this consumer maps its versioned dictionary and tests compatible decoding,
does not create another manifest or assume responsibility for its writer.
Carry exact nullable extrema and gauge last timestamp vs sampled max,
covered monotonic duration and counter-lifetime/reset semantics, complete
histogram edges/counts/sum when available, gap ranges and producer-issued
budget/rule revision, verdict and alert episode.

The provisional client manifest uses service.name/service.version, os.type,
closed matrix.component, matrix.resource.source/coverage; preserve the
producer coverage enum separately from federation availability, scan and
clock state. Form factor, engine, platform, native/installed/tab container,
loaded Web and native build and admitted workload/visibility/phase/context
buckets remain distinct. Use standard process/system/network instruments
only for actual OS measurements with matching units/types; Apple footprint
is not RSS, one-core percent is not normalized utilization ratio, logical
browser/cache/IDB I/O is not physical IO, and daily MetricKit report scope
is not an interval/page sample. Match only accepted semantic revisions of
matrix.client.* and common standard metrics. No raw resource sample, page
ID, PID, URL, stack, or exact owner/session/connection inference from a
cohort/time overlap. Exact correlation requires separately authorized trusted
lifecycle detail. No third client collector, additional flush or unadmitted
native bridge; use the producer's existing bounded local aggregate reader.

### Origin, correlation and capture

Retain standard OTLP `service.name`, `service.instance.id`, `service.version`,
`host.id`/`host.name` and process role/instance (PID alone is not identity);
reuse existing Matrix `cowboy.machine.id`/`host.id`, `cowboy.session.id` and
generation mapping, normalize to typed projected keys
`origin.machine_id`, `origin.role`, `origin.instance_id`,
`storage_machine_id`, `source_id`, `record_key`.
Stamp actual Controller, Machine, worker and adapter build/release where known
(not whichever release is currently online). A client has closed kind
(desktop_shell, ios_shell, pwa, browser/other), platform, engine, admitted
capability, Web build, shell build where available, and short-lived client
instance. Unsupported measurements/build identity are unknown. Classify
client-reported provenance as such; it cannot establish host/session authority.

Use W3C v00 sampled trace/span/parent (links where true asynchronous relation)
from the existing carrier, plus Controller-established scope and exact owned
session incarnation/agent, execution instance, connection and turn or client command ID where
actually bound. IDs are correlation, **never** authorization. Legacy
`s:<session>` anomaly/incident trace hints remain hints, not W3C IDs. Model
resource tracks by finite dimensions (role, build, machine, client kind,
engine, pool/lane etc.); no per-session/client/trace or exact execution,
connection, page, process/PID, principal or account identity in metric
labels, metric resources or egress. Instance/epoch needed for dedup/reset
is internal; detail identifiers belong only in local, scoped diagnostic
records. Do not return owner hashes, private nonce, paths, raw protobuf,
arbitrary attributes, prompt/response/tools, document/SQL values or process
arguments. Typed diagnostic code and existing admitted sanitized source
site/fingerprint are sufficient for attribution. Preserve the authority
binding before attaching identifiers to local spans; old unbound records may
be visible as safe aggregates but not as owner-scoped detail.

Keep current trace sampling, budgets and replay/expiry rules. Add missing
timings at real boundaries of first live output: worker emission/tunnel
handoff, Controller receive/admission/fan-out, client receive and committed
render/frame opportunity (label accurately, not proof of paint). Measure
bounded per-turn first/completion or coalesced-stream summaries, not every
token, keystroke, rAF or WS update. Reconnect, UI response and failures use
their existing explicit roots/codes; actual association only, no join by
session/time alone. Measure spans using monotonic durations; if no first
output, nothing to measure. Do not ascribe upstream model time from an ACP
wait. A Matrix-owned Provider adapter may extend the context across its owned
boundary only with negotiated support and its normal release/approval; no
propagation into arbitrary Provider CLI args/env, native ACP payload or
vendor/model request; display otherwise opaque ACP wait. New metadata stays
outside durable business events, queue, transcript or snapshots. Invalid,
untraced, replayed, foreign or expired metadata cannot change delivery; use
existing fences and independent typed failures. Trace sampling and
capture/retention policies are separate from scan completeness: retain
bounded started/finished/dropped/unsupported observation counts where
available, never imply an unsampled span was observed.

### Clock model and window selection

Controller reference windows are absolute UTC epoch-ms half-open `[from,to)`;
relative windows resolve once. Source adapters declare observed/ingest,
effective/emitter or interval clock and precision. For Matrix retained logs
use observed time for selection (client relay observed at Controller), preserving
original event/span start/end and monotonic duration for display. Resource
points retain measured interval and labels; convert units only losslessly or
declare approximation. The requested reference window is not a replacement
for a producer's interval convention (e.g. resource `(from,to]` or
Clio's inclusive effective-time record filter). Translate with the stated
endpoint/precision semantics, keep original bounds and actual covered
monotonic duration, use only eligible source intervals for aggregation.
An interval crossing an unsound boundary stays labelled partial/unmapped;
never shift a right-inclusive bucket into another population or split it
without source evidence. Clio may lack observation timestamps; distinguish that,
do not re-label emitter time as receive time.

A negotiated heartbeat echo can carry Controller send/receive wall and
monotonic stamps c0/c3 and Machine receive/send stamps m1/m2 (one outstanding
probe, piggyback existing cadence, epoch/nonce bounded). For a sound exchange,
Controller-minus-emitter offset lies in `[c0-m1,c3-m2]`; midpoint estimate
and uncertainty at least half interval width plus timer precision/drift.
Use measured round-trip minus peer elapsed to reject invalid samples and
prefer low-delay anchors. Reject wall/monotonic divergence, inverted ranges,
stale anchors, boot/connection change or wall step; derive a new clock epoch
rather than silently smoothing a step. Retain only bounded compact anchors
in the local diagnostic retention budget, not per-frame clock records.
Historical mapping requires same known epoch and observed valid anchor within
60s of the mapped time (with precision/drift bound); otherwise unknown. Freeze
anchor set/quality for a query and its continuation. Client clock mapping may
use the equivalent already-live authenticated command/ACK exchange and
page/native clock epoch, never add periodic probes for inactive clients.
Without evidence, client or Machine events show original/received time and
uncertainty, not an arbitrary current offset. The Controller's receive time
does not prove when a remote operation started.

For mapped source windows, translate and expand by bounded uncertainty; retain
actual queried windows and uncertain boundary items. If source epoch/time
translation cannot be bounded, exact-ID/time search can yield local-clock
hints but mark temporal coverage incomplete; no extrapolation using today's
offset. Do not invent precise ordering, redistribute uncertain histogram
buckets or subtract wall clocks across processes to compute latency.
Render a shared reference axis with uncertainty bands; an unmapped lane is
explicitly unaligned. Parent/link evidence, not timestamp containment,
establishes causality; asynchronous children may finish after a parent.

### One typed read service (UI and AI)

Reuse existing diagnostics control domain, HTTP ProductOrAdminOperator scope,
no-store response and MCP bounded read framework. Add
`diagnostics.perf` with a tagged `query.kind`; HTTP
`GET /api/observability/perf` accepts the same closed typed parameters
(using the existing query-envelope mapping). One query/projection engine;
no separate AI analytics API. Discover the request/result schema via
`matrix.control.describe("diagnostics.perf")` and a small `catalog` kind
(source/Machine capabilities, metric ID, semantic revision, units, kind,
time basis, allowed dimensions, comparison/aggregation rules). Validate both
ends against the catalog. No custom SQL/PromQL/LogsQL, scripts or free-form
query language. Six analytical primitives:

| Kind | Input besides common scope/window | Result |
| --- | --- | --- |
| find | signal class/code or approved SLO/resource-budget filter | Ranked, paged anomaly, incident, SLO bucket, breach/coverage or candidate regression references. Existing budget definitions only. |
| trace | exact W3C trace ID, optional scoped session/turn or evidence reference | Projected span/log event rows and scoped links/parents, original and mapped times, source/clock quality; missing lane explicit. |
| series | catalogued metric IDs (up to 4), step, allowed group dimensions | Time-bucketed values, sample/population/interval gaps and units per series/source. |
| top | metric ID, allowed grouping (e.g. pool/origin or route), stat | Globally ranked groups only with mergeable evidence; else stated per-source ranks/partial. |
| compare | two absolute ranges or matched build cohorts, metric/group | Side-by-side compatible values, sample/coverage, change and uncertainty; no change for incompatible/unavailable or ratio vs zero baseline. |
| around | time anchor or evidence ref, bounded before/after, scoped session/connection/turn or machine/process | Nearby typed events and aggregate track refs, distinguishing measured relation from temporal coincidence. No unbounded expansion. |

Common inputs: one time range (default 24h; trace/around recommend narrower
window), Machine filter, role/client kind/platform/engine, build/source
revision, optional authorized session/connection/turn, catalog filters,
limit and cursor. Up to 16 scalar filter values, closed tokens and bounded
lengths. Select one producer population/lane per analytical page; `series`
metric IDs and `compare` pairs share that population. `find/around` return
typed refs to other populations rather than embedding a second heavy scan;
UI/agents compose separate reads. `compare` pins both ranges and same
semantics separately. New ID
values use existing opaque identifier rules; standard W3C IDs stay standard.
Result `cowboy.observability.perf/v1`: resolved query/window, source snapshot,
coverage, clock quality, typed rows/series, omission/paging evidence and
non-secret evidence references (source/record key, resolved range, kind and
scope; link revalidates authority, never a bearer credential). Keep native
precision for duration; encode timestamps outside exact JSON integer range
losslessly (e.g. nanoseconds as decimal strings). Legacy reads keep their
meaning and response schemas; new local adapters reuse their computations.

**Authority.** Current product operator (including Owner) sees own
session/anomaly/span detail, checked against server-owned principal and session
incarnation or trusted owner stamp on evidence. Product aggregate permissions
stay as today for closed service-wide cohorts without private dimensions;
only explicit admin operator or auth-off as existing policy permits all
owners. Trace IDs, correlation, client fields or peer hints grant no authority.
Before narrowing, counting, grouping, ranking, linking or caching, enforce
scope at source and recheck when projecting at Controller, including
pagination and current owner/session visibility. For trace-only queries
without a session, use proven owned records/binding; do not fan out an
unauthorized trace guess. A request can be narrowed to an authorized
session to discover Machine spans. If a W3C ID matches multiple independently
bound correlations, return separate scoped candidates; join only proven
correlation and session/incarnation/agent, not ID equality. Unbound rows
cannot enter product detail; give generic scope-unavailable coverage, not foreign existence/counts.
Do not infer scope from the host of a session or expose raw site paths.
Authenticate remote reads as the existing Controller on its current Machine
connection; use finite source selection, request ID/connection epoch/service
binding and authorization-scoped selector. Reject stale replies. No agent
direct remote read credential, worker wake, state/lease mutation, account
change, provider invocation or privileged command.

**Work and response limits (initial hard ceilings).** One source-target is
Controller-local or one Machine, across all its adapters. Window 1m–30d (or
narrow around-anchor interval within this maximum); absolute range always
bounded. At most 8 targets per page including local; 4 parallel target
queries; larger inventories explicitly select/page target groups (not a
globally ranked complete result). At most 4 in-flight federated pages per
Controller, 2 per caller; per-caller token bucket 2/s, burst 4. One active
diagnostic scan per target; no unbounded queued scans. Each target has 1.5s,
8,192 scanned records, 65,536 metric points, 16 MiB decoded scan bytes and
bounded configured source/segment enumeration (at most 16 configured source
streams and 64 visited segments per target per page); preserve stricter underlying
budgets. Total page deadline 3s including fan-out/merge; no late work keeping
permits alive invisibly (cooperative scan cancellation or killed bounded
reader, count still-running task until settlement). Reply at most 16 KiB per
Machine frame including envelope; 12 KiB final projection including compact
coverage, up to 50 detail rows or 120 buckets per series/page. Reserve bounded
per-target coverage, reasons and paging metadata before allocating the row budget; no silently omitted target status. Explicitly
omit/continue/narrow when limits bind; don't turn limits into population
success. No large frame or scan on the heartbeat, runtime or
Store writer lane. Low-priority bounded diagnostic queue with business
traffic preferred between small frames, drop diagnostic before pressure
can stall/disconnect normal work. Cancel or abandon on view close, timeout,
connection replacement or authority loss; no retries on the transport loop,
no automatic full traversal. Single-flight compatible scoped reads and
reuse only bounded immutable closed evidence caches (max 64 compact pages,
5m TTL; no cache crossing owner, query, source-generation or clock map).
Historical cached data is labelled with its observed state; cannot answer
for a newly offline source as live. Admission saturation is typed busy
(`429` + retry-after for HTTP), not an ever-growing task list. Keep distinct
frontend latency, client-resource, server-resource, and detail scan/point/
response budgets and cache/admission lanes, including existing local readers'
reserved limits; one population cannot spend another's budget or wait in its
lane. Apply global federation bounds additionally, with nonblocking admission
and explicit busy/deferred status if a shared target is occupied. No extra
worker pool or query pressure on the existing frontend path.

**Coverage and merge.** Snapshot the requested authorized Machine/source
inventory including offline/unavailable/unsupported, not just responses.
Per target and source report availability (including offline), scan coverage
complete/partial/unverified/unavailable, source reasons, retained and
scanned intervals, selection clock, missing/invalid intervals,
capture/sample/delivery/loss evidence, conflicts, and truncation vs sound
pagination. Unsupported capability, stale data, incomplete scan, retention
gap, missing observed interval and unobserved page tail do not yield a pass.
A complete local scan with no retained matches does not mean no failure;
only claim evidence under that selection and capture policy. Preserve
existing SQLite sampled/observed intervals and RUM population/verdict
requirements; coverage is computed before display cap and across the
requested population, never just rows on screen. In the current SQLite
five-minute marker, five drains, 295–305 sampled seconds, every sampled
second observed, zero unobserved connections and a matching 295–305s
interval span are required (`src/logs/sqlite_metrics.rs` used marker,
`req-y10001/02`). Preserve separate Machine and pool namespace windows;
missing intervals and hook/drop evidence cannot produce complete coverage.
The existing RUM gate remains complete/non-conflicting, >=20 samples
and >=80% observed delivery in the identical closed cohort; do not mix
engine/build/source/phase or claim a missing page tail was observed. Show source separation
when an aggregate is not sound. All sources unavailable differs from some
successful partial; offline is not itself loss of retained evidence.

For detail, use stable source/store generation + record key; for replicated
runtime spans dedupe only with proven matching origin/identity/scope and
equal measurement, prefer local origin, mark differing copies conflicting.
Do not dedupe events by timestamp, message or trace ID alone. Translate
each fixed clock epoch slice, order by selected normalized observation-time
key plus stable source/record key (unmapped records use explicitly separate,
deterministic source-local order); rendering span starts is separate from
page order. K-way merge needs the next head or proven exhaustion of every
included ordered source before consuming it. An opaque bounded continuation
binds caller/scope, schema, resolved filters and original windows, source
inventory/generations, cursor per source and consumed tie keys, frozen clock
map and snapshot/high-water. Never substitute a changed relative window,
offset or source after paging. Return no continuation on incomplete scan,
unsupported ordering/unstable snapshot, unaccounted oversized row or
unavailable source that prevents proof of ordered continuation; give explicit
narrow/restart hints. Retention/rotation or late arrivals preserve pinned
semantics or expire with typed reason, never silently skip/duplicate. Recheck
authority on every continuation; no indefinite server-held snapshot.

For aggregate, only merge same semantic revision, time basis, unit, phase,
cohort and compatible population, with mergeable statistics across disjoint
sources/intervals: sums/counts/deltas, labelled extrema, appropriate gauge
latest/max (not arbitrary sum), explicit or compatible exponential histogram
buckets with declared approximation/bound. No average of percentiles, no
global top-K from truncated per-source top-K, no conflation of cumulative
epochs, mirrored copies, Blink/WebKit, active/boot or sampled vs full
denominators. If complete candidate group merge is too expensive, return
per-source results or partial/unsupported, not an invented global rank.
For SQLite distributions retain req-y10003 (global/detail pairing,
per-series cumulative differences and resets, exact min/max and unknown
overflow percentiles; pre-window baseline is not a counted sample).
Do not zero-fill absent resource points or re-bin a bucket whose time or
histogram semantics cannot be established. Compare compatible cohorts
only; match workload/capture conditions and use existing SLO gates
(`req-9f6aka`, `req-v10009/10`).

### One workspace and one skill

Extend existing Observability navigation and dashboard within Matrix (not
an external viewer). Shared scope/time selector, Machine/client/build filters,
coverage legend and selected evidence reference persist across overview,
bugs/anomalies, Trace/Perf and storage/source drill-ins. A session action,
anomaly/incident row, selected SLO bucket or build comparison opens the
same Trace/Perf workspace with resolved filters. Desktop: command/keyboard
reachable filters and next/previous evidence, shared crosshair/zoom/time axis,
span waterfall grouped by emitter Machine/role (client | Controller@Hawk |
Machine@selected host | worker | owned adapter/opaque ACP), resource tracks
aligned below (CPU/memory/IO/PSI, runtime busy/queue, SQLite wait/hold/pool,
WS backpressure as supported). Select a span or resource interval to show
typed evidence/nearby events and evidence link; use existing chart/status
tokens, uncertainty/gap bands and text equivalents, no color-only state.
Mobile: read above, thumb-reachable persistent bottom workbench with
window/scope, view, next/previous and zoom controls; lane list/detail sheet
with shared anchor when waterfall cannot fit. Container-aware sizing,
44/48px controls where existing UX contract requires, scaled text, no gesture
conflict or clipped active states. Maintain focus/scroll across incremental
pages; cancel stale filter requests, show previous result as stale until
replacement, distinguish no-match/loading/denied/offline/partial. Load only
when view active and on explicit actions; bounded mount/points/lanes,
no ambient polling/retry, eager raw data, global subscription or DOM scan
on interaction path. Reuse browser conformance fixture in both themes and
narrow/wide layouts, trusted keyboard/touch flows; no signed-in production
browser or Claude chrome-devtools MCP.

Enhance the existing repository-owned `/matrix:perf` built-in at
`src/cowboy_skills_catalog/perf/SKILL.md`, not a parallel skill. Begin with
discovery + coverage, `find -> trace -> around/series/top -> compare ->
hypothesis -> isolated Lab/reproduction -> fail-before/pass-after lock ->
complete gate -> accepted release -> post-deploy observation`. Recipes:
reconnect (client attempt/ready, WS/Machine timing, distinguish pressure and
network), UI jank (operation/engine/active cohort, frame/long-task evidence),
memory growth (process footprint vs heap, repeated-cycle and device-specific
ceiling), SQLite contention (waiter versus holder vs pool or executor gaps),
tunnel stalls (heartbeat, actual measured phases, queue/resource tracks).
Use the existing frontend-performance skill for workload/ci-count/Lab,
Clio/Victoria skills only for separately authorized source/host debugging.
Evidence output cites exact resolved bounds, source/clock/coverage,
metric semantics/samples, evidence links, reproduction and file:line,
what remains a hypothesis, test/commit/activation receipts. Do not infer
causation merely from same-time spikes. If not reproducible or insufficient
coverage, report gap/evidence, not another speculative fix. No automated
production profile or telemetry widening; future on-demand profiling is an
explicit effect with a separate approved scope, never a hidden read. It
may retain separately capped Matrix profile artifacts with scoped,
reauthorized links from diagnostic events, not embed large profiles in
query pages or add a Clio profile dependency.

## Migration / Compatibility

Proceed in independently verifiable slices, without waiting for remote
collection or an all-Machine cutover:

| Slice | Scope and admission | Acceptance before advancing |
| --- | --- | --- |
| A: local query contract | Controller local adapters, typed catalog and six primitives (unsupported kinds/source features explicit until backed); shared legacy projections and skill examples. Default remote reads off. No store migration. | Golden projection fixtures compare legacy/local output, scope/filter/paging/caps/incomplete evidence. Controller release precedes any new Web consumption; old API unchanged. |
| B: one workspace | Web Trace/Perf with existing local evidence; session/anomaly/SLO/build handoffs and shared scope. On missing capability remain on existing dashboard. | UI and MCP same request yields same evidence refs; desktop/mobile interaction, gaps and aborted/stale read fixtures, deterministic mount/requests, separate quiet Lab checks. Web release only after A available. |
| C: negotiated federation | Controller read path/clock receipt first, then resident Machine read-only capability with bounded reader/writer isolation; add generic Clio adapter when Clio contract/version/tests accepted. Old Machines and disabled sources remain explicit unsupported; no session runtime changes. Read flag off until validation; one Machine canary then the rest. | Hermetic mixed-version and multi-Machine harness (offline, duplicate, delayed, skew/step, slow/busy source, queue full, source rotation, cancellation); no extra business wait or fail/reconnect. Owner explicitly accepts Machine maintenance, retained worker selection and target receipts before activation; no active-session recycle. |
| D: trace detail | Reuse carrier, extend attribution and first-output return timings one boundary at a time, Controller decode/admit before Web emission and new Machine metadata. Advertise trace capability only for accepted peer combination. Keep existing samples/drop/retention. | Replay/foreign/cancel/history/missing span fail-before/pass-after tests, actual ACP test peer, no content. Same-build off/on paired A/B, quiet Lab plus physical WebKit/device acceptance before new capture admission; report opaque/unmeasured lanes. Worker/adapter pin changes separately accepted maintenance, not inferred from C. |
| E: resource coverage and playbooks | Integrate accepted client/server resource catalogs, interval coverage, authorized host aggregates; skill recipes and comparison links for each supported signal. No collector policy/ceiling changes by this package. | Per signal source/unit/capability and fail-before/pass-after aggregation tests; actual post-deploy coverage on four Machines & three client kinds, including unavailable evidence. If no valid source/device evidence, mark unverified and document blocker instead of claiming scope complete. |

New behavior switches use Service TOML (read-federation and added timing
admission separately, default off for new paths) and Device TOML for enabling
its bounded local reader/timing capability; typed configuration discovery,
scope/validation and Service disable via Matrix MCP per platform-configuration
contract (no behavioural env or separate JSON). Device policy remains
owner-local if no existing authorized Device writer; expose typed status/
discovery but no new remote write authority (concrete exception). Existing capture/export
switches unchanged. Exact local source selections and immutable reader
versions are host wiring. Rollback disables these paths first, cancels
pending scans/metadata and leaves original local evidence/read APIs valid.
Old Controller ↔ new Machine, new Controller ↔ old Machine use advertised
protocol/capability intersection; no unauthenticated new frame, retries or
implicit upgrade. No coupling to deferred Session mutation authority
phase 5a, flow credits/ACK or durable ordering. Treat the query transport as
read-only; no release or conversation-store migration is required for A/B.

At implementation, integrate without squash and run the complete pinned
`nix develop -c just check-compact` on the exact integrated committed source
(before each narrow release; rerun after integration advances). No code
or host release before approval. Controller then Web compatible ordering;
Machine resident-only release retains accepted worker runtime/reader-writer
capability, or full/worker change only with explicit maintenance acceptance
and saved executor digest verification. Follow AGENTS.md (quiet active turns,
component receipts, /healthz, /version, SPA version/cache headers and Machine
presence; actual physical native release receipts for native behavior).
Observe exact build/source cohorts after each activation; don't claim proof
from compile, admission, pending review or partial data. Separate
implementation decisions requiring normative change return for owner approval.

## Delta

Target: `specs/domains/observability/federated-performance.md`, a new living
module mapped to affected areas in `specs/vasco-spec.ts` at close. Additions
only; existing telemetry/log/metric/frontend budget contracts remain in
force. Planned anchors below identify required fixtures, not tests already run.

### ADDED req-fp7001: Local-first, source-independent performance evidence

Matrix exposes a single diagnostic model over observing-host local stores.
Use standard OTLP for emission; preserve existing bounded storage,
independent durable incident/failure and accounting/conversation ownership.
Client ingress is Matrix-authenticated, bounded, sanitized and deduplicated;
no client-specific Clio feature. Clio is a generic bounded offline source.
Matrix adapts retained formats without dual counting, remote database copies,
mandatory trace warehouse or changing outbound delivery policy. Identify
origin, storage source, record key, service/process/build/client-kind,
capabilities and time basis where proven; absent provenance is unknown.
Only finite metric labels/resources (no exact session, execution,
connection, page, PID, trace, account or principal identity); content-free
scoped detail, no raw page OTLP. Respect adapter temporality (generic Clio currently
gauges and delta sums/histograms only); preserve the existing Matrix reader
semantics and use official OTLP interfaces, not a private SDK.

- Verified-by: manual:Planned source conformance fixture (Matrix SQLite, UI aggregate/anomaly, generic Clio, same-store co-location and mirrored-source dedup); prove existing writers and policies unchanged.

### ADDED req-fp7002: Owned trace correlation and bounded capture

Reuse validated W3C sampled trace context, nonce and session/turn/connection
authority through owned Controller–Machine–worker boundaries and live output
timing. Monotonic durations, actual stage semantics, first/completion or
bounded coalesced stream summaries only; opaque ACP/provider time unless an
owned adapter explicitly supports tracing. Correlation is not authority;
legacy hints are not W3C IDs. No tracing payload in durable business state,
native ACP, unowned Provider env/args, or per-token/keystroke instrumentation.
Preserve sampling, failure lane, existing caps/replay fences; metadata loss
never changes business results. New capture is opt-in, bounded and
capability-negotiated; no widening existing frontend pilot by implication.

- Verified-by: manual:Planned real runtime/ACP trace fixture including first and return path, scope/foreign output/replay/cancel/history, malformed metadata and full telemetry queue; no content or business delay.
- Verified-by: check:desktop-performance-ab

### ADDED req-fp7003: Read-only negotiated federation and authority

The Controller reads a finite authorized source snapshot (including offline)
on demand via typed local adapters and existing authenticated Machine wire.
Gate protocol, service, connection incarnation and read capability; no
arbitrary executable/path/query or writes and no Worker wake. Apply exact
operator session/owner authority before population operations and on every
reply/link/cursor; product scope cannot widen through trace guess, cache or
peer hint; independently bound correlations sharing an ID are distinct.
Existing closed service aggregate and explicit admin policy remain.
Machine-origin unbound detail is not product-visible. Service and Device
TOML own separately disabled-by-default new reader and timing admission;
discover/validate and scope Service controls via Matrix MCP; Device status
readable, owner-local control when no existing authorized writer, no new
remote write authority or behavior env.
No raw content, owner/nonce, arbitrary attributes or raw files in UI/AI. Use no-store
responses and current typed MCP discovery.

- Verified-by: manual:Planned mixed-version/connection-replacement and two-owner fixture covering trace-only, lookup, aggregate, cursor/revocation, shared cache, forbidden selectors and no worker/state changes.

### ADDED req-fp7004: Finite query work and honest continuation

One finite typed diagnostic service shares query and merge semantics between
HTTP UI and MCP. Hard ceilings: 1m–30d bounded window (shorter around-anchor
allowed); 8 targets/page including local, 4 parallel, 4 in-flight pages globally,
2/caller and rate 2/s (burst 4). One active diagnostic scan per target across
adapters, 1.5s, 8,192 scanned records, 65,536 metric points, 16 MiB decoded scan,
16 configured streams, 64 visited segments; stricter existing limits apply.
Total deadline 3s; at most 16 KiB single Machine reply/frame, 12 KiB final
projection incl coverage and 50 detail rows or 120 buckets/series, max 4 metric
IDs/request. Bound intermediate memory and recheck every continuation.
Reserve coverage metadata; overflow is explicit. Keep distinct frontend
latency, client-resource, server-resource and detail query lanes/scan/point/
response/cache budgets in addition to global limits; respect tighter
producer window, resolution, scan, result and retention limits. No population spends
another's budget. Cache only immutable scoped evidence (max 64 pages, 5m
TTL), never cross owner/query/source/clock generation or population.
Admit without blocking runtime/heartbeat, Store or client work; bounded
low-priority diagnostic queue, cancel/settle tasks, drop on pressure with
reason, no unbounded backlogs. Page via stable total selection ordering with
source/record tie key, immutable scope/window/source snapshot/cursor and frozen
clock mapping; only issue continuation with proven next heads/exhaustion,
expire/restart on invalid snapshot or incomplete scan. Page size is separate
from input coverage and aggregate population.

- Verified-by: manual:Planned bounded multi-source reader fixture with tied timestamps, late arrivals, rotation, equal-time pagination, record/byte/deadline limits, cancellation, oversized row and saturated business/diagnostic lanes.

### ADDED req-fp7005: Clock alignment shows its uncertainty

Maintain original event/observed times, precise local duration and explicit
source time basis. Align only using valid bounded same-clock-epoch samples
from optional authenticated four-stamp heartbeat/command exchange; preserve
offset bounds, clock quality and frozen history for query and cursor.
Historical mapping requires same known epoch, bounded drift/precision and
valid anchor within 60s; if unknown, do not align. One-way latency is not
offset. Do not apply current offsets to unmapped historical records or infer cross-host elapsed duration by wall-clock
subtraction. Show stale/missing/skewed clocks and uncertain intervals;
unaligned lane remains useful. Causal parent/link evidence stays distinct
from approximate temporal association.

- Verified-by: manual:Planned deterministic fake clocks with asymmetric delay, RTT/elapsed inconsistency, jumps, boot/reconnect, stale/no anchors, equal timestamps and interval/boundary mapping; no false latency or reordered continuation.

### ADDED req-fp7006: Coverage-gated analytics across distinct populations

One typed read operation `diagnostics.perf` and corresponding HTTP projection
expose a bounded catalog and six primitives: find (anomaly/incident/approved
budget evidence), trace (exact W3C ID plus scoped correlation), series
(time-bucketed typed metrics), top (rank compatible groups), compare
(matched absolute windows/builds), around (bounded correlated context).
Each returns resolved ranges, source/coverage/clock state, typed result and
non-secret reauthorized evidence reference; existing read schemas remain.
Preserve each source's retention, query, capture/delivery, capability and sampling constraints
and distinguish output truncation from missing input. No unknown-as-pass,
unknown-as-zero, inferred absence from sampled traces or global rank from
omitted groups. Compute comparisons/aggregates only for compatible cohorts,
units, revisions and disjoint mergeable populations; retain whole bucket
counts/metadata, not averaged p95s. Preserve existing population/SLO gates
and SQLite sampled/observed intervals (including req-y10003 aggregate
semantics). Map accepted producer metric/revision, units, temporality,
intervals, allowed dimensions, capability, coverage, merge rules and
verdict refs into the query catalog. Resource, RUM and client-resource
windows/denominators remain independent, aligned only for display and
correlation, not a shared verdict population. Unsupported or unverified
evidence is explicit; resource budget/cohort/verdict/alert ownership stays
with the accepted producer spec. Producer observation coverage is distinct
from scan, availability and clock quality. Preserve closed measurement
semantics and capability cohorts; never use a browser estimate as OS
resource measurement or infer exact page/session/connection from an
aggregate overlap. Only trusted scoped lifecycle evidence authorizes
detail correlation; resource series never expose raw samples or private IDs.

- Verified-by: manual:Planned mixed complete/partial/offline/unverified source fixtures, duplicate/conflicting spans, compatible/incompatible histograms/delta resets, gauge and ranking semantics, engine/build separation and SQLite observation gaps.

### ADDED req-fp7007: Unified responsive Trace/Perf view

Within the existing dashboard show the shared scope/time axis, span lanes,
resource tracks, coverage gaps/unmapped clock indicators, typed details and
evidence links; session/anomaly/SLO/build links open that same workspace.
Keep existing evidence readers viable under mixed releases. Align supported
CPU, memory, IO, PSI, runtime queue/busy, SQLite and WS tracks beneath
emitter/process lanes; unsupported tracks and opaque ACP remain explicit.
Desktop commands and keyboard navigation; Mobile bottom workbench and
container-aware lane detail; text/accessible statuses and global font scaling. No read work while
closed, bounded mounts and on-demand queries, cancel stale work, preserve
focus and interaction continuity, use existing UI primitives.

- Verified-by: manual:Planned real theme browser conformance flow in both themes at Desktop and narrow Mobile sizes; keyboard, touch targets, shared anchor, source gaps, stale/denied/missing data, handoffs, bounded mounts and no requests after close.

### ADDED req-fp7008: One evidence-driven performance skill and release acceptance

Extend the existing Matrix perf built-in to compose catalogued bounded
find, trace, series, top, compare and around reads with exact evidence
links, coverage and scope; include reconnect, UI jank, memory growth,
SQLite contention and tunnel-stall playbooks; refer to existing specialized
Lab/Clio/host skills within authority. Fix measured causes with
fail-before/pass-after regression locks, quiet unprofiled Lab receipts and independent attribution
profiles; physical WebKit acceptance separate. Compare before/after same-build
capture off/on before enabling new paths (zero added long tasks, existing
paired latency bounds), bound server reader/sampler perturbation under
representative streaming/heartbeat/Store workload. No unapproved Machine
or Provider release, capture/profiling effect or host collector change.
Any future separately approved profile uses capped Matrix artifacts and
scoped references, no Clio profiling dependency.
Record complete gate on exact integrated commit, component activation,
actual source/build/device coverage and remaining unmeasured gaps.

- Verified-by: manual:Planned five playbook fixture walks from evidence ref through matching MCP/UI query, cause versus hypothesis and regression proof; approved exact-build and post-activation receipts.
- Verified-by: check:check-compact

## Verification

Before coding: validate this Vasco draft, one explicit Neon High
(`antigravity` / `gemini-neon-high`) design review, resolve evidence-backed
findings, present exact final `vasco spec status` digest for owner approval.
Commit that approval checkpoint before implementing. For each subsequent
slice add executable anchors for the planned fixtures, show fail-before /
pass-after, run the complete gate on exact integrated commit and verify
narrow release receipts as above. Close via Vasco only after requirements
and test/device evidence are satisfied (or explicitly scoped unavailable
evidence under this contract); no silent deferral of required capability.
