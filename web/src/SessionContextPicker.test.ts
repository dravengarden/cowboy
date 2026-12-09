import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SurfaceScope } from "./surface/SurfaceProfile";
import { classifySurface } from "./surface/profile";
import { MobileSessionChoices, SessionContextPicker } from "./SessionContextPicker";

test("[PERF-CI-06] mobile shows total selection count and pins an offscreen selected option without mounting all choices", () => {
  const ids = Array.from({ length: 350 }, (_, index) => `session-${index}`);
  const value = [ids[349]!, ids[300]!];
  const html = renderToStaticMarkup(
    createElement(MobileSessionChoices, {
      ids,
      value,
      label: (id) => id,
      detail: () => "Codex · Matrix",
      unavailable: () => false,
      disabled: false,
      onChange: () => {},
      onClose: () => {},
    }),
  );
  const options = html.match(/role="option"/g) ?? [];
  assert(options.length > 0 && options.length < 60);
  assert(html.includes("2 of 32 selected"));
  assert(html.includes('data-context-choice-index="300"'));
  assert(!html.includes('data-context-choice-index="200"'));
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1);
});

test("the closed mobile field retains chips for selections that are outside the mounted list", () => {
  const ids = ["session-300", "session-349"];
  const html = renderToStaticMarkup(
    createElement(SurfaceScope, {
      profile: classifySurface({
        finePointer: false,
        hover: false,
        tabletWidth: false,
        touchCapable: true,
        desktopHost: false,
      }),
      children: createElement(SessionContextPicker, { value: ids, onChange: () => {} }),
    }),
  );
  for (const id of ids) assert(html.includes(id));
  assert(!html.includes('role="listbox"'));
});
