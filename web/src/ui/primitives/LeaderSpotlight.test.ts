import { describe, expect, test } from "bun:test";
import { slotSpotlight } from "./LeaderSpotlight";

const rest = { armed: false, typed: "", hit: null };
const armed = (typed: string) => ({ armed: true, typed, hit: null });

describe("slotSpotlight", () => {
  test("has no opinion while the leader is at rest", () => {
    expect(slotSpotlight("␣TR", rest).reach).toBeNull();
  });

  test("every leader slot is reachable right after ␣", () => {
    expect(slotSpotlight("␣TR", armed("")).reach).toBe("reachable");
    expect(slotSpotlight("␣G", armed("")).reach).toBe("reachable");
  });

  test("a group key narrows to its slots and mutes the typed prefix", () => {
    expect(slotSpotlight("␣TR", armed("T"))).toEqual({
      reach: "reachable",
      typedLength: 1,
      hit: false,
    });
    expect(slotSpotlight("␣G", armed("T")).reach).toBe("unreachable");
  });

  test("direct chords and bare letters are unreachable while armed", () => {
    expect(slotSpotlight("Esc", armed("")).reach).toBe("unreachable");
    expect(slotSpotlight("⌘↵", armed("")).reach).toBe("unreachable");
  });

  test("answer letters narrow under ␣A", () => {
    expect(slotSpotlight("␣AY", armed("A")).reach).toBe("reachable");
    expect(slotSpotlight("␣AN", armed("A")).typedLength).toBe(1);
  });

  test("the slot that ran is flagged for the hit flash", () => {
    expect(slotSpotlight("␣TR", { armed: false, typed: "", hit: "␣TR" }).hit).toBe(true);
    expect(slotSpotlight("␣TU", { armed: false, typed: "", hit: "␣TR" }).hit).toBe(false);
  });
});

import { isGlobalKey } from "./KeyScope";

describe("isGlobalKey", () => {
  test("leader slots and modifier chords are global", () => {
    for (const k of ["␣TR", "␣1", "⌘↵", "⌃U", "⌥↵", "⇧↵"]) expect(isGlobalKey(k)).toBe(true);
  });
  test("bare keys belong to their region", () => {
    for (const k of ["/", "Esc", "J/K", "F", "y", "↵", "Tab"]) expect(isGlobalKey(k)).toBe(false);
  });
});
