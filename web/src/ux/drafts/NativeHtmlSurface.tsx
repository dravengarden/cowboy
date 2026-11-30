// Emulation of the iOS native surface (docs/widget-html.md §8.4). The real
// one is UIKit (CowboyHtmlSurfaceController); this draft shows its behaviour
// for review: full-bleed guest under the status bar, no top bar, a floating
// handle (pass-through, drag and dock with velocity projection, idle shrink),
// tap → controls sheet (medium/large), long-press → compact menu, left-edge
// pan closes, no keep-alive (reset note) and the crashed state.

import {
  ArrowUpwardRounded,
  CloseRounded,
  CodeRounded,
  ContentCopyRounded,
  LaptopMacRounded,
  LockOutlined,
  RefreshRounded,
  WidgetsOutlined,
} from "@mui/icons-material";
import {
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  InputBase,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { HtmlGuestFrame } from "./HtmlGuestFrame";
import { type HtmlApp, versionOf } from "./htmlWidgetModel";

export type NativeLifecycle = "live" | "reset" | "crashed";

export interface NativeHtmlSurfaceProps {
  app: HtmlApp;
  version: number;
  onVersion: (version: number) => void;
  frameTheme: "light" | "dark";
  onFrameTheme: (theme: "light" | "dark") => void;
  lifecycle: NativeLifecycle;
  onReload: () => void;
  onClose: () => void;
  onSend: (text: string) => void;
  onFollowUp: (text: string) => void;
  onLog: (line: string) => void;
  /** Reload generation (restarts the document). */
  reloadKey: number;
}

const ORB = 42;
const INSET = 8;
const IDLE_MS = 1800;

export function NativeHtmlSurface({
  app,
  version,
  onVersion,
  frameTheme,
  onFrameTheme,
  lifecycle,
  onReload,
  onClose,
  onSend,
  onFollowUp,
  onLog,
  reloadKey,
}: NativeHtmlSurfaceProps): React.JSX.Element {
  const v = versionOf(app, version);
  const root = useRef<HTMLDivElement>(null);
  const orb = useRef<HTMLButtonElement>(null);
  const [dock, setDock] = useState({ side: "trailing" as "leading" | "trailing", y: 0.54 });
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [idle, setIdle] = useState(false);
  const [sheet, setSheet] = useState<"closed" | "medium" | "large">("closed");
  const [menu, setMenu] = useState(false);
  const [text, setText] = useState("");
  const [edge, setEdge] = useState(0);
  const wake = (): void => setIdle(false);
  useEffect(() => {
    if (idle || drag || sheet !== "closed") return undefined;
    const t = setTimeout(() => setIdle(true), IDLE_MS);
    return () => clearTimeout(t);
  }, [idle, drag, sheet]);
  const onOrbDown = (event: React.PointerEvent<HTMLButtonElement>): void => {
    wake();
    const el = root.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY, t: performance.now() };
    let last = start;
    let moved = false;
    const hold = setTimeout(() => !moved && setMenu(true), 500);
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent): void => {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) moved = true;
      if (!moved) return;
      last = { x: e.clientX, y: e.clientY, t: performance.now() };
      setDrag({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    const up = (e: PointerEvent): void => {
      clearTimeout(hold);
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      if (!moved) {
        if (!menu) setSheet("medium");
        return;
      }
      const dt = Math.max(1, performance.now() - last.t + 16) / 1000;
      const vx = (e.clientX - last.x) / dt;
      const vy = (e.clientY - last.y) / dt;
      const px = e.clientX - rect.left + vx * 0.16;
      const py = e.clientY - rect.top + vy * 0.07;
      setDrag(null);
      setDock({
        side: px < rect.width / 2 ? "leading" : "trailing",
        y: Math.min(0.88, Math.max(0.1, py / rect.height)),
      });
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };
  const orbPos = drag
    ? { left: drag.x - ORB / 2, top: drag.y - ORB / 2 }
    : {
        [dock.side === "leading" ? "left" : "right"]: idle ? 4 : INSET,
        top: `calc(${dock.y * 100}% - ${ORB / 2}px)`,
      };
  return (
    <Box
      ref={root}
      component="section"
      aria-label="HTML widget, native view"
      data-ux-new="NativeHtmlSurface"
      sx={{
        position: "absolute",
        inset: 0,
        zIndex: 3,
        overflow: "hidden",
        bgcolor: frameTheme === "dark" ? "grey.900" : "background.default",
        transform: edge ? `translateX(${edge}px)` : undefined,
      }}
    >
      {lifecycle === "crashed" ? (
        <Stack
          data-ux-new="NativeLifecycle"
          alignItems="center"
          justifyContent="center"
          spacing={1.5}
          sx={{ height: "100%", px: 4, textAlign: "center", color: "text.secondary" }}
        >
          <Typography variant="subtitle1" color="text.primary" sx={{ fontWeight: 650 }}>
            The prototype stopped
          </Typography>
          <Typography variant="body2">
            Its web content process ended. Reload restarts it.
          </Typography>
          <Button
            variant="contained"
            disableElevation
            startIcon={<RefreshRounded />}
            onClick={onReload}
            sx={{ minHeight: 44, textTransform: "none" }}
          >
            Reload
          </Button>
        </Stack>
      ) : (
        <Box sx={{ position: "absolute", inset: 0, pt: "var(--ux-safe-area-inset-top, 0px)" }}>
          <HtmlGuestFrame
            html={v.html}
            scripted
            frameTheme={frameTheme}
            displayMode="fullscreen"
            layoutWidth={0}
            reloadKey={reloadKey}
            title={`${app.title} v${v.version}`}
            onSend={onSend}
          />
        </Box>
      )}
      {lifecycle === "reset" ? (
        <Paper
          role="status"
          elevation={4}
          sx={{
            position: "absolute",
            left: "50%",
            transform: "translateX(-50%)",
            top: "calc(var(--ux-safe-area-inset-top, 0px) + 8px)",
            px: 1.75,
            py: 0.75,
            borderRadius: 999,
            typography: "caption",
            whiteSpace: "nowrap",
          }}
        >
          The prototype's state was reset
        </Paper>
      ) : null}
      <Box
        data-ux-new="NativeEdgeClose"
        aria-hidden
        onPointerDown={(e) => {
          const start = e.clientX;
          const width = root.current?.clientWidth ?? 390;
          const target = e.currentTarget;
          target.setPointerCapture(e.pointerId);
          const move = (m: PointerEvent): void => setEdge(Math.max(0, m.clientX - start));
          const up = (m: PointerEvent): void => {
            target.removeEventListener("pointermove", move);
            target.removeEventListener("pointerup", up);
            setEdge(0);
            if (m.clientX - start > width * 0.3) onClose();
          };
          target.addEventListener("pointermove", move);
          target.addEventListener("pointerup", up);
        }}
        sx={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 16, touchAction: "none" }}
      />
      <Box
        ref={orb}
        component="button"
        type="button"
        data-ux-new="NativeHandle"
        aria-label="HTML widget controls"
        aria-haspopup="dialog"
        onPointerDown={onOrbDown}
        onContextMenu={(e: React.MouseEvent) => {
          e.preventDefault();
          setMenu(true);
        }}
        sx={(t) => ({
          position: "absolute",
          ...orbPos,
          width: ORB,
          height: ORB,
          p: 0,
          border: 1,
          borderColor: "divider",
          borderRadius: "50%",
          display: "grid",
          placeItems: "center",
          color: "text.primary",
          bgcolor: t.palette.mode === "dark" ? "grey.800" : "background.paper",
          boxShadow: 3,
          backdropFilter: "blur(18px) saturate(1.6)",
          cursor: "grab",
          touchAction: "none",
          opacity: idle ? 0.34 : 0.92,
          scale: idle ? "0.81" : "1",
          transition: drag ? "none" : "opacity .3s, scale .3s, left .35s, right .35s, top .35s",
        })}
      >
        <WidgetsOutlined fontSize="small" />
      </Box>
      <Menu
        data-ux-new="NativeMenu"
        anchorEl={orb.current}
        open={menu}
        onClose={() => setMenu(false)}
        slotProps={{ paper: { sx: { borderRadius: 3, minWidth: 200 } } }}
      >
        <MenuItem onClick={() => (setMenu(false), onClose())}>
          <ListItemIcon>
            <CloseRounded fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Close" />
        </MenuItem>
        <MenuItem onClick={() => (setMenu(false), onReload())}>
          <ListItemIcon>
            <RefreshRounded fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Reload" />
        </MenuItem>
        <MenuItem
          onClick={() => (setMenu(false), onFrameTheme(frameTheme === "dark" ? "light" : "dark"))}
        >
          <ListItemIcon>
            <WidgetsOutlined fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={`Theme: ${frameTheme === "dark" ? "Dark" : "Light"}`} />
        </MenuItem>
      </Menu>
      {sheet !== "closed" ? (
        <Box sx={{ position: "absolute", inset: 0, zIndex: 4 }}>
          <Box
            onClick={() => setSheet("closed")}
            sx={{ position: "absolute", inset: 0, bgcolor: "action.disabledBackground" }}
          />
          <Paper
            role="dialog"
            aria-modal="true"
            aria-label="HTML widget controls"
            data-ux-new="NativeControlsSheet"
            elevation={12}
            sx={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height:
                sheet === "large"
                  ? "calc(100% - var(--ux-safe-area-inset-top, 0px) - 12px)"
                  : "58%",
              borderRadius: "14px 14px 0 0",
              display: "flex",
              flexDirection: "column",
              pb: "var(--ux-safe-area-inset-bottom, 0px)",
            }}
          >
            <Box
              component="button"
              type="button"
              aria-label="Resize controls"
              onClick={() => setSheet(sheet === "medium" ? "large" : "medium")}
              sx={{
                alignSelf: "center",
                mt: 0.75,
                mb: 0.5,
                width: 36,
                height: 5,
                p: 0,
                border: 0,
                borderRadius: 3,
                bgcolor: "divider",
              }}
            />
            <Stack direction="row" alignItems="flex-start" sx={{ px: 2, pt: 0.5 }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 650 }} noWrap>
                  {app.title}
                </Typography>
                <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
                  <Typography variant="caption" color="text.secondary">
                    {`v${v.version} · ${v.age}`}
                  </Typography>
                  {app.pack ? <Chip size="small" label={app.pack} sx={{ height: 20 }} /> : null}
                  <Chip
                    data-ux-new="NativeLockdownChip"
                    size="small"
                    icon={<LockOutlined />}
                    label="Lockdown"
                    sx={{ height: 20 }}
                  />
                </Stack>
              </Box>
              <IconButton
                aria-label="Close controls"
                onClick={() => setSheet("closed")}
                sx={{ width: 44, height: 44, mt: -0.5 }}
              >
                <CloseRounded />
              </IconButton>
            </Stack>
            <Box
              sx={{
                flex: 1,
                minHeight: 0,
                overflow: "auto",
                px: 2,
                pt: 1.5,
                display: "grid",
                gap: 1.5,
                alignContent: "start",
              }}
            >
              <ToggleButtonGroup
                fullWidth
                size="small"
                exclusive
                value={v.version}
                onChange={(_e, next: number | null) => next && onVersion(next)}
                aria-label="Versions"
              >
                {app.versions.map((x) => (
                  <ToggleButton key={x.version} value={x.version} sx={{ minHeight: 36 }}>
                    {`v${x.version}`}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <ToggleButtonGroup
                fullWidth
                size="small"
                exclusive
                value={frameTheme}
                onChange={(_e, next: "light" | "dark" | null) => next && onFrameTheme(next)}
                aria-label="Frame theme"
              >
                <ToggleButton value="light" sx={{ minHeight: 36 }}>
                  Light
                </ToggleButton>
                <ToggleButton value="dark" sx={{ minHeight: 36 }}>
                  Dark
                </ToggleButton>
              </ToggleButtonGroup>
              <Paper variant="outlined" sx={{ borderRadius: 2.5, overflow: "hidden" }}>
                {[
                  { icon: <RefreshRounded fontSize="small" />, label: "Reload", run: onReload },
                  {
                    icon: <CodeRounded fontSize="small" />,
                    label: "View source",
                    run: () => onLog("view source"),
                  },
                  {
                    icon: <ContentCopyRounded fontSize="small" />,
                    label: "Copy source",
                    run: () => onLog("copy source"),
                  },
                  {
                    icon: <LaptopMacRounded fontSize="small" />,
                    label: "Open on Desktop",
                    run: () => onLog("open on desktop"),
                  },
                ].map((row, i) => (
                  <Box key={row.label}>
                    {i ? <Divider /> : null}
                    <MenuItem onClick={row.run} sx={{ minHeight: 44 }}>
                      <ListItemIcon>{row.icon}</ListItemIcon>
                      <ListItemText primary={row.label} />
                    </MenuItem>
                  </Box>
                ))}
              </Paper>
              <Paper
                data-ux-new="NativeFollowUp"
                variant="outlined"
                sx={{
                  borderRadius: 2.5,
                  display: "flex",
                  alignItems: "center",
                  pl: 1.5,
                  pr: 0.5,
                  minHeight: 46,
                }}
              >
                <InputBase
                  fullWidth
                  placeholder="Ask about this prototype…"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  inputProps={{ "aria-label": "Follow up" }}
                  sx={{ fontSize: 16 }}
                />
                <IconButton
                  aria-label="Send follow-up"
                  color="primary"
                  disabled={!text.trim()}
                  onClick={() => {
                    onFollowUp(text.trim());
                    setText("");
                    setSheet("closed");
                  }}
                >
                  <ArrowUpwardRounded />
                </IconButton>
              </Paper>
              <Button color="error" onClick={onClose} sx={{ minHeight: 44, textTransform: "none" }}>
                Close
              </Button>
            </Box>
          </Paper>
        </Box>
      ) : null}
    </Box>
  );
}
