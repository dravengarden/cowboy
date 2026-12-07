import { Add, MoreVert } from "@mui/icons-material";
import { Box } from "@mui/material";
import { useRef } from "react";
import type { FolderRow } from "../sessionTree";
import { ChromeAction } from "../ui";
import { UI_FONT_FAMILY, uiSize } from "../ui/tokens/designTokens";
import { SidebarChromeGroup, sidebarActionGroupWidth } from "./DesktopSidebarRowChrome";
import { FolderActivityBadges } from "./SessionListBadges";

export function DesktopSidebarFolderActions({
  row,
  revealed,
  focused,
  canCreate,
  movePicking,
  menuOpen,
  onNew,
  onMenu,
}: {
  row: FolderRow;
  revealed: boolean;
  focused: boolean;
  canCreate: boolean;
  movePicking: boolean;
  menuOpen: boolean;
  onNew: () => void;
  onMenu: (anchor: HTMLElement) => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const showActions = !movePicking && (revealed || menuOpen);
  const focusRow = () => {
    const row = anchor.current?.closest<HTMLElement>("[data-desktop-item]");
    row?.focus({ preventScroll: true });
    return row;
  };
  return (
    <Box
      ref={anchor}
      data-desktop-folder-trailing
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        position: "relative",
        minWidth: sidebarActionGroupWidth(1),
        ...(canCreate && {
          "& [data-ui-chrome-action][aria-label$='(A)']": { display: "none" },
          "@container sidebar-folder (min-width: calc(13.2em + 4px))": {
            minWidth: sidebarActionGroupWidth(2),
            "& [data-ui-chrome-action][aria-label$='(A)']": { display: "inline-flex" },
          },
        }),
        "@container sidebar-folder (max-width: calc(11em + 6px))": {
          // Full activity counts remain in the folder-name hint; at large
          // type scales reserve space only for the command the user reveals.
          minWidth: showActions ? sidebarActionGroupWidth(1) : 0,
          "& [data-desktop-folder-activity]": { display: "none" },
        },
        minHeight: uiSize(22),
        maxWidth: "45%",
        flexShrink: 0,
        "& [role='note']": { fontFamily: UI_FONT_FAMILY.mono },
      }}
    >
      <Box sx={{ minWidth: 0, display: "flex", visibility: showActions ? "hidden" : "visible" }}>
        <FolderActivityBadges activity={row.activity} total={row.sessionCount} desktop />
      </Box>
      {showActions && (
        <Box
          data-desktop-row-actions
          data-desktop-claims="Enter"
          sx={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <SidebarChromeGroup label={`${row.folder.name} actions`}>
            {canCreate && (
              <ChromeAction
                label={`New session in ${row.folder.name}`}
                shortcut="A"
                icon={<Add />}
                inScope={focused}
                onClick={() => {
                  focusRow();
                  onNew();
                }}
              />
            )}
            <ChromeAction
              label={`Folder actions ${row.folder.name}`}
              shortcut="S"
              icon={<MoreVert />}
              active={menuOpen}
              inScope={focused}
              onClick={() => {
                const el = focusRow();
                if (el) onMenu(el);
              }}
            />
          </SidebarChromeGroup>
        </Box>
      )}
    </Box>
  );
}
