import { spyOn, test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { runScrollbackFillLoop, scrollbackRequestHeight, shouldChainSparseScrollbackPage, type ScrollbackRunArgs } from "./transcriptHistoryHelpers";
import { SCROLLBACK_IDLE_BOUNDARY_HEIGHT, SCROLLBACK_FILL_PAGE_LIMIT } from "./TranscriptTailIndicators";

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
  assertEquals(scrollbackRequestHeight(geometry(-2400, -20, 112), true), SCROLLBACK_IDLE_BOUNDARY_HEIGHT);
});

test("only continuing sparse pages skip the layout settle delay", () => {
  assertEquals(shouldChainSparseScrollbackPage(true, 1, 100, 0), true);
  assertEquals(shouldChainSparseScrollbackPage(true, 9, 1, 1), true);
  assertEquals(shouldChainSparseScrollbackPage(true, 10, 100, 0), false);
  assertEquals(shouldChainSparseScrollbackPage(false, 1, 100, 0), false);
  assertEquals(shouldChainSparseScrollbackPage(true, 1, 0, 0), false);
  assertEquals(shouldChainSparseScrollbackPage(true, 1, 100, SCROLLBACK_FILL_PAGE_LIMIT - 1), false);
});

for (const active of [false, true]) test(
  active ? "active sparse fills retain the idle band and don't reposition the viewport" :
    "sparse pages chain on frames, terminal page settles, then replacement waits two frames", async () => {
  let rowCount = 0;
  let bandHeight = active ? SCROLLBACK_IDLE_BOUNDARY_HEIGHT : 200;
  const heights: number[] = [];
  let pages = 0;
  const events: string[] = [];
  const rect = { top: 0, bottom: 500, left: 0, width: 500, height: 500 };
  const row = { getBoundingClientRect: () => rect };
  const el = {
    scrollTop: -500,
    clientHeight: 500,
    get scrollHeight() { return 800 + rowCount * 5 + bandHeight; },
    querySelector: () => ({ getBoundingClientRect: () => ({ height: bandHeight, top: 0, bottom: bandHeight }) }),
    querySelectorAll: () => Array.from({ length: rowCount }, () => row),
    getBoundingClientRect: () => rect,
    ownerDocument: { defaultView: null, elementFromPoint: () => null },
    contains: () => false,
  };
  const ref = <T>(current: T) => ({ current });
  const paging = ref({ reachedStart: false, beforeSeq: 100, loadingOlder: false });
  const args = {
    el, run: 1, targetHeight: bandHeight, baseScrollHeight: 800, baseRowCount: 0,
    refs: {
      parentRef: ref(el), sessionIdRef: ref("fill-test"), managesScrollHistoryRef: ref(true),
      workingRef: ref(false), nativeScrollActiveRef: ref(active), stick: ref(false),
      freezeRef: ref({ key: null, self: false }),
    },
    pagingRef: paging, scrollbackFillRunRef: ref(1), scrollbackFillActiveRef: ref(true),
    setScrollbackLoading: () => events.push("finish"),
    setScrollbackFillHeight: (height: number) => { heights.push(height); bandHeight = height; },
  } as unknown as ScrollbackRunArgs;
  const originalFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    queueMicrotask(() => { events.push("frame"); callback(0); });
    return 1;
  };
  const originalTimeout = globalThis.setTimeout;
  const timer = spyOn(globalThis, "setTimeout").mockImplementation((callback, delay, ...rest) => {
    if (delay === 96) {
      events.push("settle");
      queueMicrotask(callback as () => void);
      return 0;
    }
    return originalTimeout(callback, delay, ...rest);
  });
  try {
    await runScrollbackFillLoop(args, async () => {
      pages += 1;
      events.push(`page-${pages}`);
      rowCount += pages === 3 ? 10 : 1;
      paging.current.reachedStart = pages === 3;
      return "completed";
    });
    await Promise.resolve();
    assertEquals(events, ["frame", "page-1", "frame", "page-2", "frame", "page-3",
      "frame", "settle", "frame", "finish", "frame", "frame"]);
    if (active) {
      assertEquals(heights, [SCROLLBACK_IDLE_BOUNDARY_HEIGHT]);
      assertEquals(el.scrollTop, -500);
    } else assertEquals(el.scrollTop, -(el.scrollHeight - el.clientHeight - bandHeight));
  } finally {
    globalThis.requestAnimationFrame = originalFrame;
    timer.mockRestore();
  }
});
