import React, { useState } from "react";
import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import preview from "../../../.storybook/preview";
import {
  DesktopModal,
  DesktopShortcutBar,
  ShortcutKeycap,
  type DesktopShortcutGroup,
  type ShortcutKeycapAvailability,
  type ShortcutKeycapVariant,
} from "@cowboy/web/components";

const VARIANTS: readonly ShortcutKeycapVariant[] = ["default", "global", "context", "modal"];
const STATES: readonly ShortcutKeycapAvailability[] = ["inactive", "available", "active"];

const DEMO_SHORTCUT_GROUPS: readonly DesktopShortcutGroup[] = [
  {
    label: "Navigate",
    slots: [
      { shortcut: "j", label: "Next", availability: "available" },
      { shortcut: "k", label: "Prev", availability: "available" },
      { shortcut: "l", label: "Open", availability: "active" },
    ],
  },
  {
    label: "Prompt",
    slots: [
      { shortcut: "Mod+Enter", label: "Send", availability: "available" },
      { shortcut: "Mod+Shift+.", label: "Compact", availability: "inactive" },
      { shortcut: "Mod+.", label: "Stop", availability: "available" },
    ],
  },
  {
    label: "Leader",
    slots: [
      { shortcut: "Space", label: "Leader", availability: "active" },
      { shortcut: "Mod+Shift+P", label: "Palette", availability: "available" },
      { shortcut: "Mod+/", label: "Help", availability: "available" },
    ],
  },
];

function DesktopShortcutGrammarShowcase() {
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <Box
      sx={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <Box sx={{ p: 3, maxWidth: 920, mx: "auto", width: "100%", display: "grid", gap: 2.5 }}>
        <Box>
          <Typography variant="h6" fontWeight={700}>
            Cowboy Desktop Always-Visible Shortcut Grammar
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Every reachable Desktop control carries a live `ShortcutKeycap` slot reflecting
            `inactive` / `available` / `active` state (see `web/src/desktop/FOCUS.md`).
          </Typography>
        </Box>

        <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
          <Typography variant="overline" color="text.secondary">
            ShortcutKeycap Matrix (4 Variants × 3 Live Availability States)
          </Typography>
          <Box sx={{ mt: 1.5, display: "grid", gap: 1.5 }}>
            {VARIANTS.map((variant) => (
              <Stack
                key={variant}
                direction="row"
                alignItems="center"
                spacing={2}
                sx={{ py: 0.5, borderBottom: 1, borderColor: "divider" }}
              >
                <Typography variant="caption" sx={{ width: 76, fontFamily: "monospace" }}>
                  {variant}
                </Typography>
                {STATES.map((availability) => (
                  <Stack key={availability} direction="row" alignItems="center" spacing={0.75}>
                    <ShortcutKeycap
                      keyLabel="SPC"
                      variant={variant}
                      availability={availability}
                    />
                    <ShortcutKeycap
                      keyLabel="T"
                      variant={variant}
                      availability={availability}
                    />
                    <ShortcutKeycap
                      keyLabel="Enter"
                      variant={variant}
                      availability={availability}
                    />
                    <Typography variant="caption" color="text.secondary" sx={{ mr: 1 }}>
                      {availability}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            ))}
          </Box>
        </Paper>

        <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
            <Box>
              <Typography variant="subtitle2" fontWeight={600}>
                Keyboard-Owned DesktopModal
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Instant modal transition, IME-safe Escape handling, and explicit Enter/Esc keycaps.
              </Typography>
            </Box>
            <Button
              variant="contained"
              size="small"
              onClick={() => setModalOpen(true)}
              endIcon={<ShortcutKeycap keyLabel="R" variant="modal" availability="available" />}
            >
              Open Run Configuration
            </Button>
          </Stack>
        </Paper>

        <DesktopModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title="Run Configuration"
          description="hawk · claude-code · isolated worktree"
          width={560}
          footer={
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ width: "100%" }}>
              <Button
                size="small"
                onClick={() => setModalOpen(false)}
                endIcon={<ShortcutKeycap keyLabel="Esc" variant="modal" />}
              >
                Cancel
              </Button>
              <Button
                size="small"
                variant="contained"
                onClick={() => setModalOpen(false)}
                endIcon={<ShortcutKeycap keyLabel="Enter" variant="modal" accent />}
              >
                Apply &amp; Reload
              </Button>
            </Stack>
          }
        >
          <Typography variant="body2" color="text.secondary">
            DesktopModal preserves focus ownership, blocks premature Esc during CJK IME composition,
            and returns focus to the triggering control on close.
          </Typography>
        </DesktopModal>
      </Box>

      <DesktopShortcutBar groups={DEMO_SHORTCUT_GROUPS} sticky />
    </Box>
  );
}

const meta = preview.meta({
  title: "Cowboy/Desktop/Shortcuts & Modal",
  component: DesktopShortcutGrammarShowcase,
  tags: ["autodocs"],
});

export default meta;

export const DarkDesktop = meta.story({
  name: "Desktop (Dark)",
  parameters: {
    appleDevice: {
      defaults: {
        device: "reset",
        appearance: "dark",
      },
    },
  },
});

export const LightDesktop = meta.story({
  name: "Desktop (Light)",
  parameters: {
    appleDevice: {
      defaults: {
        device: "reset",
        appearance: "light",
      },
    },
  },
});
