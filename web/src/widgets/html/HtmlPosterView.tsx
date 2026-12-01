// The scripted `html_app` row inside the WidgetCard (docs/widget-html.md
// §8.1): the poster, the version facts and Run / Fullscreen / Immersive; the
// live inline frame after Run; the row's status while the page's single live
// frame is in the panel or the modal. A View: everything comes from props.

import { Alert, Box, Button, Chip, Stack, Typography } from "@mui/material";
import CodeRounded from "@mui/icons-material/CodeRounded";
import OpenInFullRounded from "@mui/icons-material/OpenInFullRounded";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import StopRounded from "@mui/icons-material/StopRounded";
import ViewSidebarOutlined from "@mui/icons-material/ViewSidebarOutlined";
import WebAssetRounded from "@mui/icons-material/WebAssetRounded";
import type { HtmlStagePlacement } from "./htmlStageModel";

export type HtmlRowPlacement = "row" | HtmlStagePlacement;

export interface HtmlPosterViewProps {
  title: string;
  version: number;
  /** The version's age, or null when unknown. */
  age: string | null;
  bytes: number;
  pack: string | null;
  /** The agent's poster, or null for the viewport glyph. */
  poster: React.ReactNode;
  /** Where the page's live frame is, as seen from this row. */
  placement: HtmlRowPlacement;
  /** Why this row's document stopped, while it is stopped. */
  stopped: string | null;
  inlineHeight: number;
  /** The inline slot (`HtmlGuestFrame`), while running inline. */
  inlineFrame: React.ReactNode;
  onRun: () => void;
  onStop: () => void;
  onFullscreen: () => void;
  onImmersive: () => void;
  onShow: () => void;
}

const ACTION = { textTransform: "none", minHeight: 30 } as const;

function sizeLabel(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function StatusLine({
  icon,
  children,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Stack
      direction="row"
      spacing={0.75}
      alignItems="flex-start"
      sx={{ typography: "caption", color: "text.secondary", lineHeight: 1.5 }}
    >
      <Box component="span" sx={{ display: "flex", fontSize: "1.25em", mt: "0.1em" }}>
        {icon}
      </Box>
      <Box sx={{ minWidth: 0 }}>{children}</Box>
    </Stack>
  );
}

function PosterBox({ poster, dim }: { poster: React.ReactNode; dim: boolean }): React.JSX.Element {
  return (
    <Box
      aria-hidden
      data-widget-html-poster={poster ? "image" : "glyph"}
      sx={{
        width: 280,
        flexShrink: 0,
        aspectRatio: "16 / 10",
        borderRadius: 1,
        border: 1,
        borderColor: "divider",
        overflow: "hidden",
        opacity: dim ? 0.55 : 1,
        bgcolor: poster ? undefined : "action.hover",
        display: "grid",
        placeItems: "center",
        color: "text.secondary",
      }}
    >
      {poster ?? <WebAssetRounded sx={{ fontSize: 40 }} />}
    </Box>
  );
}

function Actions(props: HtmlPosterViewProps): React.JSX.Element {
  return (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
      <Button
        size="small"
        variant="contained"
        disableElevation
        startIcon={<PlayArrowRounded />}
        onClick={props.onRun}
        data-html-action="run"
        sx={ACTION}
      >
        Run
      </Button>
      <Button
        size="small"
        variant="outlined"
        color="inherit"
        startIcon={<ViewSidebarOutlined />}
        onClick={props.onFullscreen}
        data-html-action="fullscreen"
        sx={ACTION}
      >
        Fullscreen
      </Button>
      <Button
        size="small"
        color="inherit"
        startIcon={<OpenInFullRounded />}
        onClick={props.onImmersive}
        data-html-action="immersive"
        sx={ACTION}
      >
        Immersive
      </Button>
    </Stack>
  );
}

function Running(props: HtmlPosterViewProps): React.JSX.Element {
  return (
    <>
      <Box
        data-html-inline=""
        sx={{
          height: props.inlineHeight,
          borderRadius: 1,
          border: 1,
          borderColor: "divider",
          overflow: "hidden",
        }}
      >
        {props.inlineFrame}
      </Box>
      <Stack direction="row" spacing={1}>
        <Button
          size="small"
          color="inherit"
          startIcon={<StopRounded />}
          onClick={props.onStop}
          sx={ACTION}
        >
          Stop
        </Button>
        <Button
          size="small"
          color="inherit"
          startIcon={<ViewSidebarOutlined />}
          onClick={props.onFullscreen}
          sx={ACTION}
        >
          Open in panel
        </Button>
      </Stack>
    </>
  );
}

/**
 * A scripted HTML widget version in the transcript: poster, facts and the
 * Run / Fullscreen / Immersive actions, or its inline frame while running.
 * @ux-role view
 * @ux-usage The body of an `html_app` widget row on an admitted Desktop Chrome.
 * @ux-status experimental
 */
export function HtmlPosterView(props: HtmlPosterViewProps): React.JSX.Element {
  const elsewhere = props.placement === "panel" || props.placement === "immersive";
  if (props.placement === "inline" && !props.stopped) {
    return (
      <Stack data-widget-html="scripted" spacing={1.25} sx={{ minWidth: 0 }}>
        <Running {...props} />
      </Stack>
    );
  }
  return (
    <Stack data-widget-html="scripted" spacing={1.25} sx={{ minWidth: 0 }}>
      <Stack direction="row" spacing={1.5} alignItems="flex-start">
        <PosterBox poster={props.poster} dim={elsewhere} />
        <Stack spacing={1} sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {`v${props.version}`}
            </Typography>
            {props.age ? (
              <Typography variant="body2" color="text.secondary">
                {props.age}
              </Typography>
            ) : null}
            {props.pack ? <Chip size="small" label={props.pack} /> : null}
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {`Interactive prototype · ${sizeLabel(props.bytes)} · ${props.version} ${props.version === 1 ? "version" : "versions"}`}
          </Typography>
          <Actions {...props} />
        </Stack>
      </Stack>
      {props.stopped ? (
        <Alert severity="warning" variant="outlined">
          {props.stopped}
        </Alert>
      ) : null}
      {elsewhere && !props.stopped ? (
        <StatusLine
          icon={
            props.placement === "panel" ? (
              <ViewSidebarOutlined fontSize="inherit" />
            ) : (
              <OpenInFullRounded fontSize="inherit" />
            )
          }
        >
          <Box component="span" sx={{ fontWeight: 600, color: "text.primary" }}>
            {props.placement === "panel" ? "Showing in panel" : "Showing full screen"}
          </Box>
          {` · v${props.version} `}
          <Button
            size="small"
            onClick={props.onShow}
            sx={{ textTransform: "none", minWidth: 0, py: 0 }}
          >
            Show
          </Button>
        </StatusLine>
      ) : null}
      {!elsewhere && !props.stopped ? (
        <StatusLine icon={<CodeRounded fontSize="inherit" />}>
          Runs sandboxed: no network, no Cowboy credentials.
        </StatusLine>
      ) : null}
    </Stack>
  );
}
