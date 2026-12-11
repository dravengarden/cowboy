import { expect, spyOn, test } from "bun:test";
import { createConnectionStore } from "@cowboy/app-shell";

test("briefly admitted sockets retain exponential reconnect pressure and jitter", () => {
  let now = 1_000_000;
  const clock = spyOn(Date, "now").mockImplementation(() => now);
  const random = spyOn(Math, "random").mockReturnValue(0.5);
  try {
    const connection = createConnectionStore({
      versionUrl: "/version",
      updateProbe: async () => ({ current: "fixture" }),
    });
    connection.connectionReady();
    const first = connection.connectionLost();
    now += 2_000;
    connection.connectionReady();
    now += 5_000;
    const second = connection.connectionLost();
    expect(second).toBeGreaterThan(first);
    expect(first).toBeGreaterThanOrEqual(1_000);
    expect(first).toBeLessThanOrEqual(1_250);
    for (let index = 0; index < 10; index++) connection.connectionLost();
    random.mockReturnValue(0);
    const cappedLow = connection.connectionLost();
    random.mockReturnValue(0.99);
    const cappedHigh = connection.connectionLost();
    expect(cappedLow).toBeGreaterThanOrEqual(12_000);
    expect(cappedHigh).toBeGreaterThan(cappedLow);
    expect(cappedHigh).toBeLessThanOrEqual(15_000);
    // A healthy connection, unlike a brief admission, resets outage pressure.
    connection.connectionReady();
    now += 60_000;
    expect(connection.connectionLost()).toBeLessThanOrEqual(1_250);
  } finally {
    clock.mockRestore();
    random.mockRestore();
  }
});
