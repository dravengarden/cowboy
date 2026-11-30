// The html_app row body inside the real WidgetCard (docs/widget-html.md §8.1):
// poster, facts and per-platform actions; the live inline frame after Run;
// the row's status while the single live frame is elsewhere.

import {
  CodeRounded,
  InfoOutlined,
  LinkRounded,
  LockOutlined,
  OpenInFullRounded,
  PlayArrowRounded,
  StopRounded,
  ViewSidebarOutlined,
  WebAssetRounded,
} from "@mui/icons-material";
import { Box, Button, Chip, Stack, Typography } from "@mui/material";
import { HtmlGuestFrame } from "./HtmlGuestFrame";
import {
  type HtmlApp,
  type HtmlPlacement,
  type HtmlPlatform,
  sizeLabel,
  versionOf,
} from "./htmlWidgetModel";

export interface HtmlPosterProps {
  app: HtmlApp;
  version: number;
  platform: HtmlPlatform;
  placement: HtmlPlacement;
  desktop: boolean;
  frameTheme: "light" | "dark";
  onRun: () => void;
  onStop: () => void;
  onFullscreen: () => void;
  onImmersive: () => void;
  onOpen: () => void;
  onShow: () => void;
  onCopyLink: () => void;
  onSend: (text: string) => void;
}

function StatusLine({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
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

export function HtmlPoster({
  app,
  version,
  platform,
  placement,
  desktop,
  frameTheme,
  onRun,
  onStop,
  onFullscreen,
  onImmersive,
  onOpen,
  onShow,
  onCopyLink,
  onSend,
}: HtmlPosterProps): React.JSX.Element {
  const v = versionOf(app, version);
  const elsewhere = placement === "panel" || placement === "immersive";
  const running = placement === "inline";
  const actionSx = { textTransform: "none", minHeight: desktop ? 30 : 44 } as const;
  return (
    <Stack data-ux-new="HtmlPoster" spacing={1.25} sx={{ minWidth: 0 }}>
      {running ? (
        <Box
          data-ux-new="HtmlInlineFrame"
          sx={{
            height: 360,
            borderRadius: 1,
            border: 1,
            borderColor: "divider",
            overflow: "hidden",
          }}
        >
          <HtmlGuestFrame
            html={v.html}
            scripted
            frameTheme={frameTheme}
            displayMode="inline"
            layoutWidth={0}
            title={`${app.title} v${v.version}`}
            onSend={onSend}
          />
        </Box>
      ) : (
        <Stack
          direction={desktop ? "row" : "column"}
          spacing={1.5}
          alignItems={desktop ? "flex-start" : "stretch"}
        >
          <Box
            aria-hidden
            sx={{
              width: desktop ? 280 : "100%",
              flexShrink: 0,
              aspectRatio: "16 / 10",
              borderRadius: 1,
              border: 1,
              borderColor: "divider",
              overflow: "hidden",
              opacity: elsewhere ? 0.55 : 1,
            }}
          >
            <HtmlGuestFrame
              html={v.staticHtml}
              scripted={false}
              frameTheme={frameTheme}
              displayMode="inline"
              layoutWidth={820}
              inert
              title={`${app.title} poster`}
            />
          </Box>
          <Stack spacing={1} sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {`v${v.version}`}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {v.age}
              </Typography>
              {app.pack ? <Chip size="small" label={app.pack} /> : null}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {`Interactive prototype · ${sizeLabel(v.html)} · ${app.versions.length} versions`}
            </Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {platform === "chrome" ? (
                <>
                  <Button
                    size="small"
                    variant="contained"
                    disableElevation
                    startIcon={<PlayArrowRounded />}
                    onClick={onRun}
                    sx={actionSx}
                  >
                    Run
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    color="inherit"
                    startIcon={<ViewSidebarOutlined />}
                    onClick={onFullscreen}
                    sx={actionSx}
                  >
                    Fullscreen
                  </Button>
                  <Button
                    size="small"
                    color="inherit"
                    startIcon={<OpenInFullRounded />}
                    onClick={onImmersive}
                    sx={actionSx}
                  >
                    Immersive
                  </Button>
                </>
              ) : platform === "ios" ? (
                <Button
                  size="small"
                  variant="contained"
                  disableElevation
                  startIcon={<OpenInFullRounded />}
                  onClick={onFullscreen}
                  sx={actionSx}
                >
                  Fullscreen
                </Button>
              ) : (
                <Button
                  size="small"
                  variant="contained"
                  disableElevation
                  startIcon={<WebAssetRounded />}
                  onClick={onOpen}
                  sx={actionSx}
                >
                  Open
                </Button>
              )}
            </Stack>
          </Stack>
        </Stack>
      )}
      {running ? (
        <Stack direction="row" spacing={1}>
          <Button
            size="small"
            color="inherit"
            startIcon={<StopRounded />}
            onClick={onStop}
            sx={actionSx}
          >
            Stop
          </Button>
          <Button
            size="small"
            color="inherit"
            startIcon={<ViewSidebarOutlined />}
            onClick={onFullscreen}
            sx={actionSx}
          >
            Open in panel
          </Button>
        </Stack>
      ) : null}
      {elsewhere ? (
        <Box data-ux-new="HtmlRowStageState">
          <StatusLine
            icon={
              placement === "panel" ? (
                <ViewSidebarOutlined fontSize="inherit" />
              ) : (
                <OpenInFullRounded fontSize="inherit" />
              )
            }
          >
            <Box component="span" sx={{ fontWeight: 600, color: "text.primary" }}>
              {placement === "panel" ? "Showing in panel" : "Showing full screen"}
            </Box>
            {` · v${v.version} `}
            <Button
              size="small"
              onClick={onShow}
              sx={{ textTransform: "none", minWidth: 0, py: 0 }}
            >
              Show
            </Button>
          </StatusLine>
        </Box>
      ) : null}
      {platform === "static" && !running ? (
        <Box data-ux-new="HtmlRowStaticInfo">
          <StatusLine icon={<InfoOutlined fontSize="inherit" />}>
            Interactive version runs in the Cowboy app or in Chrome on a Mac.{" "}
            <Button
              size="small"
              startIcon={<LinkRounded />}
              onClick={onCopyLink}
              sx={{ textTransform: "none", py: 0 }}
            >
              {desktop ? "Copy link" : "Open on Desktop"}
            </Button>
          </StatusLine>
        </Box>
      ) : null}
      {platform === "ios" ? (
        <Box data-ux-new="HtmlRowPlatformNote">
          <StatusLine icon={<LockOutlined fontSize="inherit" />}>
            Opens in the native Lockdown view; no inline run.
          </StatusLine>
        </Box>
      ) : null}
      {platform === "chrome" && !running && !elsewhere ? (
        <StatusLine icon={<CodeRounded fontSize="inherit" />}>
          Runs sandboxed: no network, no Cowboy credentials.
        </StatusLine>
      ) : null}
    </Stack>
  );
}
