import React, { useState } from "react";
import { Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import { ExpandMore, DriveFileMoveOutlined, OpenInBrowser } from "@mui/icons-material";
import preview from "../../../.storybook/preview";
import {
  DeliveryPicker,
  DesktopBrowserModal,
  DesktopPanel,
  DraftDestinationModal,
  QueuedAttachmentChips,
  ShortcutKeycap,
} from "@cowboy/web/components";
import type { SessionMeta } from "@cowboy/web/protocol";
import type { SessionFoldersValue } from "@cowboy/web/sessionFolders";
import type { DeliveryOptions } from "@cowboy/web/deliveryPolicy";
import type { Attachment } from "@cowboy/web/attachments";

const DEMO_SESSIONS: readonly SessionMeta[] = [
  {
    id: "sess-1",
    provider: "antigravity",
    cwd: "/srv/storage/fast0/agent/worktrees/cowboy/storybook-11",
    workspace_name: "cowboy",
    title: "Storybook 11 Cowboy UI Refactor",
    status: "busy",
    machine_id: "hawk",
    execution_binding: { machine_id: "hawk", machine_name: "hawk", remote: false },
  },
  {
    id: "sess-2",
    provider: "claude-code",
    cwd: "/srv/storage/fast0/agent/worktrees/cowboy/review-ux",
    workspace_name: "cowboy",
    title: "Mobile Code Review Bottom Workbench",
    status: "running",
    machine_id: "hawk",
    execution_binding: { machine_id: "hawk", machine_name: "hawk", remote: false },
  },
  {
    id: "sess-3",
    provider: "codex",
    cwd: "/srv/storage/fast0/agent/worktrees/cardea/passkey",
    workspace_name: "cardea",
    title: "Cardea iOS Passkey Prewarm",
    status: "running",
    machine_id: "macbook-air",
    execution_binding: { machine_id: "macbook-air", machine_name: "macbook-air", remote: true },
  },
];

const DEMO_FOLDERS: SessionFoldersValue = {
  folders: [
    { id: "f-columbus", name: "Columbus Core", parent: null, position: 0, project: "cowboy" },
    { id: "f-security", name: "Security & Auth", parent: null, position: 1, project: "cardea" },
  ],
  placement: {
    "sess-1": "f-columbus",
    "sess-2": "f-columbus",
    "sess-3": "f-security",
  },
};

const DEMO_DELIVERY_OPTIONS: DeliveryOptions = {
  target: { worker_epoch: "epoch-1", turn_id: "turn-42" },
  steer: true,
  wrap_up_steering: true,
  wrap_up_queued_supported: true,
  wrap_up_draft_supported: true,
  controls: { version: 2, next_checkpoint: true },
  status: "busy",
  paused: false,
  hold: null,
  policy: { mode: "next_turn", revision: 1 },
};

const DEMO_ATTACHMENTS: Attachment[] = [
  {
    id: "att-1",
    name: "design-primitives.md",
    mimeType: "text/markdown",
    isImage: false,
    block: { type: "text", text: "design-primitives.md" },
  },
  {
    id: "att-2",
    name: "iphone-18-pro-audit.json",
    mimeType: "application/json",
    isImage: false,
    block: { type: "text", text: "iphone-18-pro-audit.json" },
  },
];

function DeliveryTreeAndBrowserDemo() {
  const [deliveryAnchor, setDeliveryAnchor] = useState<HTMLElement | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [sharedBrowser, setSharedBrowser] = useState(false);
  const [note, setNote] = useState("Click any button below to test real DeliveryPicker, DraftDestinationModal, and DesktopBrowserModal");

  return (
    <Stack spacing={2.5} sx={{ p: 3, maxWidth: 880, mx: "auto" }}>
      <Typography variant="caption" color="primary.main" fontWeight={600}>
        {note}
      </Typography>

      <DesktopPanel
        label="DeliveryPicker & QueuedAttachmentChips"
        description="Real Send / Steer / Wrap-up / Queue Front / Send & Pause / Stop menu + read-only parked attachment chips"
        actions={
          <Button
            size="small"
            variant="contained"
            endIcon={<ExpandMore />}
            onClick={(e) => setDeliveryAnchor(e.currentTarget)}
          >
            Delivery Options
          </Button>
        }
      >
        <Box sx={{ px: 1.5, pt: 1 }}>
          <Typography variant="caption" color="text.secondary" display="block">
            Parked draft attachments:
          </Typography>
          <QueuedAttachmentChips attachments={DEMO_ATTACHMENTS} />
        </Box>
      </DesktopPanel>

      <DesktopPanel
        label="DraftDestinationModal (Real SessionDestinationTree)"
        description="Move draft modal sharing the exact Sessions sidebar tree geometry, / search, and J/K/H/L Vim motions"
        actions={
          <Button
            size="small"
            variant="outlined"
            startIcon={<DriveFileMoveOutlined fontSize="small" />}
            endIcon={<ShortcutKeycap keyLabel="M" variant="context" />}
            onClick={() => setMoveOpen(true)}
          >
            Move Draft…
          </Button>
        }
      >
        <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, pt: 1 }}>
          Current source session: <strong>Storybook 11 Cowboy UI Refactor</strong> (shown as Current, disabled for self-move).
        </Typography>
      </DesktopPanel>

      <DesktopPanel
        label="DesktopBrowserModal (Machine Browser)"
        description="Real centered Machine Browser modal with Maximize/Restore persistence, release chord, and Shared vs Per-Account identity badge"
        actions={
          <Stack direction="row" spacing={1}>
            <Chip
              size="small"
              label={sharedBrowser ? "Shared Profile" : "Per-Account Profile"}
              color={sharedBrowser ? "warning" : "primary"}
              variant="outlined"
              onClick={() => setSharedBrowser((v) => !v)}
            />
            <Button
              size="small"
              variant="contained"
              startIcon={<OpenInBrowser fontSize="small" />}
              onClick={() => setBrowserOpen(true)}
            >
              Open Machine Browser
            </Button>
          </Stack>
        }
      >
        <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, pt: 1 }}>
          Toggle Shared vs Per-Account badge, then open the real modal to inspect header chrome, navigation controls, and Maximize/Restore.
        </Typography>
      </DesktopPanel>

      <DeliveryPicker
        sessionId="sess-1"
        anchor={deliveryAnchor}
        busy
        paused={false}
        queueCount={2}
        steerReady
        wrapUpReady
        contextReady
        ownerAuthored
        deliveryOptions={DEMO_DELIVERY_OPTIONS}
        onClose={() => setDeliveryAnchor(null)}
        onNextTurn={() => { setDeliveryAnchor(null); setNote("DeliveryPicker: Queue for next turn"); }}
        onQueueFront={() => { setDeliveryAnchor(null); setNote("DeliveryPicker: Move to queue front"); }}
        onSteer={() => { setDeliveryAnchor(null); setNote("DeliveryPicker: Steer into live turn"); }}
        onWrapUp={() => { setDeliveryAnchor(null); setNote("DeliveryPicker: Antigravity wrap-up steer"); }}
        onSendAndPause={() => { setDeliveryAnchor(null); setNote("DeliveryPicker: Send & pause queue"); }}
        onStop={() => { setDeliveryAnchor(null); setNote("DeliveryPicker: Stop active turn"); }}
      />

      {moveOpen && (
        <DraftDestinationModal
          title="Move draft to session"
          sourceId="sess-1"
          sessions={DEMO_SESSIONS}
          folders={DEMO_FOLDERS}
          order={["cowboy", "cardea"]}
          accounts={null}
          onPick={(target) => {
            setMoveOpen(false);
            setNote(`Moved draft to "${target.title}" (${target.workspace_name})`);
          }}
          onClose={() => setMoveOpen(false)}
        />
      )}

      <DesktopBrowserModal
        open={browserOpen}
        onClose={() => setBrowserOpen(false)}
        identity={{
          accountLabel: sharedBrowser ? "Shared Columbus Browser" : "Antigravity · Draven",
          machineLabel: "hawk",
          status: "Connected · 60fps",
          shared: sharedBrowser,
        }}
        chrome={{
          navigation: true,
          keyboard: true,
          address: true,
          detach: true,
          hibernate: true,
          snapshot: true,
          restart: false,
          reset: true,
          paste: true,
          copy: true,
          refresh: true,
        }}
        onChord={(chord) => setNote(`Machine Browser chord: ${JSON.stringify(chord)}`)}
        menu={
          <Button size="small" color="inherit" onClick={() => setNote("Machine Browser More menu")}>
            More
          </Button>
        }
      >
        <Box
          sx={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            bgcolor: "background.default",
            p: 4,
          }}
        >
          <Paper variant="outlined" sx={{ p: 3, maxWidth: 440, textAlign: "center" }}>
            <Typography variant="subtitle1" fontWeight={700}>
              Remote Chromium Frame (hawk)
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
              In production this viewport streams the Machine&apos;s live Chromium session over WebSocket/noVNC. Use the header Maximize/Restore toggle or Close button above.
            </Typography>
          </Paper>
        </Box>
      </DesktopBrowserModal>
    </Stack>
  );
}

const meta = preview.meta({
  title: "Cowboy/Workbench/Delivery, Move Draft Tree & Machine Browser",
  parameters: { layout: "fullscreen" },
});

export const Default = meta.story({
  name: "Default",
  parameters: {
    appleDevice: { defaults: { device: "desktop", chrome: false, theme: "dark" } },
  },
  render: () => <DeliveryTreeAndBrowserDemo />,
});
