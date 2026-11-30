// The agent's poster of an HTML widget (lazy: only rows with a poster load
// it). `ProtectedImage` fetches same-origin artifacts with the session cookie.

import { ProtectedImage } from "../../ProtectedImage";

export default function HtmlPosterImage({
  url,
  alt,
  dimmed,
}: {
  url: string;
  alt: string;
  dimmed: boolean;
}): React.JSX.Element {
  return (
    <ProtectedImage
      src={url}
      alt={alt}
      loading="lazy"
      style={{
        display: "block",
        width: "100%",
        height: "100%",
        objectFit: "cover",
        objectPosition: "top",
        // A light screenshot must not glare in a dark transcript.
        filter: dimmed ? "brightness(0.8)" : undefined,
      }}
    />
  );
}
