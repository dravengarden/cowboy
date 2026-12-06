import { describe, expect, test } from "bun:test";
import { type Claim, claimKeys, claimOwner, resolveClaim } from "./KeyClaim";
import { restingKeycapState } from "./Keycap";

const claim = (
  id: string,
  keys: string[],
  depth = 0,
  extra: Partial<Pick<Claim, "layer" | "layerId" | "layerOrder">> = {},
): Claim => ({ id, keys, depth, ...extra });

describe("claimKeys", () => {
  test("compound labels list every physical key", () => {
    expect(claimKeys("h/Esc")).toEqual(["h", "Esc"]);
    expect(claimKeys("l/↵")).toEqual(["l", "↵"]);
    expect(claimKeys("J/K")).toEqual(["j", "k"]);
  });
  test("space-separated labels list alternatives too (R2-14)", () => {
    expect(claimKeys("H Esc")).toEqual(["h", "Esc"]);
    expect(claimKeys("L ↵")).toEqual(["l", "↵"]);
    expect(claimKeys("J K")).toEqual(["j", "k"]);
    expect(claimKeys("l / ↵")).toEqual(["l", "↵"]);
    expect(claimKeys("Esc/Enter")).toEqual(["Esc", "↵"]);
  });
  test("a trailing slash key and leader sequences stay whole", () => {
    expect(claimKeys("type /")).toEqual(["type", "/"]);
    expect(claimKeys("␣G C")).toEqual(["␣GC"]);
    expect(claimKeys("Space Y")).toEqual(["SpaceY"]);
  });
  test("letters fold case so `J` caps match a lowercase `j` claim", () => {
    expect(claimKeys("J")).toEqual(["j"]);
    expect(resolveClaim([claim("menu", ["j", "k"])], [], "J/K").claimed).toBe(true);
    expect(resolveClaim([claim("menu", claimKeys("j/k") as string[])], [], "J K").claimed).toBe(
      true,
    );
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
    expect(resolveClaim([], [], "Esc")).toEqual({ claimed: false, owned: false, hinted: false });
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
    hinted: false,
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
  test("a claim hint is live only while a claim inside its layer owns its key", () => {
    expect(restingKeycapState({ ...base, claimHint: true })).toBe("inactive");
    // The modal's own claim owns Esc: claimed, but not a hint owner.
    expect(restingKeycapState({ ...base, claimHint: true, claimed: true })).toBe("inactive");
    expect(restingKeycapState({ ...base, claimHint: true, hinted: true, claimed: true })).toBe(
      "available",
    );
  });
});

describe("claim hints and modal layers (R2-05)", () => {
  // A modal (layer claim) with a footer `Esc · stop filter` hint and a header ×.
  const modal = claim("modal", ["Esc", "↵", "⌘↵"], 0, { layer: true, layerId: "modal" });
  const field = claim("field", ["Esc"], 1, { layerId: "modal" });
  const nested = claim("nested", ["Esc", "↵", "⌘↵"], 1, { layer: true, layerId: "nested" });
  const footer = ["modal"];

  test("no field claim: the hint is dead and the × alone is live", () => {
    const hint = resolveClaim([modal], footer, "Esc", "modal");
    expect(hint.hinted).toBe(false);
    expect(resolveClaim([modal], footer, "Esc", "modal").claimed).toBe(false);
  });
  test("a focused field inside the modal: the hint is live, the × dims", () => {
    expect(resolveClaim([field, modal], footer, "Esc", "modal").hinted).toBe(true);
    expect(resolveClaim([field, modal], footer, "Esc", "modal").claimed).toBe(true);
  });
  test("a nested modal never lights the hint behind it", () => {
    const hint = resolveClaim([nested, modal], footer, "Esc", "modal");
    expect(hint.hinted).toBe(false);
    expect(hint.claimed).toBe(true);
    // Its own field's claim cannot either: it belongs to the nested layer.
    const inner = claim("inner", ["Esc"], 2, { layerId: "nested" });
    expect(resolveClaim([inner, nested, modal], footer, "Esc", "modal").hinted).toBe(false);
  });
  test("compound hints resolve through any key", () => {
    expect(resolveClaim([field, modal], footer, "H Esc", "modal").hinted).toBe(true);
  });
});

describe("modal layers rank before depth (R3-07)", () => {
  // Settings (layer 1) with a focused footer field; the Theme Picker opened
  // from another tree as a sibling ModalLayer (layer 2): shallower chain.
  const settings = claim("settings", ["Esc", "↵", "⌘↵"], 0, {
    layer: true,
    layerId: "settings",
    layerOrder: 1,
  });
  const settingsField = claim("settings-field", ["Esc", "j"], 1, {
    layerId: "settings",
    layerOrder: 1,
  });
  const picker = claim("picker", ["Esc", "↵", "⌘↵"], 0, {
    layer: true,
    layerId: "picker",
    layerOrder: 2,
  });
  const all = [settingsField, settings, picker];

  test("the topmost sibling layer owns Esc, whatever the covered layer's depth", () => {
    expect(claimOwner(all, "Esc")?.id).toBe("picker");
    // The picker's header × stays live…
    expect(resolveClaim(all, ["picker"], "Esc", "picker").claimed).toBe(false);
    // …and the covered field cannot dim the picker's own `j`.
    expect(resolveClaim(all, ["picker"], "J", "picker").owned).toBe(false);
  });
  test("a covered layer's caps read as claimed by the layer above", () => {
    expect(resolveClaim(all, ["settings"], "Esc", "settings").claimed).toBe(true);
    expect(resolveClaim(all, ["settings"], "Esc", "settings").hinted).toBe(false);
  });
  test("closing the top layer hands ownership back to the covered field", () => {
    expect(claimOwner([settingsField, settings], "Esc")?.id).toBe("settings-field");
  });
  test("a dropdown menu inside a modal is a layer: it never lights the modal's claim hint", () => {
    const menu = claim("menu", ["Esc", "↵", "j", "k"], 1, {
      layer: true,
      layerId: "menu",
      layerOrder: 1,
    });
    const hint = resolveClaim([menu, settings], ["settings"], "Esc", "settings");
    expect(hint.claimed).toBe(true);
    expect(hint.hinted).toBe(false);
  });
});

describe("restingKeycapState in a covered modal (R3-07/R3-16)", () => {
  const base = {
    state: "available" as const,
    global: false,
    scopeFocused: true,
    claimed: false,
    hinted: false,
    claimHint: false,
  };
  test("every cap dims, global and self-focused ones too", () => {
    expect(restingKeycapState({ ...base, layerLive: false })).toBe("inactive");
    expect(restingKeycapState({ ...base, global: true, layerLive: false })).toBe("inactive");
    expect(restingKeycapState({ ...base, state: "active", layerLive: false })).toBe("inactive");
  });
  test("the topmost layer is unaffected", () => {
    expect(restingKeycapState({ ...base, layerLive: true })).toBe("available");
  });
});
