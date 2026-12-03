---
name: frontend-performance
description: Diagnose Cowboy frontend latency from Hawk's aggregate Clio reports, compare releases, and verify Desktop or iPhone performance fixes with an isolated reproducible run.
---

# Cowboy frontend performance

Read [the monitor spec](../../../docs/client-opentelemetry.md#frontend-performance-monitor)
for current operation boundaries, admission, thresholds and rollback.

1. For manual triage, read the last seven closed UTC reports and the previous
   build's available reports with Clio under the Hawk log owner. Use only the
   aggregate stream and checkpoint receipts as model input. Raw evidence and
   OTLP remain on Hawk.
2. Compare identical engine, platform, surface, milestone, source and outcome
   groups. Merge counts by matching bucket boundaries before estimating a
   percentile. Require a complete local window, 80% observed coverage and
   at least 20 samples. Record an unknown tail separately from observed loss.
3. Report supported regressions, up to three slow operations or phases, and
   an isolated reproduction for each. State when coverage or workload parity
   prevents a conclusion. Use a repeatable synthetic transcript or Prompt,
   and preserve trusted input, focus, scroll anchors and IME behavior.
4. For an authorized optimization, reproduce it, collect an isolated profile,
   make the smallest fix and run the before/after and same-build on/off
   acceptance. Follow the repo's release procedure, record component receipts,
   and check the following week's matching field cohorts.
5. Desktop Chromium and physical iPhone have independent acceptance. Mobile
   gestures require the XCUITest/Instruments sequence in the spec. Keep
   unverified surfaces outside the Service scope.

The user starts AI triage manually. The host timer owns deterministic daily
report generation and checkpoint receipts.
