import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Glob } from "bun";
import { isColorSourceFile, scanColorUsage } from "../../../../tools/color-usage-audit";
import { TOKEN_KEYS } from "./types";
import { cssPropertyName } from "./variables";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const tokenProperties = new Set<string>(TOKEN_KEYS.map(cssPropertyName));

// Explicit exceptions to the product paint boundary (color-system.md §1, §5):
// - theme engine/definitions: concrete paints, colour math and CSS-var bridge;
// - SVG/raster and signed Provider artwork: fixed intrinsic identity, not UI
//   chrome. Provider brand colours enter through manifests, not a second
//   hard-coded chrome palette; insufficient contrast uses a neutral plate.
// - app icon catalogs: icon artwork is independent of the active UI theme;
// - these two browser fixtures embed sample USER image bytes;
// - test fixtures/specs/conformance/generated sources: not production paint;
// - Storybook Drafts: separate migration (not scanned by this product guard);
// - site/**: separate marketing site;
// - web/index.html and web/passkey.html: static boot/splash paints, which
//   match the Matrix default canvas before the runtime is loaded.
const fixedAssets: Readonly<Record<string, string>> = {
  "web/src/appIconCatalog.json": "App icon artwork catalog",
  "web/src/appIconStyles.json": "App icon swatch data",
  "web/src/deviceUiFixture.tsx": "Protected fixture SVG image",
  "web/src/lightboxStageBrowserChecks.tsx": "Lightbox sample SVG image",
};

const themeDefinitionsAndMath = new Set([
  "web/src/ui/themes/matrixTheme.ts",
  "web/src/ui/themes/lilacGarden.ts",
  "web/src/ui/themes/color.ts",
  "web/src/ui/themes/resolve.ts",
  "web/src/ui/themes/variables.ts",
]);

function isProductPaintSource(file: string): boolean {
  return (
    file.startsWith("web/src/") &&
    !themeDefinitionsAndMath.has(file) &&
    !file.startsWith("web/src/ui/themes/community/") &&
    !file.endsWith(".svg") &&
    !Object.hasOwn(fixedAssets, file) &&
    isColorSourceFile(file)
  );
}

function violations(file: string, source: string): string[] {
  const issues: string[] = [];
  for (const row of scanColorUsage(file, source)) {
    if (
      row.kind === "hex" ||
      row.kind === "function" ||
      (row.kind === "named" && row.raw !== "transparent" && row.raw !== "currentcolor") ||
      // CSS-only interpolation of tokens is permitted. JS colour transforms
      // and a component-local rgb/hsl/oklch palette are not.
      (row.kind === "computed" && !row.raw.startsWith("color-mix(in oklch,"))
    ) {
      issues.push(`${file}:${row.line}:${row.column} ${row.kind} ${row.raw}`);
    }
    if (row.kind === "variable") {
      const property = /^var\(\s*(--cb-[\w-]+)/.exec(row.raw)?.[1];
      if (property && !tokenProperties.has(property))
        issues.push(`${file}:${row.line} unknown token ${property}`);
    }
  }
  return issues;
}

test("semantic colour guard rejects literal paint, ad-hoc JS colour maths and misspelled tokens", () => {
  for (const sample of [
    'const sx = { color: "#cafe00" };',
    'const sx = { bgcolor: "rgba(4, 3, 2, 0.5)" };',
    "const sx = { borderColor: alpha(theme.palette.primary.main, 0.2) };",
    'const sx = { color: "rebeccapurple" };',
    "const sx = { color: dimHex(theme.palette.background.default, 0.4) };",
    'const sx = { backgroundImage: "linear-gradient(black, white)" };',
    'const sx = { color: "var(--cb-surface-canavs)" };',
    'const sx = { color: "color-mix(in oklch, #fff 20%, transparent)" };',
  ]) {
    expect(violations("web/src/example.tsx", sample).length, sample).toBeGreaterThan(0);
  }
  expect(
    violations(
      "web/src/example.tsx",
      `
    const sx = {
      color: "text.secondary",
      backgroundColor: "var(--cb-surface-canvas)",
      borderColor: "color-mix(in oklch, var(--cb-accent-solid) 20%, transparent)",
      fill: "currentColor",
    };
  `,
    ),
  ).toEqual([]);
});

test("all production UI paint comes from the semantic theme", () => {
  // Do not depend on git status: a new untracked production file must fail too.
  const files = [...new Glob("web/src/**/*.{ts,tsx,js,jsx,css,html,json,svg}").scanSync(root)]
    .filter(isProductPaintSource)
    .sort();
  const problems = files.flatMap((file) => violations(file, readFileSync(root + file, "utf8")));
  expect(problems).toEqual([]);
});
