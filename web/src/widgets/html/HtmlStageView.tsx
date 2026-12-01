// The Desktop HTML stage (docs/widget-html.md §8.2): the toolbar outside the
// frame (title, version, viewport presets and scale, frame theme, reload,
// source, more, immersive, close), the frame area and the stage's key line.
// A View: every value and action comes from props.

import { useState } from "react";
import {
  Box,
  Button,
  Divider,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import CloseFullscreenRounded from "@mui/icons-material/CloseFullscreenRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import CodeRounded from "@mui/icons-material/CodeRounded";
import ContentCopyRounded from "@mui/icons-material/ContentCopyRounded";
import DarkModeOutlined from "@mui/icons-material/DarkModeOutlined";
import DownloadRounded from "@mui/icons-material/DownloadRounded";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import LightModeOutlined from "@mui/icons-material/LightModeOutlined";
import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import OpenInFullRounded from "@mui/icons-material/OpenInFullRounded";
import RefreshRounded from "@mui/icons-material/RefreshRounded";
import {
  type HtmlStagePlacement,
  STAGE_KEYS,
  VIEWPORT_PRESETS,
  type ViewportPresetId,
} from "./htmlStageModel";

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

export interface HtmlStageViewProps {
  title: string;
  handle: string | null;
  version: number;
  /** The version's age, for the version menu. */
  age: string | null;
  placement: Exclude<HtmlStagePlacement, "inline">;
  frameTheme: "light" | "dark";
  preset: ViewportPresetId;
  scale: number;
  /** The source view replaces the frame. */
  showSource: boolean;
  source: string | null;
  /** A notice above the frame (a restart's state loss). */
  notice?: React.ReactNode;
  /** The frame area (an `HtmlGuestFrame`). */
  frame: React.ReactNode;
  regionRef?: React.Ref<HTMLElement> | undefined;
  onKeyDown?: ((event: React.KeyboardEvent<HTMLElement>) => void) | undefined;
  onPreset: (preset: ViewportPresetId) => void;
  onFrameTheme: () => void;
  onReload: () => void;
  onToggleSource: () => void;
  onCopySource: () => void;
  onDownload: () => void;
  onToggleImmersive: () => void;
  onClose: () => void;
}

function Keycap({ children }: { children: string }): React.JSX.Element {
  return (
    <Box
      component="kbd"
      sx={{
        px: 0.5,
        minWidth: 18,
        display: "inline-flex",
        justifyContent: "center",
        border: 1,
        borderColor: "divider",
        borderRadius: 0.75,
        fontFamily: MONO,
        fontSize: "0.72rem",
        lineHeight: 1.5,
        color: "text.primary",
      }}
    >
      {children}
    </Box>
  );
}

function VersionMenu({
  version,
  age,
}: Pick<HtmlStageViewProps, "version" | "age">): React.JSX.Element {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <Box data-html-stage-version="">
      <Button
        size="small"
        color="inherit"
        endIcon={<ExpandMoreRounded />}
        aria-haspopup="menu"
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ textTransform: "none", minWidth: 0, fontWeight: 650 }}
      >
        {`v${version}`}
      </Button>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        <MenuItem selected onClick={() => setAnchor(null)}>
          <ListItemText primary={`v${version}`} secondary={age ?? undefined} />
        </MenuItem>
        <Divider />
        <MenuItem disabled>
          <ListItemText primary="Older versions and Compare arrive with the versions view" />
        </MenuItem>
      </Menu>
    </Box>
  );
}

function PresetGroup({
  preset,
  scale,
  onPreset,
}: Pick<HtmlStageViewProps, "preset" | "scale" | "onPreset">): React.JSX.Element {
  return (
    <>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={preset}
        onChange={(_e, next: ViewportPresetId | null) => next && onPreset(next)}
        aria-label="Viewport"
      >
        {VIEWPORT_PRESETS.map((p) => (
          <ToggleButton
            key={p.id}
            value={p.id}
            aria-label={p.label}
            sx={{ px: 1, py: 0.25, textTransform: "none" }}
          >
            <Tooltip title={`${p.label} (${p.key})`}>
              <Typography variant="caption" component="span">
                {p.id === "fit" ? "Fit" : p.width}
              </Typography>
            </Tooltip>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ width: 40, textAlign: "right" }}
        aria-label="Scale"
      >
        {`${Math.round(scale * 100)}%`}
      </Typography>
    </>
  );
}

function MoreMenu({
  onCopySource,
  onDownload,
}: Pick<HtmlStageViewProps, "onCopySource" | "onDownload">): React.JSX.Element {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const items = [
    {
      icon: <ContentCopyRounded fontSize="small" />,
      label: "Copy source",
      key: "y",
      run: onCopySource,
    },
    {
      icon: <DownloadRounded fontSize="small" />,
      label: "Download .html (opens outside Cowboy's sandbox)",
      key: "",
      run: onDownload,
    },
  ];
  return (
    <>
      <IconButton
        size="small"
        aria-label="More stage commands"
        aria-haspopup="menu"
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        <MoreHorizRounded fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        {items.map((item) => (
          <MenuItem
            key={item.label}
            onClick={() => {
              setAnchor(null);
              item.run();
            }}
          >
            <ListItemIcon>{item.icon}</ListItemIcon>
            <ListItemText primary={item.label} />
            {item.key ? <Keycap>{item.key}</Keycap> : null}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

function StageToolbar(props: HtmlStageViewProps): React.JSX.Element {
  const panel = props.placement === "panel";
  return (
    <Stack
      direction="row"
      alignItems="center"
      spacing={0.5}
      data-html-stage-toolbar=""
      sx={{ px: 1, minHeight: 44, borderBottom: 1, borderColor: "divider", flexShrink: 0 }}
    >
      <Typography
        variant="subtitle2"
        noWrap
        sx={{
          fontWeight: 650,
          minWidth: 0,
          flexShrink: 1,
          // Immersive: the DesktopModal title row already names the document.
          display: panel ? { xs: "none", md: "block" } : "none",
        }}
      >
        {props.title}
      </Typography>
      <VersionMenu version={props.version} age={props.age} />
      <Box sx={{ flex: 1 }} />
      <PresetGroup preset={props.preset} scale={props.scale} onPreset={props.onPreset} />
      <Tooltip title="Frame theme (t)">
        <IconButton
          size="small"
          aria-label="Frame theme"
          aria-pressed={props.frameTheme === "dark"}
          onClick={props.onFrameTheme}
        >
          {props.frameTheme === "dark" ? (
            <LightModeOutlined fontSize="small" />
          ) : (
            <DarkModeOutlined fontSize="small" />
          )}
        </IconButton>
      </Tooltip>
      <Tooltip title="Reload (r)">
        <IconButton size="small" aria-label="Reload document" onClick={props.onReload}>
          <RefreshRounded fontSize="small" />
        </IconButton>
      </Tooltip>
      <Tooltip title="Source (s)">
        <IconButton
          size="small"
          aria-label="View source"
          aria-pressed={props.showSource}
          onClick={props.onToggleSource}
        >
          <CodeRounded fontSize="small" />
        </IconButton>
      </Tooltip>
      <MoreMenu onCopySource={props.onCopySource} onDownload={props.onDownload} />
      <Tooltip title={panel ? "Immersive (f)" : "Back to panel (f)"}>
        <IconButton size="small" aria-label="Immersive" onClick={props.onToggleImmersive}>
          {panel ? (
            <OpenInFullRounded fontSize="small" />
          ) : (
            <CloseFullscreenRounded fontSize="small" />
          )}
        </IconButton>
      </Tooltip>
      {panel ? (
        <Tooltip title="Close (Esc)">
          <IconButton size="small" aria-label="Close stage" onClick={props.onClose}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Tooltip>
      ) : null}
    </Stack>
  );
}

function KeyLine(): React.JSX.Element {
  return (
    <Stack
      direction="row"
      spacing={1}
      alignItems="center"
      data-html-stage-keys=""
      sx={{
        px: 1.25,
        minHeight: 28,
        borderTop: 1,
        borderColor: "divider",
        flexShrink: 0,
        overflow: "hidden",
        whiteSpace: "nowrap",
        typography: "caption",
        color: "text.secondary",
      }}
    >
      <Typography variant="caption" sx={{ fontWeight: 700, letterSpacing: "0.06em" }}>
        STAGE
      </Typography>
      {STAGE_KEYS.map(([k, label]) => (
        <Stack key={k} direction="row" spacing={0.5} alignItems="center">
          {k.split(" ").map((c) => (
            <Keycap key={c}>{c}</Keycap>
          ))}
          <span>{label}</span>
        </Stack>
      ))}
    </Stack>
  );
}

/**
 * The Desktop stage of an HTML widget: toolbar, frame and key line.
 * @ux-role view
 * @ux-usage The Conversation pane's side panel and the immersive modal.
 * @ux-status experimental
 */
export function HtmlStageView(props: HtmlStageViewProps): React.JSX.Element {
  return (
    <Box
      ref={props.regionRef}
      component="section"
      role="region"
      aria-label={`HTML widget${props.handle ? ` #${props.handle}` : ""}`}
      tabIndex={-1}
      data-desktop-keys="own"
      data-html-stage={props.placement}
      onKeyDown={props.onKeyDown}
      sx={{
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        minHeight: 0,
        height: "100%",
        bgcolor: "background.paper",
        outline: "none",
      }}
    >
      <StageToolbar {...props} />
      {props.notice ? <Box sx={{ px: 1.5, pt: 1.25, flexShrink: 0 }}>{props.notice}</Box> : null}
      <Box sx={{ flex: 1, minHeight: 0, position: "relative" }}>
        {props.showSource ? (
          <Box
            component="pre"
            tabIndex={0}
            aria-label="Source code"
            data-html-stage-source=""
            sx={{
              m: 0,
              p: 1.5,
              position: "absolute",
              inset: 0,
              zIndex: 1,
              overflow: "auto",
              bgcolor: "background.paper",
              fontFamily: MONO,
              fontSize: "0.75rem",
              lineHeight: 1.55,
              whiteSpace: "pre-wrap",
              color: "text.secondary",
            }}
          >
            {props.source ?? ""}
          </Box>
        ) : null}
        {props.frame}
      </Box>
      <KeyLine />
    </Box>
  );
}
