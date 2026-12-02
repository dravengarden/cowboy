import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";

const detailsSource =
  (await readFile(new URL("./ProviderUsageActivityDetails.tsx", import.meta.url), "utf8")) +
  "\n" +
  (await readFile(
    new URL("./usage/useProviderUsageActivityController.ts", import.meta.url),
    "utf8",
  )) +
  "\n" +
  (await readFile(new URL("./usage/providerUsageActivityModel.ts", import.meta.url), "utf8")) +
  "\n" +
  (await readFile(new URL("./usage/ProviderUsageTelemetryCards.tsx", import.meta.url), "utf8")) +
  "\n" +
  (await readFile(new URL("./usage/ProviderUsageDetailsAccordion.tsx", import.meta.url), "utf8"));
const timeRangeSource = await readFile(
  new URL("./ObservabilityFilters.tsx", import.meta.url),
  "utf8",
);
const usageLogsSource =
  (await readFile(new URL("./UsageLogs.tsx", import.meta.url), "utf8")) +
  "\n" +
  (await readFile(new URL("./usage/UsageLogsView.tsx", import.meta.url), "utf8")) +
  "\n" +
  (await readFile(new URL("./usage/UsageLogDetail.tsx", import.meta.url), "utf8"));
const sheetSource = await readFile(new URL("./Sheet.tsx", import.meta.url), "utf8");

test("closed activity renderer exposes windows and key diagnostics", () => {
  assertEquals(detailsSource.includes("function ProviderUsageActivityDetails"), true);
  assertEquals(detailsSource.includes("TimeRangeButton"), true);
  assertEquals(detailsSource.includes("timeRangeQuery"), true);
  assertEquals(detailsSource.includes("Blocking errors"), true);
  assertEquals(detailsSource.includes("Est. spend"), true);
  assertEquals(detailsSource.includes("Cache hit rate"), true);
  assertEquals(detailsSource.includes("usage.provider"), true);
  assertEquals(detailsSource.includes("DeepSeek"), false);
});

test("nested observability sheets portal their scrims above the iOS safe area", () => {
  assertEquals(sheetSource.includes("createPortal(sheet"), true);
  assertEquals(timeRangeSource.includes('portal\n        title="Time range"'), true);
  assertEquals(/portal\s+title="Filter diagnostic logs"/.test(usageLogsSource), true);
});

test("activity usage controls stay readable on tablet and desktop widths", () => {
  assertEquals(detailsSource.includes('xs: "repeat(2, minmax(0, 1fr))"'), true);
  assertEquals(detailsSource.includes('sm: "repeat(4, minmax(0, 1fr))"'), true);
});

test("diagnostic detail uses compact scan lines instead of nested field cards", () => {
  assertEquals(usageLogsSource.includes('"minmax(96px, 0.36fr) minmax(0, 1fr) 24px"'), true);
  assertEquals(usageLogsSource.includes("data-diagnostic-detail-section"), true);
  assertEquals(usageLogsSource.includes("data-diagnostic-detail-field"), true);
  assertEquals(usageLogsSource.includes('"@media (max-width: 720px)"'), true);
  assertEquals(usageLogsSource.includes('gridTemplateColumns: "84px minmax(0, 1fr) 24px"'), true);
  assertEquals(usageLogsSource.includes('textAlign: "right"'), false);
  assertEquals(usageLogsSource.includes('borderColor: "divider"'), true);
});
