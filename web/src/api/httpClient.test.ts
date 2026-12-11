import { test } from "bun:test";
import assert from "node:assert/strict";
import { apiFetchJson, apiParseJson, createHttpClient } from "./httpClient";
import type { UiTelemetryFields } from "../uiTelemetry";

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
  assert.equal(records.pop()?.completed, true);
  await assert.rejects(apiFetchJson(invalid));
  assert.equal(records.pop()?.fields.kind, "parse");
  assert.throws(() => apiParseJson(invalid, "{private text"));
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
