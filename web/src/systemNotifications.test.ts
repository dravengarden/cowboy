import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  DEFAULT_SYSTEM_NOTIFICATION_PREFERENCES,
  isSafeSessionId,
  shouldPresentSessionNotification,
} from "./systemNotificationPolicy.ts";
import {
  disableSystemNotifications,
  getSystemNotificationPreferences,
  normalizePreferences,
  presentTestNotification,
  setSessionNotificationsMuted,
  updateSystemNotificationPreferences,
} from "./systemNotifications.ts";

const preferences = structuredClone(DEFAULT_SYSTEM_NOTIFICATION_PREFERENCES);

test("system notifications only interrupt for an unattended session", () => {
  assertEquals(
    shouldPresentSessionNotification({
      preferences: { ...preferences, enabled: true },
      permission: "granted",
      category: "input",
      sessionId: "sess-1",
      activeSessionId: "sess-1",
      visibility: "visible",
    }),
    false,
  );
  assertEquals(
    shouldPresentSessionNotification({
      preferences: { ...preferences, enabled: true },
      permission: "granted",
      category: "input",
      sessionId: "sess-2",
      activeSessionId: "sess-1",
      visibility: "visible",
    }),
    true,
  );
  assertEquals(
    shouldPresentSessionNotification({
      preferences: { ...preferences, enabled: true },
      permission: "granted",
      category: "input",
      sessionId: "sess-1",
      activeSessionId: "sess-1",
      visibility: "hidden",
    }),
    true,
  );
});

test("permission, category, master and per-session mute all gate delivery", () => {
  const base = { category: "error" as const, sessionId: "sess-1", visibility: "hidden" as const };
  assertEquals(
    shouldPresentSessionNotification({ ...base, preferences, permission: "granted" }),
    false,
  );
  assertEquals(
    shouldPresentSessionNotification({
      ...base,
      preferences: { ...preferences, enabled: true },
      permission: "denied",
    }),
    false,
  );
  assertEquals(
    shouldPresentSessionNotification({
      ...base,
      preferences: {
        ...preferences,
        enabled: true,
        categories: { ...preferences.categories, error: false },
      },
      permission: "granted",
    }),
    false,
  );
  assertEquals(
    shouldPresentSessionNotification({
      ...base,
      preferences: { ...preferences, enabled: true, mutedSessionIds: ["sess-1"] },
      permission: "granted",
    }),
    false,
  );
});

test("notification session ids are bounded navigation tokens", () => {
  assertEquals(isSafeSessionId("sess-1786606855067"), true);
  assertEquals(isSafeSessionId("../admin"), false);
  assertEquals(isSafeSessionId(""), false);
});

test("an unversioned preference never opts into completion", () => {
  const legacy = normalizePreferences({
    enabled: true,
    categories: { completed: true, input: true, permission: false, error: true },
  });
  assertEquals(legacy.categories, {
    completed: false,
    input: false,
    permission: false,
    error: true,
  });
  const chosen = normalizePreferences({
    ...legacy,
    categories: { ...legacy.categories, completed: true },
  });
  assertEquals(chosen.categories.completed, true, "schema 2 keeps the opt-in");
});

test("unenrolled preference edits do not probe a browser subscription or request delivery", async () => {
  const previous = getSystemNotificationPreferences();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let reads = 0;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      get serviceWorker() {
        reads++;
        return undefined;
      },
    },
  });
  try {
    updateSystemNotificationPreferences({ enabled: false, showSessionNames: true });
    setSessionNotificationsMuted("sess-fixture", true);
    assertEquals(await presentTestNotification(), false);
    assertEquals(reads, 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else Reflect.deleteProperty(globalThis, "navigator");
    updateSystemNotificationPreferences(previous);
  }
});

test("removing a legacy enrollment stops delivery without discarding privacy or category choices", async () => {
  const previous = getSystemNotificationPreferences();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalFetch = globalThis.fetch;
  let unsubscribed = false;
  const calls: { url: string; method?: string; body?: unknown }[] = [];
  try {
    // Model an enrollment saved by an older Web build, before injecting a
    // registration. Merely opening the new Settings does not re-enroll it.
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
    updateSystemNotificationPreferences({
      enabled: true,
      showSessionNames: true,
      categories: { completed: true },
      mutedSessionIds: ["sess-fixture"],
    });
    const saved = getSystemNotificationPreferences();
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        serviceWorker: {
          getRegistration: async () => ({
            pushManager: {
              getSubscription: async () => ({
                endpoint: "https://push.example.invalid/old",
                unsubscribe: async () => {
                  unsubscribed = true;
                  return true;
                },
              }),
            },
          }),
        },
      },
    });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: JSON.parse(String(init?.body)),
      });
      throw new Error("offline");
    }) as typeof fetch;
    await disableSystemNotifications();
    assertEquals(calls, [
      {
        url: "/api/web-push/subscription",
        method: "DELETE",
        body: { endpoint: "https://push.example.invalid/old" },
      },
    ]);
    assertEquals(unsubscribed, true);
    assertEquals(getSystemNotificationPreferences(), { ...saved, enabled: false });
  } finally {
    globalThis.fetch = originalFetch;
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else Reflect.deleteProperty(globalThis, "navigator");
    updateSystemNotificationPreferences(previous);
  }
});

test("legacy removal and logout do not wait for a service worker to be installed", async () => {
  const previous = getSystemNotificationPreferences();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { serviceWorker: { getRegistration: async () => undefined } },
  });
  try {
    updateSystemNotificationPreferences({ enabled: true });
    await disableSystemNotifications();
    assertEquals(getSystemNotificationPreferences().enabled, false);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else Reflect.deleteProperty(globalThis, "navigator");
    updateSystemNotificationPreferences(previous);
  }
});
