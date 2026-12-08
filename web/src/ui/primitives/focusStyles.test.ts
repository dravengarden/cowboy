import { expect, test } from "bun:test";
import { contrastRatio, withAlpha } from "../themes/color";
import { THEMES, resolvedTheme } from "../themes/registry";
import { tokenVar } from "../themes/variables";
import { UI_FOCUS, UI_MOTION } from "../tokens/designTokens";
import {
  uiFocusControlBoxShadow,
  uiFocusControlChromeSx,
  uiFocusControlSx,
  uiFocusItemBoxShadow,
  uiFocusItemSx,
  uiFocusModalPaneBoxShadow,
  uiFocusModalPaneFrameSx,
  uiFocusModalPaneSx,
  uiFocusRegionBoxShadow,
  uiFocusRegionFrameSx,
  uiFocusRegionSx,
  uiFocusSurfaceBoxShadow,
  uiFocusSurfaceSx,
  uiFocusTransition,
} from "./focusStyles";

const edge = tokenVar("border.focus");
const itemEdge = tokenVar("border.focusItem");
const halo = tokenVar("accent.focusHalo");
const overlay = tokenVar("shadow.overlay");
const forcedColors = "@media (forced-colors: active)";

test("four luminous tiers share the same crisp edge, cushion and optical bloom", () => {
  const surface = `0 0 0 1px color-mix(in oklch, ${edge} 14%, transparent)`;
  expect(uiFocusSurfaceBoxShadow()).toBe(surface);
  expect(uiFocusSurfaceBoxShadow("none")).toBe(surface);
  expect(uiFocusSurfaceBoxShadow(overlay)).toBe(`${surface}, ${overlay}`);
  expect(uiFocusSurfaceSx().border).toBe(`1px solid color-mix(in oklch, ${edge} 42%, transparent)`);
  expect(uiFocusSurfaceSx().boxShadow).toBe(`${surface}, ${overlay}`);
  expect(uiFocusRegionBoxShadow()).toBe(
    `inset 0 0 0 2px color-mix(in oklch, ${edge} 20%, transparent), inset 0 0 6px 0 ${halo}`,
  );
  expect(uiFocusModalPaneBoxShadow()).toBe(
    `inset 0 0 0 1px color-mix(in oklch, ${edge} 14%, transparent)`,
  );
  expect(uiFocusModalPaneSx().boxShadow).toBe(uiFocusModalPaneBoxShadow());
  expect(uiFocusModalPaneFrameSx(true).boxShadow).toBe(uiFocusModalPaneBoxShadow());
  expect(uiFocusItemBoxShadow()).toBe(
    `inset 0 0 0 1px ${itemEdge}, 0 0 0 2.5px color-mix(in oklch, ${itemEdge} 20%, transparent), 0 0 5px 0 ${halo}`,
  );
  expect(uiFocusItemBoxShadow(true)).toBe(
    `inset 0 0 0 1px ${itemEdge}, inset 0 0 0 2.5px color-mix(in oklch, ${itemEdge} 20%, transparent), inset 0 0 5px 0 ${halo}`,
  );
  expect(uiFocusControlBoxShadow()).toBe(
    `0 0 0 1px ${edge}, 0 0 0 2.5px color-mix(in oklch, ${edge} 20%, transparent)`,
  );
  expect(uiFocusControlBoxShadow(true)).toBe(
    `inset 0 0 0 1px ${edge}, inset 0 0 0 2.5px color-mix(in oklch, ${edge} 20%, transparent)`,
  );
});

test("every theme calibrates halo alpha by appearance while the opaque edge carries contrast", () => {
  for (const definition of THEMES) {
    const theme = resolvedTheme(definition);
    expect(theme.tokens["accent.focusHalo"], definition.id).toBe(
      withAlpha(theme.tokens["border.focus"], definition.appearance === "dark" ? 0.24 : 0.16),
    );
    for (const focus of ["border.focus", "border.focusItem"] as const) {
      for (const surface of ["surface.canvas", "surface.panel"] as const) {
        expect(
          contrastRatio(theme.tokens[focus], theme.tokens[surface]),
          definition.id,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  }
});

test("all resting and focused paints keep their geometry and animate only paint", () => {
  const rest = uiFocusRegionFrameSx(false);
  const active = uiFocusRegionFrameSx(true);
  for (const key of [
    "position",
    "inset",
    "boxSizing",
    "border",
    "borderRadius",
    "pointerEvents",
  ] as const) {
    expect(active[key]).toBe(rest[key]);
  }
  expect(active.border).toBe("1px solid transparent");
  expect(active.position).toBe("absolute");
  expect(active.pointerEvents).toBe("none");
  expect(active.boxShadow).toBe(uiFocusRegionBoxShadow());
  expect(rest.boxShadow).toBe("none");
  expect(active.transition).toBe(rest.transition);
  expect(uiFocusSurfaceSx(false).border.split(" ").slice(0, 2)).toEqual(
    uiFocusSurfaceSx(true).border.split(" ").slice(0, 2),
  );
  for (const style of [
    uiFocusRegionSx(),
    uiFocusItemSx(),
    uiFocusItemSx(true),
    uiFocusControlSx(),
    uiFocusControlSx(true),
  ]) {
    for (const key of [
      "border",
      "borderWidth",
      "padding",
      "margin",
      "height",
      "width",
      "transform",
    ]) {
      expect(Object.hasOwn(style, key), key).toBe(false);
    }
    expect(style.outline).toBe("none");
  }
  expect(UI_FOCUS.transition).toBe(`border-color ${UI_MOTION.fast}, box-shadow ${UI_MOTION.fast}`);
  expect(uiFocusTransition("background-color")).toBe(
    `${UI_FOCUS.transition}, background-color ${UI_MOTION.fast}`,
  );
  expect(uiFocusControlChromeSx(true)["&&:focus-visible, &&.Mui-focusVisible"]).toEqual(
    uiFocusControlSx(true),
  );
  expect(
    uiFocusControlChromeSx(false, tokenVar("accent.solid"))[
      "&&:focus-visible, &&.Mui-focusVisible"
    ],
  ).toMatchObject({
    boxShadow: uiFocusControlBoxShadow(),
    backgroundColor: `${tokenVar("accent.solid")} !important`,
  });
});

test("forced colors have a layout-neutral visible fallback; covered/selected-only rows have none", () => {
  expect(uiFocusSurfaceSx()[forcedColors]).toEqual({ borderColor: "Highlight", boxShadow: "none" });
  expect(uiFocusRegionSx()[forcedColors]).toMatchObject({
    borderColor: "Highlight",
    boxShadow: "none",
    outline: "2px solid Highlight",
  });
  for (const paint of [uiFocusItemSx(true), uiFocusControlSx(true)]) {
    expect(paint[forcedColors]).toEqual({
      outline: "2px solid Highlight",
      outlineOffset: "-2px",
      boxShadow: "none",
    });
  }
  for (const paint of [uiFocusItemSx(false, false), uiFocusItemSx(true, false)]) {
    expect(paint.boxShadow).toBe("none");
    expect(paint[forcedColors]).toBeUndefined();
  }
  expect(uiFocusSurfaceSx(false).boxShadow).toBe(overlay);
  expect(uiFocusRegionSx(false).boxShadow).toBe("none");
});
