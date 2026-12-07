import { readStoreSource } from "./appSource.test.ts";
import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";

const serviceWorker = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const store = await readStoreSource();
const settings = await readFile(new URL("./NotificationSettings.tsx", import.meta.url), "utf8");
const server = await readFile(
  new URL("../../components/server/src/server.rs", import.meta.url),
  "utf8",
);
const startupTasks = await readFile(
  new URL("../../components/server-runtime/src/server/startup_tasks.rs", import.meta.url),
  "utf8",
);

test("service worker keeps existing push display and bounded session navigation", () => {
  assert(serviceWorker.includes('self.addEventListener("push"'));
  assert(serviceWorker.includes("validNotificationMessage(message)"));
  assert(serviceWorker.includes("isAutomationRunNotification(message)"));
  assert(serviceWorker.includes("unicodeScalarCount("));
  assert(serviceWorker.includes('self.addEventListener("notificationclick"'));
  assert(serviceWorker.includes("SAFE_SESSION_ID"));
  assert(serviceWorker.includes("SAFE_AUTOMATION_ID"));
  assert(serviceWorker.includes("SAFE_RUN_ID"));
  assert(serviceWorker.includes("automationNotificationUrl("));
  assert(serviceWorker.includes("client.navigate(target)"));
});

test("service worker push v1 and v2 accept valid supplementary Unicode headlines by scalar count", () => {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const mockSelf = {
    location: { origin: "https://cowboy.example" },
    CowboyDeviceProof: { install: () => {} },
    addEventListener: (name: string, fn: (...args: unknown[]) => void) => listeners.set(name, fn),
    registration: { showNotification: () => Promise.resolve() },
    clients: { matchAll: () => Promise.resolve([]), openWindow: () => Promise.resolve() },
    caches: { keys: () => Promise.resolve([]), delete: () => Promise.resolve(true) },
    skipWaiting: () => Promise.resolve(),
  };
  const fn = new Function(
    "self",
    "importScripts",
    `${serviceWorker}\nreturn { validNotificationMessage, isAutomationRunNotification, automationNotificationUrl };`,
  );
  const exports = fn(mockSelf, () => {}) as {
    validNotificationMessage: (m: unknown) => boolean;
    isAutomationRunNotification: (m: unknown) => boolean;
    automationNotificationUrl: (a: string, r: string) => string;
  };
  // 140 supplementary Unicode scalars (280 UTF-16 code units!) must be accepted by v2.
  const emoji140 = "🚀".repeat(140);
  assertEquals(emoji140.length, 280);
  assertEquals(
    exports.validNotificationMessage({
      version: 2,
      category: "automation_attention",
      destinationKind: "automation_run",
      automationId: "auto_01",
      runId: "run_01",
      title: "日报完成 🎉",
      body: emoji140,
    }),
    true,
  );
  // 141 scalars must be rejected.
  assertEquals(
    exports.validNotificationMessage({
      version: 2,
      category: "automation_attention",
      destinationKind: "automation_run",
      automationId: "auto_01",
      runId: "run_01",
      title: "日报完成",
      body: `${emoji140}🚀`,
    }),
    false,
  );
  // v1 non-ASCII payload still works cleanly.
  assertEquals(
    exports.validNotificationMessage({
      version: 1,
      category: "completed",
      sessionId: "sess-123",
      title: "会话完成 ✨",
      body: "🎉".repeat(200),
    }),
    true,
  );
  assertEquals(
    exports.automationNotificationUrl("auto_01", "run_01"),
    "/?automation=auto_01&run=run_01",
  );
});

test("controller, not a visible page or Hermes, delivers session events", () => {
  assert(server.includes("spawn_notifications(&state)"));
  assert(startupTasks.includes("notifications::run("));
  assertEquals(server.toLowerCase().includes("hermes"), false);
  assertEquals(store.includes("presentSessionNotification"), false);
});

test("notification Settings keeps its embedded controls top-aligned", () => {
  assert(settings.includes("pt: { xs: 1.5, md: 0 }"));
  assert(settings.includes('alignItems="flex-start"'));
  assert(settings.includes("flexShrink: 0"));
});

test("only existing browser endpoints can sync preferences; browser enrollment is retired", async () => {
  const sysNotif = await readFile(new URL("./systemNotifications.ts", import.meta.url), "utf8");
  assert(!sysNotif.includes("/api/web-push/config"));
  assert(!sysNotif.includes("applicationServerKey"));
  assert(!sysNotif.includes(".requestPermission("));
  assert(!sysNotif.includes(".pushManager.subscribe("));
  assert(!settings.includes("reconcileSystemNotificationSubscription"));
  // The older, already enrolled installations retain their v2 automation
  // payload capability without clobbering notification toggles.
  assert(sysNotif.includes('"/api/automations/push-preferences"'));
  assert(sysNotif.includes("advertised_max_payload_version: 2"));
});
