import { test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProgressOverlay } from "./NetworkActionFeedback";
import { UI_MOTION } from "./ui/tokens/designTokens";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import {
  NETWORK_PRESS_MIN_MS,
  NETWORK_PROGRESS_DELAY_MS,
  NETWORK_PROGRESS_MIN_MS,
} from "./networkActionPolicy";

test("network actions preserve fast-path feedback without spinner flash", () => {
  assert(NETWORK_PRESS_MIN_MS > 0);
  assert(NETWORK_PRESS_MIN_MS < NETWORK_PROGRESS_DELAY_MS);
  assert(NETWORK_PROGRESS_MIN_MS >= NETWORK_PROGRESS_DELAY_MS);
});

test("network actions use the shared timing tokens and mount no idle progress animation", () => {
  assertEquals(NETWORK_PRESS_MIN_MS, UI_MOTION.asyncPressMinMs);
  assertEquals(NETWORK_PROGRESS_DELAY_MS, UI_MOTION.asyncSpinnerDelayMs);
  assertEquals(NETWORK_PROGRESS_MIN_MS, UI_MOTION.asyncSpinnerMinMs);
  assertEquals(renderToStaticMarkup(createElement(ProgressOverlay, { visible: false, size: 18 })), "");
  const visible = renderToStaticMarkup(createElement(ProgressOverlay, { visible: true, size: 18 }));
  assert(visible.includes("data-mobile-css-animation"));
  assert(visible.includes("prefers-reduced-motion"));
});
