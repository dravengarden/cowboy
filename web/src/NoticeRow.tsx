// One `notice` transcript row: a plain status line, or a published widget
// (docs/widgets.md §6.2) drawn by the widget renderer. A widget document that
// this client cannot validate falls back to the plain line the Controller
// projected for older clients.

import { lazy, Suspense, useMemo } from "react";
import { Box } from "@mui/material";
import { ErrorOutline, InfoOutlined, WarningAmberRounded } from "@mui/icons-material";
import type { RenderItem } from "./derive";
import { UI_RADIUS, uiSize } from "./ui/tokens/designTokens";
import { LIFECYCLE_ROW_SX } from "./TranscriptItems";
import { TRANSCRIPT_FIRST_LINE_GLYPH_SX } from "./transcript/transcriptRowChrome";
import { parseWidgetValue } from "./widgets/widgetDocument";

const PinnedDocCard = lazy(() =>
  import("./pinnedDocs/PinnedDocCard").then((mod) => ({ default: mod.PinnedDocCard })),
);
const WidgetView = lazy(() => import("./widgets/WidgetView"));

type Notice = Extract<RenderItem, { kind: "notice" }>;

function PlainNotice({ item }: { item: Notice }): React.JSX.Element {
  const color =
    item.severity === "error"
      ? "error.main"
      : item.severity === "warning"
        ? "warning.main"
        : "text.secondary";
  return (
    <Box data-transcript-focus-surface="true" role="status" sx={{ ...LIFECYCLE_ROW_SX, color }}>
      <Box component="span" data-transcript-leading-glyph sx={TRANSCRIPT_FIRST_LINE_GLYPH_SX}>
        {item.severity === "error" ? <ErrorOutline /> : item.severity === "warning" ? <WarningAmberRounded /> : <InfoOutlined />}
      </Box>
      <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <Box component="span" sx={{ fontWeight: 600 }}>
          {item.title}
        </Box>
        {item.description && (
          <Box sx={{ color: "text.secondary", whiteSpace: "pre-wrap" }}>{item.description}</Box>
        )}
      </Box>
    </Box>
  );
}

export function NoticeRow({
  item,
  sessionId,
  readOnly = false,
}: {
  item: Notice;
  sessionId: string;
  /** Inherited ancestor rows must never submit widget mutations. */
  readOnly?: boolean | undefined;
}): React.JSX.Element {
  const widget = item.widget;
  const parsed = useMemo(() => (widget ? parseWidgetValue(widget.document) : null), [widget]);
  if (item.docCard)
    return (
      <Suspense fallback={<PlainNotice item={item} />}>
        <PinnedDocCard
          card={item.docCard}
          readOnly={readOnly || item.docCard.session_id !== sessionId}
        />
      </Suspense>
    );
  if (!widget || !parsed?.ok) return <PlainNotice item={item} />;
  return (
    <Box data-widget-row={widget.handle} data-widget-state={widget.stateVersion}>
      <Suspense fallback={<PlainNotice item={item} />}>
        <Box
          data-transcript-focus-surface="true"
          sx={{
            // WidgetCard is shared with inline Markdown. Only here, move its
            // margin outside the focus surface so the frame hugs the card.
            display: "contents",
            "[data-desktop-item] &": {
              display: "block",
              my: uiSize(4),
              width: "100%",
              maxWidth: uiSize(960),
              borderRadius: uiSize(UI_RADIUS.control),
              "& > [data-cowboy-widget]": { my: 0, borderRadius: "inherit" },
            },
          }}
        >
          <WidgetView
            document={parsed.document}
            handle={widget.handle}
            closed={readOnly ? true : widget.closed}
            updatedAtMs={widget.updatedAtMs}
            verified
            interaction={
              readOnly
                ? undefined
                : {
                    sessionId,
                    widgetId: widget.widgetId,
                    revision: widget.revision,
                    closed: widget.closed,
                    decided: widget.decided ?? {},
                  }
            }
          />
        </Box>
      </Suspense>
    </Box>
  );
}
