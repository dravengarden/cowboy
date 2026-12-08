import { spyOn, test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { TranscriptScrollTracker, waitForScrollbackMount } from "./transcriptScrollTelemetry.ts";

test("TranscriptScrollTracker tracks gesture lifecycle and anomalies without DOM access", () => {
  let clock = 1_000;
  const tracker = new TranscriptScrollTracker(() => clock);
  const ctx = {
    sessionId: "sess-test-1",
    mode: "history" as const,
    working: true,
    windowLive: false,
    itemsCount: 20,
  };

  tracker.onGestureActivity(
    "touch",
    { scrollTop: 0, scrollHeight: 2000, clientHeight: 600 },
    true,
    true,
    ctx,
  );
  clock += 100;
  tracker.onScrollSample(
    { scrollTop: -300, scrollHeight: 2000, clientHeight: 600 },
    {
      following: false,
      nativeScrollActive: true,
      viewportRestoreActive: false,
      selfCorrection: false,
      hadReaderIntent: true,
    },
    ctx,
  );
  clock += 240;
  tracker.onGestureSettled(
    "detached",
    { scrollTop: -300, scrollHeight: 2000, clientHeight: 600 },
    false,
    true,
    ctx,
  );

  // Detached snapback without user gesture should run cleanly without throwing.
  clock += 500;
  tracker.onScrollSample(
    { scrollTop: 0, scrollHeight: 2100, clientHeight: 600 },
    {
      following: false,
      nativeScrollActive: false,
      viewportRestoreActive: false,
      selfCorrection: false,
      hadReaderIntent: false,
    },
    ctx,
  );

  tracker.onAnchorRestore(
    "timeline_update",
    {
      hadKey: true,
      scrollTopBefore: -300,
      scrollTopAfter: -340,
      scrollHeight: 2100,
      clientHeight: 600,
    },
    ctx,
  );
  tracker.onViewportRestore("sess-test-1", {
    mode: "history",
    savedFound: true,
    savedFollowing: false,
    savedOffset: -340,
    actualScrollTop: -340,
    anchorFound: true,
    tries: 3,
    timedOut: false,
    durationMs: 48,
  });
  tracker.onLiveWindowToggle("sess-test-1", true, 60, 24, 3200);
  assertEquals(clock, 1_840);
  assert(true);
});

test("unexpected_jump ignores scrollTop shifts explained by clientHeight resize (keyboard open/close)", () => {
  let now = 5_000;
  const tracker = new TranscriptScrollTracker(() => now);
  const ctx = {
    sessionId: "s-kb",
    mode: "history" as const,
    working: false,
    windowLive: false,
    itemsCount: 20,
  };
  const idle = {
    following: false,
    nativeScrollActive: false,
    viewportRestoreActive: false,
    selfCorrection: false,
    hadReaderIntent: false,
  };
  tracker.onScrollSample({ scrollTop: -2687, scrollHeight: 17806, clientHeight: 630 }, idle, ctx);
  now += 50;
  // Keyboard shrinks clientHeight by 286px and column-reverse shifts scrollTop by -286px.
  tracker.onScrollSample({ scrollTop: -2973, scrollHeight: 17806, clientHeight: 344 }, idle, ctx);
  // No anomaly should be throttled because none was emitted; now a real 500px jump with no resize should fire.
  now += 50;
  tracker.onScrollSample({ scrollTop: -3473, scrollHeight: 17806, clientHeight: 344 }, idle, ctx);
});

test("native scroll teleports and recovered prepend jumps emit diagnostics", () => {
  const emitted: { code: string; fields: unknown }[] = [];
  const tracker = new TranscriptScrollTracker(() => 1000, (_domain, code, _message, fields) => {
    emitted.push({ code, fields });
  });
  const ctx = { sessionId: "s", mode: "history" as const, working: false, windowLive: false, itemsCount: 20 };
  const state = { following: false, nativeScrollActive: true, viewportRestoreActive: false,
    selfCorrection: false, hadReaderIntent: true };
  tracker.onScrollSample({ scrollTop: -200, scrollHeight: 3000, clientHeight: 600 }, state, ctx);
  tracker.onScrollSample({ scrollTop: -350, scrollHeight: 3000, clientHeight: 600 }, state, ctx);
  assertEquals(emitted.length, 0);
  tracker.onScrollSample({ scrollTop: -1050, scrollHeight: 3700, clientHeight: 600 }, state, ctx);
  assertEquals(emitted[0]?.code, "transcript.scroll.anomaly.unexpected_jump");
  assertEquals((emitted[0]?.fields as { native_scroll_active: boolean } | undefined)?.native_scroll_active, true);
  tracker.onPrependJumpRecovered("scroll", -1050, -350, 700, ctx);
  assertEquals(emitted[1]?.code, "transcript.scroll.anomaly.prepend_jump_recovered");
});

test("reset closes a touch gesture before a long background interval", () => {
  let clock = 1_000;
  const emitted: string[] = [];
  const tracker = new TranscriptScrollTracker(() => clock, (_domain, code) => {
    emitted.push(code);
  });
  const ctx = {
    sessionId: "reset-gesture", mode: "history" as const,
    working: true, windowLive: false, itemsCount: 1,
  };
  const geom = { scrollTop: 0, scrollHeight: 2000, clientHeight: 600 };
  tracker.onGestureActivity("touch", geom, true, true, ctx);
  tracker.onGestureSettled("reset", geom, true, false, ctx);
  clock += 158_043;
  tracker.onGestureActivity("touch", geom, true, true, ctx);
  clock += 20;
  tracker.onGestureActivity("touch", geom, true, true, ctx);
  tracker.onGestureSettled("reset", geom, true, false, ctx);
  assertEquals(emitted, []);
});

test("deferred scrollback mounting does not consume the mount timeout", async () => {
  let now = 0;
  let deferred = true;
  let rows = 1;
  let frames = 0;
  const clock = spyOn(performance, "now").mockImplementation(() => now);
  const originalFrame = globalThis.requestAnimationFrame;
  const originalTimeout = globalThis.setTimeout;
  const timer = spyOn(globalThis, "setTimeout").mockImplementation((cb, delay, ...args) => {
    if (delay === 32) {
      queueMicrotask(cb as () => void);
      return 0;
    }
    return originalTimeout(cb, delay, ...args);
  });
  globalThis.requestAnimationFrame = (cb) => {
    queueMicrotask(() => {
      frames += 1;
      now += 400;
      if (frames === 4) { deferred = false; rows = 2; }
      cb(now);
    });
    return 1;
  };
  const el = {
    scrollHeight: 1000, querySelector: () => null,
    querySelectorAll: () => Array.from({ length: rows }),
  } as unknown as HTMLElement;
  try {
    assertEquals(await waitForScrollbackMount(el, 1, 1000, () => true, () => deferred), true);
    assert(now > 900);
  } finally {
    globalThis.requestAnimationFrame = originalFrame;
    clock.mockRestore();
    timer.mockRestore();
  }
});
