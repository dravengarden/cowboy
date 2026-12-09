import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";

const source = await readFile(new URL("./ProviderTranscript.tsx", import.meta.url), "utf8");
const card = await readFile(new URL("./ThoughtCard.tsx", import.meta.url), "utf8");

test("thought steps paint indicator, bulb, current wash and shimmer from theme thought tokens", () => {
  for (const key of ["thought.fg", "thought.bg", "thought.shimmer"]) {
    assert(source.includes(`tokenVar("${key}")`), key);
  }
  assertEquals(source.includes("status-info"), false);
  assertEquals(card.includes("status-info"), false);
  // The streaming sweep is one hue (fg into its luminous shimmer step), never
  // the Provider brand's accent-to-secondary rainbow.
  assert(source.includes("${THOUGHT_FG} 47%, ${THOUGHT_SHIMMER} 53%"));
  assert(source.includes("${THOUGHT_SHIMMER} 50%"));
  assertEquals(source.includes("secondary_accent"), false);
  assertEquals(source.includes("${accent} 4"), false);
  assertEquals(source.includes("${accent} 50%"), false);
  assertEquals(source.match(/thoughtShimmerGradient\(muted, dualAccent\)/g)?.length, 2);
  // Provider identity stays authentic: the mark renders its own asset and only
  // the signal glyph lane keeps the Provider's primary.
  assert(source.includes("<ProviderMark"));
  assert(source.includes('if (variant === "signal") return current ? providerAccent'));
});
