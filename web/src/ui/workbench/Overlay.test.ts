import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { KeyClaimRoot } from "../primitives/KeyClaim";
import { isBareEscape } from "../primitives/KeyScope";
import { ModalLayer, overlayFooterHints } from "./Overlay";

describe("overlayFooterHints (L79, C-05)", () => {
  test("drops only an Esc hint that restates the header ×", () => {
    const hints = overlayFooterHints(
      [
        { keys: "Esc", label: "Close" },
        { keys: "Esc", label: "dismiss" },
        { keys: "R", label: "again to confirm" },
      ],
      true,
    );
    expect(hints.map((h) => h.label)).toEqual(["again to confirm"]);
  });
  test("a compound close hint keeps its other keys (R2-05)", () => {
    expect(overlayFooterHints([{ keys: "H Esc", label: "close" }], true)).toEqual([
      { keys: "H", label: "close", claimHint: false, caps: [{ keys: "H", claimHint: false }] },
    ]);
    expect(overlayFooterHints([{ keys: "h/Esc", label: "Close" }], true)).toEqual([
      { keys: "h", label: "Close", claimHint: false, caps: [{ keys: "h", claimHint: false }] },
    ]);
  });
  test("`Cancel` restates closing (L79): dropped like Close and Dismiss (R3-11)", () => {
    expect(overlayFooterHints([{ keys: "Esc", label: "Cancel" }], true)).toEqual([]);
    expect(overlayFooterHints([{ keys: "Esc", label: "cancel edit" }], true)).toEqual([]);
  });
  test("a mode exit is a claim hint on its Esc cap only (R3-11)", () => {
    expect(overlayFooterHints([{ keys: "H Esc", label: "back" }], true)).toEqual([
      {
        keys: "H Esc",
        label: "back",
        claimHint: true,
        caps: [
          { keys: "H", claimHint: false },
          { keys: "Esc", claimHint: true },
        ],
      },
    ]);
  });
  test("keeps a mode Esc as a claim hint", () => {
    const hints = overlayFooterHints([{ keys: "Esc", label: "stop filter" }], true);
    expect(hints).toEqual([
      {
        keys: "Esc",
        label: "stop filter",
        claimHint: true,
        caps: [{ keys: "Esc", claimHint: true }],
      },
    ]);
  });
  test("without a header × every hint stays an ordinary keycap", () => {
    const hints = overlayFooterHints([{ keys: "Esc", label: "Close" }], false);
    expect(hints).toEqual([
      { keys: "Esc", label: "Close", claimHint: false, caps: [{ keys: "Esc", claimHint: false }] },
    ]);
  });
});

describe("ModalLayer stacking (R2-14)", () => {
  test("a nested modal opened in the same commit stacks above its parent", () => {
    const html = renderToStaticMarkup(
      createElement(
        ModalLayer,
        { onDismiss: () => undefined },
        createElement(ModalLayer, { onDismiss: () => undefined }, "inner"),
      ),
    );
    const orders = [...html.matchAll(/data-ui-modal-order="(\d+)"/g)].map((m) => Number(m[1]));
    expect(orders).toHaveLength(2);
    // Document order is parent first; the parent's order must be lower.
    expect(orders[0]).toBeLessThan(orders[1] ?? 0);
  });
  test("sibling modal layers take increasing orders in mount order", () => {
    const html = renderToStaticMarkup(
      createElement(
        KeyClaimRoot,
        null,
        createElement(ModalLayer, { onDismiss: () => undefined }, "settings"),
        createElement(ModalLayer, { onDismiss: () => undefined }, "picker"),
      ),
    );
    const orders = [...html.matchAll(/data-ui-modal-order="(\d+)"/g)].map((m) => Number(m[1]));
    expect(orders[0]).toBeLessThan(orders[1] ?? 0);
  });
  test("the modal Esc is plain Esc only: ⌘⇧Esc, repeats and IME keys pass (R3-16)", () => {
    const esc = {
      key: "Escape",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      isComposing: false,
      keyCode: 27,
    };
    expect(isBareEscape(esc)).toBe(true);
    expect(isBareEscape({ ...esc, metaKey: true, shiftKey: true })).toBe(false);
    expect(isBareEscape({ ...esc, ctrlKey: true })).toBe(false);
    expect(isBareEscape({ ...esc, repeat: true })).toBe(false);
    expect(isBareEscape({ ...esc, isComposing: true })).toBe(false);
    expect(isBareEscape({ ...esc, keyCode: 229 })).toBe(false);
  });
  test("every modal layer carries the exclusive-layer marker", () => {
    const html = renderToStaticMarkup(
      createElement(ModalLayer, { onDismiss: () => undefined }, "x"),
    );
    expect(html).toContain("data-ui-exclusive-layer");
  });
});

test("Desktop Overlay always presents a modal status strip and deduplicates header Esc", async () => {
  const { Overlay } = await import("./Overlay");
  const props = {
    intent: "form",
    title: "Form",
    onClose: () => undefined,
    shortcuts: [
      { keys: "J/K", label: "Move" },
      { keys: "Esc", label: "Close" },
    ],
    children: "Fields",
  } as const;
  const desktop = renderToStaticMarkup(createElement(Overlay, props));
  expect(desktop).toContain("data-modal-status-strip");
  expect(desktop).toContain('data-modal-status-mode="NORMAL"');
  expect(desktop).toContain("Move");
  expect([...desktop.matchAll(/aria-label="Esc"/g)]).toHaveLength(1);
  const mobile = renderToStaticMarkup(createElement(Overlay, { ...props, surface: "mobile" }));
  expect(mobile).not.toContain("data-modal-status-strip");
});
