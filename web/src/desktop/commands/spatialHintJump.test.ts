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
    subLabel: "m",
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
    assert.match(html, /data-desktop-showcmd[^>]*>m_/);
    assert.match(html, /Cancel/);
    assert.doesNotMatch(html, /data-desktop-showcmd[^>]*>7_/);
  } finally {
    removeDesktopFocusLayer(layer.id);
  }
});
