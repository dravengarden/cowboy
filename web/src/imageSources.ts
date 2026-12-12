import { apiFetch, apiReadBody } from "./api/httpClient";
import { networkLoad } from "./networkUiTelemetry";
import { retainPendingImageUrl } from "./pendingImageUrls";
/** Native image elements cannot attach authentication headers. This lifetime
 * loads only protected Matrix resources through the authenticated fetch path. */
export function isProtectedImageSource(source: string): boolean {
  try {
    const url = new URL(source, globalThis.location.href);
    return url.origin === globalThis.location.origin && url.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

// --- Remote images -----------------------------------------------------------
// Agent output, tool results and repository Markdown choose image URLs. Fetching
// one needs no click, so its query string would carry anything an injected
// prompt read out of the browser, past an agent's network sandbox. The document
// CSP therefore allows no remote image at all (`img-src 'self' data: blob:`).
// That one rule also covers sinks no component gate can reach, such as `<img>`
// labels and image nodes inside a Mermaid diagram. A reader who wants a remote
// image opens it outside the app, where its origin is its own.

const LOCAL_IMAGE_SCHEMES = new Set(["data:", "blob:"]);

/** The host a source would contact, or `null` when it stays on this device or
 * origin. An unparseable source is remote with an empty host. */
export function remoteImageHost(source: string): string | null {
  try {
    const url = new URL(source, globalThis.location.href);
    if (LOCAL_IMAGE_SCHEMES.has(url.protocol)) return null;
    if (url.origin === globalThis.location.origin) return null;
    return url.host;
  } catch {
    return "";
  }
}

// --- Authenticated bytes -----------------------------------------------------

const RASTER_IMAGE = /^image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/;
const BASE64_CHUNK_BYTES = 0x8000;

export interface ImageDisplayUrl {
  url: string;
  release: () => void;
}

export interface ImagePreviewHandoff {
  url: string | undefined;
}

/** A URL for fetched bytes that is safe if the reader opens it as a page. A blob
 * URL has this origin, and Chrome does not apply the creator's CSP to a
 * browser-initiated navigation such as "Open image in new tab", so a repository
 * SVG would run script here. A `data:` document has an opaque origin. Only
 * formats that cannot carry script get the cheaper blob URL. */
export async function imageDisplayUrl(blob: Blob): Promise<ImageDisplayUrl> {
  const type = (blob.type.split(";")[0] ?? "").trim().toLowerCase();
  if (RASTER_IMAGE.test(type)) {
    const url = URL.createObjectURL(blob);
    return { url, release: () => URL.revokeObjectURL(url) };
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(index, index + BASE64_CHUNK_BYTES));
  }
  return { url: `data:${type || "application/octet-stream"};base64,${btoa(binary)}`, release: () => {} };
}

async function presentCanonicalImage(
  image: HTMLImageElement,
  url: string,
  signal: AbortSignal,
  preview?: ImagePreviewHandoff,
): Promise<void> {
  if (preview?.url && preview.url !== url) {
    const preparation = new Image();
    preparation.src = url;
    await preparation.decode();
  }
  if (signal.aborted) return;
  image.src = url;
  if (preview?.url) {
    await image.decode();
    if (!signal.aborted) preview.url = undefined;
  }
}

export function setProtectedImageSource(
  image: HTMLImageElement,
  source: string,
  preview?: ImagePreviewHandoff,
): () => void {
  const protectedSource = isProtectedImageSource(source);
  if (!protectedSource && !preview?.url) {
    if (remoteImageHost(source) === null) image.src = source;
    return retainPendingImageUrl(source) ?? (() => {});
  }
  if (preview?.url) image.src = preview.url;
  if (!protectedSource && remoteImageHost(source) !== null) return () => {};
  const url = new URL(source, globalThis.location.href);
  const controller = new AbortController();
  let display: ImageDisplayUrl | undefined;
  if (!preview?.url) image.removeAttribute("src");
  const started = protectedSource ? performance.now() : 0;
  const sessionId = protectedSource
    ? /^\/api\/(?:code\/)?sessions\/([a-zA-Z0-9_.:-]+)\//.exec(url.pathname)?.[1]
    : undefined;
  let status: number | undefined;
  const load = async (): Promise<void> => {
    if (protectedSource) {
      const response = await apiFetch(url, { credentials: "same-origin", signal: controller.signal });
      status = response.status;
      if (!response.ok) throw new Error("Image access failed");
      const blob = await apiReadBody(response, () => response.blob(), true, "http");
      if (controller.signal.aborted) return;
      const prepared = await imageDisplayUrl(blob);
      if (controller.signal.aborted) {
        prepared.release();
        return;
      }
      display = prepared;
    }
    await presentCanonicalImage(image, display?.url ?? source, controller.signal, preview);
    if (protectedSource && !controller.signal.aborted) {
      networkLoad(sessionId, "image", started, true, { kind: "protected", status });
    }
  };
  void load().catch(() => {
    if (controller.signal.aborted) return;
    display?.release();
    display = undefined;
    if (preview?.url) image.src = preview.url;
    if (protectedSource) networkLoad(sessionId, "image", started, false, { kind: "protected", status });
    image.dispatchEvent(new Event("error"));
  });
  return () => {
    controller.abort();
    image.removeAttribute("src");
    display?.release();
  };
}
