import { test } from "bun:test";
import assert from "node:assert/strict";
import { FocusLayerStore } from "../primitives/KeyScope";
import { layerTGroup, watchLayerT } from "./layerT";
import {
  PointerRestGate,
  TOOLTIP_ENTER_DELAY,
  TooltipStorm,
  type TooltipGroup,
  type TooltipIntent,
} from "./tooltipStorm";

class FakeClock {
  private time = 0;
  private next = 0;
  private tasks = new Map<number, { at: number; run: () => void }>();

  now = () => this.time;
  schedule = (delay: number, run: () => void) => {
    const key = ++this.next;
    this.tasks.set(key, { at: this.time + delay, run });
    return () => this.tasks.delete(key);
  };

  advance(ms: number) {
    const until = this.time + ms;
    for (;;) {
      const next = [...this.tasks].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      this.time = next[1].at;
      this.tasks.delete(next[0]);
      next[1].run();
    }
    this.time = until;
  }
}

function fixture() {
  const clock = new FakeClock();
  const storm = new TooltipStorm(clock);
  const events: string[] = [];
  const active = new Set<string>();
  const enter = (id: string, group: TooltipGroup, extra: Partial<TooltipIntent> = {}) =>
    storm.enter({
      id,
      group,
      leaveDelay: 0,
      containsPointer: () => false,
      onShow: () => {
        assert.equal(active.size, 0, "a second tooltip became visible");
        active.add(id);
        events.push(`show:${id}`);
      },
      onDismiss: (event) => {
        assert.equal(active.delete(id), true);
        events.push(`close:${id}:${event.type}`);
      },
      ...extra,
    });
  const leave = (id: string) => storm.leave(id, null, new Event("pointerleave"));
  return { clock, storm, active, events, enter, leave };
}

test("only a different toolbar hint within 250ms of a visible toolbar hint gets 140ms handoff", () => {
  assert.deepEqual(TOOLTIP_ENTER_DELAY, { toolbar: 450, list: 550, diagnostic: 320 });
  const f = fixture();
  f.enter("first", "toolbar");
  f.clock.advance(449);
  assert.equal(f.active.size, 0);
  f.clock.advance(1);
  assert.deepEqual([...f.active], ["first"]);
  f.leave("first");

  f.clock.advance(250);
  f.enter("second", "toolbar");
  f.clock.advance(139);
  assert.equal(f.active.size, 0);
  f.clock.advance(1);
  assert.deepEqual([...f.active], ["second"]);
  f.leave("second");

  // Returning to the same anchor is not a handoff.
  f.enter("second", "toolbar");
  f.clock.advance(449);
  assert.equal(f.active.size, 0);
  f.clock.advance(1);
  assert.deepEqual([...f.active], ["second"]);
  f.leave("second");

  f.clock.advance(251);
  f.enter("third", "toolbar");
  f.clock.advance(449);
  assert.equal(f.active.size, 0);
  f.clock.advance(1);
  assert.deepEqual([...f.active], ["third"]);
});

test("list and diagnostic groups never warm a subsequent hint, or bridge toolbar warmth", () => {
  const f = fixture();
  f.enter("toolbar-a", "toolbar");
  f.clock.advance(450);
  f.leave("toolbar-a");
  for (const [id, group, delay] of [
    ["list-a", "list", 550],
    ["list-b", "list", 550],
    ["diag-a", "diagnostic", 320],
    ["diag-b", "diagnostic", 320],
    ["toolbar-b", "toolbar", 450],
  ] as const) {
    f.enter(id, group);
    f.clock.advance(delay - 1);
    assert.equal(f.active.size, 0, id);
    f.clock.advance(1);
    assert.deepEqual([...f.active], [id]);
    f.leave(id);
  }
  // Crossing even an unshown list hint breaks the toolbar sequence.
  f.enter("list-quick", "list");
  f.clock.advance(10);
  f.enter("toolbar-c", "toolbar");
  f.clock.advance(449);
  assert.equal(f.active.size, 0);
  f.clock.advance(1);
  assert.deepEqual([...f.active], ["toolbar-c"]);
});

test("card/row defaults are cold; explicit toolbar metrics and diagnostic hints override density", () => {
  assert.equal(layerTGroup("card", undefined), "list");
  assert.equal(layerTGroup("compact", undefined), "toolbar");
  const listAnchor = { closest: () => ({}) } as unknown as Element;
  assert.equal(layerTGroup("compact", undefined, listAnchor), "list");
  assert.equal(layerTGroup("card", "toolbar", listAnchor), "toolbar");
  assert.equal(layerTGroup("card", "diagnostic"), "diagnostic");
});

test("fast pointer sweeps cannot satisfy pointer rest even after the enter delay", () => {
  const f = fixture();
  f.enter("moving", "list");
  // A long row remains under the pointer for longer than the delay.
  for (let i = 0; i < 80; i++) {
    f.storm.move(i * 9, 0);
    f.clock.advance(10);
    assert.equal(f.active.size, 0);
  }
  // Last significant displacement was 10ms ago.
  f.clock.advance(49);
  assert.equal(f.active.size, 0);
  f.clock.advance(1);
  assert.deepEqual([...f.active], ["moving"]);
  f.leave("moving");

  for (let i = 0; i < 10; i++) {
    f.enter(`row-${i}`, "list");
    f.storm.move(i * 20, 0);
    f.clock.advance(30);
    f.leave(`row-${i}`);
  }
  f.clock.advance(1000);
  assert.equal(f.events.filter((event) => event.startsWith("show:")).length, 1);
  // Synthetic enter-only events need no fabricated pointermove samples.
  f.enter("stationary", "list");
  f.clock.advance(550);
  assert.deepEqual([...f.active], ["stationary"]);
});

test("pointer rest tolerates tiny jitter but rejects accumulated displacement", () => {
  const gate = new PointerRestGate();
  assert.equal(gate.wait(0), 0);
  gate.move(0, 0, 0);
  gate.move(2, 2, 30);
  assert.equal(gate.wait(60), 0);
  gate.move(6, 0, 65);
  assert.equal(gate.wait(100), 25);
  assert.equal(gate.wait(125), 0);
});

test("singleton eviction closes a visible hint before scheduling another; stale leaves do nothing", () => {
  const f = fixture();
  f.enter("a", "toolbar");
  f.clock.advance(450);
  f.enter("b", "list");
  assert.equal(f.active.size, 0);
  assert.deepEqual(f.events, ["show:a", "close:a:tooltip-handoff"]);
  f.enter("c", "diagnostic");
  f.leave("b");
  f.clock.advance(320);
  assert.deepEqual([...f.active], ["c"]);
  f.clock.advance(1000);
  assert.deepEqual(f.events, ["show:a", "close:a:tooltip-handoff", "show:c"]);
});

test("scroll/wheel and keys/pointerdown start a global 400ms cooldown, even without a visible tooltip", () => {
  const f = fixture();
  const document = new EventTarget();
  const window = new EventTarget();
  const layers = new FocusLayerStore();
  const stop = watchLayerT({ document, window, layers, storm: f.storm });
  try {
    for (const gesture of ["scroll", "wheel", "keydown", "pointerdown"]) {
      f.enter("first", "toolbar");
      f.clock.advance(450);
      document.dispatchEvent(new Event(gesture));
      assert.equal(f.active.size, 0);
      assert.equal(f.events.at(-1), `close:first:${gesture}`);
      assert.equal(f.enter("fresh", "list"), false, "blocked during cooldown");
      f.clock.advance(399);
      assert.equal(f.enter("fresh", "diagnostic"), false);
      f.clock.advance(1);
      assert.equal(f.enter("fresh", "toolbar"), true);
      f.clock.advance(449);
      assert.equal(f.active.size, 0, "interaction cleared toolbar warmth");
      f.clock.advance(1);
      assert.deepEqual([...f.active], ["fresh"]);
      f.leave("fresh");
      // Clear the ordinary toolbar handoff before the next iteration.
      f.clock.advance(251);
    }
    f.enter("pending", "list");
    f.clock.advance(20);
    document.dispatchEvent(new Event("scroll"));
    f.clock.advance(300);
    document.dispatchEvent(new Event("keydown"));
    f.clock.advance(399);
    assert.equal(f.active.size, 0);
    assert.equal(f.enter("nope", "toolbar"), false, "new interaction renews cooldown");
    f.clock.advance(1);
    assert.equal(f.enter("ok", "toolbar"), true);
    f.clock.advance(450);
    assert.deepEqual([...f.active], ["ok"]);
  } finally {
    stop();
  }
});

test("unmount cancels pending timer, and interactive leave grace never exempts gestures", () => {
  const f = fixture();
  f.enter("pending", "list");
  f.storm.release("pending");
  f.clock.advance(550);
  assert.equal(f.active.size, 0);
  const card = new EventTarget();
  f.enter("interactive", "list", { leaveDelay: 180, containsPointer: (target) => target === card });
  f.clock.advance(550);
  f.leave("interactive");
  f.clock.advance(100);
  f.storm.leave("interactive", card, new Event("pointerover"));
  f.clock.advance(200);
  assert.deepEqual([...f.active], ["interactive"]);
  f.storm.interact(new Event("scroll"));
  assert.deepEqual(f.events, ["show:interactive", "close:interactive:scroll"]);
});

test("focus membership transitions start cooldown even between hints; label patches do not", () => {
  const f = fixture();
  const layers = new FocusLayerStore();
  const stop = watchLayerT({
    document: new EventTarget(),
    window: new EventTarget(),
    layers,
    storm: f.storm,
  });
  try {
    layers.push({ id: "popup", kind: "popup", label: "Popup" });
    assert.equal(f.enter("popup-row", "list"), false);
    f.clock.advance(399);
    layers.update("popup", { label: "Renamed" });
    assert.equal(f.enter("popup-row", "list"), false);
    f.clock.advance(1);
    assert.equal(f.enter("popup-row", "list"), true);
    f.clock.advance(550);
    assert.deepEqual([...f.active], ["popup-row"]);
    layers.remove("popup");
    assert.equal(f.active.size, 0);
    assert.equal(f.enter("workspace-row", "list"), false);
  } finally {
    stop();
  }
});
