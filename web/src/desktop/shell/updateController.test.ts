import { test } from "bun:test";
import assert from "node:assert/strict";
import type { AutoUpdateState } from "@cowboy/app-shell";
import { desktopWebUpdate } from "./useDesktopWebUpdateController";
const noop = () => {};
const state: AutoUpdateState = {
  pending: true,
  phase: "ready",
  progress: 1,
  streamed: false,
  requested: false,
  secs: 3,
  held: false,
  requestUpdate: noop,
};
test("desktop projection retains the shared policy's download and readiness transitions", () => {
  assert.equal(desktopWebUpdate({ ...state, pending: false }, "v", true, false, noop), undefined);
  assert.equal(
    desktopWebUpdate({ ...state, phase: "abandoned" }, "v", true, false, noop),
    undefined,
  );
  assert.equal(
    desktopWebUpdate({ ...state, phase: "reloading" }, "v", true, false, noop),
    undefined,
  );
  assert.equal(
    desktopWebUpdate(
      { ...state, phase: "downloading", progress: 0.68, streamed: true },
      "v",
      true,
      false,
      noop,
    )?.progress,
    68,
  );
  assert.equal(
    desktopWebUpdate({ ...state, phase: "downloading", progress: 0.68 }, "v", true, false, noop)
      ?.progress,
    undefined,
  );
  assert.equal(desktopWebUpdate(state, "v", true, false, noop)?.phase, "countdown");
  assert.equal(desktopWebUpdate({ ...state, held: true }, "v", true, false, noop)?.phase, "held");
  assert.equal(desktopWebUpdate(state, "v", false, false, noop)?.phase, "manual");
  assert.equal(
    desktopWebUpdate({ ...state, held: true }, "v", true, true, noop)?.phase,
    "countdown",
  );
  assert.equal(desktopWebUpdate({ ...state, held: true }, "v", true, true, noop)?.paused, true);
  assert.equal(
    desktopWebUpdate({ ...state, phase: "failed" }, "v", true, false, noop)?.phase,
    "failed",
  );
  assert.equal(
    desktopWebUpdate({ ...state, phase: "rejected" }, "v", true, false, noop)?.phase,
    "rejected",
  );
  assert.equal(desktopWebUpdate(state, "v", true, false, noop)?.reload, noop);
});
