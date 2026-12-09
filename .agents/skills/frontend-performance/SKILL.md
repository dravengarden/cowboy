---
name: frontend-performance
description: Continuously audit, reproduce, optimize, and guard Matrix/Cowboy frontend performance using Hawk's auto-rotated Clio aggregate reports, VictoriaMetrics/UI logs, isolated Lab profiling, and deterministic CI count gates.
---

# Matrix continuous frontend performance optimization

Keep this skill canonical in the Cowboy repository at
`.agents/skills/frontend-performance`. Follow the ratified normative specs:

- App budgets, verification tracks, and Clio auto-rotation contract:
  [frontend-performance-budgets.md](../../../docs/frontend-performance-budgets.md)
- Monitor operations, admission, and same-build A/B acceptance:
  [client-opentelemetry.md](../../../docs/client-opentelemetry.md#frontend-performance-monitor)
- Mobile swipe/compositor contract:
  [mobile-spatial-presentation.md](../../../docs/mobile-spatial-presentation.md)
- Cross-app charter & anti-patterns (`AP-01`–`AP-10`): Columbus
  `conventions/performance.md`

## Continuous optimization loop

Run this closed loop whenever investigating reported lag, auditing a release, or
executing a scheduled performance review:

### 1. Observe (aggregate-only, local-first Clio)
- Verify collection health first (never assume live telemetry is flowing):
  - `telemetry.frontend_performance_pilot` and `telemetry.frontend_performance_scope`
    in live service configuration.
  - Auto-rotation health in `/var/lib/matrix/frontend-performance/store.json`
    (30d / 1 MiB segment / 16 MiB cap) and `/var/lib/matrix/ui-logs/policy.json`
    (14d / 8 MiB segment / 64 MiB zstd).
  - Active timers: `matrix-frontend-performance-daily.timer` and
    `matrix-frontend-performance-observe.timer`.
- Read the last 7 closed UTC daily Clio reports from
  `/var/lib/matrix-frontend-performance/YYYY-MM-DD.jsonl` (or via
  `/etc/matrix/frontend-performance-clio.json`) and checkpoint receipts. Never
  feed raw per-page OTLP records or principal hashes into model context.
- Compare identical `(engine, platform, surface, milestone, source, outcome)`
  cohorts only. Require a complete local query, `>= 20` samples, and `>= 80%`
  observed delivery coverage before claiming a percentile. Never merge Blink
  and WebKit series; record unknown tails separately from observed loss.
- Cross-check bounded Clio queries on `/var/lib/matrix/ui-logs` for
  `transcript.scroll.viewport_restore` (timeouts, `offset_fallback`),
  `transcript.scroll.gesture`, and `network.load.bootstrap`, plus VictoriaMetrics
  `cowboy.client.long_tasks` for recurring `> 250 ms` / `> 500 ms` stalls.

### 2. Isolate & attribute (clean Lab, never signed-in production)
- Never profile against a signed-in production browser profile.
- Check host noise (`/proc/loadavg < 4` and low `/proc/pressure/cpu`) before and
  after running `just desktop-perf-profile`. Treat noisy-host runs as `invalid`,
  never as pass or fail.
- Separate verdict runs (CPU profiler off) from attribution runs (250 µs V8 CPU
  profiler on). Rank hotspots by self-time and count of forced synchronous
  layouts, React context propagations, Emotion style serializations, and GC.
- Report up to three concrete, evidence-backed bottlenecks with exact file/line
  root causes before writing code.

### 3. Fix & lock in deterministic regressions
- Make the smallest orthogonal fix (delegate parallel disjoint slices to Sol
  when multiple independent hotspots exist).
- Preserve trusted input, focus restoration, keyboard grammar, scroll anchors,
  IME composition, and Mobile 1:1 swipe (`touchGestures.ts` / `mobile-spatial-presentation.md`).
- **Mandatory regression lock**: every production stall, blank screen, or
  render storm fixed MUST leave behind at least one zero-flake `ci-count` unit
  test (render counts, mounted DOM cap, layout-read spy count, observer rescan
  count, or fake-timer watchdog bound) and/or a `lab` scenario so it cannot
  regress.
- Check all 10 cross-app anti-patterns (`AP-01`–`AP-10`) before finishing.

### 4. Verify & verify zero telemetry overhead
- Run `just typecheck`, `just structure-check`, `(cd web && bun run lint)`,
  `just test-web`, and `just check-compact` inside `nix develop`.
- Compare before/after clean-host `just desktop-perf-profile` receipts.
- Whenever touching `FrontendPerformancePilot`, `performanceMonitor.ts`,
  `performanceCapture.ts`, or expanding admission scope, run same-build off/on
  `just desktop-performance-ab` to prove zero added long tasks and overhead
  within documented bounds.
- Desktop Chromium does not prove physical iOS/WebKit smoothness: keep Mobile
  and Desktop WebKit claims gated on physical-device acceptance (XCUITest +
  Instruments) per `client-opentelemetry.md`.

### 5. Ship, observe, and ratchet
- Ship following the repo's release procedure (web-only fixes activate
  `cowboy-web-release` without restarting Controller; new `PerformanceMonitor`
  operations must ship Controller admission before Web emission).
- Verify matching post-deploy field cohorts in Clio reports and VictoriaMetrics
  over the following 1–7 days.
- Ratchet `ci-count` / `ci-static` baselines downward once verified; tighten
  wall-clock `lab` budgets only from clean-host `K >= 5` trial distributions
  plus noise margin.
