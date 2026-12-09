---
name: perf
description: Diagnose and fix Matrix performance regressions with measured evidence.
---

# Matrix performance

Load `matrix.skills.load("perf")` once. Use its immutable configuration
(default window 24h, all surfaces, lab checks enabled); explicit user
requirements override these defaults. This skill grants no extra access.

## Diagnose

Read the live Clio-native summaries through Matrix MCP. Discover the current
control schemas if necessary. Keep filters inside the query envelope:

- `matrix.control.read("diagnostics.observability_overview", { query: { window: "24h" } })`
- `matrix.control.read("diagnostics.ui_anomalies", { query: { window: "24h", limit: 30 } })`
  Optionally narrow by domain, code, level or trace_id inside query.
- Correlate backend/runtime faults with
  `matrix.control.read("diagnostics.incidents", { query: {} })` and
  `matrix.control.read("diagnostics.logs", { query: { window: "24h", severity: "error" } })`.

Check the overview's SQLite contention section before attributing delayed
confirmations or Machine disconnects to the network. Compare holder and waiter
origins, busy errors, pool saturation and dropped evidence. Inspect local
`matrix logs query --event sqlite.lock.outlier` for transaction breakdowns;
missing or truncated observations are not evidence of no contention.

Respect access denials; do not infer a healthy system from unavailable data.
Record window, surface, operation, release and sample count alongside findings.
Use docs/frontend-performance-budgets.md as the budget contract.
Only act on RUM p95_upper_ms as budget evidence when coverage_status is
"valid" (delivery_ratio >= 0.80), truncated is false, and sample_count >= 20.
The closed coverage_status values are "valid", "incomplete", "no_data".
The closed budget_status values are "pass", "warn", "breach",
"insufficient_samples", "incomplete", "observed". Missing or insufficient
evidence is not a pass. Prioritize reproducible breaches and recurring
anomalies; distinguish observed signals from proven root causes.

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
