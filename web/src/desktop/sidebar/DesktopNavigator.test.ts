import { test, expect } from "bun:test";

test("desktop sidebar skips offscreen row work except during drag and preserves clickability", async () => {
  for (const path of ["./DesktopNavigator.tsx", "../../SessionList.tsx"]) {
    const source = await Bun.file(new URL(path, import.meta.url)).text();
    expect(source).toContain("desktopSidebarListSx(pinned)");
  }
  const source = await Bun.file(
    new URL("../../sessions/desktopSidebarListSx.ts", import.meta.url),
  ).text();
  expect(source).toContain('contain: "layout style paint"');
  expect(source).toContain('contentVisibility: "auto"');
  expect(source).toContain("not([data-dragging='true'])");
  expect(source).toContain("[data-scrolling='true'] *");
  expect(source).toContain('transitionDuration: "0s !important"');
  expect(source).not.toContain(":has(");
  expect(source.match(/"&\[data-scrolling='true'\] \*": \{[^}]*\}/)?.[0]).not.toContain(
    "pointerEvents",
  );
  const chrome = await Bun.file(
    new URL("../tiling/CockpitSidebarChrome.tsx", import.meta.url),
  ).text();
  expect(chrome).toContain('isolation: "isolate"');
  for (const path of [
    "../../sessions/SessionListRows.tsx",
    "../../sessions/SessionListChildRows.tsx",
  ]) {
    const source = await Bun.file(new URL(path, import.meta.url)).text();
    expect(source).toContain("ctx.scrollingRef.current");
    expect(source).toContain("disableRipple={desktop}");
  }
});
