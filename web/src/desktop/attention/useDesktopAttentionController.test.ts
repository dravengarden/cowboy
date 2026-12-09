import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  useDesktopAttentionController,
  type DesktopAttentionOptions,
} from "./useDesktopAttentionController";

test("[PERF-CI-05] attention context is stable on unrelated renders but changes with navigation capability", () => {
  const visiblePanes: DesktopAttentionOptions["visiblePanes"] = [{ sessionId: "s", paneId: 1 }];
  const navigation = {
    location: null,
    captureLocation: () => null,
    openSession: () => {},
    restoreLocation: () => {},
  };
  let first: ReturnType<typeof useDesktopAttentionController> | undefined;
  let renders = 0;
  function Probe() {
    const [step, next] = useState(0);
    const controller = useDesktopAttentionController({
      visiblePanes,
      navigation: { ...navigation, canOpenInPane: step === 2 },
    });
    renders++;
    if (step === 0) {
      first = controller;
      next(1);
    } else if (step === 1) {
      assert.equal(controller, first);
      next(2);
    } else {
      assert.notEqual(controller, first);
      assert.equal(controller.partition, first?.partition);
      assert.equal(controller.canOpenInPane, true);
    }
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  assert.equal(renders, 3);
});
