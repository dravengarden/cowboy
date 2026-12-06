import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, CssBaseline, ThemeProvider } from "@mui/material";
import { PaletteOutlined } from "@mui/icons-material";
import preview from "../../../.storybook/preview";
import { createCowboyTheme } from "@cowboy/web/theme";
import {
  ChromeAction,
  Text,
  UI_RADIUS,
  applyThemeToDocument,
  uiSize,
  useActiveTheme,
  useUiTokens,
} from "@cowboy/web/ui";
import { DesktopThemePicker } from "./DesktopThemePicker";

/**
 * Production paints from the theme runtime (`useThemeMode` in the app root).
 * The Storybook decorator paints from its toolbar instead, so this stage
 * re-roots the story on the runtime: the picker's `previewTheme` then repaints
 * everything here, exactly as it repaints the app.
 */
function RuntimeThemeStage({ children }: { children: React.ReactNode }): React.JSX.Element {
  const resolved = useActiveTheme();
  const theme = useMemo(() => createCowboyTheme(resolved, 13), [resolved]);
  // Passive effect: runs after the decorator's layout effect, so it wins.
  useEffect(() => applyThemeToDocument(resolved), [resolved]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      {children}
    </ThemeProvider>
  );
}

/** A quiet stand-in workbench so the live preview has an app to repaint. */
function MockWorkbench(): React.JSX.Element {
  const tokens = useUiTokens();
  const rows = ["Theme engine", "Contrast matrix", "Theme picker draft", "Settings parity", "Scale audit"];
  return (
    <Box sx={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", bgcolor: tokens.surface.canvas }}>
      <Box
        sx={{
          height: uiSize(34),
          display: "flex",
          alignItems: "center",
          px: uiSize(12),
          gap: uiSize(10),
          borderBottom: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.subtle,
        }}
      >
        <Text role="section">Cowboy</Text>
        <Text role="caption" tone="muted">
          feat/new-design-canvas
        </Text>
      </Box>
      <Box sx={{ flex: 1, display: "flex", minHeight: 0 }}>
        <Box sx={{ width: uiSize(240), borderRight: `1px solid ${tokens.border.subtle}`, p: uiSize(8) }}>
          {rows.map((row, i) => (
            <Box
              key={row}
              sx={{
                px: uiSize(8),
                py: uiSize(5),
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: i === 2 ? tokens.element.selected : "transparent",
              }}
            >
              <Text role="body">{row}</Text>
            </Box>
          ))}
        </Box>
        <Box sx={{ flex: 1, p: uiSize(16), bgcolor: tokens.surface.panel }}>
          <Text role="title">Choosing a theme</Text>
          <Text role="body" tone="secondary" as="p">
            Moving the cursor previews live on the whole app; Enter keeps it for that appearance's slot,
            Esc restores the previous theme.
          </Text>
        </Box>
      </Box>
    </Box>
  );
}

function Board(): React.JSX.Element {
  const [open, setOpen] = useState(true);
  const [slot, setSlot] = useState<"dark" | "light" | undefined>(undefined);
  const chord = useRef<string>("");

  // `␣UT` reopens the picker in the story (the cockpit owns this slot).
  useEffect(() => {
    if (open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      const key = event.code === "Space" ? "␣" : event.key.toLowerCase();
      chord.current = (chord.current + key).slice(-3);
      if (chord.current === "␣ut") {
        event.preventDefault();
        chord.current = "";
        setSlot(undefined);
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <RuntimeThemeStage>
      <Box sx={{ position: "relative", width: "100%", height: "100vh", overflow: "hidden" }}>
        <MockWorkbench />
        {!open ? (
          <Box sx={{ position: "absolute", top: uiSize(5), right: uiSize(12), display: "flex", gap: uiSize(6) }}>
            <ChromeAction
              label="Theme"
              text="Theme"
              icon={<PaletteOutlined fontSize="inherit" />}
              shortcut="␣UT"
              onClick={() => setOpen(true)}
            />
          </Box>
        ) : null}
        <DesktopThemePicker open={open} initialSlot={slot} onClose={() => setOpen(false)} />
      </Box>
    </RuntimeThemeStage>
  );
}

const meta = preview.meta({
  title: "Drafts/Desktop Theme Picker",
  component: Board,
  parameters: {
    layout: "fullscreen",
    appleDevice: { defaults: { device: "desktop", appearance: "dark" } },
  },
});

export default meta;

export const Overview = meta.story({ name: "Overview" });
