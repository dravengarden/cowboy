// Safari/PWA: the static render on a simple pushed page (docs/widget-html.md
// §8.3). Top bar (back, title, v<n>, pack, ⋯), the static notice, the
// `sandbox=""` frame, and the collapsible follow-up bar whose height counts
// into the guest's bottom inset. The overflow menu is the real Cowboy Sheet.

import {
  ArrowUpwardRounded,
  ChevronLeftRounded,
  CodeRounded,
  ContentCopyRounded,
  DarkModeOutlined,
  EditNoteRounded,
  ExpandMoreRounded,
  LaptopMacRounded,
  MoreHorizRounded,
  RefreshRounded,
} from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  InputBase,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { FloatingActionIsland } from "@cowboy/app-shell";
import { Sheet } from "cowboy-web/components";
import { useState } from "react";
import { HtmlGuestFrame } from "./HtmlGuestFrame";
import { type HtmlApp, versionOf } from "./htmlWidgetModel";

export interface MobileHtmlPageProps {
  app: HtmlApp;
  version: number;
  onVersion: (version: number) => void;
  frameTheme: "light" | "dark";
  onFrameTheme: (theme: "light" | "dark") => void;
  onBack: () => void;
  onFollowUp: (text: string) => void;
  onLog: (line: string) => void;
}

const FOLLOWUP_COLLAPSED = 72;
const FOLLOWUP_EXPANDED = 76;

export function MobileHtmlPage({
  app,
  version,
  onVersion,
  frameTheme,
  onFrameTheme,
  onBack,
  onFollowUp,
  onLog,
}: MobileHtmlPageProps): React.JSX.Element {
  const v = versionOf(app, version);
  const [menu, setMenu] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const followUp = expanded ? FOLLOWUP_EXPANDED : FOLLOWUP_COLLAPSED;
  const item = (
    icon: React.ReactNode,
    primary: string,
    onClick: () => void,
    secondary?: string,
  ) => (
    <ListItemButton
      onClick={() => {
        setMenu(false);
        onClick();
      }}
      sx={{ minHeight: 48 }}
    >
      <ListItemIcon>{icon}</ListItemIcon>
      <ListItemText primary={primary} {...(secondary ? { secondary } : {})} />
    </ListItemButton>
  );
  return (
    <Box
      component="section"
      aria-label="HTML widget"
      data-ux-new="MobileHtmlPage"
      sx={{
        position: "absolute",
        inset: 0,
        zIndex: 2,
        display: "flex",
        flexDirection: "column",
        bgcolor: "background.default",
        color: "text.primary",
        pt: "var(--cowboy-system-top-clearance, var(--ux-safe-area-inset-top, 0px))",
      }}
    >
      <Stack
        data-ux-new="HtmlPageBar"
        direction="row"
        alignItems="center"
        spacing={0.5}
        sx={{
          minHeight: 52,
          pl: "max(env(safe-area-inset-left), 8px)",
          pr: 1,
          borderBottom: 1,
          borderColor: "divider",
          flexShrink: 0,
        }}
      >
        <IconButton aria-label="Back to Agent" onClick={onBack} sx={{ width: 44, height: 44 }}>
          <ChevronLeftRounded />
        </IconButton>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="subtitle2" noWrap sx={{ fontWeight: 650 }}>
            {app.title}
          </Typography>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Typography variant="caption" color="text.secondary">
              {`v${v.version} · ${v.age}`}
            </Typography>
            {app.pack ? <Chip size="small" label={app.pack} sx={{ height: 20 }} /> : null}
          </Stack>
        </Box>
        <IconButton
          aria-label="More"
          aria-haspopup="dialog"
          onClick={() => setMenu(true)}
          sx={{ width: 44, height: 44 }}
        >
          <MoreHorizRounded />
        </IconButton>
      </Stack>
      <Box data-ux-new="HtmlStaticNotice" sx={{ px: 1.5, pt: 1.25, flexShrink: 0 }}>
        <Alert
          severity="info"
          action={
            <Button
              color="inherit"
              size="small"
              startIcon={<LaptopMacRounded />}
              onClick={() => onLog("open on desktop")}
              sx={{ textTransform: "none" }}
            >
              Desktop
            </Button>
          }
        >
          {`Static preview: ${v.removedScripts} scripts removed. Interactive in the Cowboy app or desktop Chrome.`}
        </Alert>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, mt: 1.25 }}>
        <HtmlGuestFrame
          html={v.staticHtml}
          scripted={false}
          frameTheme={frameTheme}
          displayMode="page"
          layoutWidth={0}
          reloadKey={reloadKey}
          safeBottom={followUp}
          title={`${app.title} v${v.version}`}
        />
      </Box>
      <Box
        data-ux-new="HtmlFollowUpBar"
        sx={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          px: 1.5,
          pb: "max(env(safe-area-inset-bottom), var(--ux-safe-area-inset-bottom, 0px), 8px)",
          display: "flex",
          justifyContent: expanded ? "stretch" : "flex-end",
          pointerEvents: "none",
        }}
      >
        {expanded ? (
          <Paper
            elevation={6}
            sx={{
              pointerEvents: "auto",
              flex: 1,
              display: "flex",
              alignItems: "center",
              gap: 0.5,
              pl: 1.75,
              pr: 0.5,
              minHeight: 52,
              borderRadius: 3,
            }}
          >
            <InputBase
              autoFocus
              fullWidth
              placeholder="Ask about this prototype…"
              value={text}
              onChange={(e) => setText(e.target.value)}
              inputProps={{ "aria-label": "Follow up" }}
              sx={{ fontSize: 16 }}
            />
            <IconButton aria-label="Collapse follow up" onClick={() => setExpanded(false)}>
              <ExpandMoreRounded />
            </IconButton>
            <IconButton
              aria-label="Send"
              color="primary"
              disabled={!text.trim()}
              onClick={() => {
                onFollowUp(text.trim());
                setText("");
                setExpanded(false);
              }}
            >
              <ArrowUpwardRounded />
            </IconButton>
          </Paper>
        ) : (
          <Box sx={{ pointerEvents: "auto" }}>
            <FloatingActionIsland compact>
              <Button
                color="inherit"
                startIcon={<EditNoteRounded />}
                onClick={() => setExpanded(true)}
                sx={{ textTransform: "none", minHeight: 46, px: 1.75 }}
              >
                Follow up
              </Button>
            </FloatingActionIsland>
          </Box>
        )}
      </Box>
      <Sheet open={menu} onClose={() => setMenu(false)} title={app.title} portal={false}>
        <Box data-ux-new="HtmlPageOverflowSheet" sx={{ pb: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 2, pb: 1.5 }}>
            <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
              Version
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={v.version}
              onChange={(_e, next: number | null) => next && onVersion(next)}
            >
              {app.versions.map((x) => (
                <ToggleButton key={x.version} value={x.version} sx={{ minWidth: 44 }}>
                  {`v${x.version}`}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>
          <List disablePadding>
            {item(
              <DarkModeOutlined />,
              "Frame theme",
              () => onFrameTheme(frameTheme === "dark" ? "light" : "dark"),
              frameTheme === "dark" ? "Dark" : "Light",
            )}
            {item(<RefreshRounded />, "Reload", () => setReloadKey((k) => k + 1))}
            {item(<CodeRounded />, "View source", () => onLog("view source"))}
            {item(<ContentCopyRounded />, "Copy source", () => onLog("copy source"))}
            {item(
              <LaptopMacRounded />,
              "Open on Desktop",
              () => onLog("open on desktop"),
              "Copies the link and marks it for review",
            )}
          </List>
        </Box>
      </Sheet>
    </Box>
  );
}
