import React, { useEffect } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  Action,
  Keycap,
  Overlay,
  Row,
  Stack,
  StatusBadge,
  Surface,
  Text,
  UI_RADIUS,
  useUiTokens,
  uiSize,
} from "@cowboy/web/ui";

export type DesktopModalKind =
  | "none"
  | "picker"
  | "palette"
  | "workspace"
  | "usage"
  | "providers"
  | "runconfig"
  | "confirm";

// The Settings & Control Center lives in its own module (L55).
export {
  DesktopWorkspaceModal,
  type DesktopWorkspaceModalProps,
  type SettingsSectionId,
} from "./DesktopSettingsCenter";

export function DesktopConfirmModal({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}): React.JSX.Element {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      if (event.key === "Escape" || event.key.toLowerCase() === "n") {
        event.preventDefault();
        onCancel();
      } else if (event.key === "Enter" || event.key.toLowerCase() === "y") {
        event.preventDefault();
        onConfirm();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel, onConfirm]);

  return (
    <Overlay
      intent="confirm"
      surface="desktop"
      title="Move session to Trash?"
      subtitle="Atomic retention for 30 days — recoverable even if the provider plugin is uninstalled."
      onClose={onCancel}
      shortcuts={[
        { keys: "Y / ↵", label: "Confirm" },
        { keys: "N / Esc", label: "Cancel" },
      ]}
      footer={
        <>
          <Action variant="secondary" shortcut="N" onClick={onCancel}>
            Cancel
          </Action>
          <Action variant="danger" shortcut="Y" onClick={onConfirm}>
            Move to Trash
          </Action>
        </>
      }
    >
      <Surface variant="subtle" radius="control">
        <Row
          kind="kv"
          divided
          title="Session"
          trailing={<Text role="mono">cardea-v3-cutover</Text>}
        />
        <Row
          kind="kv"
          title="Retention"
          trailing={<StatusBadge label="30 days · recoverable" tone="info" size="xs" />}
        />
      </Surface>
    </Overlay>
  );
}

export function DesktopLeaderHud({
  onSelect,
  onClose,
}: {
  onSelect: (action: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const entries = [
    { keys: "?", label: "Side question (BTW)", action: "btw" },
    { keys: "L", label: "Plan panel", action: "companion-plan" },
    { keys: "Q", label: "Queue list", action: "companion-queue" },
    { keys: "D", label: "Drafts list", action: "companion-drafts" },
    { keys: "WL", label: "Layout menu", action: "layout-menu" },
    { keys: "W=", label: "Cycle grid", action: "layout-cycle" },
    { keys: "WV", label: "Split left / right", action: "split-v" },
    { keys: "WS", label: "Split top / bottom", action: "split-h" },
    { keys: "WN", label: "New work-pane tab", action: "new-tab" },
    { keys: "WZ", label: "Zoom Focused Pane", action: "zoom" },
    { keys: "WR", label: "Resize panes", action: "resize" },
    { keys: "TR", label: "Run Configuration", action: "runconfig" },
    { keys: "TF", label: "Fork session", action: "fork" },
    { keys: "TU", label: "Usage & Quotas", action: "usage" },
    { keys: "TL", label: "Reload Runtime", action: "reload" },
    { keys: "TN", label: "Provider Updates", action: "updates" },
    { keys: "H", label: "Schedule Send", action: "schedule" },
    { keys: "WT", label: "Prompt target", action: "target-menu" },
    { keys: "N", label: "New…", action: "create" },
    { keys: "B", label: "Toggle Sidebar", action: "sidebar" },
    { keys: "S1", label: "Workspace view", action: "view-workspaces" },
    { keys: "S2", label: "Automations view", action: "view-automations" },
    { keys: "S3", label: "Trash view", action: "view-trash" },
    { keys: "TT", label: "Toggle TopBar", action: "topbar" },
    { keys: "UZ", label: "Stage Zen", action: "zen" },
    { keys: ",", label: "Settings & Control", action: "workspace" },
  ];

  return (
    <Surface
      variant="elevated"
      radius="panel"
      padding="sm"
      sx={{
        position: "absolute",
        bottom: uiSize(36),
        left: uiSize(12),
        right: uiSize(12),
        maxWidth: uiSize(740),
        zIndex: 35,
        borderColor: tokens.accent.softBorder,
        boxShadow: tokens.shadow.overlay,
      }}
    >
      <Stack gap="xs">
        <Stack direction="row" justify="space-between" align="center">
          <Stack direction="row" gap="xs" align="center">
            <StatusBadge label="LEADER ARMED" tone="accent" size="xs" />
            <Keycap keys="␣" size="xs" state="active" />
            <Text role="caption" tone="secondary">
              Press a chord key or click an entry
            </Text>
          </Stack>
          <Action variant="ghost" shortcut="Esc" onClick={onClose}>
            Dismiss
          </Action>
        </Stack>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: `repeat(auto-fill, minmax(${uiSize(168)}, 1fr))`,
            gap: uiSize(4),
          }}
        >
          {entries.map((entry) => (
            <ButtonBase
              key={entry.action}
              onClick={() => onSelect(entry.action)}
              sx={{
                // Fixed keycap column: every label starts on the same x.
                display: "grid",
                gridTemplateColumns: `${uiSize(26)} minmax(0, 1fr)`,
                alignItems: "center",
                justifyItems: "start",
                gap: uiSize(8),
                px: uiSize(8),
                py: uiSize(5),
                textAlign: "left",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: tokens.surface.subtle,
                border: `1px solid ${tokens.border.subtle}`,
                justifyContent: "flex-start",
                "&:hover": { bgcolor: tokens.accent.softBg, borderColor: tokens.accent.softBorder },
              }}
            >
              <Keycap keys={entry.keys} size="xs" state="active" />
              <Text role="caption" truncate sx={{ width: "100%" }}>
                {entry.label}
              </Text>
            </ButtonBase>
          ))}
        </Box>
      </Stack>
    </Surface>
  );
}
