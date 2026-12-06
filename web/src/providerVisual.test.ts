import { test } from "bun:test";
import { assertEquals, assertNotEquals } from "../../tools/test-assert.ts";
import { providerVisual } from "./providerVisual.ts";
import { applyVisualHostPlugins } from "./visualHostMap.ts";

test("catalog-unavailable Providers use theme-safe generic visuals", () => {
  const dark = providerVisual("future-agent", "dark");
  const light = providerVisual("future-agent", "light");
  assertEquals(dark.primary, "var(--cb-status-neutral-fg)");
  assertEquals(light.primary, "var(--cb-status-neutral-fg)");
  assertNotEquals(dark.primary, dark.secondary);
  assertEquals(dark, light); // the CSS references resolve to distinct live palettes
});

test("runtime host Providers keep distinct readable accents", () => {
  const hosts = [
    {
      id: "future-a",
      visual: {
        light: { primary: "#111111", secondary: "#222222" },
        dark: { primary: "#EEEEEE", secondary: "#DDDDDD" },
      },
    },
    {
      id: "future-b",
      visual: {
        light: { primary: "#333333", secondary: "#444444" },
        dark: { primary: "#CCCCCC", secondary: "#BBBBBB" },
      },
    },
  ];
  applyVisualHostPlugins(hosts);
  const ids = hosts.map((host) => host.id);
  const darkPrimaries = new Set(
    ids.map((id) => providerVisual(id, "dark").primary),
  );
  const lightPrimaries = new Set(
    ids.map((id) => providerVisual(id, "light").primary),
  );
  assertEquals(darkPrimaries.size, ids.length);
  assertEquals(lightPrimaries.size, ids.length);
  assertEquals(providerVisual("future-a", "dark").primary, "#EEEEEE");
  applyVisualHostPlugins([]);
});
