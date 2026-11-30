// The Desktop HTML stage (docs/widget-html.md §8.2): toolbar outside the
// frame (versions, viewport presets, frame theme, reload, source, more,
// immersive, close), the scaled frame, and the stage's own keys
// (`[data-desktop-keys='own']`) with their hints in a status line.

import {
  CloseRounded,
  CloseFullscreenRounded,
  CodeRounded,
  ContentCopyRounded,
  DarkModeOutlined,
  DownloadRounded,
  ExpandMoreRounded,
  KeyboardOutlined,
  LightModeOutlined,
  LinkRounded,
  MoreHorizRounded,
  OpenInFullRounded,
  RefreshRounded,
} from "@mui/icons-material";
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
import { useRef, useState } from "react";
import { HtmlGuestFrame } from "./HtmlGuestFrame";
import { type HtmlApp, VIEWPORT_PRESETS, type ViewportPreset, versionOf } from "./htmlWidgetModel";

export interface HtmlStageProps {
  app: HtmlApp;
  version: number;
  onVersion: (version: number) => void;
  placement: "panel" | "immersive";
  frameTheme: "light" | "dark";
  onFrameTheme: (theme: "light" | "dark") => void;
  preset: ViewportPreset["id"];
  onPreset: (preset: ViewportPreset["id"]) => void;
  /** Static render (no scripts) instead of the scripted frame. */
  scripted: boolean;
  /** A notice above the frame (static render, discarded state). */
  notice?: React.ReactNode;
  onToggleImmersive: () => void;
  onClose: () => void;
  onSend: (text: string) => void;
  onLog: (line: string) => void;
}

const KEYS: Array<[string, string]> = [
  ["[ ]", "version"],
  ["1 2 3 0", "viewport"],
  ["t", "theme"],
  ["r", "reload"],
  ["s", "source"],
  ["y", "copy"],
  ["f", "immersive"],
  ["i", "frame"],
  ["Esc", "close"],
];

function Keycap({ children }: { children: string }) {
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
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: "0.72rem",
        lineHeight: 1.5,
        color: "text.primary",
      }}
    >
      {children}
    </Box>
  );
}

export function HtmlStage({
  app,
  version,
  onVersion,
  placement,
  frameTheme,
  onFrameTheme,
  preset,
  onPreset,
  scripted,
  notice,
  onToggleImmersive,
  onClose,
  onSend,
  onLog,
}: HtmlStageProps): React.JSX.Element {
  const v = versionOf(app, version);
  const [reloadKey, setReloadKey] = useState(0);
  const [source, setSource] = useState(false);
  const [scale, setScale] = useState(1);
  const [versionsAnchor, setVersionsAnchor] = useState<HTMLElement | null>(null);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const region = useRef<HTMLElement>(null);
  const layoutWidth = VIEWPORT_PRESETS.find((p) => p.id === preset)?.width ?? 0;
  const reload = (): void => {
    setReloadKey((k) => k + 1);
    onLog(`reload v${v.version}`);
  };
  const step = (delta: number): void => {
    const next = Math.min(app.versions.length, Math.max(1, version + delta));
    if (next !== version) onVersion(next);
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (event.target !== region.current || event.metaKey || event.ctrlKey || event.altKey) return;
    const p = VIEWPORT_PRESETS.find((x) => x.key === event.key);
    const handled = (() => {
      if (p) onPreset(p.id);
      else if (event.key === "[") step(-1);
      else if (event.key === "]") step(1);
      else if (event.key === "t") onFrameTheme(frameTheme === "dark" ? "light" : "dark");
      else if (event.key === "r") reload();
      else if (event.key === "s") setSource((s) => !s);
      else if (event.key === "y") onLog("copied source");
      else if (event.key === "f") onToggleImmersive();
      else if (event.key === "Escape") onClose();
      else if (event.key === "i" || event.key === "Enter")
        region.current?.querySelector<HTMLIFrameElement>("iframe")?.focus();
      else return false;
      return true;
    })();
    if (handled) event.preventDefault();
  };
  return (
    <Box
      ref={region}
      component="section"
      role="region"
      aria-label={`HTML widget #${app.handle}`}
      tabIndex={-1}
      data-desktop-keys="own"
      data-ux-new="HtmlStage"
      onKeyDown={onKeyDown}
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
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.5}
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
            display: placement === "immersive" ? "none" : { xs: "none", md: "block" },
          }}
        >
          {app.title}
        </Typography>
        <Box data-ux-new="HtmlVersionSwitcher">
          <Button
            size="small"
            color="inherit"
            endIcon={<ExpandMoreRounded />}
            aria-haspopup="menu"
            onClick={(e) => setVersionsAnchor(e.currentTarget)}
            sx={{ textTransform: "none", minWidth: 0, fontWeight: 650 }}
          >
            {`v${v.version}`}
          </Button>
          <Menu
            anchorEl={versionsAnchor}
            open={versionsAnchor !== null}
            onClose={() => setVersionsAnchor(null)}
          >
            {[...app.versions].reverse().map((x) => (
              <MenuItem
                key={x.version}
                selected={x.version === v.version}
                onClick={() => {
                  setVersionsAnchor(null);
                  onVersion(x.version);
                }}
              >
                <ListItemText primary={`v${x.version}`} secondary={`${x.time} · ${x.age}`} />
              </MenuItem>
            ))}
            <Divider />
            <MenuItem
              disabled={v.version < 2}
              onClick={() => {
                setVersionsAnchor(null);
                onLog(`compare v${v.version - 1} -> v${v.version}`);
              }}
            >
              <ListItemText primary={`Compare v${v.version - 1} → v${v.version}`} />
            </MenuItem>
          </Menu>
        </Box>
        <Box sx={{ flex: 1 }} />
        <ToggleButtonGroup
          data-ux-new="HtmlViewportPresets"
          size="small"
          exclusive
          value={preset}
          onChange={(_e, next: ViewportPreset["id"] | null) => next && onPreset(next)}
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
        <Tooltip title="Frame theme (t)">
          <IconButton
            size="small"
            data-ux-new="HtmlFrameTheme"
            aria-label="Frame theme"
            aria-pressed={frameTheme === "dark"}
            onClick={() => onFrameTheme(frameTheme === "dark" ? "light" : "dark")}
          >
            {frameTheme === "dark" ? (
              <LightModeOutlined fontSize="small" />
            ) : (
              <DarkModeOutlined fontSize="small" />
            )}
          </IconButton>
        </Tooltip>
        <Tooltip title="Reload (r)">
          <IconButton size="small" aria-label="Reload document" onClick={reload}>
            <RefreshRounded fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="Source (s)">
          <IconButton
            size="small"
            aria-label="View source"
            aria-pressed={source}
            onClick={() => setSource((s) => !s)}
          >
            <CodeRounded fontSize="small" />
          </IconButton>
        </Tooltip>
        <IconButton
          size="small"
          aria-label="More stage commands"
          aria-haspopup="menu"
          onClick={(e) => setMoreAnchor(e.currentTarget)}
        >
          <MoreHorizRounded fontSize="small" />
        </IconButton>
        <Menu anchorEl={moreAnchor} open={moreAnchor !== null} onClose={() => setMoreAnchor(null)}>
          {[
            { icon: <ContentCopyRounded fontSize="small" />, label: "Copy source", key: "y" },
            {
              icon: <DownloadRounded fontSize="small" />,
              label: "Download .html (opens outside Cowboy's sandbox)",
              key: "",
            },
            { icon: <LinkRounded fontSize="small" />, label: "Copy link", key: "" },
            { icon: <KeyboardOutlined fontSize="small" />, label: "Keyboard shortcuts", key: "?" },
          ].map((item) => (
            <MenuItem
              key={item.label}
              onClick={() => {
                setMoreAnchor(null);
                onLog(item.label.toLowerCase());
              }}
            >
              <ListItemIcon>{item.icon}</ListItemIcon>
              <ListItemText primary={item.label} />
              {item.key ? <Keycap>{item.key}</Keycap> : null}
            </MenuItem>
          ))}
        </Menu>
        <Tooltip title={placement === "panel" ? "Immersive (f)" : "Back to panel (f)"}>
          <IconButton size="small" aria-label="Immersive" onClick={onToggleImmersive}>
            {placement === "panel" ? (
              <OpenInFullRounded fontSize="small" />
            ) : (
              <CloseFullscreenRounded fontSize="small" />
            )}
          </IconButton>
        </Tooltip>
        {placement === "panel" ? (
          <Tooltip title="Close (Esc)">
            <IconButton size="small" aria-label="Close stage" onClick={onClose}>
              <CloseRounded fontSize="small" />
            </IconButton>
          </Tooltip>
        ) : null}
      </Stack>
      {notice ? <Box sx={{ px: 1.5, pt: 1.25, flexShrink: 0 }}>{notice}</Box> : null}
      <Box sx={{ flex: 1, minHeight: 0, position: "relative" }}>
        {source ? (
          <Box
            data-ux-new="HtmlSourceView"
            component="pre"
            tabIndex={0}
            aria-label="Source code"
            sx={{
              m: 0,
              p: 1.5,
              height: "100%",
              overflow: "auto",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: "0.75rem",
              lineHeight: 1.55,
              whiteSpace: "pre-wrap",
              color: "text.secondary",
            }}
          >
            {v.html}
          </Box>
        ) : (
          <HtmlGuestFrame
            html={scripted ? v.html : v.staticHtml}
            scripted={scripted}
            frameTheme={frameTheme}
            displayMode={placement === "panel" ? "panel" : "fullscreen"}
            layoutWidth={layoutWidth}
            reloadKey={reloadKey}
            title={`${app.title} v${v.version}`}
            onSend={onSend}
            onScale={setScale}
          />
        )}
      </Box>
      <Stack
        data-ux-new="HtmlStageKeys"
        direction="row"
        spacing={1}
        alignItems="center"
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
        {KEYS.map(([k, label]) => (
          <Stack key={k} direction="row" spacing={0.5} alignItems="center">
            {k.split(" ").map((c) => (
              <Keycap key={c}>{c}</Keycap>
            ))}
            <span>{label}</span>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
