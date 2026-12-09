import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  coldResumeWarningCaption,
  contextRolloverCaption,
  type ContextRolloverView,
  type RenewalBlocker,
} from "./useContextRolloverController";

const base: ContextRolloverView = {
  policy: {
    enabled: true,
    session_override: null,
    idle_minutes: 60,
    min_context_tokens: 80_000,
  },
  context_used: 120_000,
  idle_ms: 3_600_000,
  due: false,
};
const cold = {
  likely_cold: true,
  threshold_minutes: 60,
  context_tokens: 180_200,
  context_stale: false,
};
const reasons: Record<RenewalBlocker, string> = {
  disabled:
    "automatic renewal is off, so your next message will re-send the full context uncached.",
  no_preset:
    "automatic renewal has no idle preset for this Provider (enable in Settings → Agent to avoid cold re-sends).",
  fork: "native forks keep inherited history in the native thread, so the next message will resume uncached.",
  background: "active background tasks are blocking automatic renewal.",
  live_worker: "the active worker cannot hibernate yet, so automatic renewal is waiting.",
  ineligible:
    "automatic renewal is unavailable, so the next message may re-send the context uncached.",
};

for (const blocker of Object.keys(reasons) as RenewalBlocker[]) {
  test(`cold resume warning explains ${blocker}`, () => {
    assertEquals(
      coldResumeWarningCaption({
        ...base,
        cold_resume_estimate: cold,
        renewal_blocked_by: blocker,
      }),
      `Cache likely cold (~180k tokens): ${reasons[blocker]}`,
    );
  });
}

test("cold estimate without a blocker uses the unavailable warning", () => {
  const expected = `Cache likely cold (~180k tokens): ${reasons.ineligible}`;
  assertEquals(coldResumeWarningCaption({ ...base, cold_resume_estimate: cold }), expected);
  assertEquals(
    coldResumeWarningCaption({ ...base, cold_resume_estimate: cold, renewal_blocked_by: null }),
    expected,
  );
});

test("warm and already-due estimates do not add a warning", () => {
  assertEquals(
    coldResumeWarningCaption({ ...base, cold_resume_estimate: { ...cold, likely_cold: false } }),
    null,
  );
  assertEquals(coldResumeWarningCaption({ ...base, cold_resume_estimate: cold, due: true }), null);
});

test("legacy views and warm estimates preserve the standard caption", () => {
  const expected =
    "After 1 h idle, when the context holds 80k+ tokens, the next message starts a fresh context instead of re-sending it uncached.";
  assertEquals(coldResumeWarningCaption(base), null);
  assertEquals(coldResumeWarningCaption({ ...base, cold_resume_estimate: null }), null);
  assertEquals(contextRolloverCaption(base), expected);
  assertEquals(
    contextRolloverCaption({ ...base, cold_resume_estimate: { ...cold, likely_cold: false } }),
    expected,
  );
});
