import { describe, expect, test } from "bun:test";
import { overlayFooterHints } from "./Overlay";

describe("overlayFooterHints (L79, C-05)", () => {
  test("drops only an Esc hint that restates the header ×", () => {
    const hints = overlayFooterHints(
      [
        { keys: "Esc", label: "Close" },
        { keys: "Esc", label: "cancel" },
        { keys: "R", label: "again to confirm" },
      ],
      true,
    );
    expect(hints.map((h) => h.label)).toEqual(["again to confirm"]);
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
