// The `html_app` row body (docs/widget-html.md §8.1): a poster card of the
// stored version. On an admitted Desktop Chrome whose Controller serves HTML
// apps (`widgets.html_apps`), the card offers Run, Fullscreen and Immersive,
// and the page's one live frame may run inline in it; everywhere else it
// shows the poster and the agent's fallback, and nothing runs.

import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { Box, Chip, Stack, Typography } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import InfoOutlined from "@mui/icons-material/InfoOutlined";
import WebAssetRounded from "@mui/icons-material/WebAssetRounded";
import type { ImageSource } from "../../../../contracts/widget-v1.ts";
import { useServices } from "../../services/context";
import { SurfaceContext } from "../../surface/SurfaceProfile";
import { relativeAge } from "../../syncStatus";
import type { ParsedNode } from "../widgetDocument";
import { useWidgetMode, useWidgetVerified } from "../widgetMode";
import { useWidgetInteraction } from "../widgetInteractions";
import { pictureUrl } from "../WidgetImages";
import { Fallback } from "../WidgetApp";
import { HtmlGuestFrame, useFrameBackground } from "./HtmlGuestFrame";
import { HtmlPosterView, type HtmlRowPlacement } from "./HtmlPosterView";
import { INLINE_HEIGHT, type HtmlStageTarget } from "./htmlStageModel";

type HtmlAppData = Extract<ParsedNode, { type: "html_app" }>;

const PosterImage = lazy(() => import("./HtmlPosterImage"));

/** What the row knows that the node does not: its handle and publish time. */
export const HtmlRowContext = createContext<{ handle: string | null; updatedAtMs: number | null }>({
  handle: null,
  updatedAtMs: null,
});

/** The agent poster, lazily loaded (only rows with a poster fetch it). */
export function HtmlPosterPicture({
  url,
  alt,
  dimmed,
}: {
  url: string;
  alt: string;
  dimmed: boolean;
}): React.JSX.Element {
  return (
    <Suspense fallback={null}>
      <PosterImage url={url} alt={alt} dimmed={dimmed} />
    </Suspense>
  );
}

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
 * @ux-role view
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
          <HtmlPosterPicture
            url={props.posterUrl}
            alt={`${props.title} poster`}
            dimmed={props.dimmed}
          />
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

/** Whether this page may run scripted HTML: Desktop, an admitted engine,
 *  a Controller serving the shell, and a page host for the stage. */
export function useScriptedHtml(wanted = true): boolean {
  const { htmlApps } = useServices();
  const desktop = useContext(SurfaceContext)?.kind === "desktop" && wanted;
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!desktop) return undefined;
    let current = true;
    void htmlApps.available().then((yes) => {
      if (current) setAvailable(yes && htmlApps.stage.hosted > 0);
    });
    return () => {
      current = false;
    };
  }, [desktop, htmlApps]);
  return desktop && available;
}

/** The stage target of a stored `html_app` row. */
export function htmlStageTarget(
  node: HtmlAppData,
  row: { sessionId: string; widgetId: string; handle: string | null; updatedAtMs: number | null },
): HtmlStageTarget | null {
  if (!node.html) return null;
  const design = node.design && "provider" in node.design ? node.design : null;
  return {
    sessionId: row.sessionId,
    widgetId: row.widgetId,
    nodeId: node.id,
    handle: row.handle,
    title: node.title,
    version: node.html.version,
    sha256: node.html.sha256,
    bytes: node.html.bytes,
    pack: design ? `${design.pack} ${design.version}` : null,
    publishedAtMs: row.updatedAtMs,
  };
}

/** The scripted row: poster and actions, or the inline frame after Run. */
function ScriptedHtmlRow({
  node,
  target,
}: {
  node: HtmlAppData;
  target: HtmlStageTarget;
}): React.JSX.Element {
  const { htmlApps, clock } = useServices();
  const stage = htmlApps.stage;
  const snapshot = useSyncExternalStore(stage.subscribe, stage.getSnapshot);
  const scheme = useTheme().palette.mode;
  const mine = stage.shows(target) && snapshot.target?.version === target.version;
  const placement: HtmlRowPlacement = mine && snapshot.placement ? snapshot.placement : "row";
  const poster = posterFor(node.poster, scheme);
  const posterUrl = poster ? pictureUrl(poster.src, true) : null;
  const background = useFrameBackground(snapshot.frameTheme ?? scheme);
  return (
    <HtmlPosterView
      title={node.title}
      version={target.version}
      age={relativeAge(target.publishedAtMs ?? undefined, clock.now())}
      bytes={target.bytes}
      pack={target.pack}
      poster={
        poster && posterUrl ? (
          <HtmlPosterPicture url={posterUrl} alt={`${node.title} poster`} dimmed={poster.dimmed} />
        ) : null
      }
      placement={placement}
      stopped={mine && snapshot.status === "stopped" ? snapshot.message : null}
      inlineHeight={INLINE_HEIGHT[node.height ?? "md"]}
      inlineFrame={
        placement === "inline" ? (
          <HtmlGuestFrame placement="inline" background={background} />
        ) : null
      }
      onRun={() => stage.open(target, "inline")}
      onStop={() => stage.close()}
      onFullscreen={() => stage.open(target, "panel")}
      onImmersive={() => stage.open(target, "immersive")}
      onShow={() => stage.open(target, snapshot.placement ?? "panel")}
    />
  );
}

/** The `html_app` node: a poster for a published, stored version (with the
 *  actions where scripted HTML runs); the fallback anywhere else (an inline
 *  fence, a write form, a closed widget). */
export function HtmlAppNode({ node }: { node: HtmlAppData }): React.JSX.Element {
  const verified = useWidgetVerified();
  const interaction = useWidgetInteraction();
  const row = useContext(HtmlRowContext);
  const mode = useWidgetMode();
  const scheme = useTheme().palette.mode;
  const scripted = useScriptedHtml();
  if (!verified || !node.html) return <Fallback node={node} note={null} />;
  if (interaction?.closed)
    return <Fallback node={node} note={`“${node.title}” was closed by the agent.`} />;
  const target =
    interaction && mode !== "inspector"
      ? htmlStageTarget(node, {
          ...row,
          sessionId: interaction.sessionId,
          widgetId: interaction.widgetId,
        })
      : null;
  if (scripted && target) return <ScriptedHtmlRow node={node} target={target} />;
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
