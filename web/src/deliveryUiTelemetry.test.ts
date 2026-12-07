import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert";
import { deliveryDiagnostic } from "./deliveryUiTelemetry";
import { UiTelemetryClient, type UiTelemetryBatchPayload } from "./uiTelemetry";

test("delivery diagnostics correlate breadcrumbs without content", async () => {
  const batches: UiTelemetryBatchPayload[] = [];
  const client = new UiTelemetryClient({
    scheduleIdle: () => () => {},
    send: (_, body) => {
      batches.push(JSON.parse(body));
    },
  });
  deliveryDiagnostic(
    "delivery",
    "sess-1",
    "send.attempt",
    { mode: "send", doc_len: 4 },
    "breadcrumb",
    client,
  );
  deliveryDiagnostic(
    "delivery",
    "sess-1",
    "anomaly.timeout",
    { cmid: "c1", raw_text: "private" },
    "anomaly",
    client,
  );
  await client.flush();
  const events = batches[0]!.events;
  assertEquals(
    events.map((e) => e.code),
    ["delivery.send.attempt", "delivery.anomaly.timeout"],
  );
  assert(events.every((e) => e.trace_id === "s:sess-1"));
  assertEquals(events[0]!.fields.incident, events[1]!.fields.incident);
  assert(!JSON.stringify(events).includes("private"));
});
