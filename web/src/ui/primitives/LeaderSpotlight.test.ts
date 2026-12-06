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

  test("caption spaces never break a match (R2-16: `␣G C`)", () => {
    expect(slotSpotlight("␣G C", armed("G")).reach).toBe("reachable");
    expect(slotSpotlight("␣G C", armed("GC"))).toEqual({
      reach: "reachable",
      typedLength: 2,
      hit: false,
    });
    expect(slotSpotlight("␣G C", armed("GD")).reach).toBe("unreachable");
    expect(slotSpotlight("␣G C", { armed: false, typed: "", hit: "␣GC" }).hit).toBe(true);
  });

  test("the slot that ran is flagged for the hit flash", () => {
    expect(slotSpotlight("␣TR", { armed: false, typed: "", hit: "␣TR" }).hit).toBe(true);
    expect(slotSpotlight("␣TU", { armed: false, typed: "", hit: "␣TR" }).hit).toBe(false);
  });
});

import { isGlobalKey } from "./KeyScope";

describe("isGlobalKey", () => {
  test("leader slots and the declared app-global chords are global", () => {
    for (const k of ["␣TR", "␣1", "␣", "⌘K", "⌥K", "⌘.", "⌘⇧P", "⌘/", "⌃-", "⌃⇧-", "⌘⇧Esc"])
      expect(isGlobalKey(k)).toBe(true);
  });
  test("region chords are scoped like bare keys (L70)", () => {
    for (const k of ["⇧J", "⇧K", "⌃D", "⌃U", "⌘B", "⌘I", "⌘⇧.", "⌘⇧L", "⌘↵", "⌘S", "⌥↵", "⇧↵", "⌘Z"])
      expect(isGlobalKey(k)).toBe(false);
  });
  test("bare keys belong to their region", () => {
    for (const k of ["/", "Esc", "J/K", "F", "y", "↵", "Tab"]) expect(isGlobalKey(k)).toBe(false);
  });
  test("an explicit scope wins over the glyph default", () => {
    expect(isGlobalKey("⌘↵", "global")).toBe(true);
    expect(isGlobalKey("␣TR", "region")).toBe(false);
  });
});
