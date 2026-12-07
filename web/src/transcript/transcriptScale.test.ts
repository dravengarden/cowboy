import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import { zoomClampsTranscriptText } from "./transcriptScale";

function probeFixture({
  baseFont,
  zoomedFont,
  before,
  after,
}: {
  baseFont: number;
  zoomedFont: number;
  before: number;
  after: number;
}) {
  let halved = false;
  let mounted = 0;
  const probe = {
    dataset: {},
    style: {
      cssText: "",
      setProperty(name: string, value: string) {
        assertEquals(name, "zoom");
        assertEquals(value, "0.5");
        halved = true;
      },
    },
    textContent: "",
    remove() {
      mounted -= 1;
    },
  };
  const doc = {
    defaultView: { getComputedStyle: () => ({ fontSize: `${halved ? zoomedFont : baseFont}px` }) },
    createElement: () => probe,
    body: {
      append() {
        mounted += 1;
      },
    },
    createRange: () => ({
      selectNodeContents() {},
      getBoundingClientRect: () => ({ width: halved ? after : before }),
    }),
  } as unknown as Document;
  return { doc, mounted: () => mounted };
}

test("zoom probe distinguishes minimum-font semantics, not user agent or computed sizes alone", () => {
  for (const [values, expected] of [
    [{ baseFont: 12, zoomedFont: 12, before: 120, after: 60 }, false], // Blink, with or without a floor.
    [{ baseFont: 14, zoomedFont: 14, before: 140, after: 70 }, false], // Clamped before zoom.
    [{ baseFont: 12, zoomedFont: 24, before: 120, after: 120 }, true], // WebKit clamps after zoom.
    [{ baseFont: 12, zoomedFont: 12, before: 120, after: 120 }, true], // Gecko/unsupported zoom; authored CSSOM.
    [{ baseFont: 12, zoomedFont: 12, before: 120, after: 65 }, false], // Device-pixel hinting.
  ] as const) {
    const fixture = probeFixture(values);
    assertEquals(zoomClampsTranscriptText(fixture.doc), expected);
    assertEquals(fixture.mounted(), 0);
  }
});
