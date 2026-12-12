import { Box } from "@mui/material";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, type ImgHTMLAttributes } from "react";
import { openExternalUrl, safeAuthenticationUrl } from "./openExternal";
import { type ImagePreviewHandoff, isProtectedImageSource, remoteImageHost, setProtectedImageSource } from "./imageSources";

/** The document CSP refuses remote images, so this names the host a click would
 * contact and opens the image outside the app. */
function RemoteImagePlaceholder(
  { source, alt, className }: { source: string; alt: string | undefined; className: string | undefined },
): React.JSX.Element {
  const host = remoteImageHost(source);
  const target = safeAuthenticationUrl(source);
  return (
    <Box
      component="button"
      type="button"
      className={className}
      data-remote-image-placeholder={host ?? ""}
      disabled={!target}
      title={source}
      onClick={(event: React.MouseEvent): void => {
        event.stopPropagation();
        if (target) openExternalUrl(target);
      }}
      sx={{
        display: "inline-block",
        px: 1,
        py: 0.5,
        font: "inherit",
        fontSize: "0.85em",
        color: "text.secondary",
        bgcolor: "action.hover",
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        overflowWrap: "anywhere",
        textAlign: "start",
        cursor: target ? "pointer" : "default",
      }}
    >
      {target ? `Open image from ${host}` : "Image address is not valid"}
      {alt ? ` · ${alt}` : ""}
    </Box>
  );
}

/** Keeps the same img DOM, layout, load events and gesture ref as the host. */
export const ProtectedImage = forwardRef<HTMLImageElement, ImgHTMLAttributes<HTMLImageElement> & {
  preview?: ImagePreviewHandoff | undefined;
}>(
  function ProtectedImage({ src, preview, ...props }, forwardedRef) {
    const element = useRef<HTMLImageElement>(null);
    useImperativeHandle(forwardedRef, () => element.current!, []);
    const remote = src !== undefined && remoteImageHost(src) !== null;
    useLayoutEffect(() => {
      const image = element.current;
      if (image && src && preview) return setProtectedImageSource(image, src, preview);
      return undefined;
    }, [src, preview]);
    useEffect(() => {
      const image = element.current;
      if (image && src && !remote && !preview) return setProtectedImageSource(image, src);
      return undefined;
    }, [src, remote, preview]);
    if (src && remote && !preview?.url) {
      return <RemoteImagePlaceholder source={src} alt={props.alt} className={props.className} />;
    }
    return <img {...props} ref={element} src={src && !preview && !isProtectedImageSource(src) ? src : undefined} />;
  },
);
