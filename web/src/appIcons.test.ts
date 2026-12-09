import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  appIconAsset,
  appIconTabAsset,
  currentAppIcon,
  DEFAULT_APP_ICON,
  MATRIX_TAB_ICON_PATH,
  resolveIconPreference,
} from "./appIcons.ts";

test("single canonical Matrix icon replaces multi-logo selection and ignores untrusted inputs", () => {
  assertEquals(DEFAULT_APP_ICON, "matrix-console");
  assertEquals(currentAppIcon(), DEFAULT_APP_ICON);
  for (const value of [
    null,
    "",
    "default",
    "curlseal-026",
    "curlseal-042",
    "palette-054",
    "../../secret",
    "https://evil.invalid/image.png",
    "__proto__",
  ]) {
    assertEquals(resolveIconPreference(value, value), DEFAULT_APP_ICON);
  }
});

test("canonical Matrix icon paths resolve cleanly across sizes and browser tabs", () => {
  assertEquals(appIconAsset(180), "/matrix-app-icon-180-v1.png");
  assertEquals(appIconAsset(192), "/matrix-app-icon-192-v1.png");
  assertEquals(appIconAsset(512), "/matrix-app-icon-512-v1.png");
  assertEquals(appIconTabAsset(), MATRIX_TAB_ICON_PATH);
});
