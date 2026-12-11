import { apiReadBody } from "./api/httpClient";
import type { ImageLightboxProps } from "@cowboy/app-shell";
import { useEffect, useState } from "react";
import { fetchProtectedImageRaw } from "./api/sessionApi";
import {
  type ImageDisplayUrl,
  imageDisplayUrl,
  isProtectedImageSource,
  remoteImageHost,
} from "./imageSources";

const EMPTY = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

export function useProtectedImageLightbox(
  images: ImageLightboxProps["images"],
  index: ImageLightboxProps["index"],
): ImageLightboxProps["images"] {
  const current = index === null ? undefined : images[index];
  const source =
    current && current.kind !== "inline-svg" && isProtectedImageSource(current.src)
      ? current.src
      : undefined;
  const [loaded, setLoaded] = useState<{ source: string; url: string }>();
  useEffect(() => {
    if (!source) return;
    const abort = new AbortController();
    let display: ImageDisplayUrl | undefined;
    void fetchProtectedImageRaw(source, abort.signal)
      .then(async (response) => {
        if (!response.ok) throw new Error("Image access failed");
        const blob = await apiReadBody(response, () => response.blob(), true, "http");
        if (abort.signal.aborted) return;
        const prepared = await imageDisplayUrl(blob);
        if (abort.signal.aborted) {
          prepared.release();
          return;
        }
        display = prepared;
        setLoaded({ source, url: prepared.url });
      })
      .catch(() => {});
    return () => {
      abort.abort();
      display?.release();
    };
  }, [source]);
  return images.map((item) => {
    if (item.kind === "inline-svg") return item;
    if (isProtectedImageSource(item.src)) {
      return {
        ...item,
        src: loaded?.source === item.src && source === item.src ? loaded.url : EMPTY,
      };
    }
    return remoteImageHost(item.src) === null ? item : { ...item, src: EMPTY };
  });
}
