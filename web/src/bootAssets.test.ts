import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { bootAssetPaths } from "../bootAssets";

test("boot closure includes Desktop cockpit, recovery facades and their JS/CSS dependencies", () => {
  const chunk = (name: string, facadeModuleId: string | null, imports: string[] = [], css: string[] = [], modules: Record<string, unknown> = {}) => ({
    fileName: `assets/${name}.js`,
    facadeModuleId,
    imports: imports.map((dependency) => `assets/${dependency}.js`),
    modules,
    viteMetadata: { importedCss: new Set(css.map((style) => `assets/${style}.css`)) },
  });
  assertEquals(bootAssetPaths([
    chunk("Desktop", "/src/desktop/DesktopApp.tsx", ["shared"]),
    chunk("Mobile", "/src/mobile/MobileApp.tsx", ["shared"]),
    // The nested lazy chunk is not in DesktopApp's static imports.
    chunk("cockpit", "/src/desktop/tiling/DesktopCockpitShell.tsx", ["shared", "stage"], ["cockpit"]),
    chunk("renamed-recovery-facade", "/src/desktop/tiling/DesktopCockpitShell.tsx?bundle-recovery", ["stage"]),
    chunk("shared", null),
    chunk("stage", null, [], ["stage"]),
    chunk("merged-desktop-recovery", null, ["stage"], [], { "/src/desktop/DesktopApp.tsx?bundle-recovery": {} }),
    chunk("optional-review", "/src/desktop/DesktopReviewView.tsx"),
  ]), [
    "/assets/Desktop.js",
    "/assets/Mobile.js",
    "/assets/cockpit.css",
    "/assets/cockpit.js",
    "/assets/merged-desktop-recovery.js",
    "/assets/renamed-recovery-facade.js",
    "/assets/shared.js",
    "/assets/stage.css",
    "/assets/stage.js",
  ]);
});
