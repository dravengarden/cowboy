// Build-time replacement for src/ProtectedImage.tsx and src/protectedImage.ts.
// Bun's resolver (1.3/1.4) maps "./protectedImage" onto the sibling
// "ProtectedImage.tsx" that differs only in case, so a Bun.build of the real
// pair fails. Scenes show only data: and same-document images, which need no
// protection, so a plain <img> stands in.
import { forwardRef, type ImgHTMLAttributes } from "react";

export const ProtectedImage = forwardRef<HTMLImageElement, ImgHTMLAttributes<HTMLImageElement>>(
  function ProtectedImage(props, ref) {
    return <img ref={ref} alt="" {...props} />;
  },
);

export function isProtectedImageSource(_source: string): boolean {
  return false;
}

export function remoteImageHost(_source: string): string | null {
  return null;
}

export interface ImageDisplayUrl {
  url: string;
  release: () => void;
}

export async function imageDisplayUrl(blob: Blob): Promise<ImageDisplayUrl> {
  const url = URL.createObjectURL(blob);
  return { url, release: () => URL.revokeObjectURL(url) };
}

export function setProtectedImageSource(image: HTMLImageElement, source: string): () => void {
  image.src = source;
  return () => undefined;
}
