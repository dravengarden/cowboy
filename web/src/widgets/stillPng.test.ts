import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import vectors from "../../../contracts/widget-html-vectors.json" with { type: "json" };
import { stillPngError } from "./stillPng";

type Vector = { name: string; document: { root: { poster?: { base64?: string } } } };

function poster(name: string): Uint8Array {
  const vector = (vectors.documents as Vector[]).find((entry) => entry.name === name);
  const encoded = vector?.document.root.poster?.base64;
  if (!encoded) throw new Error(`no vector ${name}`);
  return Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
}

test("inline PNGs are refused with the Controller's messages", () => {
  const check = (name: string) => stillPngError(poster(name), 8 * 1024, 256);
  assertEquals(check("a data poster that is a still PNG"), null);
  assertEquals(check("a data poster that is a truncated PNG (no IEND)"), "not a valid PNG");
  assertEquals(
    check("a data poster that is an animated PNG (acTL)"),
    "animated PNG is not accepted",
  );
  assertEquals(check("a data poster with a chunk whose CRC does not match"), "not a valid PNG");
  assertEquals(check("a data poster whose scanlines are short"), "not a valid PNG");
  const still = poster("a data poster that is a still PNG");
  // Every truncation of a valid PNG is refused.
  for (let length = 0; length < still.length - 12; length += 7) {
    assertEquals(stillPngError(still.subarray(0, length), 8 * 1024, 256) === null, false);
  }
  assertEquals(stillPngError(new Uint8Array(9000), 8 * 1024, 256), "larger than 8 KiB");
});
