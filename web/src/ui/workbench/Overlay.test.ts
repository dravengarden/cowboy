import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
      { keys: "H", label: "close", claimHint: false },
    ]);
    expect(overlayFooterHints([{ keys: "h/Esc", label: "Close" }], true)).toEqual([
      { keys: "h", label: "Close", claimHint: false },
    ]);
  });
  test("a mode exit is not closing: `cancel` labelling and `H Esc · back` are claim hints", () => {
    expect(overlayFooterHints([{ keys: "Esc", label: "cancel" }], true)).toEqual([
      { keys: "Esc", label: "cancel", claimHint: true },
    ]);
    expect(overlayFooterHints([{ keys: "H Esc", label: "back" }], true)).toEqual([
      { keys: "H Esc", label: "back", claimHint: true },
    ]);
  });
  test("keeps a mode Esc as a claim hint", () => {
    const hints = overlayFooterHints([{ keys: "Esc", label: "stop filter" }], true);
    expect(hints).toEqual([{ keys: "Esc", label: "stop filter", claimHint: true }]);
  });
  test("without a header × every hint stays an ordinary keycap", () => {
    const hints = overlayFooterHints([{ keys: "Esc", label: "Close" }], false);
    expect(hints).toEqual([{ keys: "Esc", label: "Close", claimHint: false }]);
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
  test("every modal layer carries the exclusive-layer marker", () => {
    const html = renderToStaticMarkup(createElement(ModalLayer, { onDismiss: () => undefined }, "x"));
    expect(html).toContain("data-ui-exclusive-layer");
  });
});
