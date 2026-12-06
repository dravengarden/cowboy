import { describe, expect, test } from "bun:test";
import { type Claim, claimKeys, claimOwner, resolveClaim } from "./KeyClaim";
import { restingKeycapState } from "./Keycap";

const claim = (id: string, keys: string[], depth = 0): Claim => ({ id, keys, depth });

describe("claimKeys", () => {
  test("compound labels list every physical key", () => {
    expect(claimKeys("h/Esc")).toEqual(["h", "Esc"]);
    expect(claimKeys("l/↵")).toEqual(["l", "↵"]);
    expect(claimKeys("J/K")).toEqual(["J", "K"]);
  });
  test("slash keys and chords ending in a slash stay single", () => {
    expect(claimKeys("/")).toEqual(["/"]);
    expect(claimKeys("⌘/")).toEqual(["⌘/"]);
  });
  test("spellings normalise", () => {
    expect(claimKeys("Escape")).toEqual(["Esc"]);
    expect(claimKeys("Enter")).toEqual(["↵"]);
  });
});

describe("resolveClaim (L74)", () => {
  test("no claims: nothing is claimed", () => {
    expect(resolveClaim([], [], "Esc")).toEqual({ claimed: false, owned: false });
  });
  test("a cap outside the claimer goes inactive; inside keeps its state", () => {
    const field = claim("field", ["Esc"]);
    expect(resolveClaim([field], [], "Esc").claimed).toBe(true);
    expect(resolveClaim([field], ["field"], "Esc").claimed).toBe(false);
  });
  test("compound labels are claimed through any of their keys", () => {
    expect(resolveClaim([claim("field", ["Esc"])], [], "h/Esc").claimed).toBe(true);
  });
  test("the innermost claim wins over its enclosing modal claim", () => {
    const modal = claim("modal", ["Esc", "↵"], 0);
    const field = claim("field", ["Esc"], 1);
    // Registration order does not matter: children register first.
    expect(claimOwner([field, modal], "Esc")?.id).toBe("field");
    // The modal's × (inside the modal, outside the field) dims…
    expect(resolveClaim([field, modal], ["modal"], "Esc").claimed).toBe(true);
    // …its ↵ button stays live, and the field's own Esc stays live.
    expect(resolveClaim([field, modal], ["modal"], "↵").claimed).toBe(false);
    expect(resolveClaim([field, modal], ["modal", "field"], "Esc").claimed).toBe(false);
  });
  test("between sibling claims at one depth the latest wins", () => {
    const a = claim("a", ["Esc"]);
    const b = claim("b", ["Esc"]);
    expect(resolveClaim([a, b], ["b"], "Esc").claimed).toBe(false);
    expect(resolveClaim([a, b], ["a"], "Esc").claimed).toBe(true);
  });
});

describe("restingKeycapState", () => {
  const base = {
    state: "available" as const,
    global: false,
    scopeFocused: null,
    claimed: false,
    owned: false,
    claimHint: false,
  };
  test("an active cap still dims outside its focused region (L70)", () => {
    expect(restingKeycapState({ ...base, state: "active", scopeFocused: false })).toBe("inactive");
    expect(restingKeycapState({ ...base, state: "active", scopeFocused: true })).toBe("active");
  });
  test("global keys ignore the region", () => {
    expect(restingKeycapState({ ...base, global: true, scopeFocused: false })).toBe("available");
  });
  test("an active cap still yields to a foreign key claim (L74)", () => {
    expect(restingKeycapState({ ...base, state: "active", claimed: true })).toBe("inactive");
  });
  test("a claim hint is live only while some claim owns its key", () => {
    expect(restingKeycapState({ ...base, claimHint: true })).toBe("inactive");
    expect(restingKeycapState({ ...base, claimHint: true, owned: true, claimed: true })).toBe(
      "available",
    );
  });
});
