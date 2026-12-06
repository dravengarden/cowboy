import { test } from "bun:test";
import { readFile } from "node:fs/promises";
import { assertEquals } from "../../tools/test-assert.ts";

const workerSource = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const origin = "https://cowboy.example";

function worker() {
  const listeners = new Map<string, (event: unknown) => void>();
  const notifications: Record<string, unknown>[] = [];
  const navigated: string[] = [];
  const opened: string[] = [];
  let focused = 0;
  let hasWindow = true;
  const self = {
    location: { origin },
    CowboyDeviceProof: { install: () => {} },
    addEventListener: (name: string, fn: (event: unknown) => void) => listeners.set(name, fn),
    registration: {
      showNotification: (_title: string, options: Record<string, unknown>) => {
        notifications.push(options);
        return Promise.resolve();
      },
    },
    clients: {
      matchAll: () =>
        Promise.resolve(
          hasWindow
            ? [
                {
                  url: `${origin}/?session=old`,
                  navigate: (url: string) => Promise.resolve(navigated.push(url)),
                  focus: () => Promise.resolve(focused++),
                },
              ]
            : [],
        ),
      openWindow: (url: string) => Promise.resolve(opened.push(url)),
    },
  };
  const evaluate = new Function(
    "self",
    "importScripts",
    `${workerSource}\nreturn { validNotificationMessage, notificationUrl };`,
  );
  const exports = evaluate(self, () => {}) as {
    validNotificationMessage: (message: unknown) => boolean;
    notificationUrl: (session: string, task: string | null, input?: unknown) => string;
  };
  async function dispatch(name: string, event: object): Promise<void> {
    const waits: Promise<unknown>[] = [];
    listeners.get(name)?.({
      ...event,
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    await Promise.all(waits);
  }
  return {
    ...exports,
    push: (message: unknown) => dispatch("push", { data: { json: () => message } }),
    click: (data: unknown) =>
      dispatch("notificationclick", { notification: { data, close: () => {} } }),
    notifications,
    navigated,
    opened,
    focused: () => focused,
    closeWindow: () => {
      hasWindow = false;
    },
  };
}

const message = {
  version: 1,
  category: "permission",
  sessionId: "planner",
  title: "Cowboy needs your input",
  body: "Review the pending request.",
};

test("delegated input pushes preserve an opaque request id through display and click", async () => {
  const sw = worker();
  const input = 'executor:"request:7 #&🚀"';
  const expected = `/?session=planner#input=${encodeURIComponent(input)}`;
  assertEquals(sw.validNotificationMessage({ ...message, input }), true);
  assertEquals(sw.notificationUrl("planner", null, input), expected);
  await sw.push({ ...message, input });
  assertEquals(sw.notifications.length, 1);
  const data = sw.notifications[0]?.["data"];
  assertEquals(data, { url: expected, sessionId: "planner", task: null, input });
  await sw.click(data);
  assertEquals(sw.navigated, [origin + expected]);
  assertEquals(sw.focused(), 1);
  sw.closeWindow();
  await sw.click(data);
  assertEquals(sw.opened, [origin + expected]);
});

test("delegated input validation is bounded and never replaces ordinary task navigation", async () => {
  const sw = worker();
  for (const input of [
    "missing-separator",
    "child:",
    "../child:request",
    "child:" + "x".repeat(513),
    "child:\nrequest",
    "child:\ud800",
    {},
  ]) {
    assertEquals(sw.validNotificationMessage({ ...message, input }), false);
    assertEquals(sw.notificationUrl("planner", null, input), "/?session=planner");
  }
  assertEquals(sw.validNotificationMessage(message), true);
  await sw.push({ ...message, sessionId: "ordinary" });
  await sw.click(sw.notifications[0]?.["data"]);
  assertEquals(sw.navigated, [origin + "/?session=ordinary"]);
  await sw.push({ ...message, category: "completed", task: "call:finished" });
  await sw.click(sw.notifications[1]?.["data"]);
  assertEquals(sw.navigated[1], origin + "/?session=planner#task=call%3Afinished");
});
