import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  buildPerfHandoffPrompt,
  fetchObservabilityOverview,
  fetchUiAnomalies,
  ObservabilityReadError,
} from "../api/observabilityApi";
import {
  anomaliesFixture,
  anomalyFixture,
  incidentFixture,
  overviewFixture,
  secondAnomaly,
  warnRow,
} from "./fixtures/observabilityFixture";

const overviewQuery = { window: "24h", surface: "all", engine: "all" } as const;

test("overview reads the versioned bounded projection with trends, explicit refresh and abort signal", async () => {
  const original = globalThis.fetch;
  const report = overviewFixture("7d");
  const signal = new AbortController().signal;
  const requests: string[] = [];
  globalThis.fetch = (input, init) => {
    requests.push(String(input));
    assert.equal(init?.method, "GET");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.signal, signal);
    return Promise.resolve(Response.json(report));
  };
  try {
    assert.deepEqual(
      await fetchObservabilityOverview(
        { window: "7d", surface: "mobile", engine: "webkit" },
        signal,
      ),
      report,
    );
    await fetchObservabilityOverview(
      { window: "7d", surface: "mobile", engine: "webkit", refresh: true },
      signal,
    );
    assert.deepEqual(requests, [
      "/api/observability/overview?window=7d&surface=mobile&engine=webkit&include_trends=true",
      "/api/observability/overview?window=7d&surface=mobile&engine=webkit&include_trends=true&refresh=true",
    ]);
  } finally {
    globalThis.fetch = original;
  }
});

test("anomaly endpoint uses exact query names, encodes trace and sends a bounded default limit", async () => {
  const original = globalThis.fetch;
  const result = anomaliesFixture("1h");
  const signal = new AbortController().signal;
  globalThis.fetch = (input, init) => {
    const url = new URL(String(input), "http://test.invalid");
    assert.equal(url.pathname, "/api/observability/ui-anomalies");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      window: "1h",
      limit: "50",
      domain: "transcript",
      code: anomalyFixture.code,
      level: "warning",
      trace_id: "s:sess-example",
    });
    assert.equal(init?.method, "GET");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.signal, signal);
    return Promise.resolve(Response.json(result));
  };
  try {
    assert.deepEqual(
      await fetchUiAnomalies(
        {
          window: "1h",
          domain: "transcript",
          code: anomalyFixture.code,
          level: "warning",
          trace_id: "s:sess-example",
        },
        signal,
      ),
      result,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("GUI presets accept additive analytical resolution without weakening the exact window and trend checks", async () => {
  const original = globalThis.fetch;
  const report = overviewFixture();
  const resolved = {
    window: {
      from_ms: report.from_ms,
      to_ms: report.to_ms,
      duration_ms: report.to_ms - report.from_ms,
      bucket_ms: 7_200_000,
      source: "window",
      window: "24h",
      canonical: "24h",
    },
    filters: { surface: null, engine: null, build: null },
    include_trends: true,
  };
  const analytical = {
    ...report,
    resolved_query: resolved,
    matched_slo_rows: 25,
    status_counts: {
      pass: 1,
      warn: 2,
      breach: 1,
      insufficient_samples: 0,
      incomplete: 1,
      observed: 20,
    },
    response_budget_exhausted: true,
    runtime_incidents_truncated: true,
    next_hint: "narrow build",
  };
  try {
    globalThis.fetch = () => Promise.resolve(Response.json(analytical));
    assert.deepEqual(await fetchObservabilityOverview(overviewQuery), analytical);
    for (const malformed of [
      { ...analytical, window: "1d" },
      {
        ...analytical,
        resolved_query: { ...resolved, window: { ...resolved.window, window: "1d" } },
      },
      { ...analytical, slo_rows: [{ ...warnRow, trend: Array(13).fill([0, 0, null]) }] },
    ]) {
      globalThis.fetch = () => Promise.resolve(Response.json(malformed));
      await assert.rejects(
        () => fetchObservabilityOverview(overviewQuery),
        /Unsupported or incomplete/,
      );
    }
    const ui = {
      ...anomaliesFixture(),
      next_cursor: "opaque",
      resolved_query: { ...resolved, include_trends: undefined, limit: 30 },
    };
    // Anomaly and overview fixtures have their own actual observation bounds.
    ui.resolved_query.window = { ...resolved.window, from_ms: ui.from_ms, to_ms: ui.to_ms };
    globalThis.fetch = () => Promise.resolve(Response.json(ui));
    const result = await fetchUiAnomalies({ window: "24h" });
    assert.equal(result.next_cursor, "opaque");
    globalThis.fetch = () =>
      Promise.resolve(Response.json({ ...ui, next_cursor: "a".repeat(257) }));
    await assert.rejects(() => fetchUiAnomalies({ window: "24h" }), /Unsupported or incomplete/);
  } finally {
    globalThis.fetch = original;
  }
});

test("403 is distinguishable on both reads and does not parse the denied response", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = () =>
    Promise.resolve(new Response("do not render denied data", { status: 403 }));
  try {
    for (const read of [
      () => fetchObservabilityOverview(overviewQuery),
      () => fetchUiAnomalies({ window: "24h" }),
    ]) {
      await assert.rejects(
        read,
        (error: unknown) =>
          error instanceof ObservabilityReadError &&
          error.status === 403 &&
          error.message === "Observability is available to operators only.",
      );
    }
  } finally {
    globalThis.fetch = original;
  }
});

test("incompatible or malformed evidence fails closed instead of becoming a passing result", async () => {
  const original = globalThis.fetch;
  try {
    for (const report of [
      { ...overviewFixture(), schema: "cowboy.observability.overview/v2" },
      { ...overviewFixture(), window: "7d" },
      { ...overviewFixture(), coverage_status: undefined },
      { ...overviewFixture(), slo_rows: [{ ...warnRow, budget_status: "healthy" }] },
      { ...overviewFixture(), slo_rows: Array(25).fill(warnRow) },
      { ...overviewFixture(), storage: undefined },
    ]) {
      globalThis.fetch = () => Promise.resolve(Response.json(report));
      await assert.rejects(
        () => fetchObservabilityOverview(overviewQuery),
        /Unsupported or incomplete/,
      );
    }
    globalThis.fetch = () =>
      Promise.resolve(
        Response.json({
          ...anomaliesFixture(),
          items: [{ ...anomalyFixture, domain: "other" }],
        }),
      );
    await assert.rejects(() => fetchUiAnomalies({ window: "24h" }), /Unsupported or incomplete/);
    globalThis.fetch = () => Promise.resolve(new Response("older controller", { status: 404 }));
    await assert.rejects(() => fetchObservabilityOverview(overviewQuery), /HTTP 404/);
  } finally {
    globalThis.fetch = original;
  }
});

test("handoffs use exact Matrix read query envelopes and identify the cohort, without raw log bodies", () => {
  assert.equal(
    buildPerfHandoffPrompt("24h", { kind: "slo", row: warnRow, status: "warn" }),
    '/matrix:perf Investigate session.switch (milestone=first_screen, surface=desktop, engine=blink, platform=web, build=cowboy-v1797768000, source=replica, outcome=completed, window=24h): status=warn, p95_upper=125ms, samples=42, coverage=97%. Read diagnostics.observability_overview({ query: { window: "24h" } }).',
  );
  assert.match(
    buildPerfHandoffPrompt("7d", {
      kind: "slo",
      row: { ...warnRow, budget_status: "pass", p95_upper_ms: null, delivery_ratio: null },
      status: "incomplete",
    }),
    /status=incomplete \(reported=pass\), p95_upper=not reported, samples=42, coverage=not reported/,
  );
  assert.equal(
    buildPerfHandoffPrompt("24h", { kind: "anomaly", row: anomalyFixture }),
    '/matrix:perf Investigate UI anomaly transcript.viewport_restore.timeout (domain=transcript, surface=desktop, build=cowboy-v1797768000, level=warning, ts_ms=1797767999000, trace_id=s:sess-fixture123). Read diagnostics.ui_anomalies({ query: { window: "24h", trace_id: "s:sess-fixture123" } }).',
  );
  const fallback = buildPerfHandoffPrompt("1h", { kind: "anomaly", row: secondAnomaly });
  assert.ok(
    fallback.endsWith(
      'Read diagnostics.ui_anomalies({ query: { window: "1h", domain: "network", code: "network.anomaly.reconnect", level: "error" } }).',
    ),
  );
  assert.ok(!fallback.includes(secondAnomaly.summary));
  const incident = buildPerfHandoffPrompt("7d", { kind: "incident", row: incidentFixture });
  assert.ok(incident.includes("trace_id=s:sess-fixture123"));
  assert.ok(
    incident.endsWith(
      'Read diagnostics.observability_overview({ query: { window: "7d" } }) and diagnostics.incidents({ query: {} }).',
    ),
  );
  assert.ok(!incident.includes(incidentFixture.summary));
});
