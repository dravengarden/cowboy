import { GlobalStyles } from "@mui/material";
import { useEffect, useState } from "react";
import { STAGE_LEADER_EVENT } from "../../desktop/commands/desktopKeyOwnership";
import { useActiveTheme } from "../../ui/themes/runtime";
import { ThemePicker } from "./ThemePicker";
import { useLeaderPanelPlacement } from "./leaderPanelPlacement";

export function DesktopThemeShortcutHost() {
  const [open, setOpen] = useState(false);
  const theme = useActiveTheme();
  const placement = useLeaderPanelPlacement();
  useEffect(() => {
    const listener = (event: Event) => {
      if ((event as CustomEvent<{ chord: string }>).detail?.chord !== "ut") return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener(STAGE_LEADER_EVENT, listener);
    return () => window.removeEventListener(STAGE_LEADER_EVENT, listener);
  }, []);
  const positioning =
    placement === "bottom-left"
      ? { left: 16, right: "auto" }
      : placement === "bottom-center"
        ? { left: "50%", right: "auto", transform: "translateX(-50%)" }
        : placement === "top-right"
          ? { top: 44, bottom: "auto" }
          : {};
  return (
    <>
      <GlobalStyles
        styles={{ "[data-desktop-leader-menu][data-desktop-leader-menu]": positioning }}
      />
      {open && <ThemePicker appearance={theme.appearance} onClose={() => setOpen(false)} />}
    </>
  );
}
