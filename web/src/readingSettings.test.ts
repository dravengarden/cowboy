import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertAlmostEquals, assertEquals, assertStringIncludes } from "../../tools/test-assert.ts";
import {
  applyDocumentFontScale,
  FONT_SCALE_DEFAULT,
  FONT_SCALE_PHYSICAL_BASE,
  FONT_SCALE_PRESETS,
  LINE_HEIGHT_DEFAULT,
  migrateLegacyPhysicalFontScale,
  physicalFontScale,
} from "./readingSettings";
import { VIM_DEFAULT, getVimSetting } from "./vimSetting";
import { UI_DEFAULT_ROOT_PX } from "./ui/tokens/designTokens";
import { readScale } from "./ui/primitives/useUiScale";

test("default font scale is 100 percent (0.65 physical) and presets span 70%–125%", () => {
  assertEquals(FONT_SCALE_DEFAULT, 1);
  assertEquals(FONT_SCALE_PHYSICAL_BASE, 0.65);
  assertEquals(FONT_SCALE_PRESETS, [0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25]);
  assertEquals(physicalFontScale(1), 0.65);
  assertEquals(physicalFontScale(0.7), 0.455);
  assertEquals(physicalFontScale(1.25), 0.8125);
  // Legacy physical scales map proportionally onto the new 70%–125% display band.
  assertEquals(migrateLegacyPhysicalFontScale(0.65, true), 1);
  assertEquals(migrateLegacyPhysicalFontScale(0.5, true), 0.75);
  assertEquals(migrateLegacyPhysicalFontScale(0.8, true), 1.25);
  assertEquals(migrateLegacyPhysicalFontScale(1, true), 1.25);
  assertEquals(migrateLegacyPhysicalFontScale(1, false), 1);
});

test("Vim mode defaults to enabled", () => {
  assertEquals(VIM_DEFAULT, true);
  assertEquals(getVimSetting(), true);
});

test("every setting change writes concrete global lengths and an unscaled Markdown unit", () => {
  const properties = new Map<string, string>();
  const style = {
    fontSize: "",
    setProperty: (name: string, value: string) => properties.set(name, value),
  };
  const root = { style, ownerDocument: { defaultView: null } } as unknown as HTMLElement;
  for (const scale of FONT_SCALE_PRESETS) {
    applyDocumentFontScale(root, scale, LINE_HEIGHT_DEFAULT);
    const physical = physicalFontScale(scale);
    assertEquals(style.fontSize, `${Number((physical * 100).toFixed(4))}%`);
    assertEquals(properties.get("--cowboy-font-scale"), String(physical));
    assertEquals(properties.get("--cowboy-ui-unit"), `${Number((16 * physical).toFixed(4))}px`);
    assertEquals(properties.get("--cowboy-transcript-zoom"), String(physical));
    assertEquals(properties.get("--cowboy-transcript-layout-unit"), "16px");
    assertEquals(properties.get("--cowboy-reading-line-height"), "1.6");
  }
});

test("the Desktop unit follows the UI unit while touch layout keeps its pixel dimensions", async () => {
  const surface = await readFile(new URL("surface/SurfaceProfile.tsx", import.meta.url), "utf8");
  assertStringIncludes(
    surface,
    'profile.kind === "desktop" ? "var(--cowboy-ui-unit, 1rem)" : "16px"',
  );
});

test("the UI scale reader follows the selected font scale even when the root is clamped", () => {
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  const computedDescriptor = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
  const inline = new Map<string, string>();
  const computed = new Map<string, string>();
  const property = (values: Map<string, string>) => (name: string) => values.get(name) ?? "";
  try {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { documentElement: { style: { getPropertyValue: property(inline) } } },
    });
    Object.defineProperty(globalThis, "getComputedStyle", {
      configurable: true,
      value: () => ({ fontSize: "12px", getPropertyValue: property(computed) }),
    });

    computed.set("--cowboy-font-scale", "1");
    for (const scale of [0.5, 0.6, 0.65, 0.75, 1]) {
      inline.set("--cowboy-font-scale", String(scale));
      assertAlmostEquals(readScale(), (16 * scale) / UI_DEFAULT_ROOT_PX);
    }

    // Storybook's Dynamic Type multiplier can be inherited from a stylesheet.
    inline.set("--cowboy-font-scale", "0.65");
    computed.set("--apple-dynamic-type-scale", "1.25");
    assertAlmostEquals(readScale(), 1.25);
    inline.set("--apple-dynamic-type-scale", "1.5");
    assertAlmostEquals(readScale(), 1.5);
    for (const invalid of ["0", "-1", "Infinity", "invalid"]) {
      inline.set("--apple-dynamic-type-scale", invalid);
      assertEquals(readScale(), 1);
    }
    inline.clear();
    computed.set("--cowboy-font-scale", "0.6");
    assertAlmostEquals(readScale(), (16 * 0.6 * 1.25) / UI_DEFAULT_ROOT_PX);

    // Standalone fixtures still use rem when the custom unit is not published.
    for (const invalid of ["", "0", "-1", "Infinity", "invalid"]) {
      computed.set("--cowboy-font-scale", invalid);
      assertAlmostEquals(readScale(), 12 / UI_DEFAULT_ROOT_PX);
    }
  } finally {
    if (documentDescriptor) Object.defineProperty(globalThis, "document", documentDescriptor);
    else Reflect.deleteProperty(globalThis, "document");
    if (computedDescriptor)
      Object.defineProperty(globalThis, "getComputedStyle", computedDescriptor);
    else Reflect.deleteProperty(globalThis, "getComputedStyle");
  }
});
