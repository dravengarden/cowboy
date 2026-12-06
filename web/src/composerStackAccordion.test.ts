import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import { nextComposerStackExpanded } from "./composerStackAccordion.ts";
import { readComposerSource } from "./appSource.test.ts";

const composerSource = await readComposerSource();
const planSource = await readFile(
  new URL("./PlanDock.tsx", import.meta.url), "utf8",
);
const pendingSource = await readFile(
  new URL("./pendingPanelState.ts", import.meta.url), "utf8",
);

test("composer stack disclosure is exclusive and can collapse all", () => {
  assertEquals(nextComposerStackExpanded(null, "draft"), "draft");
  assertEquals(nextComposerStackExpanded("draft", "draft"), null);
  assertEquals(nextComposerStackExpanded("draft", "queued"), "queued");
  assertEquals(nextComposerStackExpanded("queued", "plan"), "plan");
  assertEquals(nextComposerStackExpanded("plan", "plan"), null);
});

test("plan queue and draft share the exclusive stack accordion", () => {
  assertEquals(planSource.includes("toggleComposerStackPanel(\"plan\")"), true);
  assertEquals(composerSource.includes("toggleComposerStackPanel(kind)"), true);
  assertEquals(
    pendingSource.includes("expandComposerStackPanel(arrival.kind)"),
    true,
  );
  assertEquals(composerSource.includes("unbounded"), false);
  assertEquals(
    composerSource.includes(
      "data-mobile-pending-scrollport={!desktop && !visuallyCollapsed",
    ),
    true,
  );
  assertEquals(
    composerSource.includes('maxHeight: "30vh"'),
    true,
  );
  assertEquals(
    composerSource.includes(
      'overflowY: visuallyCollapsed ? "hidden" : "auto"',
    ),
    true,
  );
  assertEquals(
    composerSource.includes(
      'WebkitOverflowScrolling: visuallyCollapsed ? "auto" : "touch"',
    ),
    true,
  );
  assertEquals(
    planSource.includes('maxHeight: "30vh"') &&
      planSource.includes("maxHeight: 176"),
    true,
  );
  assertEquals(
    planSource.includes('overflowY: expanded ? "auto" : "hidden"'),
    true,
  );
  assertEquals(composerSource.includes("data-mobile-pending-scrollport"), true);
  assertEquals(
    composerSource.includes("data-mobile-pending-scrollport\n"),
    false,
  );
});

test("the retired Calls panel is not restored by the accordion", async () => {
  const source = await readFile(new URL("./composerStackAccordion.ts", import.meta.url), "utf8");
  assertEquals(source.includes('"calls"'), false);
});
