import { describe, expect, test } from "bun:test";
import { choiceMenuIntent } from "./ChoiceMenu";

const draftMenu = {
  // DraftEditor's document menu: unordered set with stable mnemonics.
  optionKeys: ["R", "Y", "H", "E"],
  actionKeys: [] as string[],
  cursor: 0,
  gArmed: false,
};

describe("choiceMenuIntent (R2-15)", () => {
  test("an option mnemonic beats the list grammar: `h` runs Recovery history", () => {
    expect(choiceMenuIntent("h", draftMenu)).toEqual({ kind: "choose", index: 2 });
    expect(choiceMenuIntent("H", draftMenu)).toEqual({ kind: "choose", index: 2 });
  });
  test("Esc still closes when `h` is taken", () => {
    expect(choiceMenuIntent("Escape", draftMenu)).toEqual({ kind: "close" });
  });
  test("ordered sets pick by digit and keep the grammar", () => {
    const ordered = { ...draftMenu, optionKeys: [undefined, undefined, undefined] };
    expect(choiceMenuIntent("2", ordered)).toEqual({ kind: "choose", index: 1 });
    expect(choiceMenuIntent("4", ordered)).toEqual({ kind: "none" });
    expect(choiceMenuIntent("h", ordered)).toEqual({ kind: "close" });
    expect(choiceMenuIntent("l", { ...ordered, cursor: 2 })).toEqual({ kind: "choose", index: 2 });
  });
  test("action keys follow the options", () => {
    const menu = { ...draftMenu, optionKeys: [undefined, undefined], actionKeys: ["z"] };
    expect(choiceMenuIntent("Z", menu)).toEqual({ kind: "choose", index: 2 });
  });
  test("`gg` needs an armed first `g`", () => {
    expect(choiceMenuIntent("g", draftMenu)).toEqual({ kind: "pending-g" });
    expect(choiceMenuIntent("g", { ...draftMenu, gArmed: true })).toEqual({
      kind: "move",
      to: "first",
    });
  });
  test("unbound keys do nothing (the menu still swallows them)", () => {
    expect(choiceMenuIntent("x", draftMenu)).toEqual({ kind: "none" });
  });
});
