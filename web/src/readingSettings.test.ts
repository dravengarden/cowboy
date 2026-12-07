import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertAlmostEquals, assertEquals, assertStringIncludes } from "../../tools/test-assert.ts";
import { UI_DEFAULT_ROOT_PX } from "./ui/tokens/designTokens";
import { readScale } from "./ui/primitives/useUiScale";

test("default font scale is 65 percent with a 50 percent minimum", async () => {
  const source = await readFile(new URL("readingSettings.ts", import.meta.url), "utf8");
  assertEquals(source.includes("export const FONT_SCALE_DEFAULT = 0.65;"), true);
  assertEquals(/0\.5,\s+0\.55,\s+0\.6,\s+0\.65,/u.test(source), true);
  assertEquals(source.includes("LEGACY_FONT_SCALE_DEFAULTS.has(stored)"), true);
});

test("the reading hook publishes a browser-independent UI length alongside the root font size", async () => {
  const source = await readFile(new URL("readingSettings.ts", import.meta.url), "utf8");
  assertStringIncludes(source, "root.style.fontSize = `${String(fontScale * 100)}%`;");
  assertStringIncludes(source, 'root.style.setProperty("--cowboy-font-scale", String(fontScale));');
  assertStringIncludes(
    source,
    'root.style.setProperty("--cowboy-ui-unit", "calc(16px * var(--cowboy-font-scale))");',
  );
  assertStringIncludes(
    source,
    'root.style.setProperty("--cowboy-transcript-zoom", "var(--cowboy-font-scale)");',
  );
  assertStringIncludes(
    source,
    'root.style.setProperty("--cowboy-transcript-desktop-size", "20.7692px");',
  );
  assertStringIncludes(
    source,
    'root.style.setProperty("--cowboy-transcript-mobile-size", "16px");',
  );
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
