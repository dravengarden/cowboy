import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import {
  minTranscriptMarkdownFontPx,
  nativeFontClampsTranscriptText,
  resolveTranscriptScaleMode,
  zoomClampsTranscriptText,
} from "./transcriptScale";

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

test("native probe and surface resolver detect computed and layout font floors", () => {
  for (const [size, width, clamped] of [
    [11.5, 115, false],
    [12, 120, true],
    [11.5, 140, true],
  ] as const) {
    let changed = false;
    const doc = {
      defaultView: { getComputedStyle: () => ({ fontSize: `${changed ? size : 16}px` }) },
      body: { append() {} },
      createElement: () => ({
        dataset: {},
        style: {
          setProperty() {
            changed = true;
          },
        },
        remove() {
          changed = false;
        },
      }),
      createRange: () => ({
        selectNodeContents() {},
        getBoundingClientRect: () => ({ width: changed ? width : 160 }),
      }),
    } as unknown as Document;
    assertEquals(nativeFontClampsTranscriptText(doc, 11.5), clamped);
    assertEquals(
      resolveTranscriptScaleMode(doc, "desktop", 0.65, "zoom"),
      clamped ? "zoom" : "native",
    );
    assertEquals(
      resolveTranscriptScaleMode(doc, "desktop", 0.65, "transform"),
      clamped ? "transform" : "native",
    );
    assertEquals(resolveTranscriptScaleMode(doc, "desktop", 1, "transform"), "native");
  }
  assertEquals(minTranscriptMarkdownFontPx("desktop", 0.65), 11.5);
  assertEquals(minTranscriptMarkdownFontPx("mobile", 1), 16 * (11.5 / 13.5));
});
