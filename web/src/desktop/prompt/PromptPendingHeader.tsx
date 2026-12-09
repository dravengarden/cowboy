import { Box } from "@mui/material";
import { useState } from "react";
import {
  DeleteOutline,
  LockOpenOutlined,
  Pause,
  PlayArrow,
  Send,
  SettingsOutlined,
} from "@mui/icons-material";
import { QueueDeliverySettings } from "../../QueueDeliverySettings";
import { Overlay, StatusGlyph, Text, uiSize, useUiTokens } from "../../ui";
import { PromptChip } from "./PromptChip";
import { PromptModalRoot } from "./PromptConfirmModal";
import { usePromptConfirmKeys } from "./usePromptConfirmKeys";
import type { PendingListProps, usePendingListController } from "./usePendingListController";

type Controller = ReturnType<typeof usePendingListController>;

function QueuePolicyDialog({ sessionId, close }: { sessionId: string; close: () => void }) {
  const keys = usePromptConfirmKeys({ onConfirm: () => {}, onCancel: close, form: true });
  return (
    <PromptModalRoot nodeRef={keys} onDismiss={close}>
      <Overlay intent="form" size="compact" title="Queue delivery" onClose={close}>
        <QueueDeliverySettings sessionId={sessionId} />
      </Overlay>
    </PromptModalRoot>
  );
}

function pendingSummary(props: PendingListProps, ctrl: Controller): string {
  if (ctrl.reordering) return "J/K move · Esc done";
  if (props.kind === "draft")
    return `${props.items.length} draft${props.items.length === 1 ? "" : "s"}`;
  const rows = props.items.filter((row) => !row.currentTurn);
  const held = rows.filter(
    (row) => row.id === ctrl.manual.held || row.id === ctrl.manual.manual.current,
  ).length;
  const failed = rows.filter((row) => row.status === "failed").length;
  const phase = !props.paused && props.status === "busy" ? "After this turn" : "";
  return [
    phase,
    `${rows.length} queued`,
    held ? `${held} held` : "",
    failed ? `${failed} failed` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function QueueDrainStrip({ props, ctrl }: { props: PendingListProps; ctrl: Controller }) {
  const tokens = useUiTokens();
  return (
    <Box
      data-queue-drain-strip
      sx={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        minWidth: 0,
        gap: uiSize(4),
        flexShrink: 0,
        px: uiSize(6),
        py: uiSize(4),
        borderBottom: `1px solid ${tokens.border.subtle}`,
      }}
    >
      <Box data-queue-badge={ctrl.drain.label} sx={{ display: "flex", alignItems: "center" }}>
        <StatusGlyph status={props.paused ? "interrupted" : "waiting"} label={ctrl.drain.label} />
      </Box>
      <PromptChip
        spec={{
          id: "queue-pause",
          label: props.paused ? "Resume drain" : "Pause drain",
          icon: props.paused ? <PlayArrow /> : <Pause />,
          shortcut: "P",
          active: props.paused,
          disabled: !ctrl.connected,
          onClick: ctrl.togglePause,
        }}
      />
      {ctrl.drain.stepRow && (
        <PromptChip
          spec={{
            id: "queue-step",
            label: "Send #1 now · keep drain paused",
            icon: <Send />,
            path: "TS",
            disabled: !ctrl.connected || ctrl.stepPending || !!props.nextAgentContext,
            onClick: ctrl.stepOne,
          }}
        />
      )}
    </Box>
  );
}

export function PendingListHeader({ props, ctrl }: { props: PendingListProps; ctrl: Controller }) {
  const tokens = useUiTokens();
  const [settings, setSettings] = useState(false);
  const queued = props.kind === "queued";
  const summary = pendingSummary(props, ctrl);
  return (
    <Box
      sx={{
        display: "flex",
        gap: uiSize(2),
        alignItems: "center",
        minWidth: 0,
        minHeight: uiSize(32),
        flexShrink: 0,
        px: uiSize(6),
        borderBottom: `1px solid ${tokens.border.subtle}`,
        "& [data-composer-action]": { flexShrink: 0 },
      }}
    >
      <Box title={summary} sx={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
        <Text role="micro" tone="secondary" as="div" truncate>
          {summary}
        </Text>
      </Box>
      <Box
        sx={{
          display: "flex",
          minWidth: 0,
          gap: uiSize(2),
          overflowX: "auto",
          scrollbarWidth: "none",
        }}
      >
        {queued && (
          <PromptChip
            spec={{
              id: "queue-settings",
              label: "Queue delivery",
              icon: <SettingsOutlined />,
              path: "TD",
              onClick: () => setSettings(true),
            }}
          />
        )}
        {settings && (
          <QueuePolicyDialog sessionId={props.sessionId} close={() => setSettings(false)} />
        )}
        {props.items.length > 0 && (
          <PromptChip
            spec={{
              id: "clear-all",
              label: queued ? "Clear queue" : "Trash all",
              icon: <DeleteOutline />,
              path: "TC",
              disabled: !!props.activeEditId || (queued && props.items.some((r) => r.currentTurn)),
              onClick: ctrl.openClear,
            }}
          />
        )}
        {ctrl.releaseNativeHold && (
          <PromptChip
            spec={{
              id: "release-hold",
              label: "Release delivery hold",
              icon: <LockOpenOutlined />,
              path: "TH",
              onClick: ctrl.releaseNativeHold,
            }}
          />
        )}
      </Box>
    </Box>
  );
}
