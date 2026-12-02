import React, { useState } from "react";
import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import { Schedule as ScheduleIcon } from "@mui/icons-material";
import {
  AttachmentPreviews,
  OptimisticDraftRow,
  QueuedAttachmentChips,
  ScheduleBadge,
  ScheduleSheet,
} from "@cowboy/web/components";
import type { Attachment } from "@cowboy/web/attachments";
import type { Delivery, SessionMeta } from "@cowboy/web/protocol";
import type { QueuedMessage } from "@cowboy/web/store";
import preview from "../../../.storybook/preview";

const NOW = Date.UTC(2026, 11, 1, 13, 30, 0);

const DEMO_ATTACHMENTS: Attachment[] = [
  {
    id: "att-1",
    name: "structure-baseline.json",
    mimeType: "application/json",
    isImage: false,
    block: {
      type: "resource",
      resource: { uri: "file:///structure-baseline.json", text: "{}", mimeType: "application/json" },
    },
  },
  {
    id: "att-2",
    name: "storybook-audit-report.md",
    mimeType: "text/markdown",
    isImage: false,
    block: {
      type: "resource",
      resource: { uri: "file:///storybook-audit-report.md", text: "# Audit", mimeType: "text/markdown" },
    },
  },
];

const DEMO_SCHEDULED_META: SessionMeta = {
  id: "demo-pending-sess",
  title: "Cowboy Storybook 11 Audit",
  provider: "claude-code",
  status: "running",
  cwd: "/srv/storage/fast0/agent/worktrees/cowboy/storybook-11",
  updated_at_ms: NOW,
  next_schedule_ms: NOW + 30 * 60_000,
  scheduled_count: 2,
} as SessionMeta;

const DEMO_OPTIMISTIC_ROWS: QueuedMessage[] = [
  {
    id: "opt-1",
    cmid: "cmid-opt-1",
    text: "Run full dark+light Chrome CDP audit on all Storybook stories after rebuilding static bundle.",
    attachments: [],
    status: "pending",
  },
  {
    id: "opt-2",
    cmid: "cmid-opt-2",
    text: "Draft: Compare iPad Pro landscape split density against Desktop compact mode before redesign kickoff.",
    attachments: [],
    status: "pending",
    schedule: { fire_at_ms: NOW + 45 * 60_000, delivery: "back" },
  },
  {
    id: "opt-3",
    cmid: "cmid-opt-3",
    text: "Sync origin/main and push verified frontend cleanup commits.",
    attachments: [],
    status: "failed",
    failure: "Socket closed while uploading attachments; tap Retry to resend safely with the same cmid.",
  },
];

function PendingQueueAndScheduleShowcase(): React.JSX.Element {
  const [attachments, setAttachments] = useState<Attachment[]>(DEMO_ATTACHMENTS);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduledAt, setScheduledAt] = useState<{ fire_at_ms: number; delivery: Delivery }>({
    fire_at_ms: NOW + 30 * 60_000,
    delivery: "front",
  });
  const [statusNote, setStatusNote] = useState("Ready — click Open Schedule Sheet to test presets & custom delivery.");

  return (
    <Box sx={{ p: 3, maxWidth: 960, mx: "auto" }}>
      <Stack spacing={2.5}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
          <Box>
            <Typography variant="h6" fontWeight={750}>
              Pending Queue, Drafts, Attachments & Scheduling
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {statusNote}
            </Typography>
          </Box>
          <Button
            variant="contained"
            size="small"
            startIcon={<ScheduleIcon fontSize="small" />}
            onClick={() => setScheduleOpen(true)}
          >
            Open Schedule Sheet
          </Button>
        </Stack>

        <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5 }}>
          <Typography variant="overline" fontWeight={750} color="text.secondary">
            Attachment Previews, Queued Chips & Schedule Badges
          </Typography>
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <AttachmentPreviews
              attachments={attachments}
              onRemove={(id) => setAttachments((curr) => curr.filter((a) => a.id !== id))}
            />
            <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
              <ScheduleBadge meta={{ ...DEMO_SCHEDULED_META, next_schedule_ms: scheduledAt.fire_at_ms }} />
              <QueuedAttachmentChips attachments={DEMO_ATTACHMENTS} />
            </Stack>
          </Stack>
        </Paper>

        <Paper variant="outlined" sx={{ p: 2, borderRadius: 2.5 }}>
          <Typography variant="overline" fontWeight={750} color="text.secondary">
            Optimistic Delivery Rows (Pending · Scheduled Offline · Failed Recovery)
          </Typography>
          <Stack spacing={1} sx={{ mt: 1 }}>
            {DEMO_OPTIMISTIC_ROWS.map((row) => (
              <OptimisticDraftRow
                key={row.id}
                sessionId="demo-pending-sess"
                kind={row.schedule ? "draft" : "queued"}
                message={row}
              />
            ))}
          </Stack>
        </Paper>
      </Stack>

      <ScheduleSheet
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        initial={scheduledAt}
        editing
        onCommit={(fireAtMs, delivery) => {
          setScheduledAt({ fire_at_ms: fireAtMs, delivery });
          setStatusNote(`Scheduled for ${new Date(fireAtMs).toLocaleTimeString()} (${delivery})`);
        }}
        onUnschedule={() => {
          setStatusNote("Cleared schedule — kept as unscheduled draft.");
        }}
      />
    </Box>
  );
}

const meta = preview.meta({
  title: "Cowboy/Workbench/Pending Queue, Drafts & Scheduling",
  parameters: { layout: "fullscreen" },
});

export const QueueDraftsAndSchedule = meta.story({
  name: "Queue, Drafts & Schedule Sheet",
  render: () => <PendingQueueAndScheduleShowcase />,
});
