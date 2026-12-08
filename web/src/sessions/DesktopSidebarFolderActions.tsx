import { Add, MoreVert } from "@mui/icons-material";
import { Box } from "@mui/material";
import type { ReactNode } from "react";
import type { FolderRow } from "../sessionTree";
import { ContextDock, type ContextDockAction } from "../ui/primitives/ContextDock";
import { UI_FONT_FAMILY, uiSize } from "../ui/tokens/designTokens";
import { FolderActivityBadges } from "./SessionListBadges";

export function DesktopSidebarFolderActions({
  row,
  canCreate,
  movePicking,
  onNew,
  onMenu,
  tooltipContent,
  hasInformationGain,
}: {
  row: FolderRow;
  canCreate: boolean;
  movePicking: boolean;
  onNew: () => void;
  onMenu: (anchor: HTMLElement) => void;
  tooltipContent?: ReactNode;
  hasInformationGain?: ((anchor: HTMLElement) => boolean) | undefined;
}) {
  const actions: ContextDockAction[] = [
    ...(canCreate
      ? [
          {
            key: "A",
            label: `New session in ${row.folder.name}`,
            caption: "New session",
            icon: <Add />,
            onInvoke: (anchor: HTMLElement) => {
              anchor.focus({ preventScroll: true });
              onNew();
            },
          },
        ]
      : []),
    {
      key: "S",
      label: `Folder actions ${row.folder.name}`,
      caption: "Folder actions",
      icon: <MoreVert />,
      dropdown: true,
      onInvoke: (anchor) => {
        anchor.focus({ preventScroll: true });
        onMenu(anchor);
      },
    },
  ];
  return (
    <>
      <Box
        data-desktop-folder-trailing
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          maxWidth: "45%",
          minWidth: 0,
          flexShrink: 0,
          "&:empty": { display: "none" },
          "@container sidebar-folder (max-width: calc(11em + 6px))": {
            "& [data-desktop-folder-activity]": { display: "none" },
          },
          "& [role='note']": { fontFamily: UI_FONT_FAMILY.mono },
          // Preserve the activity/count lane even with the exterior dock open.
          minHeight: uiSize(22),
        }}
      >
        <FolderActivityBadges activity={row.activity} total={row.sessionCount} desktop />
      </Box>
      <ContextDock
        label={`${row.folder.name} actions`}
        placement="bottom-end"
        boundarySelector="ul.MuiList-root, [data-desktop-region='sessions.list']"
        enabled={!movePicking}
        actions={actions}
        tooltipContent={tooltipContent}
        hasInformationGain={hasInformationGain}
      />
    </>
  );
}
