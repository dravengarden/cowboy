import { readStoreSource } from "./appSource.test.ts";
import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";

const serviceWorker = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const store = await readStoreSource();
const settings = await readFile(new URL("./NotificationSettings.tsx", import.meta.url), "utf8");
const server = await readFile(new URL("../../components/server/src/server.rs", import.meta.url), "utf8");
const startupTasks = await readFile(
  new URL("../../components/server-runtime/src/server/startup_tasks.rs", import.meta.url),
  "utf8",
);

test("service worker owns Apple push display and bounded session navigation", () => {
  assert(serviceWorker.includes('self.addEventListener("push"'));
  assert(serviceWorker.includes("validNotificationMessage(message)"));
  assert(serviceWorker.includes("isAutomationRunNotification(message)"));
  assert(serviceWorker.includes('self.addEventListener("notificationclick"'));
  assert(serviceWorker.includes("SAFE_SESSION_ID"));
  assert(serviceWorker.includes("SAFE_AUTOMATION_ID"));
  assert(serviceWorker.includes("SAFE_RUN_ID"));
  assert(serviceWorker.includes("automationNotificationUrl("));
  assert(serviceWorker.includes("client.navigate(target)"));
});

test("controller, not a visible page or Hermes, delivers session events", () => {
  assert(server.includes("spawn_notifications(&state)"));
  assert(startupTasks.includes("notifications::run("));
  assertEquals(server.toLowerCase().includes("hermes"), false);
  assertEquals(store.includes("presentSessionNotification"), false);
});

test("mobile notification status clears the page divider and keeps its controls top-aligned", () => {
  assert(settings.includes('pt: { xs: 1.5, md: 0 }'));
  assert(settings.includes('alignItems="flex-start"'));
  assert(settings.includes("flexShrink: 0"));
});
