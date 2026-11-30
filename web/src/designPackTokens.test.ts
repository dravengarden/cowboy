// Drift check between the design pack (design/foundation/dist/index.json) and
// the theme the app actually builds for the default appearance style. When a
// palette value in appearanceThemes.ts or theme.ts changes, update
// design/foundation/tokens and run `ux-pack build design/foundation`.
import { test } from "bun:test";
import { readFileSync } from "node:fs";
import { createTheme } from "@mui/material";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { appearancePalette } from "./appearanceThemes.ts";
import { DEFAULT_APP_ICON } from "./appIcons.ts";
import { THEME_SHAPE_RADIUS_PX } from "./theme.ts";
import { DESKTOP_INSET_RADIUS, DESKTOP_SURFACE_RADIUS } from "./desktop/DesktopEmbeddedControl.ts";
import { MESSAGE_BUBBLE_RADIUS_PX, MESSAGE_BUBBLE_TAIL_RADIUS_PX } from "./messageBubble.ts";

interface PackToken {
  path: string;
  values: Record<string, { value: unknown }>;
}

const pack = JSON.parse(
  readFileSync(new URL("../../design/foundation/dist/index.json", import.meta.url), "utf8"),
) as { pack: { id: string }; modes: string[]; tokens: PackToken[] };
const tokens = new Map(pack.tokens.map((token) => [token.path, token]));

function packValue(path: string, mode: "light" | "dark"): string {
  const token = tokens.get(path);
  assert(token, `design pack has no token ${path}`);
  const value = token.values[mode]?.value ?? token.values.light?.value;
  assert(typeof value === "string", `${path} has no ${mode} value`);
  return value;
}

/** #rgb, #rrggbb, #rrggbbaa or rgb()/rgba() as [r, g, b, alpha 0-255]. */
function rgba(color: string): number[] {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color.trim());
  if (hex) {
    let digits = hex[1]!;
    if (digits.length <= 4) digits = [...digits].map((d) => d + d).join("");
    const parts = digits.match(/../g)!.map((pair) => parseInt(pair, 16));
    return parts.length === 3 ? [...parts, 255] : parts;
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(color.trim());
  assert(fn, `unparsed color ${color}`);
  const [r = 0, g = 0, b = 0, a = 1] = fn[1]!.split(",").map(Number);
  return [r, g, b, Math.round(a * 255)];
}

function assertSameColor(path: string, mode: "light" | "dark", expected: string): void {
  const actual = rgba(packValue(path, mode));
  const wanted = rgba(expected);
  assert(
    actual.every((channel, i) => Math.abs(channel - wanted[i]!) <= 1),
    `${path} (${mode}) is ${packValue(path, mode)} in the design pack but the theme renders ${expected}`,
  );
}

function px(path: string): number {
  const value = packValue(path, "light");
  assert(value.endsWith("px"), `${path} is not a px dimension`);
  return Number(value.slice(0, -2));
}

test("design pack colors match the default appearance style in light and dark", () => {
  assertEquals(pack.pack.id, "cowboy.foundation");
  assertEquals(pack.modes, ["light", "dark"]);
  for (const mode of ["light", "dark"] as const) {
    const palette = appearancePalette(DEFAULT_APP_ICON, mode === "dark");
    const theme = createTheme({ palette });
    assertSameColor("semantic.color.bg", mode, palette.background.default);
    assertSameColor("semantic.color.surface", mode, palette.background.paper);
    assertSameColor("semantic.color.fg", mode, palette.text.primary);
    assertSameColor("semantic.color.fg-muted", mode, palette.text.secondary);
    assertSameColor("semantic.color.divider", mode, palette.divider);
    assertSameColor("semantic.color.hover", mode, palette.action.hover);
    assertSameColor("semantic.color.selected", mode, palette.action.selected);
    assertSameColor("semantic.color.accent", mode, palette.primary.main);
    assertSameColor("semantic.color.accent-strong", mode, palette.primary.dark);
    assertSameColor("semantic.color.accent-secondary", mode, palette.secondary.main);
    assertSameColor("semantic.color.on-accent", mode, palette.primary.contrastText);
    assertSameColor("semantic.color.error", mode, theme.palette.error.main);
    assertSameColor("semantic.color.warning", mode, theme.palette.warning.main);
    assertSameColor("semantic.color.success", mode, theme.palette.success.main);
    assertSameColor("semantic.color.info", mode, theme.palette.info.main);
  }
});

test("design pack shapes match the theme and transcript geometry", () => {
  assertEquals(px("semantic.radius.md"), THEME_SHAPE_RADIUS_PX);
  assertEquals(px("semantic.radius.md"), DESKTOP_SURFACE_RADIUS);
  assertEquals(px("semantic.radius.sm"), DESKTOP_INSET_RADIUS);
  assertEquals(px("semantic.radius.bubble"), MESSAGE_BUBBLE_RADIUS_PX);
  assertEquals(px("semantic.radius.bubble-tail"), MESSAGE_BUBBLE_TAIL_RADIUS_PX);
});
