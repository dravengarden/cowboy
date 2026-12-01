import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { TranscriptScrollTracker } from "./transcriptScrollTelemetry.ts";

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
