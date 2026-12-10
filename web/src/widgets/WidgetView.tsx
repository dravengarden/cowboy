// One widget: header (title, summary, handle, age, Open) and its body within
// the inline height budget (docs/widgets.md §7.1). **Open** shows the whole
// widget in the inspector. Lazy-loaded by the fence and notice dispatchers.

import { lazy, type ReactNode, Suspense, useContext, useRef, useState } from "react";
import { Box, IconButton, Tooltip } from "@mui/material";
import LockOutlined from "@mui/icons-material/LockOutlined";
import {
  ChromeAction,
  KeyScope,
  Text,
  WidgetFrame,
  WidgetHeader,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_SPACE,
  uiSize,
  useUiTokens,
} from "../ui";
import { useWidgetFormKeys, WIDGET_FORM_CLAIMS } from "../desktop/commands/widgetFormKeys";
import OpenInFullRounded from "@mui/icons-material/OpenInFullRounded";
import WidgetsOutlined from "@mui/icons-material/WidgetsOutlined";
import { Collapsible } from "../tools/Collapsible";
import { relativeAge } from "../syncStatus";
import { shortcutKey } from "../desktop/commands/imeShortcut";
import { desktopRowFocusSx } from "../desktop/DesktopEmbeddedControl";
import { SurfaceContext } from "../surface/SurfaceProfile";
import { useServices } from "../services/context";
import type { ParsedDocument } from "./widgetDocument";
import { WidgetRenderer } from "./WidgetRenderer";
import { useWidgetSorts, WidgetSortContext, WidgetVerifiedContext } from "./widgetMode";
import { WidgetInteractionContext, type WidgetInteraction } from "./widgetInteractions";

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
}: Omit<WidgetCardProps, "children" | "overlay" | "foldHeight">) {
  const tokens = useUiTokens();
  const age = relativeAge(updatedAtMs, now);
  const [focused, setFocused] = useState(false);
  const toggle = desktop
    ? {
        role: "button",
        tabIndex: -1,
        "data-desktop-widget-toggle": "widget",
        "aria-expanded": open,
        "aria-haspopup": "dialog" as const,
        "aria-label": `${title}. Open widget`,
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
        onClick: onOpen,
        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
          const key = shortcutKey(event.nativeEvent);
          if (
            (key === "Enter" || key === " ") &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.shiftKey &&
            !event.repeat
          ) {
            event.preventDefault();
            event.stopPropagation();
            onOpen();
          }
        },
        sx: {
          cursor: "pointer",
          borderRadius: `${UI_RADIUS.inset}px`,
          outline: "none",
          "&:focus-visible": desktopRowFocusSx(),
        },
      }
    : undefined;
  return (
    <WidgetHeader
      glyph={
        <WidgetsOutlined aria-hidden sx={{ fontSize: UI_ICON.sm, color: tokens.text.secondary }} />
      }
      title={title}
      summary={summary}
      titleProps={toggle}
      trailing={
        <>
          {handle ? (
            <Text
              role="micro"
              tone="muted"
              sx={{ fontFamily: UI_FONT_FAMILY.mono }}
            >{`#${handle}`}</Text>
          ) : null}
          {age && updatedAtMs !== undefined ? (
            <Box
              component="span"
              title={new Date(updatedAtMs).toLocaleString()}
              sx={{ display: { xs: "none", sm: "inline" } }}
            >
              <Text role="micro" tone="muted">
                {age}
              </Text>
            </Box>
          ) : null}
          {closed ? (
            <Tooltip title="Closed — the agent closed this widget; its inputs are inert">
              <Box
                component="span"
                data-widget-closed=""
                role="img"
                aria-label="Closed"
                sx={{ display: "inline-flex", color: tokens.text.muted }}
              >
                <LockOutlined sx={{ fontSize: UI_ICON.xs }} />
              </Box>
            </Tooltip>
          ) : null}
          <WidgetOpenControl desktop={desktop} focused={focused} title={title} onOpen={onOpen} />
        </>
      }
    />
  );
}

function WidgetOpenControl({
  desktop,
  focused,
  title,
  onOpen,
}: {
  desktop: boolean;
  focused: boolean;
  title: string;
  onOpen: () => void;
}) {
  if (!desktop)
    return (
      <Tooltip title="Open">
        <IconButton
          size="small"
          aria-label={`Open ${title}`}
          data-widget-open=""
          onClick={onOpen}
          sx={{ minWidth: 44, minHeight: 44 }}
        >
          <OpenInFullRounded fontSize="small" />
        </IconButton>
      </Tooltip>
    );
  // ChromeAction does not forward data attributes. Keep the existing marker
  // on its actual focusable button rather than create a second focus target.
  return (
    <Box
      component="span"
      data-desktop-claims="Space"
      ref={(element: HTMLElement | null) => {
        element?.querySelector("button")?.setAttribute("data-widget-open", "");
      }}
    >
      <KeyScope focused={focused}>
        <ChromeAction
          appearance="ghost"
          icon={<OpenInFullRounded />}
          label={`Open ${title}`}
          shortcut="↵"
          inScope={focused}
          opens
          onClick={onOpen}
        />
      </KeyScope>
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
    <WidgetFrame variant="report" data-cowboy-widget="">
      <Header {...header} />
      {foldHeight === null ? (
        children
      ) : (
        <Collapsible maxHeight={foldHeight}>{children}</Collapsible>
      )}
      {overlay}
    </WidgetFrame>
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
  const { clock } = useServices();
  const desktop = useContext(SurfaceContext)?.kind === "desktop";
  const body = <WidgetBody desktop={desktop} document={document} />;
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
            onOpen={(): void => setOpen(true)}
            foldHeight={
              document.presentation?.inline === false
                ? null
                : HEIGHT[document.presentation?.height ?? "md"]
            }
            overlay={
              open ? (
                <Suspense fallback={null}>
                  <WidgetInspector {...props} onClose={(): void => setOpen(false)} />
                </Suspense>
              ) : null
            }
          >
            {body}
          </WidgetCard>
        </WidgetSortContext.Provider>
      </WidgetInteractionContext.Provider>
    </WidgetVerifiedContext.Provider>
  );
}

function WidgetBody({ desktop, document }: { desktop: boolean; document: ParsedDocument }) {
  const ref = useRef<HTMLDivElement>(null);
  const handle = useWidgetFormKeys({
    onLeave: () =>
      ref.current
        ?.closest("[data-cowboy-widget]")
        ?.querySelector<HTMLElement>("[data-desktop-widget-toggle]")
        ?.focus({ preventScroll: true }),
  });
  return (
    <Box
      ref={ref}
      data-desktop-keys={desktop ? "own" : undefined}
      data-widget-form={desktop ? "" : undefined}
      data-desktop-claims={desktop ? WIDGET_FORM_CLAIMS : undefined}
      onKeyDown={desktop ? handle : undefined}
      sx={{ display: "grid", gap: uiSize(UI_SPACE.sm), minWidth: 0 }}
    >
      <WidgetRenderer root={document.root} />
    </Box>
  );
}
