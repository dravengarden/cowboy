import { Box } from "@mui/material";
import { CONTROL_CENTER_TABS, type ControlCenterTab } from "../desktop/controlCenterTabs";
import { DesktopShortcutBar } from "../desktop/DesktopShortcutBar";
import { sequentialShortcutAvailability } from "../desktop/commands/shortcutAvailability";
import { ENTER_LABEL } from "../platform";

export function SettingsDesktopShortcutBar({
  tab,
  settingsShortcutsAvailable,
  settingsEditableFocus,
  settingsGoPrefix,
}: {
  tab: ControlCenterTab;
  settingsShortcutsAvailable: boolean;
  settingsEditableFocus: boolean;
  settingsGoPrefix: boolean;
}): React.JSX.Element {
  return (
    <Box sx={{ flex: "0 0 auto", mx: -3 }}>
      <DesktopShortcutBar
        groups={[
          {
            label: "Navigate",
            slots: tab === "settings" ? [
              { shortcut: "J/K", label: "Field", availability: settingsShortcutsAvailable ? "available" : "inactive" },
              { shortcut: "H/L", label: "Choice", availability: settingsShortcutsAvailable ? "available" : "inactive" },
              { shortcut: ENTER_LABEL, label: "Apply", availability: settingsShortcutsAvailable ? "available" : "inactive" },
            ] : [
              { shortcut: "H/K", label: "Previous", availability: settingsShortcutsAvailable ? "available" : "inactive" },
              { shortcut: "J/L", label: "Next", availability: settingsShortcutsAvailable ? "available" : "inactive" },
              { shortcut: ENTER_LABEL, label: "Activate", availability: settingsShortcutsAvailable ? "available" : "inactive" },
            ],
          },
          {
            label: "Page",
            slots: [
              { shortcut: "Ctrl+D/U", label: "Half", availability: settingsEditableFocus ? "inactive" : "available" },
              { shortcut: "Ctrl+F/B", label: "Full", availability: settingsEditableFocus ? "inactive" : "available" },
              {
                shortcut: "G",
                label: "Go",
                availability: sequentialShortcutAvailability({
                  scopeAvailable: !settingsEditableFocus,
                  armed: settingsGoPrefix,
                  prefix: true,
                }),
              },
              {
                shortcut: "G",
                label: "Top",
                availability: sequentialShortcutAvailability({
                  scopeAvailable: !settingsEditableFocus,
                  armed: settingsGoPrefix,
                  prefix: false,
                }),
              },
              { shortcut: "Shift+G", label: "Bottom", availability: settingsShortcutsAvailable ? "available" : "inactive" },
            ],
          },
          {
            label: "Jump",
            slots: ([
              ["T", "Theme"], ["F", "Reading font"],
              ["Z", "Font size"], ["P", "Padding"],
              ["R", "Line height"], ["M", "Vim"],
            ] as const).map(([shortcut, title]) => ({
              shortcut,
              title,
              availability: settingsShortcutsAvailable && tab === "settings" ? "available" as const : "inactive" as const,
            })),
          },
          {
            label: "Tabs",
            slots: [
              ...CONTROL_CENTER_TABS.map(({ shortcut, label }) => ({
                shortcut,
                label,
                availability: settingsShortcutsAvailable ? "available" as const : "inactive" as const,
              })),
              { shortcut: "[/]", label: "Cycle", availability: settingsShortcutsAvailable ? "available" : "inactive" },
              {
                shortcut: "Esc",
                label: settingsGoPrefix
                  ? "Cancel prefix"
                  : settingsEditableFocus
                  ? "Leave field"
                  : "Close",
              },
            ],
          },
        ]}
      />
    </Box>
  );
}
