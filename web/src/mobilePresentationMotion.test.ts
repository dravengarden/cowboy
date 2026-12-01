import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { drawerProgressAttribute } from "./mobileDrawerMotion.ts";
import { readAppSource } from "./appSource.test.ts";

const drawerSource = await readFile(
  new URL("./mobileSpatialDrawer.ts", import.meta.url), "utf8",
);
const appSource = await readAppSource();
const productShellSource = await readFile(
  new URL("./mobile/shell/MobileProductShell.tsx", import.meta.url), "utf8",
);
const reviewDrawerSource = await readFile(
  new URL("./mobile/review/ReviewDrawerShell.tsx", import.meta.url), "utf8",
);
const motionSource = await readFile(
  new URL("./mobilePresentationMotion.ts", import.meta.url), "utf8",
);
const spatialContract = await readFile(
  new URL("../../docs/mobile-spatial-presentation.md", import.meta.url), "utf8",
);
const webAgents = await readFile(
  new URL("../AGENTS.md", import.meta.url), "utf8",
);

test("drawer progress only publishes coarse ownership values", () => {
  assertEquals(drawerProgressAttribute(0), null);
  assertEquals(drawerProgressAttribute(0.02), null);
  assertEquals(drawerProgressAttribute(0.021), "1");
  assertEquals(drawerProgressAttribute(0.347), "1");
  assertEquals(drawerProgressAttribute(1), "1");
});

test("drawer render stays on a transform-only compositor path", () => {
  assertEquals(drawerSource.includes("drawer.style.opacity"), false);
  assertEquals(
    drawerSource.includes('willChange = "transform, opacity"'),
    false,
  );
  assert(drawerSource.includes('layer.style.willChange = "transform"'));
  assertEquals(
    drawerSource.includes('drawer.style.willChange = "transform"'),
    false,
  );
  assert(drawerSource.includes("drawerProgressAttribute("));
  assertEquals(drawerSource.includes("drawer.style.opacity"), false);
  assert(drawerSource.includes("dim.style.opacity"));
});

test("gesture roots flatten overflow tiles without a universal selector", () => {
  assertEquals(
    appSource.includes("&[data-mobile-drawer-moving='true'] *"),
    false,
  );
  assertEquals(
    productShellSource.includes("&[data-mobile-product-moving='true'] *"),
    false,
  );
  assertEquals(
    reviewDrawerSource.includes("&[data-mobile-drawer-moving='true'] *"),
    false,
  );
  assert(appSource.includes("mobilePresentationMovingRootSx"));
  assert(productShellSource.includes("mobilePresentationMovingRootSx"));
  assert(productShellSource.includes("mobileSheetPresentationSx"));
  assert(productShellSource.includes("bindMobileSheetPresentationHold"));
  assert(reviewDrawerSource.includes("mobilePresentationMovingRootSx"));
  assertEquals(appSource.includes("mobileCompositorFlattenSx"), false);
  assertEquals(reviewDrawerSource.includes("mobileCompositorFlattenSx"), false);
  assert(motionSource.includes('WebkitOverflowScrolling: "auto !important"'));
  assert(motionSource.includes('overflow: "hidden !important"'));
  assert(motionSource.includes('contain: "paint"'));
  assert(motionSource.includes('pointerEvents: "none"'));
  assert(
    motionSource.includes(
      "& [data-mobile-drawer-surface] [data-mobile-overflow-layer]",
    ),
  );
  assertEquals(motionSource.includes('"& .cm-scroller"'), false);
  assertEquals(
    motionSource.includes("[data-mobile-drawer-surface] .cm-scroller"),
    false,
  );
  assertEquals(
    motionSource.includes("[data-mobile-drawer-surface] .cm-gutters"),
    false,
  );
  assert(motionSource.includes("& [data-mobile-drawer-surface] [data-key]"));
  assert(
    motionSource.includes(
      '"& [data-mobile-overflow-layer]": mobileOverflowTileFlattenSx',
    ),
  );
  assert(
    motionSource.includes(
      '"& [data-mobile-code-layer]": mobileCodeRestLayerSx',
    ),
  );
  assertEquals(motionSource.includes("mobileCodeSwipeSwapSx"), false);
  assertEquals(motionSource.includes("mobileCodePaintCullSx"), false);
  assert(motionSource.includes("mobilePeekRestLayerSx"));
  assert(appSource.includes("mobilePeekRestLayerSx"));
  assert(reviewDrawerSource.includes("mobilePeekRestLayerSx"));
  assert(productShellSource.includes("mobilePeekRestLayerSx"));
  assert(motionSource.includes("mobileFrostStripSx"));
  assert(motionSource.includes('attr === "data-mobile-product-moving"'));
  assert(
    motionSource.includes(
      "& [data-mobile-drawer-surface] .MuiCircularProgress-root",
    ),
  );
  assertEquals(
    motionSource.includes(
      "& .MuiCircularProgress-root, & .MuiSkeleton-root, & [data-mobile-css-animation]",
    ),
    false,
  );
  assertEquals(
    motionSource.includes(
      "& .cm-scroller, & [data-transcript-session], & [data-mobile-overflow-layer]",
    ),
    false,
  );
  assert(motionSource.includes("mobileDrawerRailHitSx"));
  assert(motionSource.includes("[data-mobile-drawer-close='left']"));
  assertEquals(
    motionSource.includes('transform: "none !important"'),
    false,
  );
  assert(motionSource.includes("& [data-detent-sheet][data-detent-moving]"));
  assert(motionSource.includes("[data-obsidian-sheet]"));
  assert(motionSource.includes("mobileCodeSwipeFlattenSx"));
  assert(motionSource.includes("[data-mobile-composer-shell-material]"));
  assert(motionSource.includes("[data-mobile-focus-composer]"));
  assert(motionSource.includes("holdStorePresentation"));
  assert(
    motionSource.includes(
      'querySelector("[data-detent-sheet][data-detent-moving]")',
    ),
  );
  assertEquals(
    motionSource.includes(
      "Freeze store subscribers and flatten the page for the whole time a sheet",
    ),
    false,
  );
  assert(
    motionSource.includes(
      '"&:has([data-detent-sheet][data-detent-moving])"',
    ),
  );
  const presented = motionSource.slice(
    motionSource.indexOf("\"&[data-mobile-sheet-presented='true']\""),
    motionSource.indexOf('"&:has([data-detent-sheet][data-detent-moving])"'),
  );
  assertEquals(presented.includes("mobileCompositorFlattenSx"), false);
});

test("jank-free swipe is a core Mobile requirement, not polish", () => {
  assert(spatialContract.includes("core product requirement"));
  assert(spatialContract.includes("Swipe must not jank"));
  assert(spatialContract.includes("code pane must not flash"));
  assert(webAgents.includes("a swipe that drops frames is a product bug"));
  assert(spatialContract.includes("no horizontal bar"));
  assert(
    spatialContract.includes("Visible-line persistence is post-scroll work"),
  );
  assert(spatialContract.includes("must not synchronously read"));
  assert(
    spatialContract.includes(
      "A claimed horizontal swipe dismisses the software keyboard",
    ),
  );
});

test("product pager first tracking frames only write transform", () => {
  const lock = productShellSource.indexOf("gesture.locked = true");
  const firstRender = productShellSource.indexOf("pagerOffset(", lock);
  const movingAfterLock = productShellSource.indexOf(
    'shell.setAttribute("data-mobile-product-moving", "true")',
    lock,
  );
  assert(lock !== -1 && firstRender !== -1);
  assert(productShellSource.includes("armPagerPresentation()"));
  assertEquals(movingAfterLock, -1);
});

test("settled product pages do not keep a permanent will-change layer", () => {
  assertEquals(productShellSource.includes('willChange: "transform"'), false);
  assertEquals(
    reviewDrawerSource.includes('willChange: "transform, opacity"'),
    false,
  );
  assertEquals(reviewDrawerSource.includes('willChange: "transform"'), false);
});

test("drawer prepare keeps transcript scrollable until swipe is claimed", () => {
  assert(motionSource.includes("\"&[data-mobile-drawer-claimed='true']\""));
  assert(drawerSource.includes('gestureTarget.setAttribute("data-mobile-drawer-claimed", "true")'));
  assert(drawerSource.includes('gestureTarget.removeAttribute("data-mobile-drawer-claimed")'));
  // Sheet presentation hold only pauses transcript rendering while the sheet moves.
  const applyOpenAt = motionSource.indexOf("const applyOpen = (open: boolean): void => {");
  const applyMovingAt = motionSource.indexOf("const applyMoving = (): void => {", applyOpenAt);
  assert(applyOpenAt > 0 && applyMovingAt > applyOpenAt);
  const openBody = motionSource.slice(applyOpenAt, applyMovingAt);
  assertEquals(openBody.includes("cowboy:transcript-direct-manipulation-start"), false);
  assert(motionSource.slice(applyMovingAt).includes("setTranscriptPaused(moving)"));
});
