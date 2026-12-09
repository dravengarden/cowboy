import { readFile } from "node:fs/promises";
import { describe, expect, test } from "bun:test";
import { uiSize } from "../ui/tokens/designTokens";
import { CODE_COPY_SURFACE_SX, CODE_TRAILING_SLOT_SX, MARKDOWN_BASE_SX, MARKDOWN_INVERT_SX, USER_BUBBLE_MARKDOWN_SX, markdownCodeFontSize } from "./markdownStyles";

describe("markdownCodeFontSize (S-06)", () => {
  test("lands on a type step in every context", () => {
    expect(markdownCodeFontSize(13.5)).toBe(uiSize(11.5));
    // `reading` (xl) and `caption` (md) no longer compute off-scale sizes.
    expect(markdownCodeFontSize(15)).toBe(uiSize(12.5));
    expect(markdownCodeFontSize(11.5)).toBe(uiSize(9.5));
  });
});

describe("MARKDOWN_INVERT_SX (R3-18)", () => {
  test("an inverted quote drops the page-surface fill and keeps full on-solid ink", () => {
    const quote = MARKDOWN_INVERT_SX["& [data-md-quote='true']"] as Record<string, unknown>;
    expect(quote.bgcolor).toBe("transparent");
    expect(String(quote.color)).not.toContain("color-mix");
  });
});

test("compact code reserves a shrinking scroll viewport and a fixed copy slot", () => {
  expect(CODE_TRAILING_SLOT_SX.display).toBe("flex");
  expect(CODE_TRAILING_SLOT_SX["& pre"]).toEqual({ flex: "1 1 auto", minWidth: 0 });
  expect(CODE_COPY_SURFACE_SX.flexShrink).toBe(0);
  expect(CODE_COPY_SURFACE_SX.bgcolor).toBe("var(--cb-surface-elevated)");
  expect(CODE_TRAILING_SLOT_SX.borderRadius).toBe("6px");
  expect(CODE_COPY_SURFACE_SX.borderRadius).toBe("4px");
  expect(MARKDOWN_BASE_SX["& [data-md-inline-code='true']"].borderRadius).toBe("4px");
});

test("fenced code applies the reserved slot and explicit pre radius", async () => {
  const source = await readFile(new URL("../MarkdownImpl.tsx", import.meta.url), "utf8");
  expect(source).toContain("...(!lightweight && centerCompactCopy && CODE_TRAILING_SLOT_SX)");
  expect(source).toContain('...(!lightweight && centerCompactCopy && CODE_TRAILING_SLOT_SX["& pre"])');
  expect(source).toContain('position: lightweight || centerCompactCopy ? "static" : "absolute"');
  expect(source).toContain('overflowX: wrapOnTouch ? "hidden" : "auto"');
  expect(source).toContain('borderRadius: `${UI_RADIUS.control}px`');
  expect(source).toContain("{!lightweight && copyControl}");
});

describe("USER_BUBBLE_MARKDOWN_SX", () => {
  test("inline code and quotes are borderless neutral ink washes, not accent boxes", () => {
    const code = USER_BUBBLE_MARKDOWN_SX["& [data-md-inline-code='true']"];
    const quote = USER_BUBBLE_MARKDOWN_SX["& [data-md-quote='true']"];
    expect(code.border).toBe("none");
    expect(quote.border).toBe("none");
    expect(code.bgcolor).toBe("color-mix(in oklch, var(--cb-text-primary) 8%, transparent)");
    expect(quote.bgcolor).toBe("color-mix(in oklch, var(--cb-text-primary) 5%, transparent)");
    expect(quote.color).toBe("var(--cb-text-secondary)");
  });
});
