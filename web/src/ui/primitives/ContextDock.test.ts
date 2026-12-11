import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FocusLayerStore } from "./KeyScope";
import {
  ContextDock,
  ContextDockActionStrip,
  observeDockPosition,
  type ContextDockAction,
} from "./ContextDock";
import {
  CONTEXT_DOCK_GAP,
  intersectDockBounds,
  placeContextDock,
  type ContextDockPlacement,
  type DockRect,
} from "./layerT/contextDockPlacement";
import {
  TooltipStorm,
  type ContextDockPhase,
  type TooltipIntent,
  CONTEXT_DOCK_ENTER_MS,
} from "./layerT/tooltipStorm";
import {
  hasContextDockAction,
  invokeContextDockAction,
  registerContextDock,
} from "./layerT/contextDockHosts";
import { watchLayerT } from "./layerT/layerT";

const rect = (left: number, top: number, width: number, height: number): DockRect => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});
const bounds = rect(8, 8, 300, 500);
const size = { width: 100, height: 24 };
const anchor = rect(45, 210, 230, 34);

test("all six exterior placements retain their edge, with a physical 5px bridge gap", () => {
  const cases: [ContextDockPlacement, DockRect, { left: number; top: number }][] = [
    ["bottom-end", anchor, { left: 175, top: 249 }],
    ["bottom-start", anchor, { left: 45, top: 249 }],
    ["top-end", anchor, { left: 175, top: 181 }],
    ["top-start", anchor, { left: 45, top: 181 }],
    ["right-start", rect(40, 210, 100, 34), { left: 145, top: 210 }],
    ["left-start", rect(160, 210, 100, 34), { left: 55, top: 210 }],
  ];
  for (const [placement, target, expected] of cases) {
    assert.deepEqual(placeContextDock(target, size, bounds, placement), {
      placement,
      ...expected,
    });
  }
  assert.equal(CONTEXT_DOCK_GAP, 5);
});

test("near pane/viewport edges, flip before shifting the dock across its host", () => {
  const bottom = rect(45, 480, 230, 25);
  assert.equal(placeContextDock(bottom, size, bounds, "bottom-end")?.placement, "top-end");
  assert.equal(placeContextDock(bottom, size, bounds, "bottom-start")?.placement, "top-start");
  const top = rect(45, 9, 230, 25);
  assert.equal(placeContextDock(top, size, bounds, "top-end")?.placement, "bottom-end");
  assert.equal(placeContextDock(top, size, bounds, "top-start")?.placement, "bottom-start");
  assert.equal(
    placeContextDock(rect(260, 80, 40, 25), size, bounds, "right-start")?.placement,
    "left-start",
  );
  assert.equal(
    placeContextDock(rect(10, 80, 40, 25), size, bounds, "left-start")?.placement,
    "right-start",
  );
  // Cross-axis containment can shift a dock, but the primary gap never shrinks.
  const narrowHost = rect(20, 80, 20, 30);
  assert.deepEqual(placeContextDock(narrowHost, size, bounds, "bottom-end"), {
    placement: "bottom-end",
    left: 8,
    top: 115,
  });
});

test("a tall/clipped row falls back to a free side or hides; impossible placement never covers text", () => {
  const tall = rect(50, -100, 120, 1000);
  assert.equal(placeContextDock(tall, size, bounds, "top-end")?.placement, "right-start");
  const full = rect(12, -100, 290, 1000);
  assert.equal(placeContextDock(full, size, bounds, "top-end"), null);
  assert.equal(placeContextDock(rect(50, 600, 120, 24), size, bounds, "top-end"), null);
  assert.equal(placeContextDock(anchor, { width: 400, height: 24 }, bounds, "bottom-end"), null);
  assert.deepEqual(intersectDockBounds(bounds, rect(220, 40, 180, 600)), {
    left: 220,
    top: 40,
    right: 308,
    bottom: 508,
  });
});

test("caption reservation keeps the top-end action band stationary; taller cards flip as a whole", () => {
  const reserved = { width: 120, height: 24 + 18 };
  const before = placeContextDock(anchor, reserved, bounds, "top-end");
  const after = placeContextDock(anchor, reserved, bounds, "top-end");
  assert.deepEqual(after, before);
  assert.equal(before?.top, anchor.top - reserved.height - CONTEXT_DOCK_GAP);
  const nearBottom = rect(10, 330, 280, 30);
  assert.equal(
    placeContextDock(nearBottom, reserved, bounds, "bottom-end")?.placement,
    "bottom-end",
  );
  const fused = placeContextDock(nearBottom, { width: 280, height: 200 }, bounds, "bottom-end");
  assert.equal(fused?.placement, "top-end");
  assert.equal(fused?.top, 125);
});

class Clock {
  private time = 0;
  private next = 0;
  private timers = new Map<number, { at: number; run: () => void }>();
  now = () => this.time;
  get pending() {
    return this.timers.size;
  }
  schedule = (ms: number, run: () => void) => {
    const id = ++this.next;
    this.timers.set(id, { at: this.time + ms, run });
    return () => this.timers.delete(id);
  };
  advance(ms: number) {
    const until = this.time + ms;
    for (;;) {
      const next = [...this.timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      this.time = next[1].at;
      this.timers.delete(next[0]);
      next[1].run();
    }
    this.time = until;
  }
}

function fixture() {
  const clock = new Clock();
  const storm = new TooltipStorm(clock);
  const events: string[] = [];
  const row = new EventTarget();
  const bridge = new EventTarget();
  const button = new EventTarget();
  const surface = (target: EventTarget | null) => target === bridge || target === button;
  const dock = (id: string, rich = true): TooltipIntent => ({
    id,
    group: "list",
    leaveDelay: 90,
    containsPointer: (target) => target === row || surface(target),
    onShow: () => events.push(`${id}:hover`),
    onDismiss: (event) => events.push(`${id}:close:${event.type}`),
    dock: {
      onPhase: (phase: ContextDockPhase) => events.push(`${id}:${phase}`),
      ...(rich ? { canFuse: (target: EventTarget | null) => !surface(target) } : {}),
      containsSurface: surface,
      containsAction: (target) => target === button,
      containsFocus: (target) => target === row,
    },
  });
  const peek = (id: string): TooltipIntent => {
    const base = dock(id, false);
    return { ...base, dock: { ...base.dock!, retainFocusOnHover: true } };
  };
  const point = (target: EventTarget) => storm.pointerOver(new Event("pointerover"), target);
  return { clock, storm, events, row, bridge, button, dock, peek, point };
}

function targeted(type: string, target: EventTarget, key?: string) {
  const event = new Event(type);
  Object.defineProperty(event, "target", { value: target });
  if (key !== undefined) Object.defineProperty(event, "key", { value: key });
  return event;
}

test("hover has one compact phase at 80ms and one list-dwell expansion at 550ms from entry", () => {
  const f = fixture();
  f.storm.enter(f.dock("a"));
  f.clock.advance(CONTEXT_DOCK_ENTER_MS - 1);
  assert.deepEqual(f.events, []);
  f.clock.advance(1);
  assert.deepEqual(f.events, ["a:hover"]);
  f.clock.advance(469);
  assert.deepEqual(f.events, ["a:hover"]);
  f.clock.advance(1);
  assert.deepEqual(f.events, ["a:hover", "a:fused"]);
  f.clock.advance(900);
  assert.deepEqual(f.events, ["a:hover", "a:fused"]);
});

test("both phases require pointer rest; a sweep cancels or defers rather than flashing cards", () => {
  const f = fixture();
  f.storm.enter(f.dock("a"));
  for (let i = 0; i < 20; i++) {
    f.storm.move(i * 8, 0);
    f.clock.advance(10);
  }
  assert.deepEqual(f.events, []);
  f.clock.advance(49);
  assert.deepEqual(f.events, []);
  f.clock.advance(1);
  assert.deepEqual(f.events, ["a:hover"]);
  f.clock.advance(290);
  f.storm.move(500, 0);
  f.clock.advance(10);
  assert.deepEqual(f.events, ["a:hover"]);
  f.clock.advance(50);
  assert.deepEqual(f.events, ["a:hover", "a:fused"]);
});

test("a safe bridge belongs to the same intent; a button hover defers fusion until a new row dwell", () => {
  const f = fixture();
  f.storm.enter(f.dock("a"));
  f.clock.advance(80);
  f.point(f.bridge);
  f.point(f.button);
  f.clock.advance(600);
  assert.deepEqual(f.events, ["a:hover"]);
  f.point(f.row);
  f.clock.advance(550);
  assert.deepEqual(f.events, ["a:hover", "a:fused"]);
  f.point(f.bridge);
  f.clock.advance(300);
  assert.equal(f.events.at(-1), "a:fused");
  f.point(new EventTarget());
  f.clock.advance(90);
  assert.equal(f.events.at(-1), "a:close:pointerover");
});

test("ordinary hints and docks share one owner; sibling lists do not warm each other's cards", () => {
  const f = fixture();
  f.storm.enter(f.dock("a"));
  f.clock.advance(550);
  f.storm.enter({
    id: "ordinary",
    group: "toolbar",
    leaveDelay: 0,
    onShow: () => f.events.push("ordinary:show"),
    onDismiss: () => f.events.push("ordinary:close"),
  });
  assert.equal(f.events.at(-1), "a:close:tooltip-handoff");
  f.clock.advance(450);
  assert.equal(f.events.at(-1), "ordinary:show");
  f.storm.enter(f.dock("b"));
  assert.equal(f.events.at(-1), "ordinary:close");
  f.clock.advance(80);
  assert.equal(f.events.at(-1), "b:hover");
  f.clock.advance(469);
  assert.equal(f.events.at(-1), "b:hover");
  f.clock.advance(1);
  assert.equal(f.events.at(-1), "b:fused");
});

test("keyboard focus has zero delay, bypasses hover cooldown, never expands, and hands off on j/k", () => {
  const f = fixture();
  const a = f.dock("a"),
    b = f.dock("b");
  f.storm.interact(new Event("keydown"));
  f.storm.focusDock(a);
  assert.deepEqual(f.events, ["a:focus"]);
  f.clock.advance(900);
  assert.deepEqual(f.events, ["a:focus"]);
  f.storm.interact(targeted("keydown", f.row, "j"));
  assert.deepEqual(f.events, ["a:focus"]);
  // Window-capture focus handoffs (e.g. ^H/^L, ␣SS, gs) and row-local keys
  // like Enter must not dismiss the pure focus dock while focus stays on the row.
  const ctrlH = targeted("keydown", f.row, "h");
  Object.defineProperty(ctrlH, "ctrlKey", { value: true });
  f.storm.interact(ctrlH);
  f.storm.interact(targeted("keydown", f.row, "Enter"));
  f.storm.interact(targeted("pointerdown", f.row));
  assert.deepEqual(f.events, ["a:focus"]);
  f.storm.focusDock(b);
  assert.deepEqual(f.events, ["a:focus", "a:close:context-dock-focus", "b:focus"]);
  f.storm.interact(new Event("scroll")); // immediate reveal scroll for new keyboard target
  assert.equal(f.events.at(-1), "b:focus");
  f.storm.interact(targeted("keydown", f.row, "Escape"));
  assert.equal(f.events.at(-1), "b:close:keydown");
  f.storm.focusDock(b);
  f.storm.interact(new Event("wheel"));
  assert.equal(f.events.at(-1), "b:close:wheel");
  assert.equal(f.storm.enter(a), false);
  f.clock.advance(399);
  assert.equal(f.storm.enter(a), false);
  f.clock.advance(1);
  assert.equal(f.storm.enter(a), true);
});

test("focus-to-hover on the same row preserves the existing dock then uses a fresh list dwell", () => {
  const f = fixture();
  const a = f.dock("a");
  f.storm.focusDock(a);
  f.storm.enter(a);
  assert.deepEqual(f.events, ["a:focus", "a:hover"]);
  f.clock.advance(550);
  assert.deepEqual(f.events, ["a:focus", "a:hover", "a:fused"]);
});

test("sidebar Peek hover admits only its toggle and schedules no fusion", () => {
  const f = fixture();
  const side = f.peek("side");
  f.storm.enter(side);
  f.clock.advance(CONTEXT_DOCK_ENTER_MS - 1);
  assert.deepEqual(f.events, []);
  f.clock.advance(1);
  assert.deepEqual(f.events, ["side:hover"]);
  assert.equal(f.clock.pending, 0);
  // Neither a long rest nor transit through the inline button can arm a
  // second stage, even when the same row is subsequently entered again.
  f.clock.advance(1500);
  f.point(f.button);
  f.point(f.row);
  f.clock.advance(1500);
  assert.deepEqual(f.events, ["side:hover"]);
  assert.equal(f.clock.pending, 0);
});

test("cursor-owned Peek survives hover and transfers on real focus only", () => {
  const f = fixture();
  const side = f.peek("side"), other = f.peek("other");
  f.storm.focusDock(side);
  f.point(f.row);
  f.storm.enter(side);
  f.clock.advance(1500);
  assert.deepEqual(f.events, ["side:focus"]);
  f.storm.enter(other);
  f.clock.advance(1500);
  assert.deepEqual(f.events, ["side:focus", "other:hover"]);
  assert.equal(f.clock.pending, 0);
  // The hovered toggle survives its press. Actual focus (from click or
  // j/k) is the only way to transfer the cursor-owned card.
  f.storm.interact(targeted("pointerdown", f.button));
  assert.deepEqual(f.events, ["side:focus", "other:hover"]);
  f.storm.focusDock(other);
  assert.deepEqual(f.events.slice(2), [
    "other:close:context-dock-focus",
    "side:close:context-dock-focus",
    "other:focus",
  ]);
  f.clock.advance(400);
  f.storm.enter(side);
  f.clock.advance(1500);
  assert.equal(f.events.at(-1), "side:hover");
  f.storm.interact(targeted("keydown", f.row, "j"));
  assert.equal(f.events.at(-1), "side:close:keydown");
  f.storm.blurDock(other.id);
  assert.equal(f.events.at(-1), "other:close:context-dock-blur");
});

test("gestures dismiss cursor Peek and a pending hover together; release is owner-local", () => {
  const f = fixture();
  const cursor = f.peek("cursor"), hover = f.peek("hover");
  f.storm.focusDock(cursor);
  f.storm.enter(hover);
  f.storm.interact(new Event("wheel"));
  f.clock.advance(1500);
  assert.deepEqual(f.events, ["cursor:focus", "cursor:close:wheel"]);
  f.storm.focusDock(cursor);
  f.storm.enter(hover);
  f.clock.advance(1500);
  f.storm.release(hover.id);
  f.storm.interact(new Event("tooltip-focus-plane-change"));
  assert.equal(f.events.at(-1), "cursor:close:tooltip-focus-plane-change");
  assert.ok(!f.events.some((event) => event.startsWith("hover:close")));
});

test("pointerdown on a live action survives until click; typing, drag, wheel and popup membership dismiss", () => {
  const f = fixture();
  const doc = new EventTarget();
  const layers = new FocusLayerStore();
  const stop = watchLayerT({ document: doc, window: new EventTarget(), layers, storm: f.storm });
  try {
    f.storm.enter(f.dock("a"));
    f.clock.advance(80);
    f.storm.interact(targeted("pointerdown", f.button));
    f.clock.advance(550);
    assert.deepEqual(f.events, ["a:hover"]);
    for (const gesture of ["beforeinput", "compositionstart", "dragstart", "wheel", "keydown"]) {
      f.storm.focusDock(f.dock(gesture));
      doc.dispatchEvent(new Event(gesture));
      assert.equal(f.events.at(-1), `${gesture}:close:${gesture}`);
      assert.equal(f.storm.enter(f.dock("no-hover")), false);
    }
    f.storm.focusDock(f.dock("focused"));
    layers.push({ id: "popup", kind: "popup", label: "Popup" });
    assert.equal(f.events.at(-1), "focused:close:tooltip-focus-plane-change");
    layers.remove("popup");
    assert.equal(f.storm.enter(f.dock("no-hover")), false);
    f.clock.advance(400);
    assert.equal(f.storm.enter(f.dock("new")), true);
    f.clock.advance(20);
    f.storm.release("new");
    f.clock.advance(600);
    assert(!f.events.includes("new:hover"));
  } finally {
    stop();
  }
});

const actions: ContextDockAction[] = [
  { key: "y", label: "Copy message", icon: createElement("span"), onInvoke: () => {} },
  {
    key: "B",
    label: "Fork message",
    icon: createElement("span"),
    disabled: true,
    onInvoke: () => {},
  },
  {
    key: "S",
    label: "Actions",
    icon: createElement("span"),
    active: true,
    dropdown: "open",
    onInvoke: () => {},
  },
];

test("resting rows have only a hidden marker; real action strip exposes keys, names and no nested/native titles", () => {
  const marker = renderToStaticMarkup(
    createElement(ContextDock, { label: "Message", actions, tooltipContent: "Full meta" }),
  );
  assert.match(marker, /data-ui-context-dock-anchor/);
  assert.match(marker, /data-ui-context-dock-keys="y S"/);
  assert.doesNotMatch(marker, /<button|Full meta|role="toolbar"/);
  for (const focused of [true, false]) {
    const html = renderToStaticMarkup(
      createElement(ContextDockActionStrip, { actions, focused, onInvoke: () => {} }),
    );
    assert.equal(html.match(/data-ui-context-dock-action="/g)?.length, 3);
    assert.equal(html.match(/tabindex="-1"/g)?.length, 3);
    assert.match(html, /aria-label="Copy message \(y\)"/);
    assert.doesNotMatch(html, /\btitle=|role="tooltip"/);
    assert.equal(html.match(/data-shortcut-state="inactive"/g)?.length, focused ? 1 : 3);
    assert.equal(html.match(/data-shortcut-state="active"/g)?.length ?? 0, focused ? 1 : 0);
  }
});

test("row commands remain reachable without a mounted floating surface, and disappear on unregistration", () => {
  const f = fixture();
  const anchor = {} as HTMLElement;
  const invoked: string[] = [];
  const release = registerContextDock({
    anchor,
    intent: f.dock("row"),
    hasAction: (key) => key === "B",
    invoke: (key) => (key === "B" ? (invoked.push(key), true) : false),
  });
  assert(hasContextDockAction(anchor, "B"));
  assert(invokeContextDockAction(anchor, "B"));
  assert(!invokeContextDockAction(anchor, "X"));
  assert.deepEqual(invoked, ["B"]);
  release();
  assert(!hasContextDockAction(anchor, "B"));
  assert(!invokeContextDockAction(anchor, "B"));
});

test("dock scroll and resize bursts share one cancellable frame", () => {
  const original = {
    ResizeObserver: globalThis.ResizeObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  const frames = new Map<number, FrameRequestCallback>();
  let next = 0;
  let notify: ResizeObserverCallback;
  let disconnected = false;
  try {
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) {
        notify = callback;
      }
      observe() {}
      disconnect() {
        disconnected = true;
      }
    } as unknown as typeof ResizeObserver;
    globalThis.requestAnimationFrame = (callback) => {
      frames.set(++next, callback);
      return next;
    };
    globalThis.cancelAnimationFrame = (id) => {
      frames.delete(id);
    };
    const surface = { isConnected: false } as HTMLElement;
    const events = { window: new EventTarget(), document: new EventTarget() };
    const stop = observeDockPosition(surface, surface, "top-end", undefined, undefined, events)!;
    for (let i = 0; i < 10; i++) {
      events.document.dispatchEvent(new Event("scroll"));
      events.window.dispatchEvent(new Event("resize"));
      notify!([{ target: surface } as ResizeObserverEntry], {} as ResizeObserver);
    }
    assert.equal(frames.size, 1);
    stop();
    assert.equal(frames.size, 0);
    assert.equal(disconnected, true);
  } finally {
    Object.assign(globalThis, original);
  }
});

test("position observer lifetime depends on the host, not fresh render props", () => {
  // The browser fixture exercises focus and pointer ownership through actual
  // state changes. Guard the effect lifetime separately: even a new action
  // array or tooltip JSX on every streaming tick must leave observers intact.
  const source = readFileSync(new URL("./ContextDock.tsx", import.meta.url), "utf8");
  const effect = source.match(
    /useLayoutEffect\(\s*\(\) =>\s*observeDockPosition\([\s\S]*?\),\s*\[([^\]]+)\]/,
  );
  assert.ok(effect);
  assert.deepEqual(
    effect[1]!
      .split(",")
      .map((key) => key.trim())
      .filter(Boolean),
    [
      "anchor",
      "surface",
      "placement",
      "boundarySelector",
      "boundaryAxis",
      "bottomObstacleSelector",
    ],
  );
  assert(
    source.includes('data-ui-context-dock-info=""') && source.includes('pointerEvents: "none"'),
  );
  assert(
    source.includes('data-ui-context-dock-actions=""') && source.includes('pointerEvents: "auto"'),
  );
  assert(source.includes('phase === "focus" && Boolean(fuseOnFocus)'));
});

test("[PERF-CI-04] resting dock never calls lazy tooltip content", () => {
  let calls = 0;
  const html = renderToStaticMarkup(
    createElement(ContextDock, {
      label: "Lazy",
      actions,
      tooltipContent: () => {
        calls++;
        return "Full meta";
      },
    }),
  );
  assert.equal(calls, 0);
  assert.doesNotMatch(html, /Full meta/);
});

test("an explicit joined card remains pointer-transparent without admitting covered row hints", () => {
  const f = fixture();
  let overExtension = true;
  const base = f.peek("joined");
  const joined: TooltipIntent = {
    ...base,
    dock: { ...base.dock!, coversPointer: () => overExtension },
  };
  f.storm.focusDock(joined);
  const other = f.peek("underneath");
  f.point(new EventTarget());
  assert.equal(f.storm.enter(other), false);
  f.clock.advance(600);
  assert.equal(f.events.at(-1), "joined:focus");
  // Actual focus, clicks/scroll and other interactions still have their
  // ordinary owners. Only hover admission across the joined paint is held.
  f.storm.focusDock(other);
  assert.equal(f.events.at(-1), "underneath:focus");
  f.storm.focusDock(joined);
  f.point(new EventTarget());
  overExtension = false;
  f.point(new EventTarget());
  assert.equal(f.storm.enter(other), true);
  f.clock.advance(80);
  assert.equal(f.events.at(-1), "underneath:hover");
  overExtension = true;
  f.point(f.row);
  assert.equal(f.events.at(-1), "underneath:close:pointerover");
  assert.equal(f.storm.enter(other), false);
  assert.ok(!f.events.includes("joined:close:pointerover"));
});
