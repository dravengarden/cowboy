import { UI_DOMAIN_EVENTS, type UiSignalCode } from "./signalCodes.generated";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import {
  UI_TELEMETRY_DOMAINS,
  sanitizeUiTraceId,
  UiTelemetryClient,
  type UiTelemetryBatchPayload,
} from "./uiTelemetry.ts";

test("UiTelemetryClient defers idle flush while scroll or IME is busy", async () => {
  const sent: UiTelemetryBatchPayload[] = [];
  let scheduled: (() => void) | null = null;
  const client = new UiTelemetryClient({
    batchThreshold: 2,
    scheduleIdle: (cb) => {
      scheduled = cb;
      return () => {
        scheduled = null;
      };
    },
    send: (_url, body) => {
      sent.push(JSON.parse(body) as UiTelemetryBatchPayload);
    },
    identity: () => ({ platform: "ios", surface: "mobile", build: "test.js" }),
  });

  client.setBusy("scroll", true);
  client.record(
    "transcript",
    "info",
    "transcript.scroll.follow",
    "Detached",
    {
      trigger: "touch",
      from_bottom: 120,
    },
    "s:abc",
  );
  client.record(
    "transcript",
    "info",
    "transcript.scroll.gesture",
    "Settled",
    {
      duration_ms: 340,
    },
    "s:abc",
  );
  assertEquals(scheduled, null);
  assertEquals(sent.length, 0);

  client.setBusy("scroll", false);
  assert(scheduled !== null);
  scheduled!();
  await Promise.resolve();
  assertEquals(sent.length, 1);
  assertEquals(sent[0]!.events.length, 2);
  assertEquals(sent[0]!.platform, "ios");
  assertEquals(sent[0]!.surface, "mobile");
});

test("UiTelemetryClient attaches breadcrumbs to anomalies and drops sensitive keys", async () => {
  const sent: UiTelemetryBatchPayload[] = [];
  const client = new UiTelemetryClient({
    scheduleIdle: (cb) => {
      cb();
      return () => {};
    },
    send: (_url, body) => {
      sent.push(JSON.parse(body) as UiTelemetryBatchPayload);
    },
    identity: () => ({ platform: "macos", surface: "desktop", build: "dev" }),
  });

  client.breadcrumb(
    "richtext",
    "richtext.mdlive.rebuild",
    "Fast rebuild",
    {
      duration_ms: 1.234,
      doc_lines: 4,
      prompt: "must-strip",
      document_text: "must-strip",
    },
    "ed:1",
  );
  client.anomaly(
    "richtext",
    "richtext.anomaly.caret_zero_after_swap",
    "Caret reset",
    {
      doc_len: 42,
      caret_after: 0,
      clipboard_raw: "must-strip",
    },
    "ed:1",
  );

  await Promise.resolve();
  assertEquals(sent.length, 1);
  const events = sent[0]!.events;
  assertEquals(events.length, 2);
  assertEquals(events[0]!.code, "richtext.mdlive.rebuild");
  assertEquals(events[0]!.fields.breadcrumb, true);
  assertEquals(events[0]!.fields.duration_ms, 1.2);
  assertEquals(events[0]!.fields.prompt, undefined);
  assertEquals(events[0]!.fields.document_text, undefined);
  assertEquals(events[1]!.code, "richtext.anomaly.caret_zero_after_swap");
  assertEquals(events[1]!.level, "warning");
  assertEquals(events[1]!.fields.incident, events[0]!.fields.incident);
  assertEquals(events[1]!.fields.clipboard_raw, undefined);
});

test("UiTelemetryClient bounds queue size, prioritizes warnings, and drops failed sends without retry", async () => {
  let sendCount = 0;
  const client = new UiTelemetryClient({
    maxQueue: 4,
    batchThreshold: 99,
    rateBudgetPerDomain: 100,
    send: () => {
      sendCount += 1;
      return Promise.reject(new Error("offline"));
    },
    identity: () => ({ platform: "web", surface: "desktop", build: "dev" }),
  });

  client.record("transcript", "warn", "transcript.scroll.anomaly.unexpected_jump", "Keep me");
  for (let i = 0; i < 6; i += 1) {
    client.record("transcript", "debug", "transcript.scroll.gesture_start", `Step ${i}`);
  }
  assertEquals(client.pendingCount, 4);
  assert(client.droppedCount >= 3);

  await client.flush(false);
  assertEquals(sendCount, 1);
  assertEquals(client.pendingCount, 0);
});

test("sanitizeUiTraceId strips unsafe characters and prefixes cleanly", () => {
  assertEquals(sanitizeUiTraceId("s", "sess-1234_abc"), "s:sess-1234_abc");
  assertEquals(sanitizeUiTraceId("ed", "bad/id with spaces!"), "ed:badidwithspaces");
  assertEquals(sanitizeUiTraceId("s", ""), undefined);
});

for (const target of ["draft", "queue", "delivery", "network"] as const) {
  test(`incident isolation and accounting in ${target}`, async () => {
    const sent: UiTelemetryBatchPayload[] = [];
    const client = new UiTelemetryClient({
      rateBudgetPerDomain: 1,
      scheduleIdle: () => () => {},
      send: (_url, body) => {
        sent.push(JSON.parse(body));
      },
    });
    for (const domain of UI_TELEMETRY_DOMAINS) {
      const code = Object.values(UI_DOMAIN_EVENTS[domain])[0]! as UiSignalCode;
      client.breadcrumb(domain, code, "step");
      client.record(domain, "info", code, "ok");
      client.record(domain, "info", code, "extra");
    }
    assertEquals(client.droppedCount, UI_TELEMETRY_DOMAINS.length);
    const anomaly = Object.values(UI_DOMAIN_EVENTS[target]).find((code) => code.includes(".anomaly."))!;
    client.anomaly(target, anomaly, "failure");
    await client.flush();
    const incident = sent.flatMap((batch) => batch.events).filter((event) => event.fields.incident);
    assertEquals(incident.length, 4);
    assert(incident.every((event) => event.code.startsWith(`${target}.`)));
    client.clear();
    client.anomaly(target, anomaly, "failure");
    await client.flush();
    assertEquals(sent.at(-1)!.events.length, 1);
  });
}
