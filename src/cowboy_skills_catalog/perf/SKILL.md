---
name: perf
description: Diagnose and fix Matrix performance regressions with measured evidence.
---

# Matrix performance

Load `matrix.skills.load("perf")` once. Use its immutable configuration
(default window 24h, all surfaces, lab checks enabled); explicit user
requirements override these defaults. This skill grants no extra access.

## Diagnose

Use the live Clio-native summaries through Matrix MCP; discover current control
schemas on demand. Keep fields inside the query envelope:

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
Use these two reads for all supported ranges and comparisons; never hand-read
raw /var/lib/matrix/frontend-performance or ui-logs files on disk unless
diagnosing a confirmed Controller reader bug.

Check the overview's SQLite contention section before attributing delayed
confirmations or Machine disconnects to the network. Compare holder and waiter
origins, busy errors, pool saturation and dropped evidence. Inspect local
`matrix logs query --event sqlite.lock.outlier` for transaction breakdowns;
missing or incomplete observations are not evidence of zero contention.

Correlate runtime faults with diagnostics.incidents and diagnostics.logs
(query: {window:"24h",severity:"error"}). Respect access denials; unavailable
evidence is not a healthy system. Record exact bounds, surface, operation,
build and sample count. Use docs/frontend-performance-budgets.md as contract.
Act on RUM p95_upper_ms as budget evidence ONLY when local_query_complete ==
true, row coverage_status == "valid" (delivery_ratio >= 0.80) and sample_count
>= 20. Response omissions/response_budget_exhausted, UI-log and incident
truncation are separate signals; narrow filters for omitted rows. Top-level
coverage_status and status_counts describe the population before cohort filters.
Coverage values: valid, incomplete, no_data. Budget values: pass, warn, breach,
insufficient_samples, incomplete, observed. Missing/insufficient evidence is
not a pass. Prioritize reproducible breaches and recurring anomalies; distinguish
observations from proven causes.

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
`nix develop -c env RUST_TEST_THREADS=4 just check-compact`. Integrate the
latest default branch and rerun verification. Merge and deploy only within
the authorized task scope and component boundaries, following AGENTS.md.
Report measured results, test receipts, remaining coverage gaps and actual
activation receipts; never claim deployment or performance improvement
without evidence.
