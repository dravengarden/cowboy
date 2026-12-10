// The widget inspector (docs/widgets.md §7.1, §7.4, §7.5): the whole widget,
// no height fold and no preview bounds, with long tables paged. Desktop gets
// a modal (Esc closes and MUI restores focus to Open); phone and iPad get the
// cover sheet, a wide sheet on iPad.

import { useContext } from "react";
import { Box, Typography } from "@mui/material";
import WidgetsOutlined from "@mui/icons-material/WidgetsOutlined";
import { UI_SPACE, UI_ICON, uiSize } from "../ui";
import { tokenVar } from "../ui/themes/variables";
import { DesktopModal } from "../desktop/DesktopModal";
import { Sheet } from "../Sheet";
import { SurfaceContext } from "../surface/SurfaceProfile";
import { WidgetModeContext } from "./widgetMode";
import { WidgetRenderer } from "./WidgetRenderer";
import type { WidgetViewProps } from "./WidgetView";

export default function WidgetInspector({
  document,
  handle,
  onClose,
}: WidgetViewProps & { onClose: () => void }): React.JSX.Element {
  const surface = useContext(SurfaceContext);
  const title = handle ? `${document.title} · #${handle}` : document.title;
  const body = (
    <WidgetModeContext.Provider value="inspector">
      <Box data-widget-inspector="" sx={{ display: "grid", gap: uiSize(UI_SPACE.sm), minWidth: 0 }}>
        <WidgetRenderer root={document.root} />
      </Box>
    </WidgetModeContext.Provider>
  );
  // Outside a surface provider (fixtures, embedded hosts) the modal is the safe default.
  if (!surface || surface.kind === "desktop") {
    return (
      <DesktopModal
        open
        onClose={onClose}
        title={title}
        {...(document.summary ? { description: document.summary } : {})}
        icon={<WidgetsOutlined sx={{ fontSize: UI_ICON.sm, color: tokenVar("text.secondary") }} />}
      >
        <Box sx={{ px: uiSize(UI_SPACE.lg), py: uiSize(UI_SPACE.md) }}>{body}</Box>
      </DesktopModal>
    );
  }
  return (
    <Sheet open onClose={onClose} title={title} forceSheet cover portal wide>
      <Box sx={{ px: 1.5, pb: 3 }}>
        {document.summary ? (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {document.summary}
          </Typography>
        ) : null}
        {body}
      </Box>
    </Sheet>
  );
}
