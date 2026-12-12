import { Add } from "@mui/icons-material";
import { Box } from "@mui/material";
import { ChromeAction } from "../../ui";

/** The Navigator's create entry: one compact chip that opens the production
 * Create dialog on its Session form. Folder stays reachable from the
 * dialog's own Type tabs, so the entry carries no dropdown. */
export function DesktopCreateAction({ onCreate }: { onCreate: () => void }): React.JSX.Element {
  return (
    <Box component="span" data-desktop-create sx={{ display: "inline-flex", flexShrink: 0 }}>
      <ChromeAction label="New session" icon={<Add />} shortcut="␣N" onClick={onCreate} />
    </Box>
  );
}
