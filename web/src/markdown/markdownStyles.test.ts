import { describe, expect, test } from "bun:test";
import { uiSize } from "../ui/tokens/designTokens";
import { MARKDOWN_INVERT_SX, markdownCodeFontSize } from "./markdownStyles";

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
