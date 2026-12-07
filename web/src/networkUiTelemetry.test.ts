import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert";
import { networkDiagnostic, networkLoad, SLOW_LOAD_MS } from "./networkUiTelemetry";
import { UiTelemetryClient, type UiTelemetryBatchPayload } from "./uiTelemetry";

test("slow loading flushes network lifecycle breadcrumbs", async () => {
  const batches: UiTelemetryBatchPayload[] = [];
  const client = new UiTelemetryClient({
    scheduleIdle: () => () => {},
    send: (_, body) => {
      batches.push(JSON.parse(body));
    },
  });
  networkDiagnostic("sess-1", "ws.lifecycle", { action: "open" }, "breadcrumb", client);
  networkLoad(
    "sess-1",
    "history_page",
    performance.now() - SLOW_LOAD_MS - 1,
    true,
    { status: 200 },
    client,
  );
  networkLoad(
    "sess-1",
    "review",
    performance.now(),
    false,
    { status: 500, authorization: "private" },
    client,
  );
  await client.flush();
  const events = batches[0]!.events;
  assertEquals(
    events.map((e) => e.code),
    [
      "network.ws.lifecycle",
      "network.anomaly.history_page_slow",
      "network.anomaly.review_read_failed",
    ],
  );
  assert(events.every((e) => e.trace_id === "s:sess-1"));
  assertEquals(events[0]!.fields.incident, events[1]!.fields.incident);
  assert(!JSON.stringify(events).includes("private"));
});
