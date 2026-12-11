import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { resolveProductSignalDataset } from "./uiSignalLifecycle";
import { installSignalLifecycle } from "./uiSignalLifecycle";
import { UiTelemetryClient } from "./uiTelemetry";
import { SignalCodes } from "./signalCodes.generated";
import { PRODUCT_AUTH_SESSION_EVENT, PRODUCT_AUTH_VERIFIED_EVENT } from "./productAuthEvents";

test("diagnostic spool borrows adopted dataset without initiating product HTTP discovery", async () => {
  const lifetime = new AbortController().signal;
  let discoveries = 0;
  let adopted: { user_id: string; dataset_id: string } | undefined;
  const ports = {
    principal: () => "owner",
    lifetime,
    database: async () => ({
      signal: lifetime,
      ready: async () => {
        discoveries++;
        return { user_id: "owner", dataset_id: "dataset-fixture" };
      },
      adoptedDataset: () => adopted,
    }),
  };
  assertEquals(await resolveProductSignalDataset(ports), null);
  assertEquals(discoveries, 0);
  adopted = { user_id: "owner", dataset_id: "dataset-fixture" };
  assertEquals((await resolveProductSignalDataset(ports))?.id, "dataset-fixture");
  assertEquals(discoveries, 0);
});

test("routine_authenticated_snapshots_cannot_release_paused_signal_uploads", async () => {
  const target = new EventTarget();
  const globals = {
    window: target,
    addEventListener: target.addEventListener.bind(target),
    BroadcastChannel: undefined,
  };
  const saved = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, value });
  const sent: string[] = [];
  let status = 403;
  const client = new UiTelemetryClient({
    principal: () => "owner",
    scheduleIdle: () => () => {},
    send: (_url, body) => {
      sent.push(body);
      return status;
    },
  });
  try {
    installSignalLifecycle(client, {
      epoch: undefined,
      allowLegacy: false,
      current: () => true,
      advance: () => undefined,
      end: () => {},
    });
    client.record("network", "warn", SignalCodes.NetworkHttpFailed, "failure");
    await client.flush();
    assertEquals(sent.length, 1);
    status = 204;
    target.dispatchEvent(
      new CustomEvent(PRODUCT_AUTH_SESSION_EVENT, { detail: { user_id: "owner" } }),
    );
    await client.flush();
    assertEquals(sent.length, 1);
    target.dispatchEvent(
      new CustomEvent(PRODUCT_AUTH_VERIFIED_EVENT, { detail: { user_id: "owner" } }),
    );
    await client.flush();
    assertEquals(sent.length, 2);
    assertEquals(sent[0], sent[1]);
  } finally {
    client.stop();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
