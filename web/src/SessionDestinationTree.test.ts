import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  pickerWindow,
  pickerMotionIndex,
  renderPickerWindow,
  SessionDestinationTree,
} from "./SessionDestinationTree";
import { SurfaceScope } from "./surface/SurfaceProfile";
import { classifySurface } from "./surface/profile";
import type { SessionMeta } from "./protocol";

const offsets = Array.from({ length: 351 }, (_, index) => index * 56);

test("[PERF-CI-06] 350 session rows mount a bounded initial window and preserve a distant tab stop", () => {
  const sessions: SessionMeta[] = Array.from({ length: 350 }, (_, index) => ({
    id: `s-${index}`,
    title: `Session ${index}`,
    provider: "codex",
    status: "exited",
    cwd: "/project",
  }));
  const html = renderToStaticMarkup(
    createElement(SurfaceScope, {
      profile: classifySurface({
        finePointer: true,
        hover: true,
        tabletWidth: true,
        desktopHost: true,
        touchCapable: false,
      }),
      children: createElement(SessionDestinationTree, {
        sessions,
        folders: { folders: [], placement: {} },
        order: [],
        accounts: null,
        selected: new Set(["s-0", "s-349"]),
        onPick: () => {},
      }),
    }),
  );
  const rows = html.match(/data-session-destination-row="session:/g) ?? [];
  assert(rows.length > 0 && rows.length < 60, String(rows.length));
  assert.equal((html.match(/tabindex="0"/gi) ?? []).length, 1);
  assert(html.includes('aria-hidden="true"'));
});

test("scrolling a long list changes the window, retaining a focused row as a disjoint range", () => {
  const initial = pickerWindow(offsets, 0, 480, 0);
  const scrolled = pickerWindow(offsets, 200 * 56, 480, 0);
  assert(initial.includes(0) && !initial.includes(200));
  assert(scrolled.includes(0) && scrolled.includes(200) && !scrolled.includes(100));
  assert(scrolled.length < 60);
  const html = renderToStaticMarkup(
    createElement(
      "ul",
      null,
      renderPickerWindow(offsets, scrolled, (index) =>
        createElement("li", { key: index, role: "option", style: { height: 56 } }, index),
      ),
    ),
  );
  const heights = [...html.matchAll(/height:(\d+)px/g)].map((match) => Number(match[1]));
  assert.equal(
    heights.reduce((a, b) => a + b, 0),
    offsets.at(-1),
  );
  assert.equal((html.match(/role="option"/g) ?? []).length, scrolled.length);
});

test("[PERF-CI-06] logical cursor traverses unmounted rows and skips disabled targets", () => {
  const targets = Array.from({ length: 350 }, (_, i) => i).filter((i) => i !== 25);
  assert.equal(pickerMotionIndex(targets, 24, 1), 26);
  assert.equal(pickerMotionIndex(targets, 0, 349), 349);
  assert.equal(pickerMotionIndex(targets, 349, -349), 0);
  const last = pickerWindow(offsets, 0, 480, 349);
  assert(last.includes(349) && !last.includes(200));
  assert.deepEqual(pickerWindow([0, 56], 0, 0, 0), [0]);
});
