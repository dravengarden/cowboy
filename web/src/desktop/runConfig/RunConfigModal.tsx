import { Box, Dialog, Divider, Stack, Typography } from "@mui/material";
import { type ReactNode, useId } from "react";
import { CloseAction } from "../../ui";
import {
  desktopDialogSlotProps,
  InstantModalTransition,
  isImeBlockedEscape,
} from "../DesktopModal";
import { DesktopShortcutBar, type DesktopShortcutGroup } from "../DesktopShortcutBar";

/** Keep the workbench's independent scrolling panes and MUI focus trap,
 * but use the cockpit's single CloseAction and guarded backdrop path. */
export function RunConfigModal({
  open,
  onClose,
  title,
  description,
  icon,
  fill,
  shortcutGroups,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  icon: ReactNode;
  fill: boolean;
  shortcutGroups: DesktopShortcutGroup[];
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <Dialog
      open={open}
      aria-labelledby={titleId}
      fullWidth
      maxWidth={false}
      disableScrollLock
      onClose={(event, reason) => {
        if (isImeBlockedEscape(event, reason)) return;
        if (reason === "escapeKeyDown" && "shiftKey" in event && event.shiftKey) return;
        onClose();
      }}
      slots={{ transition: InstantModalTransition }}
      slotProps={desktopDialogSlotProps({
        onClose,
        paperSx: fill
          ? {
              width: "min(1760px, calc(100vw - 48px))",
              height: "calc(100vh - 48px)",
              maxWidth: "none",
              maxHeight: "none",
              m: 3,
            }
          : {},
      })}
    >
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ px: 2.25, py: 1.55 }}>
        {icon}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography id={titleId} variant="subtitle1" fontWeight={780}>
            {title}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {description}
          </Typography>
        </Box>
        <CloseAction subject={title} onClick={onClose} />
      </Stack>
      <Divider />
      <Box sx={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>{children}</Box>
      <DesktopShortcutBar groups={shortcutGroups} />
    </Dialog>
  );
}
