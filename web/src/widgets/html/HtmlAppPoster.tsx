// The `html_app` row body (docs/widget-html.md §8.1): a poster card of the
// stored version, and the agent's fallback. The document itself never runs or
// renders here: the scripted and static renders, and their Run / Fullscreen /
// Open actions, arrive with steps 3 and 4 of §12.
//
// TODO(widget-html step 3): promote the accepted scene's `HtmlPoster`
// (web/src/ux/drafts/HtmlPoster.tsx) with the ux-promote skill once
// `HtmlGuestFrame` and the stage exist, and switch the html-widget scene to
// the promoted component. Until then this minimal poster stays close to the
// accepted layout without its draft-only frame preview.

import { lazy, Suspense } from "react";
import { Box, Chip, Stack, Typography } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import InfoOutlined from "@mui/icons-material/InfoOutlined";
import WebAssetRounded from "@mui/icons-material/WebAssetRounded";
import type { ImageSource } from "../../../../contracts/widget-v1.ts";
import type { ParsedNode } from "../widgetDocument";
import { useWidgetVerified } from "../widgetMode";
import { useWidgetInteraction } from "../widgetInteractions";
import { pictureUrl } from "../WidgetImages";
import { Fallback } from "../WidgetApp";

type HtmlAppData = Extract<ParsedNode, { type: "html_app" }>;

const PosterImage = lazy(() => import("./HtmlPosterImage"));

/** The poster source for a scheme: the matching one of a pair, else the
 *  single poster, which is dimmed in dark mode (§3.3). */
export function posterFor(
  poster: HtmlAppData["poster"],
  scheme: "light" | "dark",
): { src: ImageSource; dimmed: boolean } | null {
  if (!poster) return null;
  if ("kind" in poster) return { src: poster, dimmed: scheme === "dark" };
  return { src: poster[scheme], dimmed: false };
}

export function sizeLabel(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

export interface HtmlAppPosterViewProps {
  title: string;
  /** The stored version shown, `v<n>`. */
  version: number;
  bytes: number;
  /** `<pack> <version>` when the version was stamped against a design pack. */
  pack: string | null;
  /** A verified poster URL (an artifact or a data PNG), or null for the glyph. */
  posterUrl: string | null;
  /** Dim a single light poster in dark mode. */
  dimmed: boolean;
  fallback: string;
}

/**
 * Poster card of an agent-written HTML widget version.
 * @ux-role html-widget-poster
 * @ux-usage The body of an `html_app` widget row in the transcript.
 * @ux-status experimental
 */
export function HtmlAppPosterView(props: HtmlAppPosterViewProps): React.JSX.Element {
  return (
    <Stack
      data-widget-html=""
      direction={{ xs: "column", sm: "row" }}
      spacing={1.5}
      alignItems={{ xs: "stretch", sm: "flex-start" }}
      sx={{ minWidth: 0 }}
    >
      <Box
        data-widget-html-poster={props.posterUrl ? "image" : "glyph"}
        sx={{
          width: { xs: "100%", sm: 280 },
          flexShrink: 0,
          aspectRatio: "16 / 10",
          borderRadius: 1,
          border: 1,
          borderColor: "divider",
          overflow: "hidden",
          bgcolor: "action.hover",
          display: "grid",
          placeItems: "center",
          color: "text.secondary",
        }}
      >
        {props.posterUrl ? (
          <Suspense fallback={null}>
            <PosterImage
              url={props.posterUrl}
              alt={`${props.title} poster`}
              dimmed={props.dimmed}
            />
          </Suspense>
        ) : (
          <WebAssetRounded aria-label="HTML document" sx={{ fontSize: 40 }} />
        )}
      </Box>
      <Stack spacing={1} sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
            {props.title}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {`v${props.version} · ${sizeLabel(props.bytes)}`}
          </Typography>
          {props.pack ? <Chip size="small" label={props.pack} /> : null}
        </Stack>
        <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {props.fallback}
        </Typography>
        <Stack
          direction="row"
          spacing={0.75}
          alignItems="flex-start"
          sx={{ typography: "caption", color: "text.secondary", lineHeight: 1.5 }}
        >
          <InfoOutlined sx={{ fontSize: "1.25em", mt: "0.1em" }} aria-hidden />
          <Box sx={{ minWidth: 0 }}>
            Interactive HTML preview is not available in this version of Cowboy yet.
          </Box>
        </Stack>
      </Stack>
    </Stack>
  );
}

/** The `html_app` node: a poster for a published, stored version; the
 *  fallback anywhere else (an inline fence, a write form, a closed widget). */
export function HtmlAppNode({ node }: { node: HtmlAppData }): React.JSX.Element {
  const verified = useWidgetVerified();
  const interaction = useWidgetInteraction();
  const scheme = useTheme().palette.mode;
  if (!verified || !node.html) return <Fallback node={node} note={null} />;
  if (interaction?.closed)
    return <Fallback node={node} note={`“${node.title}” was closed by the agent.`} />;
  const poster = posterFor(node.poster, scheme);
  const design = node.design && "provider" in node.design ? node.design : null;
  return (
    <HtmlAppPosterView
      title={node.title}
      version={node.html.version}
      bytes={node.html.bytes}
      pack={design ? `${design.pack} ${design.version}` : null}
      posterUrl={poster ? pictureUrl(poster.src, true) : null}
      dimmed={poster?.dimmed ?? false}
      fallback={node.fallback}
    />
  );
}
