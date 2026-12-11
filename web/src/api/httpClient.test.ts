import { test } from "bun:test";
import assert from "node:assert/strict";
import { apiFetchJson, apiParseJson, createHttpClient } from "./httpClient";
import type { UiTelemetryFields } from "../uiTelemetry";
import { latestBundleRecoveryUrl } from "../moduleRecovery";
import { hibernateSession } from "../sessionHibernate";

test("records_typed_http_failures_by_kind", async () => {
  let response: Response | Error = new Response("bad", { status: 503 });
  let online = true;
  const records: { fields: UiTelemetryFields; expected: boolean; completed: boolean }[] = [];
  let now = 5;
  const request = createHttpClient({
    request: async () => {
      now += 15;
      if (response instanceof Error) throw response;
      return response;
    },
    clock: () => now,
    online: () => online,
    report: (fields, expected, completed) => records.push({ fields, expected, completed }),
  });
  const path = "/api/sessions/private-session?credential=must-never-appear";
  await request(path, { attempt: 3 });
  assert.deepEqual(records.pop(), {
    fields: { route_class: "session", status: 503, kind: "http", duration_ms: 15, attempt: 3 },
    expected: false,
    completed: false,
  });
  response = new Response("not json", { status: 200 });
  const invalid = await request(path);
  assert.equal(records.length, 0, "a successful header is not a successful JSON body");
  await assert.rejects(apiFetchJson(invalid));
  assert.equal(records.pop()?.fields.kind, "parse");
  response = new Response("{private text");
  const awaitedResponse = await request(path);
  assert.throws(() => apiParseJson(awaitedResponse, "{private text"));
  assert.equal(records.pop()?.fields.kind, "parse");
  online = false;
  response = new TypeError("secret URL");
  await assert.rejects(request(path));
  assert.equal(records.pop()?.fields.kind, "offline");
  online = true;
  const timeout = new DOMException("secret", "TimeoutError");
  response = timeout;
  await assert.rejects(request(path));
  assert.equal(records.pop()?.fields.kind, "timeout");
  const abort = new AbortController();
  response = new DOMException("secret", "AbortError");
  abort.abort();
  await assert.rejects(request(path, { signal: abort.signal }));
  const aborted = records.pop();
  assert.equal(aborted?.fields.kind, "abort");
  assert.equal(aborted?.expected, true);
  response = new Response("", { status: 409 });
  await request(path, { expectedStatuses: [409] });
  assert.equal(records.pop()?.expected, true);
  response = new Response("", { status: 503 });
  await request("/api/telemetry/ui-logs");
  assert.equal(records.length, 0);
  response = new Response("", { status: 503 });
  await request("/api/telemetry/binding");
  assert.equal(records.pop()?.fields.kind, "http"); // product control, not ingestion
});

test("json_body_cancellation_does_not_report_completion_or_parse_warning", async () => {
  const records: { fields: UiTelemetryFields; expected: boolean; completed: boolean }[] = [];
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const request = createHttpClient({
    request: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            body = controller;
          },
        }),
        {
          headers: { "content-type": "application/json" },
        },
      ),
    online: () => true,
    report: (fields, expected, completed) => records.push({ fields, expected, completed }),
  });
  for (const name of ["AbortError", "TimeoutError"]) {
    const controller = new AbortController();
    const response = await request("/api/telemetry/binding", { signal: controller.signal });
    const read = apiFetchJson(response);
    controller.abort(new DOMException("private", name));
    body.error(controller.signal.reason);
    await assert.rejects(read);
    assert.equal(records.length, 1);
    const record = records.pop()!;
    assert.equal(record.fields.kind, name === "AbortError" ? "abort" : "timeout");
    assert.equal(record.expected, name === "AbortError");
    assert.equal(record.completed, false);
  }
  const successful = await request("/api/telemetry/binding");
  body.enqueue(new TextEncoder().encode('{"ok":true}'));
  body.close();
  assert.deepEqual(await apiFetchJson(successful), { ok: true });
  assert.equal(records.length, 1);
  assert.equal(records[0]?.completed, true);
});

test("product_body_and_status_only_consumers_record_one_terminal_outcome", async () => {
  const records: { fields: UiTelemetryFields; completed: boolean }[] = [];
  const replies = [
    new Response('<script type="module" src="/assets/main-fixture.js"></script>'),
    new Response("fixture", { headers: { "content-type": "text/javascript" } }),
    new Response("accepted"),
    new Response(new ReadableStream({
      start(controller) { controller.error(new TypeError("body unavailable")); },
    })),
  ];
  const request = createHttpClient({
    request: async () => replies.shift()!,
    online: () => true,
    report: (fields, _expected, completed) => records.push({ fields, completed }),
  });
  const origin = "https://fixture.invalid";
  assert.ok(await latestBundleRecoveryUrl(origin, origin, request));
  await hibernateSession("fixture", request);
  assert.deepEqual(records.map((record) => record.completed), [true, true, true]);
  assert.equal(await latestBundleRecoveryUrl(origin, origin, request), undefined);
  assert.equal(records.length, 4);
  assert.equal(records[3]?.completed, false);
  assert.equal(records[3]?.fields.kind, "http");
});
