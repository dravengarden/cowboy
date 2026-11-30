// The guest document in its sandboxed frame (docs/widget-html.md §3, §6).
// Scripted: `sandbox="allow-scripts"` with a stand-in for the shell's
// `window.cowboy` (host context, send). Static: `sandbox=""` and the §3.3
// render. The layout width is the viewport preset; a wrapper scales it down
// to the available width (§8.2).

import { Box, type Theme, useTheme } from "@mui/material";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export interface HtmlHostContext {
  theme: "light" | "dark";
  displayMode: "inline" | "panel" | "fullscreen" | "page";
}

/** MCP Apps host variables plus the `--cowboy-*` insets (§6), from the real theme. */
export function hostVariables(theme: Theme, safeBottom = 0): Record<string, string> {
  const p = theme.palette;
  return {
    "--color-background-primary": p.background.default,
    "--color-background-secondary": p.background.paper,
    "--color-background-tertiary": p.action.hover,
    "--color-text-primary": p.text.primary,
    "--color-text-secondary": p.text.secondary,
    "--color-text-inverse": p.primary.contrastText,
    "--color-border-primary": p.divider,
    "--color-ring-primary": p.primary.main,
    "--color-text-success": p.success.main,
    "--color-text-danger": p.error.main,
    "--color-text-warning": p.warning.main,
    "--border-radius-md": `${theme.shape.borderRadius}px`,
    "--font-sans": String(theme.typography.fontFamily),
    "--cowboy-safe-area-bottom": `${safeBottom}px`,
  };
}

function guestDocument(
  html: string,
  vars: Record<string, string>,
  scheme: "light" | "dark",
  context: (HtmlHostContext & { width: number; scale: number }) | null,
): string {
  const css = `:root{color-scheme:${scheme};${Object.entries(vars)
    .map(([k, v]) => `${k}:${v}`)
    .join(";")}}`;
  const shell = context
    ? `<script>window.cowboy={hostContext:${JSON.stringify({
        theme: context.theme,
        displayMode: context.displayMode,
        containerDimensions: { width: context.width, scale: context.scale },
      })},send:function(t){parent.postMessage({cowboyGuestSend:String(t)},"*")}};` +
      `document.addEventListener("DOMContentLoaded",function(){window.dispatchEvent(new Event("cowboy:host-context"))});</script>`
    : "";
  return html.replace(/<head>/i, `<head><style data-cowboy-host>${css}</style>${shell}`);
}

export interface HtmlGuestFrameProps {
  /** Published (scripted) or static HTML. */
  html: string;
  scripted: boolean;
  /** Frame-only theme (§6), independent of the app theme. */
  frameTheme: "light" | "dark";
  displayMode: HtmlHostContext["displayMode"];
  /** Layout width in px; 0 fits the available width. */
  layoutWidth: number;
  /** Changing it restarts the document (Reload). */
  reloadKey?: number | undefined;
  /** Bottom inset the guest must keep clear (the follow-up bar, §6). */
  safeBottom?: number | undefined;
  /** Not interactive (the poster). */
  inert?: boolean | undefined;
  title: string;
  onSend?: ((text: string) => void) | undefined;
  onScale?: ((scale: number) => void) | undefined;
}

export function HtmlGuestFrame({
  html,
  scripted,
  frameTheme,
  displayMode,
  layoutWidth,
  reloadKey = 0,
  safeBottom = 0,
  inert = false,
  title,
  onSend,
  onScale,
}: HtmlGuestFrameProps): React.JSX.Element {
  const appTheme = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = (): void => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const width = layoutWidth > 0 ? layoutWidth : size.width;
  const scale = width > 0 && size.width > 0 ? Math.min(1, size.width / width) : 1;
  useEffect(() => onScale?.(scale), [onScale, scale]);
  // The frame theme is the guest's own: a dark frame inside a light app takes
  // the dark palette's variables (the real theme's dark counterpart).
  const vars = useMemo(() => {
    const base = hostVariables(appTheme, safeBottom);
    if (appTheme.palette.mode === frameTheme) return base;
    return {
      ...base,
      "--color-background-primary":
        frameTheme === "dark" ? appTheme.palette.grey[900] : appTheme.palette.grey[50],
      "--color-background-secondary":
        frameTheme === "dark" ? appTheme.palette.grey[800] : appTheme.palette.common.white,
      "--color-text-primary":
        frameTheme === "dark" ? appTheme.palette.grey[100] : appTheme.palette.grey[900],
      "--color-text-secondary":
        frameTheme === "dark" ? appTheme.palette.grey[400] : appTheme.palette.grey[700],
      "--color-border-primary":
        frameTheme === "dark" ? appTheme.palette.grey[700] : appTheme.palette.grey[300],
    };
  }, [appTheme, frameTheme, safeBottom]);
  const doc = useMemo(
    () =>
      guestDocument(
        html,
        vars,
        frameTheme,
        scripted ? { theme: frameTheme, displayMode, width: Math.round(width), scale } : null,
      ),
    [html, vars, frameTheme, scripted, displayMode, width, scale],
  );
  useEffect(() => {
    if (!onSend) return undefined;
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== frame.current?.contentWindow) return;
      const text = (event.data as { cowboyGuestSend?: unknown } | null)?.cowboyGuestSend;
      if (typeof text === "string") onSend(text);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onSend]);
  return (
    <Box
      ref={box}
      data-ux-new="HtmlGuestFrame"
      sx={{
        position: "relative",
        width: "100%",
        height: "100%",
        overflow: "hidden",
        bgcolor: frameTheme === "dark" ? "grey.900" : "background.default",
        pointerEvents: inert ? "none" : "auto",
      }}
    >
      {width > 0 ? (
        <iframe
          key={reloadKey}
          ref={frame}
          title={title}
          sandbox={scripted ? "allow-scripts" : ""}
          srcDoc={doc}
          tabIndex={inert ? -1 : 0}
          style={{
            border: 0,
            display: "block",
            width,
            height: scale > 0 ? size.height / scale : size.height,
            transform: scale < 1 ? `scale(${scale})` : undefined,
            transformOrigin: "top left",
          }}
        />
      ) : null}
    </Box>
  );
}
