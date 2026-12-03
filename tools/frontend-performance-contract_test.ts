import { test } from "bun:test";
import type {
  PerformanceOperation,
  PerformanceOperationDefinition,
} from "../web/src/services/performanceMonitor.ts";
import {
  performanceBounds,
  performanceOperations,
} from "../web/src/services/performanceMonitor.ts";
import { performanceReport } from "./frontend-performance-report.ts";
import { assertEquals, assert } from "./test-assert.ts";

const root = new URL("../", import.meta.url);
const read = (path: string) => Bun.file(new URL(path, root)).text();

const fixtures: Record<string, { registration: string; source: string }> = {
  "desktop-viewport": {
    registration: "tools/cdp-browser-conformance.ts",
    source: "web/src/desktopViewportBrowserConformance.tsx",
  },
  "mobile-session-switch": {
    registration: "tools/cdp-browser-conformance.ts",
    source: "web/src/desktopViewportBrowserConformance.tsx",
  },
  "desktop-performance-ab": {
    registration: "justfile",
    source: "tools/desktop-performance-ab.ts",
  },
};

async function controllerOperations(): Promise<Map<string, string[]>> {
  const rust = await read("src/otlp.rs");
  const allowed = rust.slice(
    rust.indexOf("fn performance_milestones("),
    rust.indexOf("fn sanitize_histogram("),
  );
  const constants = new Map(
    [...rust.matchAll(/const ([A-Z_]+): &str\s*=\s*"([^"]+)";/g)].map(([, name, metric]) => [
      name,
      metric,
    ]),
  );
  return new Map(
    [...allowed.matchAll(/("[^"]+"|[A-Z_]+)\s*=>\s*\{?\s*Some\(&\[([^\]]+)\]\)/g)].map(
      ([, arm, labels]) => {
        const metric = arm!.startsWith('"') ? arm!.slice(1, -1) : constants.get(arm);
        assert(metric, `Unresolved Controller performance instrument ${arm}`);
        return [metric, [...labels!.matchAll(/"([^"]+)"/g)].map(([, label]) => label!).sort()];
      },
    ),
  );
}

function evidenceFor(metric: string) {
  return {
    schema: "cowboy.logs.report/v1",
    sources_complete: true,
    results: [
      {
        result: {
          schema: "cowboy.logs.page/v1",
          next_cursor: null,
          coverage: { issues: [], truncated: false },
          items: [
            {
              signal: "metrics",
              event: metric,
              attributes: {
                platform: "web",
                surface: "desktop",
                engine: "blink",
                build: "cowboy-v1796290000000",
                milestone: "end",
                outcome: "completed",
                page: "b".repeat(32),
                sequence: 1,
                begun: 1,
                begun_before: 0,
                ended: 1,
                dropped_active: 0,
                dropped_active_before: 0,
                dropped_buffer: 0,
                dropped_buffer_before: 0,
                pending: 0,
                pending_before: 0,
              },
              metric: {
                name: metric,
                unit: "s",
                histogram: {
                  aggregationTemporality: 1,
                  dataPoints: [
                    {
                      count: "1",
                      explicitBounds: performanceBounds,
                      bucketCounts: [1, ...performanceBounds.map(() => 0)],
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    ],
  };
}

test("each frontend operation is documented, admitted, reported and exercised by a browser fixture", async () => {
  const [docs, controller] = await Promise.all([
    read("docs/client-opentelemetry.md"),
    controllerOperations(),
  ]);
  const registry = Object.entries(performanceOperations) as [
    PerformanceOperation,
    PerformanceOperationDefinition,
  ][];
  assertEquals([...controller.keys()].sort(), registry.map(([, entry]) => entry.metric).sort());
  for (const [operation, entry] of registry) {
    const row = docs.split("\n").find((line) => line.startsWith(`| \`${operation}\` |`));
    assert(row, `Missing operation row for ${operation}`);
    const caseNames = [
      ...row
        .split("|")
        .at(-2)!
        .matchAll(/`([a-z-]+)`/g),
    ].map((match) => match[1]!);
    assert(caseNames.length > 0, `Missing a browser fixture for ${operation}`);
    for (const name of caseNames) {
      const fixture = fixtures[name];
      assert(fixture, `Unknown browser fixture ${name}`);
      const [registration, source] = await Promise.all([
        read(fixture.registration),
        read(fixture.source),
      ]);
      assert(registration.includes(name), `Unregistered browser fixture ${name}`);
      assert(
        source.includes(operation) || source.includes(operation.replaceAll(".", "_")),
        `${name} does not exercise ${operation}`,
      );
    }
    assertEquals(
      controller.get(entry.metric),
      [
        "end",
        ...Object.values(entry.milestones),
        ...Object.values(entry.intervalsToEnd ?? {}),
      ].sort(),
    );
    const rows = await performanceReport(
      async () => evidenceFor(entry.metric),
      1000,
      2000,
      operation,
    );
    assertEquals(rows[1]?.code, `${operation.replaceAll(".", "_")}.histogram`);
    assertEquals(rows[1]?.fields.samples, 1);
  }
});
