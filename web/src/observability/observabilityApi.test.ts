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
