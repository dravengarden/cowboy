import { test, expect } from "bun:test";
import {
  composite,
  compositeColor,
  contrastRatio,
  deltaE,
  ensureContrast,
  formatColor,
  mixOklch,
  oklchToSrgb,
  parseColor,
  relativeLuminance,
  srgbToOklch,
} from "./color";

test("parses CSS hex, alpha and both RGB syntaxes", () => {
  expect(parseColor("#abc")).toEqual(parseColor("#aabbcc"));
  expect(parseColor("#abcd")).toEqual(parseColor("#aabbccdd"));
  expect(parseColor("rgb(100% 0% 50% / 20%)")).toEqual({ r: 1, g: 0, b: 0.5, a: 0.2 });
  expect(parseColor("rgba(255, 0, 127.5, .2)")).toEqual({ r: 1, g: 0, b: 0.5, a: 0.2 });
  expect(() => parseColor("#abcxyz")).toThrow();
});

test("OKLCH round trips sRGB and mixes along the shortest hue arc", () => {
  for (const color of [
    "#ffffff",
    "#000000",
    "#b99af3",
    "#0080ff",
    "#ff0000",
    "#00ff00",
    "#c0c0c0",
  ]) {
    expect(formatColor(oklchToSrgb(srgbToOklch(parseColor(color))))).toBe(color);
  }
  const a = formatColor(oklchToSrgb({ l: 0.6, c: 0.15, h: 350, a: 1 }));
  const b = formatColor(oklchToSrgb({ l: 0.6, c: 0.15, h: 10, a: 1 }));
  const h = srgbToOklch(parseColor(mixOklch(a, b, 0.5))).h;
  expect(Math.min(h, 360 - h)).toBeLessThan(2);
  expect(deltaE(a, a)).toBe(0);
});

test("alpha composition and WCAG contrast use the painted foreground", () => {
  expect(composite(parseColor("rgba(255, 0, 0, 0.5)"), parseColor("#000"))).toEqual({
    r: 0.5,
    g: 0,
    b: 0,
    a: 1,
  });
  expect(compositeColor("#000000", "#ffffff", 0.5)).toBe("#808080");
  expect(relativeLuminance(parseColor("#fff"))).toBeCloseTo(1);
  expect(contrastRatio("#fff", "#000")).toBeCloseTo(21);
  expect(contrastRatio("rgba(255,255,255,0.5)", "#000")).toBeCloseTo(5.28, 2);
});

test("contrast correction leaves passing colours exact and minimizes lightness change", () => {
  expect(ensureContrast("#aabbcc", "#000", 4.5)).toBe("#aabbcc");
  for (const [fg, bg] of [
    ["#808080", "#fff"],
    ["#555577", "#000"],
    ["#f87171", "#fff"],
  ]) {
    const fixed = ensureContrast(fg!, bg!, 4.5);
    expect(contrastRatio(fixed, bg!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(fixed, bg!)).toBeLessThan(4.6);
    const before = srgbToOklch(parseColor(fg!)),
      after = srgbToOklch(parseColor(fixed));
    expect(Math.abs(after.l - before.l)).toBeLessThan(0.25);
  }
});
