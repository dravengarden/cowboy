import { spyOn, test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { isUiTelemetryBusy } from "../uiTelemetry";
import { createScrollCoreHelpers, type ScrollMutableState } from "./transcriptScrollCore";
import { bindScrollInteractionReset } from "./transcriptScrollListeners";
import type { TranscriptSharedRefs } from "./useTranscriptSharedRefs";

test("dropped touch end watchdog releases render ownership and telemetry", () => {
  const ref = <T>(current: T) => ({ current });
  const noop = () => {};
  const refs = {
    stick: ref(true), freezeRef: ref({ key: null }),
    nativeScrollActiveRef: ref(false), viewportRestoreActiveRef: ref(false),
    sessionIdRef: ref("watchdog-test"), workingRef: ref(true),
    managesScrollHistoryRef: ref(true), renderPausedRef: ref(false),
    setRenderPausedForScroll: noop, setDrawerCatchupStep: noop,
    cancelHistoryRelease: noop,
  } as unknown as TranscriptSharedRefs;
  const state: ScrollMutableState = {
    touching: true, pointerScrolling: false, magneticArmed: false,
    directManipulationCount: 0, directManipulationShouldFollow: false,
    nativeScrollSettleTimer: undefined, directManipWatchdogTimer: undefined,
    driftRepinRaf: 0, lastMousePoint: null,
  };
  const el = { scrollTop: 0, scrollHeight: 1000, clientHeight: 500 } as HTMLDivElement;
  const core = createScrollCoreHelpers(el, false, refs, state);
  let expire: (() => void) | undefined;
  const originalTimeout = globalThis.setTimeout;
  const timer = spyOn(globalThis, "setTimeout").mockImplementation((callback, delay, ...args) => {
    if (delay === 8_000) {
      expire = callback as () => void;
      return originalTimeout(() => {}, delay);
    }
    return originalTimeout(callback, delay, ...args);
  });
  const target = new EventTarget();
  const unbind = bindScrollInteractionReset(target, core.resetStuckInteraction);
  try {
    core.markNativeScrollActive("touch");
    assertEquals(refs.renderPausedRef.current, true);
    assertEquals(isUiTelemetryBusy(), true);
    assertEquals(typeof expire, "function");
    expire?.();
    assertEquals(state.touching, false);
    assertEquals(refs.nativeScrollActiveRef.current, false);
    assertEquals(refs.renderPausedRef.current, false);
    assertEquals(isUiTelemetryBusy(), false);
    state.touching = true;
    core.markNativeScrollActive("touch");
    target.dispatchEvent(new Event("blur"));
    assertEquals(state.touching, false);
    assertEquals(isUiTelemetryBusy(), false);
    assertEquals(refs.renderPausedRef.current, false);
  } finally {
    unbind();
    core.resetStuckInteraction();
    timer.mockRestore();
  }
});
