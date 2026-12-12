import { assert, assertEquals } from "../../tools/test-assert.ts";
import { afterAll, beforeAll, test } from "bun:test";
import {
  imageDisplayUrl,
  isProtectedImageSource,
  remoteImageHost,
  setProtectedImageSource,
} from "./imageSources.ts";

const previousLocation = globalThis.location;
beforeAll(() => {
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL("https://cowboy.example/"),
  });
});
afterAll(() => {
  Object.defineProperty(globalThis, "location", { configurable: true, value: previousLocation });
});

test("sources that stay on this origin or device load in place", () => {
  for (
    const source of [
      "/api/artifacts/a.png",
      "/logo.png",
      `${globalThis.location.origin}/x.png`,
      "data:image/png;base64,AAAA",
      "blob:https://cowboy.example/1",
    ]
  ) {
    assertEquals(remoteImageHost(source), null, source);
  }
});

test("a source that contacts another host is named, and an invalid one is refused", () => {
  assertEquals(remoteImageHost("https://evil.example:8443/x?secret=1"), "evil.example:8443");
  assertEquals(remoteImageHost("//evil.example/x"), "evil.example");
  // A percent-encoded host survives Markdown and throws in `new URL`. It must
  // not take the renderer down with it.
  assertEquals(remoteImageHost("http://%5B"), "");
  assertEquals(isProtectedImageSource("http://%5B"), false);
});

test("an image element is never pointed at a remote source", () => {
  const image = { src: "", removeAttribute() {} } as unknown as HTMLImageElement;
  setProtectedImageSource(image, "https://evil.example/x.png");
  assertEquals(image.src, "");
  setProtectedImageSource(image, "data:image/gif;base64,AAAA");
  assertEquals(image.src, "data:image/gif;base64,AAAA");
});

test("bytes that can carry script never become a same-origin blob URL", async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`;
  for (const type of ["image/svg+xml", "IMAGE/SVG+XML; charset=utf-8", "text/html", ""]) {
    const { url } = await imageDisplayUrl(new Blob([svg], { type }));
    assert(url.startsWith("data:"), `${type}: ${url}`);
  }
  const { url } = await imageDisplayUrl(new Blob([svg], { type: "image/svg+xml" }));
  assertEquals(atob(url.split(",")[1]!), svg);
});

test("raster bytes keep the cheap revocable blob URL", async () => {
  const { url, release } = await imageDisplayUrl(new Blob([new Uint8Array(4)], { type: "image/png" }));
  assert(url.startsWith("blob:"));
  release();
});

test("a sent preview stays painted until the canonical image is decoded in its view", async () => {
  const originalFetch = globalThis.fetch;
  const originalImage = globalThis.Image;
  const detached = Promise.withResolvers<void>();
  const painted = Promise.withResolvers<void>();
  const preparing = Promise.withResolvers<void>();
  const displaying = Promise.withResolvers<void>();
  const local = "data:image/png;base64,AAAA";
  const preview: { url: string | undefined } = { url: local };
  const image = {
    src: "",
    decode() {
      displaying.resolve();
      return painted.promise;
    },
    removeAttribute() { this.src = ""; },
    dispatchEvent() {},
  };
  globalThis.Image = class {
    decode() {
      preparing.resolve();
      return detached.promise;
    }
  } as unknown as typeof Image;
  globalThis.fetch = (() => Promise.resolve(new Response(
    new Blob(["image"], { type: "image/png" }),
  ))) as typeof fetch;
  const release = setProtectedImageSource(image as unknown as HTMLImageElement, "/api/artifacts/new.png", preview);
  try {
    assertEquals(image.src, local);
    await preparing.promise;
    assertEquals(image.src, local);
    detached.resolve();
    await displaying.promise;
    assert(image.src.startsWith("blob:"));
    assertEquals(preview.url, local);
    painted.resolve();
    await painted.promise;
    await Promise.resolve();
    assertEquals(preview.url, undefined);
  } finally {
    release();
    globalThis.Image = originalImage;
    globalThis.fetch = originalFetch;
  }
});

test("a failed canonical load leaves the mounted preview available until retirement", async () => {
  const originalFetch = globalThis.fetch;
  const result = Promise.withResolvers<void>();
  const preview = { url: "data:image/png;base64,AAAA" };
  const image = {
    src: "",
    removeAttribute() { this.src = ""; },
    dispatchEvent() { result.resolve(); },
  };
  globalThis.fetch = (() => Promise.resolve(new Response(null, { status: 404 }))) as typeof fetch;
  const release = setProtectedImageSource(image as unknown as HTMLImageElement, "/api/artifacts/unavailable.png", preview);
  try {
    await result.promise;
    assertEquals(image.src, preview.url);
  } finally {
    release();
    globalThis.fetch = originalFetch;
  }
  assertEquals(image.src, "");
  assertEquals(preview.url, "data:image/png;base64,AAAA");
});
