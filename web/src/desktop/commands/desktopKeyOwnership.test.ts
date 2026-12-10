import { test } from "bun:test";
import { strict as assert } from "node:assert";
import {
  canonicalKeyName,
  desktopClaims,
  DESKTOP_EXCLUSIVE_LAYER_SELECTOR,
  exclusiveLayers,
  isBrowserChord,
  isKeyOwnedElsewhere,
  layerAbove,
  regionClaimsKey,
} from "./desktopKeyOwnership";

// Minimal local DOM doubles: preserve the other suites' globals.
class TestElement {
  parentElement: TestElement | null = null;
  readonly children: TestElement[] = [];
  readonly attrs = new Map<string, string>();
  constructor(
    readonly index: number,
    readonly selectors: string[] = [],
  ) {}
  matches(selector: string): boolean {
    return selector.split(",").some((part) => this.selectors.includes(part.trim()));
  }
  closest(selector: string): TestElement | null {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }
  querySelector(selector: string): TestElement | null {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }
  getAttribute(key: string): string | null {
    return this.attrs.get(key) ?? null;
  }
  hasAttribute(key: string): boolean {
    return this.attrs.has(key);
  }
  contains(node: TestElement): boolean {
    return node === this || (!!node.parentElement && this.contains(node.parentElement));
  }
  compareDocumentPosition(node: TestElement): number {
    return node.index > this.index ? 4 : 2;
  }
}
function withDom(layers: TestElement[], run: () => void): void {
  const global = globalThis as Record<string, unknown>;
  const keys = ["Element", "Node", "document", "getComputedStyle"];
  const saved = keys.map((key) => Object.getOwnPropertyDescriptor(global, key));
  try {
    global.Element = TestElement;
    global.Node = { DOCUMENT_POSITION_FOLLOWING: 4 };
    global.document = { querySelectorAll: () => layers, activeElement: null };
    global.getComputedStyle = () => ({ visibility: "visible", display: "block" });
    run();
  } finally {
    keys.forEach((key, index) => {
      const descriptor = saved[index];
      if (descriptor) Object.defineProperty(global, key, descriptor);
      else Reflect.deleteProperty(global, key);
    });
  }
}
function event(
  key: string,
  target: TestElement | null = null,
  patch: Partial<KeyboardEvent> = {},
): KeyboardEvent {
  return {
    key,
    code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
    keyCode: 0,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    isComposing: false,
    target,
    ...patch,
  } as unknown as KeyboardEvent;
}

test("canonical claim spelling matches event aliases, preserves Vim case and de-duplicates", () => {
  for (const [key, name] of [
    ["Escape", "Esc"],
    ["Esc", "Esc"],
    [" ", "Space"],
    ["Spacebar", "Space"],
    ["Return", "Enter"],
    ["↵", "Enter"],
    ["G", "G"],
    ["g", "g"],
  ]) {
    assert.equal(canonicalKeyName(key!), name);
  }
  assert.equal(
    desktopClaims("Escape", "Esc", false, " ", "Space", "Return", "Enter", "G", "g"),
    "Esc Space Enter G g",
  );
  assert.equal(desktopClaims(false, null, undefined), undefined);
});

test("owned bare keys yield to their region; app keys pass unless declared", () => {
  const region = new TestElement(1, ["[data-desktop-keys='own']", "[data-desktop-claims]"]);
  region.attrs.set("data-desktop-claims", "Esc [ G");
  const child = new TestElement(2);
  child.parentElement = region;
  withDom([], () => {
    assert.equal(isKeyOwnedElsewhere(event("j", child)), true);
    assert.equal(isKeyOwnedElsewhere(event("j", child, { ctrlKey: true })), false);
    assert.equal(
      isKeyOwnedElsewhere(event("j", child), { owner: region as unknown as Element }),
      false,
    );
    assert.equal(
      isKeyOwnedElsewhere(event(" ", child, { code: "Space" }), { appLevelKey: "Space" }),
      false,
    );
    assert.equal(isKeyOwnedElsewhere(event("Escape", child), { appLevelKey: "Esc" }), true);
    assert.equal(
      isKeyOwnedElsewhere(event("[", child, { code: "BracketLeft" }), { appLevelKey: "[" }),
      true,
    );
    assert.equal(regionClaimsKey(child as unknown as EventTarget, "g"), false);
    assert.equal(regionClaimsKey(child as unknown as EventTarget, "G"), true);
  });
});

test("IME and focused text beat every app-level key; modified prefix may enter an idle field", () => {
  const field = new TestElement(1, ["input"]);
  withDom([], () => {
    assert.equal(isKeyOwnedElsewhere(event("j", field)), true);
    assert.equal(isKeyOwnedElsewhere(event("k", field, { metaKey: true })), false);
    assert.equal(
      isKeyOwnedElsewhere(event("k", field, { metaKey: true }), { yieldChordsInText: true }),
      true,
    );
    assert.equal(
      isKeyOwnedElsewhere(event(" ", field, { code: "Space", isComposing: true }), {
        appLevelKey: "Space",
      }),
      true,
    );
    assert.equal(
      isKeyOwnedElsewhere(event("Process", field, { code: "KeyJ", keyCode: 229 })),
      true,
    );
  });
});

test("exclusive layer ownership: lower modal, top modal, own nested popup and hidden layers", () => {
  assert.ok(DESKTOP_EXCLUSIVE_LAYER_SELECTOR.includes("[data-ui-exclusive-layer]"));
  const underlying = new TestElement(1, ["[role='dialog']"]);
  const top = new TestElement(2, ["[data-ui-exclusive-layer]"]);
  const popup = new TestElement(3, ["[role='menu']"]);
  popup.parentElement = top;
  const hidden = new TestElement(4, ["[role='dialog']", "[hidden]"]);
  const target = new TestElement(5);
  target.parentElement = top;
  withDom([underlying, top, popup, hidden], () => {
    assert.equal(isKeyOwnedElsewhere(event("Escape", target)), true);
    assert.equal(layerAbove(underlying as unknown as Element), true);
    assert.equal(layerAbove(top as unknown as Element), true);
    assert.equal(layerAbove(top as unknown as Element, "subtree"), false);
    assert.equal(
      isKeyOwnedElsewhere(event("Escape", target), {
        owner: top as unknown as Element,
        ownsDescendantLayers: true,
      }),
      false,
    );
  });
});

test("covered dialogs and inline menu lists do not shadow the active modal", () => {
  const covered = new TestElement(1, ["[role='dialog']", "[aria-hidden='true']"]);
  const dialog = new TestElement(2, ["[role='dialog']"]);
  const inline = new TestElement(3, ["[role='menu']"]);
  inline.parentElement = dialog;
  const popupRoot = new TestElement(4, [".MuiPopover-root"]);
  const menu = new TestElement(5, ["[role='menu']"]);
  menu.parentElement = popupRoot;
  withDom([covered, dialog, inline], () => {
    assert.deepEqual(exclusiveLayers(), [dialog]);
    assert.equal(layerAbove(dialog as unknown as Element), false);
  });
  withDom([covered, dialog, inline, popupRoot, menu], () => {
    assert.deepEqual(exclusiveLayers(), [dialog, popupRoot, menu]);
    assert.equal(layerAbove(dialog as unknown as Element), true);
  });
});

test("Ctrl-[ ends a legacy dialog's field edit but preserves workspace history keys", () => {
  const dialog = new TestElement(1, ["[role='dialog']"]);
  const field = new TestElement(2, ["input"]);
  const own = new TestElement(3, ["[data-desktop-modal-keys='own']"]);
  field.parentElement = dialog;
  dialog.children.push(field);
  const ctrlBracket = event("[", field, { code: "BracketLeft", ctrlKey: true });
  withDom([], () => {
    assert.equal(isBrowserChord(ctrlBracket, { mac: false }), false);
    dialog.children.push(own);
    assert.equal(isBrowserChord(ctrlBracket, { mac: false }), true);
    field.parentElement = null;
    assert.equal(isBrowserChord(ctrlBracket, { mac: false }), true);
  });
});

test("Ctrl-[ is scoped to palette Insert and widget fields, not their Normal cursor or workspace", () => {
  const palette = new TestElement(1, ["[data-desktop-palette]"]);
  const insert = new TestElement(2, ["[data-ui-fuzzy-mode='insert']"]);
  insert.parentElement = palette;
  const search = new TestElement(3, ["input"]);
  search.parentElement = insert;
  const form = new TestElement(4, ["[data-desktop-keys='own']"]);
  const host = new TestElement(5, ["[data-ui-widget-field]"]);
  host.parentElement = form;
  const note = new TestElement(6, ["textarea"]);
  note.parentElement = host;
  const ctrlBracket = (target: TestElement) =>
    event("[", target, { code: "BracketLeft", ctrlKey: true });
  withDom([], () => {
    assert.equal(isBrowserChord(ctrlBracket(search), { mac: false }), false);
    assert.equal(isBrowserChord(ctrlBracket(note), { mac: false }), false);
    assert.equal(isBrowserChord(ctrlBracket(search), { mac: false, normal: true }), true);
    assert.equal(isBrowserChord(ctrlBracket(insert), { mac: false }), true);
    assert.equal(isBrowserChord(ctrlBracket(host), { mac: false }), true);
    assert.equal(isBrowserChord(ctrlBracket(form), { mac: false }), true);
    search.parentElement = palette;
    assert.equal(isBrowserChord(ctrlBracket(search), { mac: false }), true);
    host.parentElement = null;
    assert.equal(isBrowserChord(ctrlBracket(note), { mac: false }), true);
    assert.equal(
      isBrowserChord(event("[", note, { code: "BracketLeft", metaKey: true }), { mac: true }),
      true,
    );
  });
});

test("browser shortcuts pass through, except intentional Ctrl Vim motion only outside macOS Normal", () => {
  for (const key of ["r", "w", "t", "n", "f", "p", "o", "1", "-", ","]) {
    assert.equal(isBrowserChord(event(key, null, { metaKey: true }), { mac: true }), true, key);
  }
  assert.equal(isBrowserChord(event("Escape", null, { shiftKey: true }), { mac: false }), true);
  assert.equal(isBrowserChord(event("Tab", null, { ctrlKey: true }), { mac: true }), true);
  assert.equal(isBrowserChord(event("k", null, { metaKey: true }), { mac: true }), false);
  assert.equal(isBrowserChord(event("k", null, { altKey: true }), { mac: false }), false);
  assert.equal(isBrowserChord(event("k", null, { ctrlKey: true }), { mac: false }), true);
  assert.equal(
    isBrowserChord(event("h", null, { ctrlKey: true }), { mac: false, normal: false }),
    true,
  );
  for (const key of ["d", "u", "f", "b", "h", "j", "k", "l"]) {
    assert.equal(
      isBrowserChord(event(key, null, { ctrlKey: true }), { mac: false, normal: true }),
      false,
    );
  }
  assert.equal(
    isBrowserChord(event("-", null, { code: "Minus", ctrlKey: true }), { mac: true }),
    false,
  );
  assert.equal(
    isBrowserChord(event("-", null, { code: "Minus", ctrlKey: true }), { mac: false }),
    true,
  );
  assert.equal(
    isBrowserChord(event("-", null, { code: "Minus", altKey: true }), { mac: false }),
    false,
  );
  assert.equal(
    isBrowserChord(event("p", null, { ctrlKey: true, shiftKey: true }), { mac: false }),
    false,
  );
});

test("legacy keycap layer gate scopes caps to the actual top exclusive layer", async () => {
  const { desktopKeycapLayerLive } = await import("./desktopLayerState");
  const base = new TestElement(1);
  const modal = new TestElement(2, ["[role='dialog']"]);
  const cap = new TestElement(3);
  cap.parentElement = modal;
  assert.equal(desktopKeycapLayerLive(null, base as unknown as Element), true);
  assert.equal(
    desktopKeycapLayerLive(modal as unknown as Element, base as unknown as Element),
    false,
  );
  assert.equal(
    desktopKeycapLayerLive(modal as unknown as Element, cap as unknown as Element),
    true,
  );
});

test("message jump and lineage letters never consume browser chords", () => {
  for (const key of ["m", "M", "t", "T"]) {
    assert.equal(isBrowserChord(event(key, null, { metaKey: true }), { mac: true }), true);
  }
});

test("hidden and disconnected layers skip computed style and geometry", () => {
  const hidden = new TestElement(1, ["[hidden]"]);
  const inline = Object.assign(new TestElement(2), { style: { display: "none" } });
  const detached = Object.assign(new TestElement(3), { isConnected: false });
  const visible = new TestElement(4);
  let styles = 0;
  let rects = 0;
  for (const layer of [hidden, inline, detached, visible]) {
    Object.assign(layer, {
      getClientRects: () => {
        rects++;
        return [{}];
      },
    });
  }
  withDom([hidden, inline, detached, visible], () => {
    globalThis.getComputedStyle = (() => {
      styles++;
      return { display: "block", visibility: "visible" };
    }) as typeof getComputedStyle;
    assert.deepEqual(exclusiveLayers(), [visible]);
    assert.equal(styles, 1);
    assert.equal(rects, 1);
  });
});

test("[PERF-CI-09] layer observer ignores ordinary content mutations but tracks candidate ancestors and marker removal", async () => {
  const { layerMutation } = await import("./desktopLayerState");
  const parent = new TestElement(1);
  const layer = new TestElement(2, ["[role='dialog']"]);
  const content = new TestElement(3);
  layer.parentElement = parent;
  parent.children.push(layer);
  content.parentElement = layer;
  layer.children.push(content);
  const candidates = [layer] as unknown as Element[];
  const mutation = (target: TestElement) =>
    ({
      type: "attributes",
      target,
      attributeName: "class",
    }) as unknown as MutationRecord;
  withDom([], () => {
    assert.equal(layerMutation(mutation(content), candidates), false);
    assert.equal(layerMutation(mutation(parent), candidates), true);
    layer.selectors.length = 0;
    assert.equal(layerMutation(mutation(layer), candidates), true);
  });
});
