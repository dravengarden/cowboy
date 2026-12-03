import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { clientOtelFixture } from "./otelFixture.ts";
import { createClientOtel } from "./otel.ts";
import { OtlpTransport } from "./otelTransport.ts";

test("official SDK emits protobuf logs, delta metrics and correlated spans without globals", async () => {
  const bodies = await clientOtelFixture();
  assertEquals(
    new Set(bodies.map((b) => b.signal)),
    new Set(["logs", "metrics", "traces"]),
  );
  assertEquals(bodies.length, 4);
  for (const body of bodies) {
    const decoded = atob(body.protobuf);
    assert(!decoded.includes("fixture-secret"));
    assert(!decoded.includes("must-not-be-a-label"));
  }
});

test("unsampled traces do not suppress logs or metrics; stopping clears exports", async () => {
  const signals: string[] = [];
  const transport = new OtlpTransport((url) => {
    signals.push(String(url));
    return Promise.resolve(
      new Response(new Uint8Array(), {
        headers: { "content-type": "application/x-protobuf" },
      }),
    );
  });
  const client = createClientOtel(transport, {
    platform: "web",
    surface: "desktop",
  }, 0);
  const span = client.start("connect")!;
  assert(span.traceparent.endsWith("-00"));
  client.log("error", "window_error", "error", {}, span);
  client.metric("long_task_count", 1);
  span.end();
  await client.collect();
  await transport.flush();
  assertEquals(signals.length, 2);
  assert(signals.every((s) => !s.includes("/traces")));
  await client.stop();
  client.log("error", "late_error", "old account");
  await client.collect();
  assertEquals(transport.pendingItems, 0);
});

test("opt-in session switch and scrollback samples stay in separate OTLP metric batches", async () => {
  const payloads: string[] = [];
  const transport = new OtlpTransport(async (_url, init) => {
    const body = init?.body as Uint8Array;
    payloads.push(new TextDecoder().decode(body));
    return new Response(new Uint8Array(), {
      headers: { "content-type": "application/x-protobuf" },
    });
  });
  const client = createClientOtel(transport, { platform: "ios", surface: "tablet" });
  client.metric("long_task_count", 1);
  client.recordPerformanceSample({
    version: 1,
    operation: "session.switch",
    surface: "tablet",
    outcome: "completed",
    durationMs: 123,
    milestones: { transcript_shell_committed: 30, history_committed: 123 },
  });
  client.recordPerformanceSample({
    version: 1,
    operation: "transcript.scrollback",
    surface: "tablet",
    outcome: "completed",
    durationMs: 310,
    milestones: { scrollback_page_applied: 110 },
  });
  await client.collect();
  await transport.flush();
  assertEquals(payloads.length, 3);
  const switchBatch = payloads.find((body) => body.includes("cowboy.client.performance.session_switch.duration"));
  const scrollbackBatch = payloads.find((body) => body.includes("cowboy.client.performance.transcript_scrollback.duration"));
  assert(switchBatch?.includes("milestone"));
  assert(scrollbackBatch?.includes("mount_wait"));
  for (const batch of [switchBatch, scrollbackBatch]) {
    assert(batch?.includes("tablet"));
    assert(!batch?.includes("cowboy.client.long_tasks"));
  }
  await client.stop();
});
