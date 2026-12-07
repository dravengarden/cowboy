import { Box, Menu, MenuItem, ListItemIcon, ListItemText } from "@mui/material";
import {
  ArrowBack,
  DeleteOutline,
  DescriptionOutlined,
  DriveFileMoveOutlined,
  Undo,
  MoreHoriz,
  LockOutlined,
} from "@mui/icons-material";
import { useEffect, useRef, useState } from "react";
import type { QueueEditHoldStatus } from "../queueEditingHold";
import { Notice, StatusGlyph, Text, uiSize, useUiTokens } from "../ui";
import { useDesktopCommandActions } from "./commands/DesktopCommandProvider";
import { desktopLeaderSequence } from "./commands/workspaceShortcuts";
import { PromptChip } from "./prompt/PromptChip";

export interface DesktopPromptBufferBarProps {
  kind: "queued" | "draft" | "scheduled" | "new-draft";
  index?: number | undefined;
  total?: number | undefined;
  dirty: boolean;
  saving: boolean;
  savedLabel: string | null;
  holdStatus: QueueEditHoldStatus;
  scheduleLabel?: string | undefined;
  flashHint: string | null;
  onBack: () => void;
  onDiscard?: (() => void) | undefined;
  onDemoteToDraft?: (() => void) | undefined;
  onMoveToSession?: (() => void) | undefined;
  onPromoteToDocument?: (() => void) | undefined;
}

function bufferIdentityLabel(props: DesktopPromptBufferBarProps): string {
  const pos =
    props.index !== undefined && props.total !== undefined
      ? ` ${props.index + 1}/${props.total}`
      : "";
  if (props.kind === "queued") return `Queue${pos}`;
  if (props.kind === "scheduled") return "Scheduled draft";
  if (props.kind === "new-draft") return "New session draft";
  return `Draft${pos}`;
}

function BufferTransferMenu(props: DesktopPromptBufferBarProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const entries = [
    {
      id: "demote",
      label: "Save and return to drafts",
      icon: <Undo />,
      run: props.onDemoteToDraft,
    },
    {
      id: "move",
      label: "Move draft to another session",
      icon: <DriveFileMoveOutlined />,
      run: props.onMoveToSession,
    },
    {
      id: "promote",
      label: "Move to independent Drafts",
      icon: <DescriptionOutlined />,
      run: props.onPromoteToDocument,
    },
  ].filter((item) => item.run);
  const { register } = useDesktopCommandActions();
  useEffect(() => register({
    id: "prompt.bufferTransfer",
    title: "Move or return message",
    group: "Prompt actions",
    contexts: ["prompt"],
    regions: ["prompt.composer"],
    sequence: desktopLeaderSequence("TM"),
    allowInEditor: true,
    when: () => !!moreRef.current,
    run: () => moreRef.current?.click(),
  }), [register]);
  if (!entries.length) return null;
  return (
    <>
      <PromptChip
        ref={moreRef}
        spec={{
          id: "buffer-transfer",
          path: "TM",
          dropdown: anchor !== null ? "open" : true,
          label: "Move or return message",
          icon: <MoreHoriz />,
          onClick: () => setAnchor(moreRef.current),
        }}
      />
      <Menu open={anchor !== null} anchorEl={anchor} onClose={() => setAnchor(null)}>
        {entries.map((entry) => (
          <MenuItem
            key={entry.id}
            data-buffer-action={entry.id}
            onClick={() => {
              setAnchor(null);
              entry.run?.();
            }}
          >
            <ListItemIcon>{entry.icon}</ListItemIcon>
            <ListItemText>{entry.label}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

function BufferStatus({ props }: { props: DesktopPromptBufferBarProps }) {
  const tokens = useUiTokens();
  const label =
    props.flashHint ??
    (props.kind === "queued"
      ? props.dirty
        ? "Unsaved · Auto-drain held"
        : "Auto-drain held"
      : props.kind === "scheduled" && props.dirty
        ? "Unsaved changes"
        : props.saving
          ? "Saving…"
          : (props.savedLabel ?? (props.dirty ? "Auto-saving…" : "Saved")));
  return (
    <Box
      data-desktop-buffer-status
      sx={{
        display: "flex",
        gap: uiSize(4),
        alignItems: "center",
        minWidth: 0,
        color: tokens.text.secondary,
      }}
    >
      {props.kind === "queued" ? (
        <LockOutlined sx={{ fontSize: uiSize(13), color: tokens.tones.warning.fg }} />
      ) : (
        <StatusGlyph
          status={props.saving ? "running" : props.dirty ? "waiting" : "done"}
          label={label}
        />
      )}
      <Text role="caption" truncate>
        {label}
      </Text>
    </Box>
  );
}

/** Buffer identity remains visible over the one active editor. Discard only
 * requests the L65 confirmation; the original message is kept until accepted. */
export function DesktopPromptBufferBar(props: DesktopPromptBufferBarProps): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      data-desktop-buffer-bar={props.kind}
      data-desktop-buffer-dirty={props.dirty ? "true" : "false"}
      sx={{
        flexShrink: 0,
        borderBottom: `1px solid ${tokens.border.subtle}`,
        bgcolor: props.kind === "queued" ? tokens.tones.warning.bg : tokens.surface.subtle,
        px: uiSize(8),
        py: uiSize(5),
        minWidth: 0,
      }}
    >
      <Box
        sx={{
          display: "flex",
          gap: uiSize(5),
          alignItems: "center",
          minWidth: 0,
          overflowX: "auto",
          whiteSpace: "nowrap",
        }}
      >
        <Text role="body">{bufferIdentityLabel(props)}</Text>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <BufferStatus props={props} />
        </Box>
        <BufferTransferMenu {...props} />
        {props.onDiscard && (
          <PromptChip
            spec={{
              id: "buffer-discard",
              label: "Discard unsaved changes",
              icon: <DeleteOutline />,
              shortcut: "ZQ",
              tone: "danger",
              onClick: props.onDiscard,
            }}
            data-buffer-action="discard"
          />
        )}
        <PromptChip
          spec={{
            id: "buffer-back",
            label: "Return to New Prompt",
            icon: <ArrowBack />,
            shortcut: "Esc",
            onClick: props.onBack,
          }}
          data-buffer-action="back"
        />
      </Box>
      {props.scheduleLabel && (
        <Text role="caption" tone="secondary">
          {props.scheduleLabel}
        </Text>
      )}
      {props.holdStatus === "unconfirmed" && (
        <Notice tone="warning" compact>
          Local edit · auto-drain hold unconfirmed
        </Notice>
      )}
    </Box>
  );
}
