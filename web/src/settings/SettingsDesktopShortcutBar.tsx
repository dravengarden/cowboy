import { Box } from "@mui/material";
import { DesktopShortcutBar } from "../desktop/DesktopShortcutBar";

export function SettingsDesktopShortcutBar() {
  return (
    <Box sx={{ flex: "0 0 auto", mx: -1 }}>
      <DesktopShortcutBar
        groups={[
          {
            label: "Sections",
            slots: [
              { shortcut: "1–8", label: "Jump" },
              { shortcut: "/", label: "Search" },
            ],
          },
          {
            label: "Navigate",
            slots: [
              { shortcut: "J/K", label: "Row" },
              { shortcut: "H/L", label: "Choice" },
              { shortcut: "Enter", label: "Apply" },
            ],
          },
          {
            label: "Actions",
            slots: [
              { shortcut: "U", label: "Reset" },
              { shortcut: "?", label: "Help" },
              { shortcut: "Esc", label: "Back" },
            ],
          },
        ]}
      />
    </Box>
  );
}
