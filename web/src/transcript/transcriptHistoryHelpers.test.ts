import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { scrollbackRequestHeight } from "./transcriptHistoryHelpers";
import { SCROLLBACK_IDLE_BOUNDARY_HEIGHT } from "./TranscriptTailIndicators";

test("off-screen prefetch preserves the idle skeleton but approaching the boundary promotes it", () => {
  const geometry = (scrollTop: number, top: number, bottom: number) =>
    ({
      scrollTop,
      scrollHeight: 4000,
      clientHeight: 800,
      getBoundingClientRect: () => ({ top: 0, bottom: 800 }),
      querySelector: () => ({ getBoundingClientRect: () => ({ top, bottom }) }),
    }) as unknown as HTMLElement;
  assertEquals(scrollbackRequestHeight(geometry(-1000, -2200, -2068)), SCROLLBACK_IDLE_BOUNDARY_HEIGHT);
  assertEquals(scrollbackRequestHeight(geometry(-2400, -800, -668)), 192);
  assertEquals(scrollbackRequestHeight(geometry(-1000, -20, 112)), 192);
});
