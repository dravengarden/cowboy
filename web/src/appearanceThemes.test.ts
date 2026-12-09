import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { DEFAULT_APP_ICON, resolveIconPreference } from "./appIcons.ts";
import { appearancePalette } from "./appearanceThemes.ts";

test("old icon selections no longer change the complete UI theme", () => {
  for (const dark of [false, true]) {
    const a = appearancePalette("curlseal-026", dark);
    const b = appearancePalette("curlseal-042", dark);
    // getContrastText is a per-construction closure, compare the values.
    const { getContrastText: _a, ...paletteA } = a;
    const { getContrastText: _b, ...paletteB } = b;
    assertEquals(paletteA, paletteB);
  }
});

test("all legacy and invalid icon preferences resolve cleanly to the canonical Matrix icon", () => {
  assertEquals(resolveIconPreference(null, null), DEFAULT_APP_ICON);
  assertEquals(resolveIconPreference(null, "palette-054"), DEFAULT_APP_ICON);
  assertEquals(resolveIconPreference(null, "palette-126"), DEFAULT_APP_ICON);
  assertEquals(resolveIconPreference("curlseal-026", null), DEFAULT_APP_ICON);
  assertEquals(resolveIconPreference("default", "palette-126"), DEFAULT_APP_ICON);
  assertEquals(resolveIconPreference("../../external", null), DEFAULT_APP_ICON);
});
