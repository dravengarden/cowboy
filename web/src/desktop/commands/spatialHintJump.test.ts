import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  pushDesktopFocusLayer,
  removeDesktopFocusLayer,
  type DesktopFocusLayerEntry,
} from "../desktopLayerFocusStore";
import { DesktopStatusLineView } from "../DesktopStatusLineView";
import { desktopStatusLineLayerReading } from "../DesktopStatusLine";
import { observeSpatialHintG } from "./desktopSurfaceKeydown";
import { SpatialHintOverlayView } from "./DesktopSpatialHintOverlay";
import { layoutSpatialHints } from "./spatialHintController";
import {
  activateSpatialHint,
  assignSpatialHints,
  collectSpatialHints,
  createSpatialGChord,
  matchingSpatialHints,
  resolveSpatialHintPlane,
  SPATIAL_G_CHORD_MS,
  SPATIAL_HINT_KEYS,
  SPATIAL_HINT_LAYER_ID,
  spatialHintInput,
  spatialHintLabels,
  spatialHintStillVisible,
  type HintRect,
  type SpatialHint,
} from "./spatialHintJump";
import {
  DESKTOP_JUMP_LABELS,
  DESKTOP_WORKSPACE_KEYS,
  desktopLeaderSequence,
} from "./workspaceShortcuts";
import { spatialHintJumpCommand } from "./spatialHintJump";

test("home-row first labels are unique and strictly prefix-free, up to the two-letter capacity", () => {
  for (const count of [0, 1, 10, 26, 27, 60, 150, 676, 677]) {
    const labels = spatialHintLabels(count);
    assert.equal(labels.length, Math.min(676, count));
    assert.equal(new Set(labels).size, labels.length);
    assert(labels.every((label) => /^[a-z]{1,2}$/.test(label)));
    assert(
      labels.every((label) => labels.every((other) => label === other || !other.startsWith(label))),
    );
    const reserved = count > 26 ? Math.min(26, Math.ceil((count - 26) / 25)) : 0;
    assert.deepEqual(
      labels.filter((label) => label.length === 1),
      Array.from(DESKTOP_JUMP_LABELS.slice(0, Math.min(count, 26 - reserved))),
    );
  }
});

const box = (left: number, top: number, width: number, height: number): HintRect => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

test("radial diffusion sorts by Euclidean distance, not DOM order or just a single axis", () => {
  const near = { id: "near", rect: box(101, 101, 10, 10) };
  const far = { id: "far", rect: box(110, 190, 10, 10) };
  const targets = [
    far,
    ...Array.from({ length: 30 }, (_, i) => ({ id: String(i), rect: box(5 + i * 3, 110, 10, 10) })),
    near,
  ];
  const hints = assignSpatialHints(targets, { x: 105, y: 105 });
  assert.equal(hints[0]?.id, "near");
  assert.equal(hints[0]?.label, "a");
  assert.equal(hints[1]?.label, "s");
  assert.equal(hints.at(-1)?.label.length, 2);
  const distance = (rect: HintRect) =>
    ((rect.left + rect.right) / 2 - 105) ** 2 + ((rect.top + rect.bottom) / 2 - 105) ** 2;
  for (let i = 1; i < hints.length; i++) {
    assert(distance(hints[i - 1]!.rect) <= distance(hints[i]!.rect));
    assert(hints[i - 1]!.label.length <= hints[i]!.label.length);
  }
  const ties = assignSpatialHints(
    [
      { id: "right", rect: box(110, 100, 10, 10) },
      { id: "left", rect: box(90, 100, 10, 10) },
    ],
    { x: 105, y: 105 },
  );
  assert.deepEqual(
    ties.map((hint) => hint.id),
    ["left", "right"],
  );
});

test("type a prefix to narrow, Backspace widens, an exact leaf picks immediately, Esc cancels", () => {
  const hints = spatialHintLabels(60).map((label) => ({ label }));
  const long = hints.find(({ label }) => label.length === 2)!.label;
  const first = long[0]!;
  assert.deepEqual(spatialHintInput(hints, "", "A"), { kind: "pick", label: "a" });
  assert.deepEqual(spatialHintInput(hints, "", first), { kind: "prefix", prefix: first });
  assert(matchingSpatialHints(hints, first).length > 1);
  assert(matchingSpatialHints(hints, first).every(({ label }) => label.startsWith(first)));
  assert.deepEqual(spatialHintInput(hints, first, long[1]!), { kind: "pick", label: long });
  assert.deepEqual(spatialHintInput(hints, first, "?"), { kind: "prefix", prefix: first });
  assert.deepEqual(spatialHintInput(hints, first, "Backspace"), { kind: "prefix", prefix: "" });
  assert.deepEqual(spatialHintInput(hints, "", "Backspace"), { kind: "cancel" });
  assert.deepEqual(spatialHintInput(hints, first, "Escape"), { kind: "cancel" });
});

test("gs observes only an exact, timely g then s; gg, G and numeric prefixes stay native", () => {
  const chord = createSpatialGChord();
  const owner = {};
  function stroke(key: string | null, at: number, extra = {}) {
    return chord.feed({
      key,
      at,
      owner,
      eligible: true,
      canArm: true,
      repeat: false,
      modified: false,
      modifierOnly: false,
      ...extra,
    });
  }
  assert.equal(stroke("2", 0), false);
  assert.equal(stroke("g", 1), false);
  assert.equal(stroke("g", 2), false);
  assert.equal(stroke("s", 3), false);
  assert.equal(stroke("G", 4, { modified: true }), false);
  assert.equal(stroke("s", 5), false);
  assert.equal(stroke("g", 10), false);
  assert.equal(stroke("s", 10 + SPATIAL_G_CHORD_MS), true);
  assert.equal(stroke("g", 1000), false);
  assert.equal(stroke("s", 1000 + SPATIAL_G_CHORD_MS + 1), false);
  assert.equal(stroke("g", 2000), false);
  assert.equal(stroke("Shift", 2001, { modified: true, modifierOnly: true }), false);
  assert.equal(stroke("s", 2003), true);
  assert.equal(stroke("g", 3000, { repeat: true }), false);
  assert.equal(stroke("s", 3001), false);
  assert.equal(stroke("g", 4000, { canArm: false }), false);
  assert.equal(stroke("s", 4001), false);
  assert.equal(stroke("g", 5000), false);
  assert.equal(stroke("s", 5001, { owner: {} }), false);
  assert.equal(stroke("g", 6000), false);
  assert.equal(stroke(null, 6001), false);
  assert.equal(stroke("s", 6002), false);
  assert.equal(stroke("g", 7000), false);
  chord.reset();
  assert.equal(stroke("s", 7001), false);
  assert.equal(stroke("g", 8000), false);
  assert.equal(stroke("s", 8001, { eligible: false }), false);
});

test("spatial hint is a registered root leader continuation", () => {
  assert.equal(spatialHintJumpCommand.id, "workspace.spatialHintJump");
  assert.deepEqual(
    spatialHintJumpCommand.sequence,
    desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.spatialHintJump),
  );
  assert.equal(spatialHintJumpCommand.leaderAnywhere, true);
});

// Local geometry/DOM doubles exercise the actual collector and registry
// without pretending Bun provides layout or browser native focus semantics.
class ElementDouble {
  readonly children: ElementDouble[] = [];
  parentElement: ElementDouble | null = null;
  ownerDocument!: DocumentDouble;
  isConnected = true;
  readonly attrs = new Map<string, string>();
  tabIndex = 0;
  clicks = 0;
  readonly style = {
    display: "block",
    visibility: "visible",
    opacity: "1",
    overflowX: "visible",
    overflowY: "visible",
  };
  constructor(
    readonly name: string,
    readonly rect: HintRect,
    readonly selectors: string[] = [],
  ) {}
  append(...children: ElementDouble[]) {
    for (const child of children) {
      child.parentElement = this;
      child.ownerDocument = this.ownerDocument;
      this.children.push(child);
    }
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => this.selectors.includes(part.trim()));
  }
  closest(selector: string): ElementDouble | null {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }
  contains(element: ElementDouble): boolean {
    return this === element || this.children.some((child) => child.contains(element));
  }
  descendants(): ElementDouble[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
  querySelectorAll(selector: string): ElementDouble[] {
    return this.descendants().filter((child) => child.matches(selector));
  }
  querySelector(selector: string): ElementDouble | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getAttribute(attr: string): string | null {
    return this.attrs.get(attr) ?? null;
  }
  hasAttribute(attr: string): boolean {
    return this.attrs.has(attr);
  }
  getBoundingClientRect() {
    return this.rect;
  }
  getClientRects() {
    return this.isConnected && this.style.display !== "none" ? [this.rect] : [];
  }
  get clientWidth() {
    return this.rect.right - this.rect.left;
  }
  get clientHeight() {
    return this.rect.bottom - this.rect.top;
  }
  clientLeft = 0;
  clientTop = 0;
  focus() {
    this.ownerDocument.activeElement = this;
  }
  click() {
    this.clicks++;
  }
}
class DocumentDouble {
  readonly body = new ElementDouble("body", box(0, 0, 800, 600));
  readonly documentElement = { dataset: {} };
  readonly defaultView = { innerWidth: 800, innerHeight: 600 };
  activeElement = this.body;
  constructor() {
    this.body.ownerDocument = this;
  }
  querySelectorAll(selector: string) {
    return this.body.querySelectorAll(selector);
  }
  querySelector(selector: string) {
    return this.body.querySelector(selector);
  }
  elementsFromPoint(x: number, y: number) {
    return [...this.body.descendants()]
      .reverse()
      .filter(
        (el) =>
          el.isConnected &&
          el.style.display !== "none" &&
          el.style.visibility !== "hidden" &&
          el.rect.left <= x &&
          el.rect.right > x &&
          el.rect.top <= y &&
          el.rect.bottom > y,
      );
  }
}

const fakeHTMLElement = (element: ElementDouble) => element as unknown as HTMLElement;
const layerMarker = "[data-desktop-focus-layer]";

function withDocument(run: (doc: DocumentDouble) => void) {
  const doc = new DocumentDouble();
  const globals = {
    document: doc,
    Element: ElementDouble,
    HTMLElement: ElementDouble,
    getComputedStyle: (element: ElementDouble) => element.style,
  };
  const originals = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  try {
    for (const [key, value] of Object.entries(globals))
      Object.defineProperty(globalThis, key, { value, configurable: true });
    run(doc);
  } finally {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}
const control = (name: string, rect: HintRect, selectors = ["button"]) =>
  new ElementDouble(name, rect, selectors);
function layer(name: string, rect: HintRect, kind: "modal" | "popup") {
  const root = new ElementDouble(name, rect, [
    layerMarker,
    kind === "modal" ? "[role='dialog']" : "[role='menu']",
  ]);
  root.attrs.set("data-desktop-focus-layer", name);
  const entry: DesktopFocusLayerEntry = { id: name, kind, label: name };
  return { root, entry };
}
function collect(doc: DocumentDouble) {
  const runtimeDoc = doc as unknown as Document;
  return collectSpatialHints(resolveSpatialHintPlane(runtimeDoc), runtimeDoc);
}
function names(hints: ReturnType<typeof collect>) {
  return hints.map(({ element }) => (element as unknown as ElementDouble).name);
}

test("modal hard wall excludes the background and covered lower dialogs, even outside the backdrop", () => {
  withDocument((doc) => {
    const lower = layer("lower", box(30, 20, 150, 120), "modal");
    const top = layer("top", box(200, 200, 400, 280), "modal");
    const background = control("background", box(10, 300, 80, 30));
    doc.body.append(background, lower.root, top.root);
    lower.root.append(control("lower action", box(50, 40, 50, 30)));
    top.root.append(control("inside top", box(220, 220, 70, 30)));
    pushDesktopFocusLayer(lower.entry);
    pushDesktopFocusLayer(top.entry);
    try {
      assert.deepEqual(names(collect(doc)), ["inside top"]);
      const nested = layer("nested", box(250, 250, 100, 80), "modal");
      top.root.append(nested.root);
      nested.root.append(control("nested action", box(260, 260, 60, 20)));
      assert.deepEqual(collect(doc), [], "unregistered nested wall fails closed");
      pushDesktopFocusLayer(nested.entry);
      try {
        assert.deepEqual(names(collect(doc)), ["nested action"]);
      } finally {
        removeDesktopFocusLayer(nested.entry.id);
        nested.root.isConnected = false;
      }
      // A not-yet-resolved modal must never silently fall back to the host.
      const pending: DesktopFocusLayerEntry = { id: "pending", kind: "modal", label: "Pending" };
      pushDesktopFocusLayer(pending);
      try {
        assert.deepEqual(collect(doc), []);
      } finally {
        removeDesktopFocusLayer(pending.id);
      }
      assert.equal(spatialHintStillVisible(fakeHTMLElement(background)), false);
    } finally {
      removeDesktopFocusLayer(top.entry.id);
      removeDesktopFocusLayer(lower.entry.id);
    }
  });
});

test("popup labels its own rows and exposed host controls, but not covered host controls", () => {
  withDocument((doc) => {
    const popup = layer("popup", box(120, 20, 200, 180), "popup");
    const outside = control("outside", box(10, 20, 70, 30));
    const covered = control("covered", box(140, 45, 90, 30));
    const partial = control("partial", box(90, 145, 90, 35));
    doc.body.append(outside, covered, partial, popup.root);
    popup.root.append(control("popup row", box(130, 30, 170, 32), ["[role='menuitem']"]));
    pushDesktopFocusLayer(popup.entry);
    try {
      const hints = collect(doc);
      assert.deepEqual(new Set(names(hints)), new Set(["outside", "partial", "popup row"]));
      for (const hint of hints) {
        assert.equal(
          hint.dismissPopup,
          !popup.root.contains(hint.element as unknown as ElementDouble),
        );
      }
      assert(
        hints
          .find((hint) => hint.element === fakeHTMLElement(partial))
          ?.points.every(({ x }) => x < 120),
      );
      assert.equal(spatialHintStillVisible(fakeHTMLElement(covered)), false);
    } finally {
      removeDesktopFocusLayer(popup.entry.id);
    }
  });
});

test("a portaled popup over a modal shares only that modal's host plane", () => {
  withDocument((doc) => {
    const modal = layer("modal", box(100, 100, 400, 400), "modal");
    const popup = layer("portaled", box(300, 220, 100, 160), "popup");
    doc.body.append(control("background", box(10, 10, 60, 20)), modal.root, popup.root);
    modal.root.append(control("modal control", box(120, 120, 80, 30)));
    popup.root.append(control("popup control", box(310, 230, 70, 30)));
    pushDesktopFocusLayer(modal.entry);
    pushDesktopFocusLayer(popup.entry);
    try {
      const hints = collect(doc);
      assert.deepEqual(new Set(names(hints)), new Set(["modal control", "popup control"]));
      assert.equal(
        hints.find((h) => h.element === fakeHTMLElement(modal.root.children[0]!))?.dismissPopup,
        true,
      );
      assert.equal(
        hints.find((h) => h.element === fakeHTMLElement(popup.root.children[0]!))?.dismissPopup,
        false,
      );
    } finally {
      removeDesktopFocusLayer(popup.entry.id);
      removeDesktopFocusLayer(modal.entry.id);
    }
  });
});

test("base collector clips scrolled/hidden/disabled controls and deduplicates wrapper hits", () => {
  withDocument((doc) => {
    const scroll = control("scroll", box(0, 40, 300, 60), []);
    scroll.style.overflowY = "auto";
    doc.body.append(scroll);
    scroll.append(
      control("visible", box(10, 45, 70, 20)),
      control("scrolled away", box(10, 120, 70, 20)),
      control("part visible", box(10, 90, 70, 30)),
    );
    const disabled = control("disabled", box(400, 100, 50, 30), ["button", ":disabled"]);
    const hidden = control("hidden", box(400, 140, 50, 30), ["button", "[aria-hidden='true']"]);
    const wrapper = control("wrapper", box(400, 200, 100, 30), ["[role='button']"]);
    doc.body.append(disabled, hidden, wrapper);
    wrapper.append(control("real control", wrapper.rect));
    const row = control("row", box(400, 300, 130, 40), ["[data-desktop-item]"]);
    doc.body.append(row);
    row.append(control("independent child", box(490, 305, 30, 30)));
    const hints = collect(doc);
    assert.deepEqual(
      new Set(names(hints)),
      new Set(["visible", "part visible", "real control", "row", "independent child"]),
    );
    assert.equal(
      hints.find((h) => h.element === fakeHTMLElement(scroll.children[2]!))?.rect.bottom,
      100,
    );
    disabled.selectors.splice(disabled.selectors.indexOf(":disabled"), 1);
    assert.equal(spatialHintStillVisible(fakeHTMLElement(disabled)), true);
  });
});

test("composite row labels activate the primary inner action from the row's leading rail", () => {
  withDocument((doc) => {
    const row = control("tool wrapper", box(35, 40, 300, 40), ["[data-desktop-item]"]);
    const tool = control("open tool", box(45, 48, 240, 24), ["[role='button']"]);
    const stop = control("stop", box(297, 48, 24, 24));
    doc.body.append(row);
    row.append(tool, stop);

    // Explicit widget toggles can be narrower than their cards.
    const widget = control("widget wrapper", box(35, 100, 300, 90), ["[data-desktop-item]"]);
    const toggle = control("open widget", box(55, 106, 80, 22), [
      "[role='button']",
      "[data-desktop-widget-toggle]",
    ]);
    doc.body.append(widget);
    widget.append(toggle);

    // A noncompact leading title in a pending/reasoning wrapper is primary
    // even when it covers less than half of the row.
    const pending = control("pending wrapper", box(35, 200, 300, 40), ["[data-desktop-item]"]);
    const edit = control("pending primary", box(45, 206, 110, 24));
    doc.body.append(pending);
    pending.append(edit);

    // A sidebar row with its own click semantics and a compact overflow
    // action retains both controls, not just the overflow action.
    const session = control("session", box(35, 250, 300, 32), [
      "[data-desktop-item]",
      "[role='button']",
    ]);
    const menu = control("session menu", box(301, 252, 28, 28));
    doc.body.append(session);
    session.append(menu);

    // An exact-sized primary may own every sampled hit, so the row wrapper
    // itself never enters the visible hit list. Still anchor at the row.
    const full = control("full wrapper", box(35, 300, 300, 32), ["[data-desktop-item]"]);
    const button = control("full primary", full.rect);
    doc.body.append(full);
    full.append(button);
    const nested = control("nested row", box(35, 350, 300, 44), ["[data-desktop-item]"]);
    const shell = control("nested role wrapper", box(39, 354, 292, 36), ["[role='button']"]);
    const real = control("nested primary", box(44, 359, 282, 26));
    doc.body.append(nested);
    nested.append(shell);
    shell.append(real);

    const hints = collect(doc);
    assert.deepEqual(
      new Set(names(hints)),
      new Set([
        "open tool",
        "stop",
        "open widget",
        "pending primary",
        "session",
        "session menu",
        "full primary",
        "nested primary",
      ]),
    );
    for (const [element, owner] of [
      [tool, row],
      [toggle, widget],
      [edit, pending],
      [session, session],
      [button, full],
      [real, nested],
    ] as const) {
      const hint = hints.find((h) => h.element === fakeHTMLElement(element))!;
      assert.deepEqual(hint.rowRect, owner.rect);
      assert.deepEqual(hint.rect, element.rect);
    }
    assert.equal(hints.find((h) => h.element === fakeHTMLElement(stop))?.rowRect, undefined);
    assert.equal(hints.find((h) => h.element === fakeHTMLElement(menu))?.rowRect, undefined);
    activateSpatialHint(hints.find((h) => h.element === fakeHTMLElement(tool))!.element);
    assert.equal(tool.clicks, 1, "pick the real action, not the focus-only row wrapper");
    assert.equal(row.clicks, 0);

    tool.selectors.push(":disabled");
    assert(
      names(collect(doc)).includes("tool wrapper"),
      "an unavailable primary cannot suppress the row",
    );
  });
});

test("ignored subtrees and passive status instruments never become hint targets", () => {
  withDocument((doc) => {
    const format = control("formatting micro strip", box(5, 20, 200, 24), [
      "[data-spatial-hint='ignore']",
    ]);
    const bold = control("bold", box(10, 21, 24, 22));
    const ignored = control("ignored button", box(220, 20, 26, 24), [
      "button",
      "[data-spatial-hint='ignore']",
    ]);
    const status = control("status", box(0, 560, 800, 40), ["[data-desktop-status-line]"]);
    const quota = control("quota", box(400, 568, 110, 24));
    const command = control("command trigger", box(10, 568, 24, 24));
    const answerSlot = control("answer slot", box(540, 568, 80, 24), [
      "[data-desktop-answer-slot]",
    ]);
    const answer = control("answer", answerSlot.rect);
    const sync = control("sync slot", box(650, 568, 80, 24), ["[data-desktop-sync-slot]"]);
    const retry = control("retry", sync.rect);
    const send = control("send", box(700, 520, 80, 24));
    doc.body.append(format, ignored, status, send);
    format.append(bold);
    status.append(quota, command, answerSlot, sync);
    answerSlot.append(answer);
    sync.append(retry);
    assert.deepEqual(new Set(names(collect(doc))), new Set(["send", "answer", "retry"]));
    for (const hidden of [bold, ignored, quota, command])
      assert.equal(spatialHintStillVisible(fakeHTMLElement(hidden)), false);
  });
});

test("pane hints are fallbacks only and tab markers still use corner anchoring", () => {
  withDocument((doc) => {
    const populated = control("populated", box(10, 45, 300, 400), ["[data-desktop-pane]"]);
    const empty = control("empty", box(320, 45, 250, 400), ["[data-desktop-pane]"]);
    const outer = control("outer", box(600, 45, 160, 400), ["[data-desktop-pane]"]);
    const inner = control("inner", box(610, 55, 130, 380), ["[data-desktop-pane]"]);
    const tab = control("tab", box(10, 5, 100, 26), ["[role='tab']", "[data-desktop-item]"]);
    doc.body.append(tab, populated, empty, outer);
    populated.append(control("editor", box(30, 65, 260, 200), ["[contenteditable='true']"]));
    empty.append(
      control("disabled", box(345, 70, 60, 25), ["button", ":disabled"]),
      control("ignored", box(345, 100, 60, 25), ["button", "[data-spatial-hint='ignore']"]),
    );
    outer.append(inner);
    const hints = collect(doc);
    assert.deepEqual(new Set(names(hints)), new Set(["tab", "editor", "empty", "inner"]));
    assert.equal(hints.find((h) => h.element === fakeHTMLElement(tab))?.rowRect, undefined);
  });
});

function hintAt(label: string, rect: HintRect, rowRect?: HintRect): SpatialHint {
  return {
    label,
    element: fakeHTMLElement(control(label, rect)),
    rect,
    points: [
      {
        x: rect.left + Math.min(4, (rect.right - rect.left) / 2),
        y: rect.top + Math.min(4, (rect.bottom - rect.top) / 2),
      },
    ],
    dismissPopup: false,
    ...(rowRect ? { rowRect } : {}),
  };
}

test("dense bars nudge in two dimensions without intersecting or leaving the viewport", () => {
  const view = box(0, 0, 800, 600);
  const targets = spatialHintLabels(100).map((label, i) =>
    hintAt(label, box(i < 80 ? 4 + (i % 20) * 6 : 785, i < 80 ? 3 : 590, 15, 10)),
  );
  for (const scale of [0.8, 1, 1.45]) {
    const layout = layoutSpatialHints(targets, view, scale, 572);
    assert.equal(layout.hints.length, targets.length);
    assert.deepEqual(
      layoutSpatialHints(targets, view, scale, 572),
      layout,
      "deterministic snapshot",
    );
    const rects = [layout.hud, ...layout.hints.map(({ badge }) => badge)];
    for (const [i, rect] of rects.entries()) {
      assert(rect.left >= view.left && rect.top >= view.top);
      assert(rect.right <= view.right && rect.bottom <= view.bottom);
      for (const other of rects.slice(i + 1)) {
        assert(
          rect.right + 3 <= other.left ||
            other.right + 3 <= rect.left ||
            rect.bottom + 3 <= other.top ||
            other.bottom + 3 <= rect.top,
          "keycaps and HUD need a real three-pixel gap",
        );
      }
    }
    assert(new Set(layout.hints.map(({ badge }) => badge.top)).size > 2);
  }
  assert.equal(
    layoutSpatialHints(targets, box(0, 0, 8, 8), 1).hints.length,
    0,
    "no hidden or overlapping labels when the viewport cannot fit a cap",
  );
});

test("mixed one/two-letter list badges align with the row edge instead of its inner hit owner", () => {
  const view = box(0, 0, 800, 600);
  const targets = [
    hintAt("a", box(145, 106, 150, 26), box(100, 100, 300, 38)),
    hintAt("na", box(185, 146, 150, 26), box(100, 140, 300, 38)),
    hintAt("ns", box(8, 10, 24, 22)),
  ];
  const { hints } = layoutSpatialHints(targets, view, 1);
  assert.equal(hints[0]!.badge.left, 97);
  assert.equal(hints[1]!.badge.left, 97);
  assert.equal(hints[0]!.badge.top, 106);
  assert.equal(hints[1]!.badge.top, 146);
  assert.equal(hints[2]!.badge.left, 5);
  assert.equal(hints[2]!.badge.top, 2);
});

test("toolbar anchoring stays on the leading edge despite splitter hit slop, but respects a popup", () => {
  const control = hintAt("a", box(200, 40, 200, 30));
  const points = [
    { x: 300, y: 44 },
    { x: 300, y: 55 },
  ];
  const { hints } = layoutSpatialHints([{ ...control, points }], box(0, 0, 800, 600), 1);
  assert.deepEqual(hints[0]!.badge, box(197, 32, 18, 16));
  const outside = layoutSpatialHints(
    [{ ...control, points, dismissPopup: true }],
    box(0, 0, 800, 600),
    1,
  );
  assert.deepEqual(outside.hints[0]!.badge, box(293, 32, 18, 16));
});

test("the HUD uses free status line space without covering controls, and falls back on narrow bars", () => {
  const view = box(0, 0, 800, 600);
  const statusHud = layoutSpatialHints([], view, 1, 572, box(250, 572, 300, 28)).hud;
  assert.deepEqual(statusHud, box(322, 574, 156, 24));
  const fallback = layoutSpatialHints([], view, 1, 572, box(300, 572, 60, 28)).hud;
  assert.deepEqual(fallback, box(322, 542, 156, 24));
});

test("overlay renders uppercase hot/outer caps, immediate spotlight narrowing and bounded previews", () => {
  const labels = ["a", "s", "na", "ns", "nd", "nf", "za"];
  const layout = layoutSpatialHints(
    labels.map((label, i) => hintAt(label, box(20, 20 + 40 * i, 200, 30))),
    box(0, 0, 800, 600),
    1,
  );
  const render = (prefix: string) =>
    renderToStaticMarkup(createElement(SpatialHintOverlayView, { reading: { ...layout, prefix } }));
  const initial = render("");
  assert.match(initial, /data-desktop-spatial-hint="a" data-hint-tier="hot"[^>]*>A</);
  assert.match(initial, /data-desktop-spatial-hint="na" data-hint-tier="outer"[^>]*>NA</);
  assert.match(initial, /data-hint-match-count="7"/);
  assert.match(initial, /data-hint-veil=""/);
  assert.match(initial, /text-transform:uppercase/);
  assert.match(initial, /font-variant-numeric:tabular-nums/);
  assert.match(initial, /background-color:var\(--cb-text-primary\)/);
  assert.match(initial, /background-color:var\(--cb-accent-solid\)/);
  assert.match(initial, /var\(--cb-accent-focusHalo\)/);
  assert.equal([...initial.matchAll(/data-hint-preview="/g)].length, 0);

  const narrow = render("n");
  assert.match(
    narrow,
    /data-desktop-spatial-hint="a" data-hint-tier="hot" data-hint-match="false"/,
  );
  assert.match(
    narrow,
    /data-desktop-spatial-hint="na" data-hint-tier="outer" data-hint-match="true" data-hint-spotlight="true"[^>]*><span data-hint-typed="">N<\/span>A</,
  );
  assert.match(narrow, /data-hint-match-count="4"/);
  assert.match(narrow, /\[data-hint-match='false'\]\{opacity:0;[^}]*transform:scale\(0\.88\)/);
  assert.match(narrow, /opacity:0\.45/);
  assert.match(narrow, /90ms/);
  assert.deepEqual(
    [...narrow.matchAll(/data-hint-preview="([^"]+)"/g)].map((m) => m[1]),
    ["na", "ns", "nd", "nf"],
  );
  assert.match(
    narrow,
    /data-hint-preview="na"[^>]*style="left:20px;top:100px;width:200px;height:30px"/,
  );
  assert.match(narrow, /border:1px solid var\(--cb-border-focus\)/);

  const many = layoutSpatialHints(
    [..."asdfghjkl"].map((key, i) => hintAt("n" + key, box(10, 30 * i, 200, 28))),
    box(0, 0, 800, 600),
    1,
  );
  const broad = renderToStaticMarkup(
    createElement(SpatialHintOverlayView, {
      reading: { ...many, prefix: "n" },
    }),
  );
  assert.match(broad, /data-hint-match-count="9"/);
  assert.equal([...broad.matchAll(/data-hint-preview="/g)].length, 0);
});

test("focus-only inputs and panes do not get a click; interactive rows/buttons focus and activate", () => {
  withDocument((doc) => {
    const input = control("input", box(10, 10, 50, 20), [
      "input:not([type='button']):not([type='submit']):not([type='reset']):not([type='checkbox']):not([type='radio']):not([type='color']):not([type='file'])",
    ]);
    const pane = control("pane", box(70, 10, 100, 100), ["[data-desktop-pane]"]);
    const button = control("button", box(10, 40, 50, 20));
    doc.body.append(input, pane, button);
    for (const el of [input, pane, button]) {
      activateSpatialHint(fakeHTMLElement(el));
      assert.equal(doc.activeElement, el);
    }
    assert.equal(input.clicks, 0);
    assert.equal(pane.clicks, 0);
    assert.equal(button.clicks, 1);
  });
});

test("surface gs reads physical shortcut keys but yields to inputs, Insert, composition and exclusive layers", () => {
  withDocument((doc) => {
    const chrome = control("chrome", box(10, 10, 30, 20));
    const text = control("text", box(40, 10, 100, 20), ["input"]);
    doc.body.append(chrome, text);
    const chord = createSpatialGChord();
    const workspace = { mode: "normal" as const, selectedSplitter: null };
    function key(code: string, target = chrome, extra = {}) {
      return {
        code,
        target,
        key: "Process",
        keyCode: 229,
        timeStamp: 1,
        metaKey: false,
        altKey: false,
        ctrlKey: false,
        shiftKey: false,
        isComposing: false,
        defaultPrevented: false,
        repeat: false,
        ...extra,
      } as unknown as KeyboardEvent;
    }
    const observe = (event: KeyboardEvent) => observeSpatialHintG(event, workspace, chord);
    assert.equal(observe(key("KeyG")), false);
    assert.equal(observe(key("KeyS")), true);
    assert.equal(observe(key("KeyG", text)), false);
    assert.equal(observe(key("KeyS", text)), false);
    assert.equal(observe(key("KeyG", chrome, { isComposing: true })), false);
    assert.equal(observe(key("KeyS")), false);
    assert.equal(observe(key("KeyG")), false);
    assert.equal(
      observeSpatialHintG(key("KeyS"), { mode: "insert", selectedSplitter: null }, chord),
      false,
    );
    const popup: DesktopFocusLayerEntry = { id: "popup", kind: "popup", label: "Popup" };
    pushDesktopFocusLayer(popup);
    try {
      assert.equal(observe(key("KeyG")), false);
      assert.equal(observe(key("KeyS")), false);
    } finally {
      removeDesktopFocusLayer(popup.id);
    }
  });
});

test("HINT projects the live prefix and cancel/back hints, not covered workspace mode/count", () => {
  const layer: DesktopFocusLayerEntry = {
    id: SPATIAL_HINT_LAYER_ID,
    kind: "popup",
    label: "HINT",
    subLabel: "M",
    hints: SPATIAL_HINT_KEYS,
  };
  pushDesktopFocusLayer(layer);
  try {
    const reading = desktopStatusLineLayerReading(layer, { armed: false, typed: "" })!;
    assert.equal(reading.modeLabel, "HINT");
    const html = renderToStaticMarkup(
      createElement(DesktopStatusLineView, {
        focusLayer: layer,
        modeLabel: reading.modeLabel,
        modeTooltip: reading.modeTooltip,
        paneLabel: reading.paneLabel,
        hints: SPATIAL_HINT_KEYS,
        countPrefix: "7",
        allHighPriority: true,
        syncLabel: "LIVE",
        syncColor: "success.main",
        syncTooltip: "Connected",
        syncLive: true,
      }),
    );
    assert.match(html, /data-desktop-hint-mode="true"/);
    assert.match(html, /data-desktop-showcmd[^>]*>M_/);
    assert.match(html, /Cancel/);
    assert.doesNotMatch(html, /data-desktop-showcmd[^>]*>7_/);
  } finally {
    removeDesktopFocusLayer(layer.id);
  }
});
