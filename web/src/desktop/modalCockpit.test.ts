import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Keycap } from "../ui/primitives/Keycap";
import { uiFocusItemBoxShadow } from "../ui/primitives/focusStyles";
import { focusLayerStore, type FocusLayerEntry } from "../ui/primitives/KeyScope";
import { uiTokenReferences } from "../ui/tokens/designTokens";
import {
  ModalCockpitContext,
  modalCockpitReading,
  ModalStatusStrip,
  overlayFooterHints,
  type ModalCockpitFocus,
  type ModalCockpitReading,
} from "../ui/workbench/Overlay";
import {
  freshModalEscape,
  handleModalPaneMotion,
  modalItemPaint,
  modalPaneInDirection,
  modalPaneMotion,
  type ModalPaneLayout,
} from "./modalCockpit";
import { ModalPane } from "./modalCockpitViews";
import { clearNativeCompositionHold, installNativeCompositionTracker } from "./commands/keyIntent";
import { clearImeStatus } from "./vim/imeStatusStore";

function box(left: number, top: number, right: number, bottom: number) {
  return { left, top, right, bottom };
}

const WIDE: ModalPaneLayout[] = [
  { id: "agent", box: box(0, 0, 400, 250) },
  { id: "tools", box: box(0, 260, 400, 600) },
  { id: "context", box: box(410, 0, 810, 600) },
];

test("pane navigation follows the visible geometry rather than cycling the DOM", () => {
  expect(modalPaneInDirection(WIDE, "agent", "j")).toBe("tools");
  expect(modalPaneInDirection(WIDE, "tools", "k")).toBe("agent");
  expect(modalPaneInDirection(WIDE, "agent", "l")).toBe("context");
  expect(modalPaneInDirection(WIDE, "tools", "l")).toBe("context");
  expect(modalPaneInDirection(WIDE, "context", "h")).toBe("agent");
  expect(modalPaneInDirection(WIDE, "context", "l")).toBeNull();
  expect(modalPaneInDirection(WIDE, "agent", "k")).toBeNull();
  const stacked = WIDE.map((pane, i) => ({ ...pane, box: box(0, i * 210, 400, i * 210 + 200) }));
  expect(modalPaneInDirection(stacked, "tools", "j")).toBe("context");
  expect(modalPaneInDirection(stacked, "tools", "l")).toBeNull();
});

test("a compact launcher can provide a logical H/L order as a secondary route", () => {
  const panes = [
    { id: "filter", box: box(0, 0, 400, 30), order: 0 },
    { id: "scope", box: box(0, 40, 400, 70), order: 1 },
    { id: "results", box: box(0, 80, 400, 400), order: 2 },
  ];
  expect(modalPaneInDirection(panes, "filter", "l")).toBe("scope");
  expect(modalPaneInDirection(panes, "scope", "j")).toBe("results");
  expect(modalPaneInDirection(panes, "results", "h")).toBe("scope");
  expect(modalPaneInDirection(panes, "results", "l")).toBeNull();
  const grid = [
    { id: "search", box: box(0, 0, 400, 30), column: 0, row: 0 },
    { id: "list", box: box(0, 40, 400, 400), column: 1, row: 0 },
  ];
  expect(modalPaneInDirection(grid, "search", "l")).toBe("list");
  expect(modalPaneInDirection(grid, "list", "k")).toBe("search");
});

function stroke(code: string, overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    code, key: "Process", keyCode: 229, ctrlKey: true, metaKey: false, altKey: false,
    shiftKey: false, isComposing: false, repeat: false, target: null, ...overrides,
  } as KeyboardEvent;
}

test("exact Control motions are physical and yield every key during IME composition", () => {
  for (const direction of ["h", "j", "k", "l"] as const) {
    const code = `Key${direction.toUpperCase()}`;
    expect(modalPaneMotion(stroke(code))).toBe(direction);
    expect(modalPaneMotion(stroke(code, { isComposing: true }))).toBeNull();
    for (const modifiers of [{ ctrlKey: false }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      expect(modalPaneMotion(stroke(code, modifiers))).toBeNull();
    }
  }
  // The shared native tracker also owns the commit hold, even when
  // isComposing has already cleared on the physical chord.
  const doc = new EventTarget();
  installNativeCompositionTracker(doc as unknown as Document);
  try {
    doc.dispatchEvent(new Event("compositionstart"));
    expect(modalPaneMotion(stroke("KeyJ"))).toBeNull();
    doc.dispatchEvent(new Event("compositionend"));
    expect(modalPaneMotion(stroke("KeyJ"))).toBeNull();
  } finally {
    clearNativeCompositionHold();
    clearImeStatus();
  }
});

class PaneNode {
  readonly children: PaneNode[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attrs = new Map<string, string>();
  readonly isConnected = true;
  focusCalls = 0;
  constructor(readonly parentElement: PaneNode | null, readonly bounds = box(0, 0, 10, 10)) {
    parentElement?.children.push(this);
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => {
      const matches = [...part.matchAll(/\[([\w-]+)(?:='([^']*)')?\]/g)];
      return matches.length > 0 && matches.every(([, key, value]) =>
        this.attrs.has(key!) && (value === undefined || this.attrs.get(key!) === value));
    });
  }
  closest(selector: string): PaneNode | null {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }
  contains(other: PaneNode): boolean {
    return this === other || !!other.parentElement && this.contains(other.parentElement);
  }
  querySelectorAll(selector: string): PaneNode[] {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  getAttribute(key: string): string | null { return this.attrs.get(key) ?? null; }
  hasAttribute(key: string): boolean { return this.attrs.has(key); }
  getClientRects(): object[] { return [{}]; }
  getBoundingClientRect() { return this.bounds; }
  focus(): void { this.focusCalls++; }
  scrollIntoView(): void {}
}

function fixture() {
  const root = new PaneNode(null);
  root.attrs.set("data-desktop-focus-layer", "cockpit-probe");
  root.attrs.set("role", "dialog");
  root.attrs.set("aria-modal", "true");
  const panes = WIDE.map((layout) => {
    const pane = new PaneNode(root, layout.box);
    pane.attrs.set("data-modal-pane", layout.id);
    pane.attrs.set("data-desktop-claims", "h j k l");
    pane.dataset.modalPane = layout.id;
    pane.dataset.modalPaneEntry = "self";
    return pane;
  });
  const [agent, tools, context] = panes as [PaneNode, PaneNode, PaneNode];
  const search = new PaneNode(context);
  search.attrs.set("data-desktop-claims", "h j k l d u");
  return { root, agent, tools, context, search };
}

function withDom(run: () => void): void {
  const values = { Element: PaneNode, HTMLElement: PaneNode,
    getComputedStyle: () => ({ visibility: "visible", display: "block" }) };
  const saved = Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(values))
    Object.defineProperty(globalThis, key, { configurable: true, value });
  try { run(); }
  finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test("the shared dispatcher switches panes, clamps edges, and yields to a focused picker", () => {
  const { root, agent, tools, context, search } = fixture();
  withDom(() => {
    const dispatch = (code: string, target: PaneNode, extra: Partial<KeyboardEvent> = {}) => {
      const calls: string[] = [];
      const handled = handleModalPaneMotion(stroke(code, {
        target: target as unknown as EventTarget, defaultPrevented: false,
        preventDefault: () => calls.push("prevent"), stopPropagation: () => calls.push("stop"),
        ...extra,
      }), root as unknown as HTMLElement, "cockpit-probe");
      expect(calls).toEqual(handled ? ["prevent", "stop"] : []);
      return handled;
    };
    expect(dispatch("KeyJ", agent)).toBeTrue();
    expect(tools.focusCalls).toBe(1);
    expect(dispatch("KeyK", tools)).toBeTrue();
    expect(agent.focusCalls).toBe(1);
    expect(dispatch("KeyL", agent)).toBeTrue();
    expect(context.focusCalls).toBe(1);
    expect(dispatch("KeyH", context)).toBeTrue();
    expect(agent.focusCalls).toBe(2);
    expect(dispatch("KeyL", context)).toBeTrue(); // No browser fallback at the edge.
    expect(context.focusCalls).toBe(1);
    for (const code of ["KeyH", "KeyJ", "KeyK", "KeyL"]) {
      expect(dispatch(code, search)).toBeFalse();
      expect(dispatch(code, agent, { isComposing: true })).toBeFalse();
    }
    // A launcher's active search may reserve J/K while H/L switches panes.
    search.attrs.set("data-desktop-claims", "j k d u");
    expect(dispatch("KeyJ", search)).toBeFalse();
    expect(dispatch("KeyK", search)).toBeFalse();
    expect(dispatch("KeyH", search)).toBeTrue();
    const cover = { id: "cockpit-probe-popup", kind: "popup", label: "Picker" } as const;
    focusLayerStore.push(cover);
    try { expect(dispatch("KeyL", agent)).toBeFalse(); }
    finally { focusLayerStore.remove(cover.id); }
  });
});

const INPUT: ModalCockpitFocus = {
  pane: "content", paneLabel: "Appearance", mode: "INPUT", escapeClaim: true,
  motionKeys: "⌃H/J/K/L", hasTextField: true, tabs: 0,
};
const MODAL: FocusLayerEntry = { id: "settings", kind: "modal", label: "Settings" };
const POPUP: FocusLayerEntry = { id: "picker", kind: "popup", label: "Theme" };
const CHILD: FocusLayerEntry = { id: "confirm", kind: "modal", label: "Confirm" };

test("status mode projects layer coverage without losing the modal's pane", () => {
  expect(modalCockpitReading(INPUT, [MODAL], MODAL.id)).toEqual({
    live: true, coveredBy: undefined, mode: "INPUT",
  });
  expect(modalCockpitReading(INPUT, [MODAL, POPUP], MODAL.id)).toEqual({
    live: false, coveredBy: "popup", mode: "PICKER",
  });
  expect(modalCockpitReading(INPUT, [MODAL, POPUP, CHILD], MODAL.id)).toEqual({
    live: false, coveredBy: "modal", mode: "INPUT",
  });
  expect(modalCockpitReading(INPUT, [MODAL], MODAL.id).live).toBeTrue();
  expect(INPUT.paneLabel).toBe("Appearance");
});

function reading(overrides: Partial<ModalCockpitReading> = {}): ModalCockpitReading {
  return {
    ...INPUT, id: MODAL.id, label: MODAL.label, mode: "NORMAL", live: true,
    coveredBy: undefined, detail: "8 settings", hasClose: true,
    hints: [{ keys: "⌃H/L", label: "Pane" }, { keys: "Esc", label: "Close" }],
    ...overrides,
  };
}

test("only the focused modal pane and the global footer render live keycaps", () => {
  const cap = (keys: string) => createElement(Keycap, { keys });
  const markup = renderToStaticMarkup(createElement(ModalCockpitContext.Provider, { value: reading() },
    createElement(ModalPane, { pane: "navigation", label: "Navigation" }, cap("1")),
    createElement(ModalPane, { pane: "content", label: "Appearance" }, cap("Z")),
    createElement(ModalStatusStrip, {}),
  ));
  expect(markup).toMatch(/aria-label="1" data-shortcut-state="inactive"/);
  expect(markup).toMatch(/aria-label="Z" data-shortcut-state="available"/);
  expect(markup).toMatch(/aria-label="⌃H\/L" data-shortcut-state="available"/);
  expect(markup).toContain('data-modal-status-pane="content"');
  expect(markup).toContain('data-modal-status-mode="NORMAL"');
  expect(markup).toContain("SETTINGS · Appearance");
  expect(markup).toContain("8 settings");
  expect(markup).not.toContain('aria-label="Esc"');
  const covered = renderToStaticMarkup(createElement(ModalCockpitContext.Provider, {
    value: reading({ live: false, mode: "PICKER", coveredBy: "popup" }),
  }, createElement(ModalPane, { pane: "content", label: "Appearance" }, cap("Z")),
    createElement(ModalStatusStrip, {})));
  expect(covered).toMatch(/aria-label="Z" data-shortcut-state="inactive"/);
  expect(covered).toMatch(/aria-label="⌃H\/L" data-shortcut-state="inactive"/);
  expect(covered).toContain('data-modal-status-covered-by="popup"');
  expect(covered).toContain('data-modal-status-mode="PICKER"');
});

test("focus draws the opaque item ring; selection alone never does", () => {
  for (const mode of ["light", "dark"] as const) {
    const tokens = uiTokenReferences(mode);
    expect(modalItemPaint(tokens, true, false)).toEqual(modalItemPaint(tokens, true, true));
    expect(modalItemPaint(tokens, true, false).boxShadow).toBe(uiFocusItemBoxShadow(true));
    expect(modalItemPaint(tokens, false, true)).toMatchObject({ bgcolor: tokens.accent.softBg, boxShadow: "none" });
    expect(modalItemPaint(tokens, false, false)).toMatchObject({ bgcolor: "transparent", boxShadow: "none" });
  }
});

test("the status strip reuses Overlay's close dedup and keeps the field's mode hint", () => {
  const hints = overlayFooterHints([{ keys: "Esc", label: "Close" }, { keys: "H Esc", label: "back" }], true);
  expect(hints).toHaveLength(1);
  expect(hints[0]?.caps).toEqual([{ keys: "H", claimHint: false }, { keys: "Esc", claimHint: true }]);
  expect(freshModalEscape(stroke("Escape", { ctrlKey: false }))).toBeTrue();
  for (const extra of [{ repeat: true }, { shiftKey: true }, { isComposing: true }, { metaKey: true }]) {
    expect(freshModalEscape(stroke("Escape", { ctrlKey: false, ...extra }))).toBeFalse();
  }
});
