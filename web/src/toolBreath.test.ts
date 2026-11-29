import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { createTheme } from "@mui/material/styles";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { toolBreathSx, toolCardIconColor, toolCardStatusSx } from "./toolBreath.ts";

const source = await readFile(new URL("./toolBreath.ts", import.meta.url), "utf8");
const items = await readFile(new URL("./TranscriptItems.tsx", import.meta.url), "utf8");

test("a running tool card animates only non-compositor paint properties", () => {
  const blocks = [...source.matchAll(/keyframes`([\s\S]*?)`/g)].map((m) => m[1] ?? "");
  assert(blocks.length >= 2);
  assert(blocks[0]!.includes("background-color"));
  assert(blocks[1]!.includes("background-position"));
  for (const frames of blocks) {
    for (const property of ["opacity", "transform", "filter", "will-change"]) {
      assertEquals(frames.includes(property), false);
    }
  }
  // The card must not be dimmed or lifted into a layer in any other way.
  const card = items.slice(items.indexOf("...toolBreathSx(running, theme)"));
  assertEquals(items.includes("${pulse}"), false);
  assert(card.length > 0);
});

test("only a running card animates, and statuses stay visually distinct", () => {
  const theme = createTheme();
  const idle = toolBreathSx(false, theme);
  assertEquals(idle.bgcolor, theme.palette.background.paper);
  assertEquals("animation" in idle, false);
  const running = toolBreathSx(true, theme) as Record<string, string>;
  assertEquals(running["bgcolor"], theme.palette.background.paper);
  assertEquals(running["--tool-fill"], theme.palette.background.paper);
  assert(running["--tool-fill-dim"] !== running["--tool-fill"]);
  assert(running["animation"]?.includes("1.6s"));

  const doing = toolCardStatusSx("in_progress", theme);
  const pending = toolCardStatusSx("pending", theme);
  const done = toolCardStatusSx("completed", theme);
  const failed = toolCardStatusSx("failed", theme);
  const interrupted = toolCardStatusSx("interrupted", theme);
  assert("&::after" in doing);
  const doingAfter = doing["&::after"] as Record<string, unknown>;
  assertEquals(doingAfter["inset"], 0);
  // Single smooth linear sweep without competing breath or loop-boundary clip.
  assertEquals(doing["animation"], "none");
  assert(String(doingAfter["animation"]).includes("linear"));
  const sizePct = Number.parseFloat(String(doingAfter["backgroundSize"]));
  const stopPcts = [...String(doingAfter["backgroundImage"]).matchAll(/(\d+(?:\.\d+)?)%/g)].map((m) => Number(m[1]));
  const windowPct = 100 / (sizePct / 100);
  assert(stopPcts.length >= 2 && stopPcts[0]! > windowPct && stopPcts.at(-1)! < 100 - windowPct);
  assertEquals("&::after" in pending, false);
  assertEquals("&::after" in done, false);
  for (const style of [doing, pending, done, failed, interrupted]) {
    assertEquals(String(style["boxShadow"]).includes("3px 0"), false);
    assertEquals(String(style["boxShadow"]).includes("0 0 0 1px"), false);
  }
  assert(typeof done["backgroundImage"] === "string" && String(done["backgroundImage"]).includes("linear-gradient"));
  assert(doing["bgcolor"] !== done["bgcolor"]);
  assert(failed["bgcolor"] !== done["bgcolor"]);
  assert(interrupted["bgcolor"] !== failed["bgcolor"]);
  assert(doing["boxShadow"] !== done["boxShadow"]);
  assert(failed["boxShadow"] !== done["boxShadow"]);
  assert(toolCardIconColor("in_progress", theme) !== toolCardIconColor("failed", theme));
  assert(toolCardIconColor("completed", theme) !== toolCardIconColor("interrupted", theme));
  assertEquals(toolCardIconColor("completed", theme), toolCardIconColor("pending", theme));
  assertEquals(toolCardIconColor("completed", theme).includes(theme.palette.success.main), false);

  // Live transitions from running to completed/failed/interrupted get a
  // one-shot paint-only settle bloom; historical cards stay static.
  const doneSettling = toolCardStatusSx("completed", theme, true);
  const failedSettling = toolCardStatusSx("failed", theme, true);
  const interruptedSettling = toolCardStatusSx("interrupted", theme, true);
  assertEquals("animation" in done, false);
  assertEquals("animation" in failed, false);
  assert(typeof doneSettling["animation"] === "string" && String(doneSettling["animation"]).includes("680ms"));
  assert(typeof failedSettling["animation"] === "string" && String(failedSettling["animation"]).includes("680ms"));
  assert(typeof interruptedSettling["animation"] === "string" && String(interruptedSettling["animation"]).includes("680ms"));
  assert(doneSettling["--tool-settle-mid"] !== failedSettling["--tool-settle-mid"]);
  assert(done["transition"] === failed["transition"] && String(done["transition"]).includes("background-color"));
});
