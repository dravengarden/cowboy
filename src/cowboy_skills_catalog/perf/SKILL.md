---
name: perf
description: Diagnose and fix Matrix performance regressions with measured evidence.
---

# Matrix performance

Load `matrix.skills.load("perf")` once. Use its immutable configuration
(default window 24h, all surfaces, lab checks enabled); explicit user
requirements override these defaults. This skill grants no extra access.

## Diagnose

Use `matrix.control.describe("diagnostics.perf")` and the `catalog` read to
discover the current operations, metrics, targets and coverage. The Web
Trace/Perf workspace uses the same read service. Keep scalar fields in `query`.

```js
await matrix.control.read("diagnostics.perf", { query: { kind: "catalog" } }, { describe: false })
await matrix.control.read("diagnostics.perf", { query: { kind: "find", signal_class: "anomaly", window: "1h" } }, { describe: false })
```

| Operation | Use |
| --- | --- |
| `find` | Select `anomaly`, `incident`, `slo` or `resource_budget`. Retain the exact evidence reference and source status. |
| `trace` | Use the exact W3C `trace_id` and observed window, or the returned span `ref`. Pass `session_id` when the investigation owns that Session. Read scoped groups and parent/link evidence before drawing causal conclusions. |
| `around` | Use a returned `ref` or `anchor_ms`, with bounded `before_ms` and `after_ms`. Attribute only the relationships supported by the returned evidence. |
| `series` | Select `metric_ids` from the catalog, with a bounded step and exact build/client cohorts. Read gaps and counts per bucket. |
| `top` | Rank a catalogued population. For SQLite fingerprint detail use `population:"sqlite"`, `metric_ids:"sqlite.lock.hold.duration"`, `group_by:"pool,fingerprint"` and `stat:"sum"`. |
| `compare` | Use two equal-duration absolute windows, or one window with exact `build` and `baseline_build`. Match population, metric revision, units and client context. |

Pin the returned `resolved_query` bounds. Continue with `{kind, cursor}` and
the same caller. Narrow the request if the projection omitted evidence or the
cursor expired. Check each target's availability, scan, population and clock
status. A local read can have forwarded, unaligned spans even with a complete
scan. Use duration in its own clock and preserve timing uncertainty. Treat
`offline`, `not_installed`, `disabled`, `unsupported`, partial scans and omitted
data as missing evidence. The local release supplies Controller evidence;
remote reads and optional resource tracks depend on capability and admission.

Use the existing overview and anomaly projections for specialized cohorts,
SQLite interval coverage, and compatibility with older Controllers:

- `matrix.control.read("diagnostics.observability_overview", { query: { window: "2h", operation: "session.switch,prompt.input", build: "cowboy-v123", budget_status: "warn,breach" } })`
- `matrix.control.read("diagnostics.ui_anomalies", { query: { window: "30m", code_prefix: "transcript.", limit: 30 } })`

Both accept window (5m..30d, e.g. 30m, 2h, 6h, 14d) OR from_ms/to_ms
(epoch ms, 1m..30d, omitted to_ms = now). Inspect resolved_query for actual
bounds; compare two exact ranges with the same build/cohort filters using two
calls. CSV filters (up to 16; all alone): overview surface, engine, operation,
milestone, build, budget_status; UI anomalies domain, level, surface
(desktop,mobile,tablet,other), build. UI uses code OR code_prefix, and trace_id.
Repeat filters with next_cursor to continue the pinned range. If truncated with
no cursor, narrow from_ms/to_ms; a single busy segment can exceed the scan
budget. For http_429 wait 2s before retrying; do not loop on unavailable data.
Keep diagnostics on the authorized projections, including during incident
triage. Use raw local storage only to diagnose a confirmed reader bug within
host authority. Use Clio's repository skill for its offline query contract and
the Victoria tools for allowlisted exported series. Preserve source identity
and coverage when comparing data from different projections.

Check overview.sqlite before blaming network. Align complete exports; see docs/design/sqlite-lock-observability.md.

Correlate runtime faults with diagnostics.incidents and diagnostics.logs
(query: {window:"24h",severity:"error"}). Respect access denials; unavailable
evidence is not a healthy system. Record exact bounds, surface, operation,
build and sample count. Use specs/ui/web/performance-budgets.md as contract.
Act on RUM p95_upper_ms as budget evidence ONLY when local_query_complete ==
true, row coverage_status == "valid" (delivery_ratio >= 0.80) and sample_count
>= 20. Response omissions/response_budget_exhausted, UI-log and incident
truncation are separate signals; narrow filters for omitted rows. Top-level
coverage_status and status_counts describe the population before cohort filters.
Coverage values: valid, incomplete, no_data. Budget values: pass, warn, breach,
insufficient_samples, incomplete, observed. Missing/insufficient evidence is
not a pass. Prioritize reproducible breaches and recurring anomalies; distinguish
observations from proven causes.

| Symptom | Evidence to follow |
| --- | --- |
| Reconnect | Start with typed client reconnect cause and delivery outcome, then inspect matching Controller or Machine evidence by verified connection/trace or exact interval. |
| UI jank | Find the affected responsiveness cohort and anomaly. Resolve known trace context and use the frontend-performance skill to replay the same interaction in Lab. |
| Memory growth | Compare the same build, platform, owned process and workload. Use admitted Provider measurements when present, then repeat the workload with process attribution in a disposable profile. |
| SQLite contention | Require complete per-pool observation markers. Compare lock hold, wait, pool use and pump attribution in the same interval. Inspect closed fingerprint groups before selecting a reproducer. |
| Machine tunnel stall | Follow dispatch and liveness/backpressure evidence along the actual execution placement. Check heartbeat and clock coverage before assigning a delay to any hop. |

Record the exact tool query or evidence reference, observed time bounds,
affected build/scope, source and coverage alongside each finding. State which
evidence establishes the cause and what remains to reproduce.

## Reproduce

Use an isolated worktree and representative data, not production mutation.
Read the repository's frontend-performance skill and relevant budget/UX
contracts. Run `just desktop-perf-profile` in the pinned Nix shell when
appropriate, honoring its host-noise gate (loadavg < 4); otherwise use
targeted unit/browser fixtures. Capture baseline counts and timings, exact
scenario and environment. Do not compare noisy or mismatched runs.

## Fix and lock

Identify the root cause before making a narrow fix. Preserve real interaction
semantics, including mobile swipe and typing responsiveness. Add a permanent
deterministic ci-count regression lock (PERF-CI-*) for the affected operation,
such as render, parse, subscription or request counts. Demonstrate that the
lock detects the regression and passes with the fix; timing alone is not a
stable CI guard.

## Verify

Repeat the same fixture and compare before/after evidence. Run
`nix develop -c just check-compact` on the exact integrated commit. Merge and deploy only within
the authorized task scope and component boundaries, following AGENTS.md.
Report measured results, test receipts, remaining coverage gaps and actual
activation receipts; never claim deployment or performance improvement
without evidence.
