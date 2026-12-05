import { test } from "bun:test";
import { Glob } from "bun";
import { assert } from "../../../tools/test-assert.ts";

// FOCUS.md "One sizing unit": design-system text uses the UI_TYPE scale and
// chrome lengths go through uiSize(); no hard-coded px/rem sizes creep back.
const root = new URL("./", import.meta.url).pathname;
const files = [...new Glob("{primitives,workbench}/*.tsx").scanSync(root)];

test("design-system text sizes come from the UI_TYPE scale", () => {
  const offenders: string[] = [];
  for (const file of files) {
    const text = require("node:fs").readFileSync(root + file, "utf8") as string;
    text.split("\n").forEach((line, i) => {
      if (/fontSize:\s*["'`][0-9.]+(px|rem)/.test(line)) offenders.push(`${file}:${String(i + 1)}`);
      if (
        /fontSize:\s*uiSize\([0-9]/.test(line) &&
        !/<[A-Z]\w*(Outlined|Rounded|Icon)\b|"& svg"/.test(line)
      ) {
        offenders.push(`${file}:${String(i + 1)} (use UI_TYPE)`);
      }
    });
  }
  assert(offenders.length === 0, `hard-coded text sizes:\n${offenders.join("\n")}`);
});

test("design-system chrome lengths are root-relative", () => {
  const offenders: string[] = [];
  const geometry =
    /\b(height|width|minWidth|minHeight|maxWidth|maxHeight|px|py|pl|pr|pt|pb|mt|mb|ml|mr|mx|my|gap|top|left|right|bottom)\s*:\s*["'`]-?([3-9]|[1-9][0-9]+)(\.[0-9]+)?px["'`]/;
  for (const file of files) {
    const text = require("node:fs").readFileSync(root + file, "utf8") as string;
    text.split("\n").forEach((line, i) => {
      if (geometry.test(line)) offenders.push(`${file}:${String(i + 1)}`);
    });
  }
  assert(offenders.length === 0, `fixed px chrome lengths (use uiSize):\n${offenders.join("\n")}`);
});
