// Browser-only idle, identity and transport ports. Dataset admission is
// performed by the caller before the immutable body reaches this transport.
export function defaultIdentity(): {
  platform: "ios" | "macos" | "web";
  surface: "mobile" | "tablet" | "desktop";
  build: string;
} {
  const ua = globalThis.navigator?.userAgent ?? "";
  const platform: "ios" | "macos" | "web" =
    /iPad|iPhone|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && (globalThis.navigator?.maxTouchPoints ?? 0) > 1)
      ? "ios"
      : /Macintosh/.test(ua)
        ? "macos"
        : "web";
  const coarse = globalThis.matchMedia?.("(pointer: coarse)").matches === true;
  const width = globalThis.innerWidth ?? 0;
  const surface: "mobile" | "tablet" | "desktop" = !coarse
    ? "desktop"
    : width >= 768
      ? "tablet"
      : "mobile";
  const build =
    globalThis.document
      ?.querySelector<HTMLScriptElement>('script[type="module"][src]')
      ?.src.split("/")
      .pop()
      ?.slice(0, 128) ?? "development";
  return { platform, surface, build };
}

export function defaultScheduleIdle(cb: () => void): () => void {
  const ric = (
    globalThis as typeof globalThis & {
      requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }
  ).requestIdleCallback;
  const cic = (
    globalThis as typeof globalThis & {
      cancelIdleCallback?: (id: number) => void;
    }
  ).cancelIdleCallback;
  if (typeof ric === "function") {
    const id = ric(cb, { timeout: 2_000 });
    return () => {
      if (typeof cic === "function") cic(id);
    };
  }
  const timer = globalThis.setTimeout(cb, 200);
  return () => globalThis.clearTimeout(timer);
}

export async function defaultSend(
  url: string,
  body: string,
  keepalive: boolean,
  signal?: AbortSignal,
  datasetId?: string,
): Promise<number> {
  const timeout = AbortSignal.timeout(6000);
  const init: RequestInit & { priority?: "low" } = {
    method: "POST",
    credentials: "same-origin",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      ...(datasetId ? { "x-cowboy-dataset": datasetId } : {}),
    },
    body,
    keepalive,
    priority: "low",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  const response = await globalThis.fetch(url, init);
  return response.status;
}
