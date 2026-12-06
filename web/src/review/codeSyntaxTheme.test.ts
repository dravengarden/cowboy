import { test, expect } from "bun:test";
import { codeSyntaxPalette } from "./codeSyntaxTheme";
import { contrastRatio } from "../ui/themes/color";
import { THEMES, resolvedTheme } from "../ui/themes/registry";
import { TOKEN_KEYS } from "../ui/themes/types";
import { tokenVar } from "../ui/themes/variables";

test("code syntax references every resolved semantic colour and meets the contrast matrix", () => {
  for (const def of THEMES) {
    const theme = resolvedTheme(def);
    const palette = codeSyntaxPalette(def.appearance);
    for (const [name, ref] of Object.entries(palette)) {
      const key = TOKEN_KEYS.find((key) => tokenVar(key) === ref);
      expect(key, name).toBeDefined();
      expect(
        contrastRatio(theme.tokens[key!], theme.nested.editor.background),
      ).toBeGreaterThanOrEqual(
        name === "muted" || key === "syntax.comment" || key === "syntax.punctuation" ? 3 : 4.5,
      );
    }
  }
});

test("appearance changes repaint the existing syntax references, not a new style map", () => {
  expect(codeSyntaxPalette("light")).toEqual(codeSyntaxPalette("dark"));
  for (const def of THEMES) {
    const theme = resolvedTheme(def);
    expect(theme.nested.syntax.keyword).toBe(theme.tokens["syntax.keyword"]);
  }
});
