// One widget: header (title, summary, handle, age, Open) and its body within
// the inline height budget (docs/widgets.md §7.1). **Open** shows the whole
// widget in the inspector. Lazy-loaded by the fence and notice dispatchers.

import { lazy, type ReactNode, Suspense, useContext, useState } from "react";
import { Box, IconButton, Paper, Tooltip, Typography } from "@mui/material";
import { StatusChip } from "../StatusChip";
import OpenInFullRounded from "@mui/icons-material/OpenInFullRounded";
import WidgetsOutlined from "@mui/icons-material/WidgetsOutlined";
import { Collapsible } from "../tools/Collapsible";
import { relativeAge } from "../syncStatus";
import { shortcutKey } from "../desktop/commands/imeShortcut";
import { DESKTOP_INSET_RADIUS, DESKTOP_SURFACE_RADIUS, desktopRowFocusSx } from "../desktop/DesktopEmbeddedControl";
import { SurfaceContext } from "../surface/SurfaceProfile";
import { useServices } from "../services/context";
import type { ParsedDocument } from "./widgetDocument";
import { WidgetNode } from "./WidgetNodes";
import { useWidgetSorts, WidgetSortContext, WidgetVerifiedContext } from "./widgetMode";
import { WidgetInteractionContext, type WidgetInteraction } from "./widgetInteractions";
import { HtmlRowContext, htmlStageTarget, useScriptedHtml } from "./html/HtmlAppPoster";

const WidgetInspector = lazy(() => import("./WidgetInspector"));

const HEIGHT = { xs: 160, sm: 240, md: 400, lg: 600 } as const;

export type WidgetViewProps = {
  document: ParsedDocument;
  /** Published widgets show their public handle (the name taps cite). */
  handle?: string | undefined;
  closed?: boolean | undefined;
  /** When the published widget last changed. */
  updatedAtMs?: number | undefined;
  /** Published through the Controller, which verified its image sources. */
  verified?: boolean | undefined;
  /** A published widget's inputs act through the Controller. */
  interaction?: WidgetInteraction | undefined;
};

export type WidgetCardProps = {
  /** The widget's title, the row's Desktop conversation toggle. */
  title: string;
  summary?: string | undefined;
  /** Public handle of a published widget, shown as `#<handle>`. */
  handle?: string | undefined;
  closed?: boolean | undefined;
  /** When the published widget last changed. */
  updatedAtMs?: number | undefined;
  /** The current time for the relative age (an injected clock). */
  now: number;
  /** Desktop surface: the title becomes the row's keyboard toggle. */
  desktop: boolean;
  /** The inspector is open (the toggle's `aria-expanded`). */
  open: boolean;
  onOpen: () => void;
  /** Inline fold height in px; `null` shows the body unfolded. */
  foldHeight: number | null;
  /** The widget body. */
  children: ReactNode;
  /** Rendered after the body inside the card (the inspector). */
  overlay?: ReactNode;
};

function Header({
  title,
  summary,
  handle,
  closed,
  updatedAtMs,
  now,
  desktop,
  open,
  onOpen,
}: Omit<WidgetCardProps, "children" | "overlay" | "foldHeight">): React.JSX.Element {
  const age = relativeAge(updatedAtMs, now);
  // Desktop: the title is the row's conversation toggle, like tool and task
  // rows. Tab selects it; Enter or `l` opens the inspector, whose modal
  // grammar operates the controls; Esc returns focus here.
  const toggle = desktop
    ? {
        role: "button",
        tabIndex: -1,
        "data-desktop-widget-toggle": "widget",
        "aria-expanded": open,
        "aria-haspopup": "dialog" as const,
        "aria-label": `${title}. Open widget`,
        onClick: onOpen,
        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>): void => {
          const key = shortcutKey(event.nativeEvent);
          if (key === "Enter" || key === " ") {
            event.preventDefault();
            onOpen();
          }
        },
      }
    : {};
  const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" } as const;
  return (
    <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start", minWidth: 0 }}>
      <WidgetsOutlined fontSize="small" sx={{ color: "text.secondary", mt: "0.1em", flexShrink: 0 }} aria-hidden />
      <Box
        {...toggle}
        sx={{
          minWidth: 0,
          flex: "1 1 auto",
          ...(desktop
            ? {
                cursor: "pointer",
                borderRadius: `${DESKTOP_INSET_RADIUS}px`,
                mx: -0.5,
                px: 0.5,
                outline: "none",
                "&:focus-visible": desktopRowFocusSx(),
              }
            : {}),
        }}
      >
        <Typography variant="subtitle2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
          {title}
        </Typography>
        {summary ? (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: "block", overflowWrap: "anywhere" }}
          >
            {summary}
          </Typography>
        ) : null}
      </Box>
      {/* Centre the controls on the title's first line, whatever the target size. */}
      <Box
        sx={{
          display: "flex",
          gap: 0.75,
          alignItems: "center",
          flexShrink: 0,
          mt: "-6px",
          "@media (pointer: coarse)": { mt: "-11px" },
        }}
      >
        {handle ? (
          <Typography variant="caption" color="text.secondary" sx={mono}>
            {`#${handle}`}
          </Typography>
        ) : null}
        {age && updatedAtMs !== undefined ? (
          <Typography
            variant="caption"
            color="text.secondary"
            title={new Date(updatedAtMs).toLocaleString()}
            sx={{ display: { xs: "none", sm: "inline" } }}
          >
            {age}
          </Typography>
        ) : null}
        {closed ? <StatusChip label="closed" /> : null}
        <Tooltip title="Open">
          <IconButton
            size="small"
            aria-label={`Open ${title}`}
            data-widget-open=""
            onClick={onOpen}
            // Touch keeps the 44 px target (§7.3).
            sx={{ "@media (pointer: coarse)": { minWidth: 44, minHeight: 44 } }}
          >
            <OpenInFullRounded fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
    </Box>
  );
}

/**
 * One widget row's card: header (title, summary, handle, age, Open) and the
 * body within its inline fold (docs/widgets.md §7.1).
 * @ux-role view
 * @ux-usage The chrome of every widget row in the transcript; give new widget
 * bodies (for example an HTML poster) as children instead of a new card.
 * @ux-status stable
 */
export function WidgetCard({
  foldHeight,
  children,
  overlay,
  ...header
}: WidgetCardProps): React.JSX.Element {
  return (
    <Paper
      variant="outlined"
      data-cowboy-widget=""
      sx={{
        my: 1,
        px: 1.5,
        py: 1.25,
        borderRadius: `${DESKTOP_SURFACE_RADIUS}px`,
        display: "grid",
        gap: 1,
        minWidth: 0,
        bgcolor: "background.paper",
        contain: "layout paint",
      }}
    >
      <Header {...header} />
      {foldHeight === null ? children : <Collapsible maxHeight={foldHeight}>{children}</Collapsible>}
      {overlay}
    </Paper>
  );
}

/**
 * A parsed widget document as a transcript row, with its inspector.
 * @ux-role container
 * @ux-usage Transcript and fence dispatchers render it; scenes render
 * WidgetCard with fixtures instead.
 * @ux-status stable
 */
export default function WidgetView(props: WidgetViewProps): React.JSX.Element {
  const { document } = props;
  const [open, setOpen] = useState(false);
  const sorts = useWidgetSorts();
  const { clock, htmlApps } = useServices();
  const desktop = useContext(SurfaceContext)?.kind === "desktop";
  // A scripted `html_app` opens the page's stage, not the inspector (§8.2).
  const html = document.root.type === "html_app" ? document.root : null;
  const scriptedHtml = useScriptedHtml(html !== null);
  const row = { handle: props.handle ?? null, updatedAtMs: props.updatedAtMs ?? null };
  const htmlTarget =
    html && scriptedHtml && props.verified === true && props.interaction && !props.interaction.closed
      ? htmlStageTarget(html, { ...row, sessionId: props.interaction.sessionId, widgetId: props.interaction.widgetId })
      : null;
  const body = (
    <Box sx={{ display: "grid", gap: 1.25, minWidth: 0 }}>
      <WidgetNode node={document.root} />
    </Box>
  );
  return (
    <WidgetVerifiedContext.Provider value={props.verified === true}>
      <WidgetInteractionContext.Provider value={props.interaction ?? null}>
        <WidgetSortContext.Provider value={sorts}>
          <WidgetCard
            title={document.title}
            summary={document.summary}
            handle={props.handle}
            closed={props.closed}
            updatedAtMs={props.updatedAtMs}
            now={clock.now()}
            desktop={desktop}
            open={open}
            onOpen={(): void => (htmlTarget ? htmlApps.stage.open(htmlTarget, "panel") : setOpen(true))}
            foldHeight={document.presentation?.inline === false ? null : HEIGHT[document.presentation?.height ?? "md"]}
            overlay={open ? (
              <Suspense fallback={null}>
                <WidgetInspector {...props} onClose={(): void => setOpen(false)} />
              </Suspense>
            ) : null}
          >
            <HtmlRowContext.Provider value={row}>{body}</HtmlRowContext.Provider>
          </WidgetCard>
        </WidgetSortContext.Provider>
      </WidgetInteractionContext.Provider>
    </WidgetVerifiedContext.Provider>
  );
}
