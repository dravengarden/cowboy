import { ImageLightbox, type ImageLightboxProps } from "@cowboy/app-shell";
import { useContext } from "react";
import { SurfaceContext } from "./surface/SurfaceProfile";
import { useProtectedImageLightbox } from "./useProtectedImageLightbox";

/** Cowboy owns authenticated loading; the shared gallery owns all gestures. */
export function ProtectedImageLightbox(props: ImageLightboxProps): React.JSX.Element | null {
  const images = useProtectedImageLightbox(props.images, props.index);
  // Desktop is keyboard-first: show the lightbox key map there.
  const desktop = useContext(SurfaceContext)?.kind === "desktop";
  return <ImageLightbox keyHints={desktop} {...props} images={images} />;
}
