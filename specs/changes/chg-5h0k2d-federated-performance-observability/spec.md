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
bounded reader process/lease, allow at most one live generic reader lease
per target, with released Clio memory/work caps and <=5m absolute lifetime;
reap it on expiry/cancel or return typed cursor expiry. Never silently rerun
a newer snapshot on continuation.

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
one physical store twice, including reader admission on the physical store.

**Matrix diagnostic SQLite reader isolation.** The existing
`SqliteStore::query_with_deadline` and `metrics` in
`src/logs/storage.rs` hold `.logs.lock` shared for the whole scan;
`storage/aggregate.rs` hardcodes a five-second deadline and append/maintenance
take the same lock exclusively. Do not place this path behind a frequent
federated read unchanged. Factor a bounded local observational reader over
the existing formats and aggregation semantics: brief nonblocking
metadata/identity snapshot, verified closed/immutable segment reads outside
the directory lock where safe, otherwise cancellable short per-segment
slices. Hold any shared directory lock at most 50ms per slice including
snapshot/open/scan, never across an await or the whole query. Release it
between slices and give writers a scheduling opportunity (at least 50ms
before another shared-lock slice; defer/stop on busy or observed writer
pressure). Do not start uncancellable bulk I/O under a shared lock; if a
backend cannot enforce the slice bound, do not admit that path. Count a
stalled in-flight read until actually settled, and record a bound breach.
The ordinary append and maintenance path keeps priority. One active diagnostic scan per physical store, even with colocated aliases.
Revalidate file identities, store generation and retained/high-water
boundaries; changed or pruned inputs yield explicit partial/expiry, not a
claim of a frozen scan or an indefinite pin of retired files. Use cancellable
SQL step/progress bounds and an absolute shared deadline for both detail and
aggregate work (no five-second inner scan); count visited/decoded input
and histogram work, not just projected rows. If a source cannot provide
these bounds or a sound snapshot, disable that adapter/read or return
partial. Never issue a continuation after scan/deadline exhaustion,
including when an old query path would have emitted a cursor. This is
diagnostic storage reader work, not a change to product Store scheduling,
transaction rules, SQLite observation hooks or writer/retention policy.
Acceptance compares concurrent append/maintenance/drops and real business
work under the same fixture; no new writer starvation or missed evidence
from enabling query traffic.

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

For logs/spans retain standard OTLP `service.name`, `service.instance.id`,
`service.version`,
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
binding before attaching identifiers to local spans.

**Scope evidence precedes federation.** Today's Controller span resource
(`src/otlp.rs::runtime_span`) has an owner stamp but lacks session/Machine
association; `RuntimeTelemetry` is an ephemeral, bounded correlation map.
Machine-local runtime spans in `src/logs/capture.rs` carry a bare session ID,
not an incarnation, agent or trusted correlation binding. In slice A,
before remote reads or wider timing, attach a Controller-written private
scope stamp to newly retained authorized sampled runtime spans or a bounded
local diagnostic binding record. It binds W3C trace and private correlation
to authoritative principal, session incarnation/agent, observed runtime/
execution Machine, connection/turn/command identity when known. Derive it
after existing admission/visibility fences; unknown identity remains unknown.
Persist only within existing local diagnostic evidence admission, retention
and caps, not in transcript, durable command/Store state or an authority
ledger; never export the stamp or nonce. Store enough local trace-to-scope
evidence to discover the binding after Controller restart/map eviction.
A local owned but unbound browser span is not proof of a remote session.

Before slice D's negotiated Machine/worker stamps are actually available,
existing Machine detail with bare or missing scope is **admin-operator
(or existing auth-off) only**; Product operators retain safe closed aggregate
reads and a generic scope-unavailable trace lane, even with a session ID.
No heuristic backfill from session names, current placement or trace ID.
With D enabled, remote selection uses bounded exact trusted scope stamps
created by the Controller and retained by the observing resource, then
rechecks current ownership and incarnation/agent visibility at the Controller.
An expired/lost binding, deleted/unresolvable session or scope mismatch does
not authorize remote detail. Trace-ID-only discovery uses owned local
binding evidence, partitions reused IDs by proven correlation, and reveals
neither foreign matches nor counts. Scope evidence is correlation, never a
grant; reauthorize persisted evidence on every read and continuation.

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

**Timestamp admission.** Existing client `src/otlp.rs` validates span
duration before independently clamping both endpoints to the Controller
wall-clock range; that can collapse a valid skewed interval to zero.
`RuntimeTelemetry::accept` also drops forwarded spans on an absolute
Controller wall-time test. In A, retain original validated emitter
start/end and duration in the local OTLP evidence, with Controller
observation time and explicit clock quality, not the two clamped endpoints.
Keep existing raw duration limits (client 1,800s, runtime `MAX_AGE`) and
nonzero valid IDs, validate raw ordering/overflow before timestamp
normalization. Missing/zero time is unknown and malformed duration is
refused with typed cause, not a fabricated zero-duration span. A local
monotonic duration is measured only when the source actually measured it;
other admitted durations are reported/derived, not assumed monotonic.
Skew does not make a validated span empty. If existing external delivery
requires its compatibility-normalized timestamp projection, keep it
separate and strip private scope/clock evidence; never use it to overwrite
the authoritative local record or change export authorization.
Machine-local spans already bypass the Controller's absolute wall filter.
For forwarded runtime records, keep authenticated connection, nonce,
session, ID/replay, monotonic lifetime and duration fences; do not reject a
valid bounded record merely for cross-Machine wall skew. Retain it
unaligned/skewed and report rejected/expired records separately. Retention,
dedup and local query selection still use observation time; no broader
capture or egress scope.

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
do not re-label emitter time as receive time. Existing overview/anomaly/
incident helpers have inclusive millisecond right edges, while SqliteStore
uses a half-open observed-time filter. Add an explicit endpoint seam to
the shared readers: new perf selection is half-open; old API/legacy CLI
semantics and bucket assignment remain unchanged. Where only an inclusive
integer-time reader is supported, translate `to_exclusive - one source
precision tick` with checked arithmetic and echo both resolved bounds; no
extra endpoint record. Golden tests compare identical populations
(`[from,to)` vs legacy `[from,to-1ms]` for millisecond events), including
adjacent windows and exact ties; legacy final bucket assignment stays
unchanged, new bucket grid/resolution is declared. Native metric interval
conventions remain distinct.

The existing Machine heartbeat is Machine -> Controller every 15s; its
one-way timestamp is not a clock sample. With negotiated clock capability,
the Controller may reply to an incoming heartbeat with a separate bounded
**Controller -> Machine clock probe** (nonce/service/connection epoch,
at most once per 60s, one outstanding, five-second expiry). Take c0 at the
Controller send boundary, m1 at Machine receive, m2 at its echo send, c3
at Controller receipt; each includes local wall/monotonic stamp. The small
Machine -> Controller echo is optional low-priority diagnostic traffic.
Neither receipt nor rejection changes heartbeat/liveness state, and no
new timer, queue wait, retry or probe while business traffic has pressure.
For a sound exchange Controller-minus-emitter offset lies in
`[c0-m1,c3-m2]`; midpoint estimate and uncertainty at least half interval
width plus timer precision and drift. Check local wall vs monotonic interval
and nonnegative round trip minus remote elapsed within precision; reject
nonce/epoch mismatch, inverted/implausible or stepped clocks. Reconnect,
boot or detected wall step starts a new clock mapping epoch.

Persist at most one compact accepted anchor per host per five minutes
(prefer low-delay sample), plus bounded discontinuity evidence, in a
Controller-local optional diagnostic clock lane with max seven days and
4 MiB actual total, no per-heartbeat records or raw forwarding. Reserved
failure/latency/resource budgets may not be consumed; if the local backend
cannot account/evict this lane independently, keep only bounded live
anchors and mark historical mapping unavailable. Anchor retention/eviction
is explicit, including after Controller restart. Stamp new eligible local
diagnostic records with a proven clock domain/epoch (boot, clock-discontinuity
generation; not a metric label). A worker clock is associated with the
Machine sample only with evidence of the same actual host clock domain
and compatible epoch; no inference from current placement or PID.
Legacy unstamped records in a step-overlap or otherwise ambiguous epoch
are unmapped, not assigned to an arbitrary epoch by wall time.

Historical alignment uses a valid same-epoch anchor within 15min of the
record (prefer bracketing/nearest), widening uncertainty by a documented
source drift envelope (at least 500 ppm allowance times elapsed distance)
and precision. Only map when the epoch and bound can be established;
if drift/clock-step evidence is missing or uncertainty exceeds two seconds,
show unaligned, not a fabricated exact offset. This is a display estimate
under stated assumptions, never a cross-host latency measurement. Freeze
anchors/quality for a query and its continuation. Client alignment may use
the equivalent existing live command/ACK four-stamp exchange, with
authenticated page/native epoch and final observation conveyed in an
already admitted telemetry batch; no periodic new client probe or extra
flush. Treat reported client clocks as reported estimates. Idle, hidden,
old or unsupported clients without sound samples remain unaligned.
Original/received time and local duration remain useful. The Controller's
receive time does not prove when a remote operation started.

For mapped source windows, translate and expand by bounded uncertainty; retain
actual queried windows and uncertain boundary items. If source epoch/time
translation cannot be bounded, exact-ID/time search can yield local-clock
hints but mark temporal coverage incomplete; allow an explicit bounded
source-local clock window for one selected source when needed. No
extrapolation using today's offset. Do not invent precise ordering,
redistribute uncertain histogram buckets or subtract wall clocks across processes to compute latency.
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

Exact request seam: all `query` values are flat scalar string/number/bool
(as required by `control/validation.rs`); no nested HTTP/MCP query objects.
The closed field groups are:

| Scope | Flat parameters (reject conflicting or unknown combinations) |
| --- | --- |
| Common | `kind`, `population` (one producer lane), `window` OR `from_ms,to_ms` (default 24h, absolute reference window; trace/around narrower), `machines`, `source`, `role`, `client_kind`, `platform`, `surface`, `engine`, `build`, `source_revision`, optional authorized `session_id,connection_id,turn_id`, `limit` |
| find / catalog | `signal_class,code,budget_status` for find; catalog optional `metric_ids,source,coverage_detail` (boolean); catalog needs no time range unless requesting window coverage |
| trace | `trace_id` (exact W3C) or scoped `ref`; optional `clock=source` only with one selected source and explicit local-clock range (default reference) |
| series / top | `metric_ids` CSV (max four; top one), `step_ms` (series), `group_by` CSV of allowed dimensions, `stat` catalog enum |
| compare | target common range/build, `baseline_from_ms,baseline_to_ms` exact pair OR same range with `baseline_build` and target `build`, one ID in `metric_ids`, `group_by,stat`; pin both arms and share the page work deadline |
| around | `ref` OR `anchor_ms`, `before_ms,after_ms` (default 5m each, nonnegative, positive bounded sum; no conflicting common range), allowed scope filters; typed links rather than an unbounded cross-population scan |
| continue | `kind,cursor` only (or exact repeated canonical filters); immutable bound request, never re-resolve a relative window |

CSV/scalar filters together <=16 values, each closed/bounded token. Cap
the **encoded query string at 2,048 bytes** before dispatch (HTTP and MCP).
Continuation is a short opaque handle, not embedded source state or
authorization; cap handle at 64 ASCII bytes and evidence `ref` at 512 bytes. Selection uses one producer
population/lane per page; metric IDs and compare pairs share semantics.
UI/agents compose separate reads and use around/find links to other
populations. New ID values use existing opaque identifier rules, W3C IDs
stay standard. Report resolved ranges, resolution and unsupported
combinations, not silent widening; do not log private query values.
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
use persisted, proven owned local binding evidence. An authorized session
filter may narrow exact bound Machine detail, but cannot make a bare-session
legacy record trusted. Before D, remote unbound detail remains admin-only;
no remote Product detail via trace guesses or incomplete scope.
If a W3C ID matches multiple independently bound correlations, return
separate scoped candidates; join only proven correlation and
session/incarnation/agent, not ID equality. Unbound rows cannot enter
Product remote detail; give generic scope-unavailable coverage, not foreign
existence/counts.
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
diagnostic scan per target and physical store; no unbounded queued scans.
Each target has 1.5s, 8,192 scanned records, 65,536 metric points, 16 MiB
decoded scan bytes, at most 16 configured source streams and 64 visited
segments per page; respect stricter underlying budgets. Compare arms and
epoch slices share, not multiply, these budgets. Total page deadline 3s
including fan-out/merge; no late work keeping permits alive invisibly
(cooperative scan cancellation or killed bounded reader, still-running
tasks continue consuming permits). One Machine reply/frame <=16 KiB
including envelope; intermediate Controller merge <=256 KiB/page, no
unbounded per-source buffers. Final **12 KiB serialized projection** incl
metadata, max 32 detail rows OR 48 total bucket points across all returned
series/sources (not per series), <=4 metric IDs; actual bytes can reduce
either count. Use compact per-series headers and point tuples. Reserve
all selected target statuses (<=8 compact typed summaries, <=512 bytes
each including reasons/omission hints) plus query/cursor metadata first.
Detailed source/gap descriptors can be paged via catalog coverage-detail
reads; if capped, report omitted descriptor count and scoped continuation/
narrow hint, never silently omit a target or compute verdict from visible
rows. If even mandatory metadata will not fit, refuse with a typed
narrow-targets/filter reason, not a success. A single row that cannot fit
is explicit omission/incomplete with no unsound continuation. The cap is measured on encoded JSON, including
escaped text, cursor and all metadata; do not enlarge it for Web relative
to AI. Default series resolution can be coarse and explicit; narrower
steps require paging/narrow scope. Output limits are not population loss
unless evidence itself was omitted/unknown. No large frame or scan on the heartbeat, runtime or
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
included ordered source before consuming it. Use a bounded **ephemeral
Controller cursor registry** instead of serializing per-source state into
GET: at most 32 live cursor states, two active continuation chains per
principal, 64 KiB/state and 2 MiB total, absolute five-minute lifetime from
initial query, not renewed by use. The <=64-byte opaque handle is bound to
caller/scope, schema, resolved filters/original windows, source inventory/
generations, cursor per source and consumed tie keys, frozen clock map and
snapshot/high-water. Keep only compact projected heads/positions sufficient
for ordered continuation; cap source reader leases and pin no retired
file indefinitely. Replay an immutable issued page/token while its state
is retained and reauthorized; never advance twice. Restart/eviction/source
lease expiry returns typed cursor-expired/restart, not a silently newer
snapshot; if state will not fit, narrow/page targets or no cursor.
Never substitute changed window, offset or source. Return no continuation on
incomplete scan, unsupported ordering/unstable snapshot, unaccounted
oversized row or unavailable source that prevents proof of ordered
continuation. Retention/rotation and late arrivals preserve pinned semantics
or expire explicitly. Recheck current authority on every continuation,
including cache/handle replay; no persistent cursor database.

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
| A: local query contract and trace scope | Controller-only local typed catalog/reads; safe diagnostic SQLite reader, explicit endpoint seam, short cursor handles, private local scope binding and skew-preserving existing trace ingestion before remote scope discovery. Unsupported kinds explicit until backed. No wire/Store migration or Machine release. | Golden legacy/local parity with identical populations; two-owner/restart/map-eviction/trace-ID collisions; skewed valid duration vs malformed; writer isolation, all work/byte/state caps, incomplete/no cursor. Ship Controller before Web; old APIs remain. |
| B: one workspace | Web Trace/Perf with existing local evidence; session/anomaly/SLO/build handoffs and shared scope. On missing capability remain on existing dashboard. | UI and MCP same request yields same evidence refs; desktop/mobile interaction, gaps and aborted/stale read fixtures, deterministic mount/requests, separate quiet Lab checks. Web release only after A available. |
| C: negotiated federation | Requires separate owner acceptance of protected wire/worker generation maintenance below. Controller read/clock negotiation first, then compatible Machine reader with bounded isolation. Batch C/D optional wire shapes in that accepted generation where feasible, keep timing/capture gates off. Old/disabled sources explicit unsupported; C's legacy unbound remote detail admin-only. Add generic Clio adapter after accepted contract/version/tests. Query flag off until validation, one Machine canary. | Mixed Controller/Machine/worker versions and multi-Machine fixture (offline, stale, skew/step, slow/busy source, queue full, source rotation, cancellation, protected interface gate and writer compatibility); no extra business wait/drop/reconnect. Separate acceptance and actual artifact receipts, no active recycle. |
| D: trace detail | Enable separately negotiated, scoped Machine and worker stamps and first-output return timings one owned boundary at a time. Controller decode and admission first; Machine/worker/client exact capability intersection, retain original sampling/limits. If further protected interface changes needed, another explicit maintenance acceptance, not implied by C or this approval. | Replay/foreign/cancel/history/missing span plus both IPC directions including unknown Stage/fields, scope after restart/agent advance, actual ACP test peer. Same-build off/on paired A/B, quiet Lab plus physical WebKit/device acceptance before new capture admission; opaque/unmeasured lanes and no content. |
| E: resource coverage and playbooks | Integrate accepted client/server resource catalogs, interval coverage, authorized host aggregates; skill recipes and comparison links for each supported signal. No collector policy/ceiling changes by this package. | Per signal source/unit/capability and fail-before/pass-after aggregation tests; actual post-deploy coverage on four Machines & three client kinds, including unavailable evidence. If no valid source/device evidence, mark unverified and document blocker instead of claiming scope complete. |

New behavior switches use Service TOML (read-federation and added timing
admission separately, default off for new paths) and Device TOML for bounded
local reader/timing capability. Service live fleet kill switches use
existing `configuration.service` / `configuration.service_set` scoped
revision-checked control and `configuration.read("service")` status.
Concrete req-4p2k7e exception: Device config schema via
`configuration.schema("device")`, effective reader/capture capability
read-only via `machines.read(...,{section:"capabilities"})` and perf
catalog; Device validation/edit via owner-local `matrix config check`
and typed Device CLI only. No new remote Device config-document reader/writer or authority. No behavioral env/separate policy JSON. Existing capture/export
switches unchanged; exact local source aliases and immutable reader
versions are host wiring. Rollback disables these paths, cancels pending
scans/metadata and leaves original evidence and APIs valid.

**Release fence (req-4p2k7g).** C changes the protected
`components/wire/src` Machine protocol for read and clock frames; D may
change the protected runtime trace wire. The retained-worker check in
`flake.nix` and `nix/retained-worker-interface.nix` hashes the entire wire,
SDK and dependency interface. A new wire file is drift even if its message
is Controller–Machine only. A pending-interface exception can permit a
developer gate, never a host-only artifact. **C is not a resident-only
release on the old worker pin.** Before protected-interface integration/
activation, obtain explicit owner maintenance acceptance of exact generation
and worker pin advancement; preferably batch C and D's optional negotiated
wire shapes under one accepted generation, with new behavior disabled.
Build the exact verified full Machine/worker/Code/Zed bundle as the candidate
worker input, not as a reader-only replacement for an installed writer.
Advance `cowboy-workers` only to the separately accepted source/generation,
recheck byte identity and clear matching pending drift, run the complete
gate on the integrated pin revision before the appropriate artifact.
Writer-enabled targets require the writer-host artifact with the newly
accepted compatible retained worker input, reader floor and writer startup
admission; never activate an ordinary reader-only full/bootstrap artifact
to silently downgrade an installed writer. Reader-only targets use their
accepted selection; preserve cold-recovery input and saved executor digests.
If acceptance, interface check, writer or executor compatibility is missing,
stop C/D deployment at A/B; never bypass release checks or force a pin.
No change to req-4p2k7g, worker retention rules or existing writer authority.

Gate all three peer boundaries independently: Client–Controller emission,
Controller–Machine read/clock/context, and Machine–worker IPC capability
(protocol 12 at base). Old peer combinations use exactly legacy frames and
trace carrier/SpanRecord stages; `runtime_trace.rs::deserialize_spans`
discards the entire diagnostics vector if one record is unknown, so new
fields/stages cannot be sent to an old worker or old decoder even inside an
otherwise optional envelope. Use a negotiated compatible extension/variant
or original vector, never rely on old decoders ignoring individual new
records. D only emits/accepts bound detail on the supported exact runtime
and generation, otherwise explicit legacy/unsupported scope. No coupling
to deferred Session mutation authority phase 5a, flow credits/ACK or durable
ordering; read-only query transport. No Machine/worker release or
conversation-store migration is necessary for A/B.

At implementation integrate without squash and run the complete pinned
`nix develop -c just check-compact` on the exact integrated committed source
before every narrow release (rerun after integration advances). No code or
host release before approval. Controller before compatible Web and Machine
emission; separate explicit Machine/worker/adapter maintenance acceptance
as above. Follow AGENTS.md (quiet active turns, exact component and retained
worker/writer/executor receipts, /healthz, /version, SPA version/cache
headers, all Machines present; actual native build/upload and physical
device receipts for native behavior). Observe exact build/source cohorts
after each activation; do not claim proof from compilation, admission,
pending review or partial evidence. Any normative departure returns for
owner approval.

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
capability-negotiated at Client–Controller, Controller–Machine and
Machine–worker IPC independently. Old peer receives only legacy trace
records; no unknown stage/field that drops a diagnostics vector.
Before federation retain server-derived trace-to-scope binding in bounded
private local diagnostics (owner, session incarnation/agent, authorized
Machine/runtime/turn context where known) across map eviction/restart;
not business state or authority, never egress the stamp/nonce.

- Verified-by: manual:Planned real runtime/ACP trace fixture including first and return path and old/new IPC vectors, scope/foreign output/replay/cancel/history, skewed raw times preserved, malformed metadata and full telemetry queue; no content or business delay.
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
Machine-origin legacy/unbound detail is admin-operator/auth-off only;
Product remote trace discovery requires retained owned binding plus exact
trusted scope-stamped records and current visibility, never bare session ID
or ID guess, including after restart, deletion or agent advance.
Separately disabled-by-default reader and timing admission use revision-
checked Service TOML fleet controls via Matrix MCP. Device schema and
effective advertised capability (not a remote config document) are read-only discovery; Device edit/
validation owner-local under req-4p2k7e exception, no new remote Device
write authority or behavior env. No raw content, owner/nonce, arbitrary
attributes or raw files in UI/AI. No-store and current typed MCP discovery.

- Verified-by: manual:Planned mixed-version/connection-replacement and two-owner fixture covering trace-only after restart/map eviction, same-ID collisions, unbound legacy scope, agent advance/deletion, aggregate, cursor/revocation/shared cache, forbidden selectors and no worker/state changes.

### ADDED req-fp7004: Finite query work and honest continuation

One finite typed diagnostic service shares query and merge semantics between
HTTP UI and MCP. Hard ceilings: 1m–30d bounded window (shorter around-anchor
allowed); 8 targets/page including local, 4 parallel, 4 in-flight pages globally,
2/caller and rate 2/s (burst 4). One active scan per target and physical
store, 1.5s, 8,192 scanned records, 65,536 metric points, 16 MiB decoded scan,
16 streams, 64 visited segments across adapters/compare arms. Stricter
producer limits apply. Total 3s, 16 KiB Machine reply/frame, 256 KiB merge
working memory/page, 12 KiB encoded final projection incl metadata and
max 32 detail rows OR 48 total bucket points across series/sources, max
4 metric IDs. Reserve all target statuses (<=512 bytes each), page/narrow
omitted source detail explicitly. Flat typed GET/MCP query parameters,
<=2,048 encoded query bytes; no nested query objects. Short cursor handle
<=64 ASCII bytes in bounded ephemeral registry (32 states, 2 chains/caller,
64 KiB/state and 2 MiB total, absolute 5m expiry); immutable replay while
retained, restart/eviction/lease expiry explicit, reauthorize on every use.
No whole-window diagnostic SQLite shared lock; bounded cancellable reader
slices <=50ms lock hold, release/yield >=50ms before another, defer under
writer pressure; both detail and aggregate use the same absolute limits.
No five-second inner scan in the federated aggregate path, no cursor on
budget exhaustion; record actual uncancellable stalls without replacing
unsettled readers. Bound intermediate work and encoded output, including
coverage and cursor metadata. No oversized row silently skipped. Keep distinct
frontend latency, client-resource, server-resource and detail query lanes/scan/point/
response/cache budgets in addition to global limits; respect tighter
producer window, resolution, scan, result and retention limits. No
population spends another's budget. Cache only immutable scoped evidence (max 64 pages, 5m
TTL), never cross owner/query/source/clock generation or population.
Admit without blocking runtime/heartbeat, Store or client work; bounded
low-priority diagnostic queue, cancel/settle tasks, drop on pressure with
reason, no unbounded backlogs. Page via stable total selection ordering with
source/record tie key, immutable scope/window/source snapshot/cursor and frozen
clock mapping; only issue continuation with proven next heads/exhaustion,
expire/restart on invalid snapshot or incomplete scan. Page size is separate
from input coverage and aggregate population.

- Verified-by: manual:Planned bounded multi-source reader fixture with ties, late arrivals, rotation, incomplete scan/no cursor, encoded URI/JSON/metadata and handle/replay/expiry caps, record/byte/deadline limits, cancellation, oversized row, concurrent diagnostic SQLite append/maintenance and saturated business/diagnostic lanes.

### ADDED req-fp7005: Clock alignment shows its uncertainty

Validate raw span time ordering/duration (1,800s client, runtime existing
MAX_AGE), retain original valid emitter endpoints and measured or reported
duration before any compatibility normalization; unknown times remain
unknown. Keep observation clock separate. Runtime correlation/lifetime/
replay fences remain; valid skewed spans are unaligned, not zeroed or
discarded solely by Controller wall skew.
Use optional authenticated Controller probe after Machine heartbeat
<=1/60s, one outstanding/5s expiry, four local wall/monotonic stamps;
separate diagnostic echo never affects heartbeat. Offset C-minus-M for
valid exchange is bounded by [c0-m1,c3-m2], with midpoint estimate and
uncertainty including timer precision/drift. Persist <=1 compact
anchor/host/5min (+ bounded discontinuity evidence), optional 7d/4 MiB
Controller-local isolated clock lane, otherwise live only. Record actual
clock domain/epoch; ambiguous legacy step overlaps unaligned. Same-epoch
anchor within 15min and documented drift/precision bound (at least 500
ppm allowance across distance), estimated uncertainty <=2s or unaligned;
freeze map for query/cursor. Client exchange only on existing authenticated
live commands/batches, no new periodic probe. One-way latency is not
offset. Do not apply current offsets to historical records or infer
cross-host elapsed duration by wall-clock subtraction. Show stale/missing/skewed clocks and uncertain
intervals; unaligned lane remains useful. Causal parent/link evidence stays distinct
from approximate temporal association.

- Verified-by: manual:Planned deterministic fake clocks with asymmetric delay, heartbeat probe/echo throttling, RTT/elapsed inconsistency, large skew/duration preservation, jumps/overlap/unstamped records, boot/reconnect/restart, sparse anchor retention/expiry/drift, stale/no anchors, interval/boundary mapping; no false latency or reordered continuation.

### ADDED req-fp7006: Coverage-gated analytics across distinct populations

One typed read operation `diagnostics.perf` and `GET /api/observability/perf`
share `cowboy.observability.perf/v1`, a bounded catalog and six primitives: find (anomaly/incident/approved
budget evidence), trace (exact W3C ID plus scoped correlation), series
(time-bucketed typed metrics), top (rank compatible groups), compare
(matched absolute windows/builds), around (bounded correlated context).
Each returns resolved ranges, per-target availability (including offline),
source scan complete/partial/unverified/unavailable, population coverage,
clock quality, typed result and non-secret reauthorized evidence reference; existing read schemas remain.
Reference event selection is half-open; explicit source clock/endpoint
adapter for legacy inclusive integer timestamps (matching population at
`to-1` tick), preserve producer interval conventions and legacy APIs.
Compare flat baseline window/build fields and around anchor/ref + bounded
before/after are discovery-typed scalars. No boundary duplicate, silent
clock substitution or interval rebin.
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

- Verified-by: manual:Planned mixed complete/partial/offline/unverified source fixtures, duplicate/conflicting spans, compatible/incompatible histograms/delta resets, gauge and ranking semantics, engine/build separation, exact inclusive/half-open boundary parity and SQLite observation gaps.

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
C/D protected wire/SDK changes require separately accepted worker-generation
maintenance/pin advance under req-4p2k7g; no host-only artifact with drift
or forced pin, preserve writer capability via accepted compatible
writer-host artifact, saved executor digests and startup admission.
Gate old/new Machine–worker IPC separately. Any future separately approved
profile uses capped Matrix artifacts and scoped references, no Clio
profiling dependency.
Record complete gate on exact integrated commit, component activation,
actual source/build/device coverage and remaining unmeasured gaps.

- Verified-by: manual:Planned five playbook fixture walks from evidence ref through matching MCP/UI query, cause versus hypothesis and regression proof; approved exact-build and post-activation receipts.
- Verified-by: check:retained-worker-interface-check
- Verified-by: check:check-compact

## Design review disposition

Requested one Neon High design review. First attempt `call-fpzs255x` failed
before any prompt (`configuration_unconfirmed`, observed configuration
empty), not a review. Completed fresh review `call-kbwbb5h7`,
Antigravity `gemini-neon-high`, actual `gemini-4-neon` high,
input revision `sha256:28ed5db8743afad9fb0cf3fa8aa86ad094668bc65e83ba3d4853be62d924ed6c`
(draft at `279615585`, base 0c2675a03). Verdict **needs-attention**, five
high and three medium findings. Independently checked against current
tracked source. At final draft, fetched main `4d19f5fba719b6c685e1c760460bdcfb93500626`
had no intervening changes to the relevant trace, diagnostic-store, wire,
release or telemetry specification paths checked. The following dispositions and owner-supplied producer
handoffs amend that draft before approval; this is not a reviewer approve
verdict, not implementation evidence, and no second review/fallback.

| Finding | Verified evidence | Resolution in this proposal and planned lock |
| --- | --- | --- |
| F1 high: protected wire invalidates old worker-pin host release | `flake.nix` retained-worker-interface-drift and release matrix, `nix/retained-worker-interface.nix`, req-4p2k7g; `components/wire/src/runtime_trace.rs::deserialize_spans` drops vectors with unknown records | C/D explicit accepted worker-generation maintenance, Controller first, compatible new pin and writer-host/startup selection, no release if not accepted. Test all three capability intersections, protected-file drift and exact artifact selection. |
| F2 high: missing trace-to-session authority after restart | `src/otlp.rs::runtime_span`, `src/runtime_telemetry.rs` bounded ephemeral map, `src/logs/capture.rs::runtime_spans` bare session | A persists scoped local bind evidence, C legacy remote detail admin-only, D trusted stamps after per-peer acceptance; reauthorize, partition same trace ID. Fixture restart/eviction, two owners, generation/agent advance and deletion. |
| F3 high: skewed span actually disappears or collapses | `src/otlp.rs` raw duration validation then independent `time()` clamps; `src/runtime_telemetry.rs::accept` absolute wall check | Preserve valid original local endpoints/duration and observation clock, label skew, keep auth/replay/lifetime fences; separate existing export normalization. Fixture >5m ahead/>7d behind, zero/inverted/overflow, duplicate/foreign and duration fidelity. |
| F4 high: whole-store diagnostic read lock starves evidence writers | `src/logs/storage.rs::query_with_deadline/metrics`, `storage/aggregate.rs` 5s scan, `storage/append.rs::lock_for_append` exclusive; cursor constructed before budget check | Actual bounded reader slices with yield/writer priority, shared deadline/count/byte controls and no incomplete cursor. Fail-before/pass-after concurrent append/maintenance, cancellation/rotation, slow active segment and aggregate deadline. |
| F5 high: flat GET, oversized cursor and page arithmetic | `components/server-agent-api/src/server/agent_api/control/validation.rs` flat scalar mapping and 16KiB MCP envelope | Exact flat fields, 2KiB encoded query, <=64B handle/ephemeral capped registry, reserve target summaries, <=32 rows/48 total points and exact 12KiB JSON. Test worst-size filters, cursors, coverage, escaping, expiry/replay/cap and UI/MCP parity. |
| F6 medium: wrong heartbeat direction, over-dense anchors, unstamped clock overlap | `components/wire/src/machine_protocol/frame.rs`, `machine_cli.rs`, `machine_connection/frames.rs`, 15s heartbeat; current diagnostic records lack clock epoch | Explicit optional Controller probe after inbound heartbeat, sparse persisted anchors, bounded drift/age and epoch stamps, ambiguous/legacy overlaps unaligned; fake clocks and restart/eviction tests. |
| F7 medium: Device MCP write absent | `components/server-agent-api/src/server/agent_api/observations.rs` schema/read, `control/config_routes.rs` Service-only writes; req-4p2k7e | Fleet Service kill-switch, Device schema/effective status only and owner-local validation/edit, documented exception. Test discovery and no Device write/remote authority. |
| F8 medium: inclusive overview vs half-open store | `src/analytical_query.rs::bucket_start`, `src/observability_overview.rs` inclusive checks, `src/ui_logs.rs`, `src/logs/storage.rs` observed-time SQL | Explicit endpoint seam and identical-window golden fixture, unchanged legacy API semantics and producer native intervals. |

## Verification

Before coding: validation, completed single explicit Neon High design
review and verified dispositions above; present exact final
`vasco spec status` digest for owner approval. The review findings are
addressed in the specification, not claimed verified as implemented.
Commit that approval checkpoint before implementing. For each subsequent
slice add executable anchors for the planned fixtures, show fail-before /
pass-after, run the complete gate on exact integrated commit and verify
narrow release receipts as above. Close via Vasco only after requirements
and test/device evidence are satisfied (or explicitly scoped unavailable
evidence under this contract); no silent deferral of required capability.
