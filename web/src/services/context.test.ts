import { describe, expect, test } from "bun:test";
import {
  createNoopServices,
  defaultNotifications,
  defaultServices,
  registerNotificationSink,
} from "./context";

describe("services DI ports", () => {
  test("createNoopServices overrides selected ports without mutating defaults", async () => {
    const messages: string[] = [];
    const services = createNoopServices({
      clock: { now: () => 12345 },
      notifications: {
        notify(message) {
          messages.push(message);
        },
      },
    });
    expect(services.clock.now()).toBe(12345);
    expect(await services.clipboard.copyText("hello")).toBe(true);
    services.haptics.navigation();
    services.haptics.confirmation();
    services.notifications.notify("Saved");
    expect(messages).toEqual(["Saved"]);
    expect(defaultServices.clock.now()).toBeGreaterThan(12345);
  });

  test("registerNotificationSink connects and disconnects defaultNotifications cleanly", () => {
    const seen: string[] = [];
    registerNotificationSink((message) => seen.push(message));
    try {
      defaultNotifications.notify("Copied");
      expect(seen).toEqual(["Copied"]);
    } finally {
      registerNotificationSink(null);
    }
    defaultNotifications.notify("Ignored");
    expect(seen).toEqual(["Copied"]);
  });
});
