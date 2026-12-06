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
  CloseAction,
  UI_WEIGHT,
} from "@cowboy/web/ui";
import { useLeaderPanelPlacement } from "./leaderPanelPlacement";
import type { ApprovalWaiting } from "./DesktopApprovalDockDraft";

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

interface LeaderEntry {
  readonly keys: string;
  readonly label: string;
  /** Hub action run on click; groups and direct slots without one are listed only. */
  readonly action?: string | undefined;
}

/** Root entries (FOCUS.md "Leader"); groups list their key once. */
const ROOT_ENTRIES: readonly LeaderEntry[] = [
  { keys: "1–9", label: "Open the nth top tab (␣0 tenth)" },
  { keys: "B", label: "Tabs group (close, pin, keep, reopen, move)" },
  { keys: "BB", label: "More top tabs (+N)" },
  { keys: "G", label: "Agents: forks, calls, reviews" },
  { keys: "WO", label: "More work-pane tabs (+N)" },
  { keys: "V", label: "Code Review (group while shown)" },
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
  { keys: "WT", label: "Prompt target", action: "target-menu" },
  { keys: "TR", label: "Run Configuration", action: "runconfig" },
  { keys: "TF", label: "Fork session", action: "fork" },
  { keys: "TU", label: "Usage & Quotas", action: "usage" },
  { keys: "TL", label: "Reload Runtime", action: "reload" },
  { keys: "TN", label: "Provider Updates", action: "updates" },
  { keys: "TT", label: "Top bar", action: "topbar" },
  { keys: "TP", label: "Pause / resume queue" },
  { keys: "F", label: "Files (reference · attach)" },
  { keys: "H", label: "Schedule Send", action: "schedule" },
  { keys: "N", label: "New…", action: "create" },
  { keys: "S1", label: "Workspace view", action: "view-workspaces" },
  { keys: "S2", label: "Automations view", action: "view-automations" },
  { keys: "S3", label: "Trash view", action: "view-trash" },
  { keys: "UT", label: "Theme…", action: "theme" },
  { keys: "UZ", label: "Stage Zen", action: "zen" },
  { keys: ",", label: "Settings & Control", action: "workspace" },
];

export function DesktopLeaderHud({
  onSelect,
  onClose,
  approval,
  approvalGroupOpen = false,
  onOpenApprovalGroup,
  onAnswer,
}: {
  onSelect: (action: string) => void;
  onClose: () => void;
  /** The oldest waiting approval: adds the `␣A` answer group (L64) to the root. */
  approval?: ApprovalWaiting | null | undefined;
  /** Inside the `␣A` layer: list the Provider's choices by their own labels. */
  approvalGroupOpen?: boolean | undefined;
  onOpenApprovalGroup?: (() => void) | undefined;
  /** The choice's answer letter (`Y`, `A`, `N`, `C`, `X`, …). */
  onAnswer?: ((letter: string) => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  // Configurable in Settings → Appearance (default bottom right, owner).
  const placement = useLeaderPanelPlacement();
  const edge = uiSize(12);
  const place =
    placement === "bottom-left"
      ? { bottom: uiSize(36), left: edge }
      : placement === "bottom-center"
        ? { bottom: uiSize(36), left: "50%", transform: "translateX(-50%)" }
        : placement === "top-right"
          ? { top: uiSize(44), right: edge }
          : { bottom: uiSize(36), right: edge };
  const inApprovalGroup = approvalGroupOpen && Boolean(approval);
  const entries: readonly (LeaderEntry & { run?: (() => void) | undefined; attention?: boolean })[] =
    inApprovalGroup && approval
      ? [
          ...approval.choices.map((choice) => ({
            keys: choice.letter,
            label: choice.label,
            run: () => onAnswer?.(choice.letter),
          })),
          // Attention banner (L78): requests waiting in other sessions.
          ...((approval.elsewhere ?? 0) > 0
            ? [
                {
                  keys: "G",
                  label: `Go to ${approval.elsewhereLabel ?? "its session"} · return after`,
                  run: () => onAnswer?.("G"),
                },
                ...((approval.elsewhere ?? 0) > 1
                  ? [
                      { keys: "J", label: "Next waiting", run: () => onAnswer?.("J") },
                      { keys: "K", label: "Previous waiting", run: () => onAnswer?.("K") },
                    ]
                  : []),
                { keys: "Z", label: "Snooze 10 min", run: () => onAnswer?.("Z") },
              ]
            : []),
        ]
      : [
          ...(approval
            ? [
                {
                  keys: "A",
                  label: `Answer approval${approval.count > 1 ? ` (${String(approval.count)} waiting)` : ""}`,
                  run: onOpenApprovalGroup,
                  attention: true,
                },
              ]
            : []),
          ...ROOT_ENTRIES.map((e) => ({ ...e, run: e.action ? () => onSelect(e.action ?? "") : undefined })),
        ];

  return (
    <Surface
      variant="elevated"
      radius="panel"
      padding="sm"
      sx={{
        position: "absolute",
        ...place,
        width: `min(${uiSize(740)}, calc(100% - ${uiSize(24)}))`,
        zIndex: 35,
        borderColor: tokens.accent.softBorder,
        boxShadow: tokens.shadow.overlay,
      }}
    >
      <Stack gap="xs">
        <Stack direction="row" justify="space-between" align="center">
          <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
            <StatusBadge label="LEADER ARMED" tone="accent" size="xs" />
            <Keycap keys={inApprovalGroup ? "␣A" : "␣"} size="xs" state="active" />
            <Text role="caption" tone="secondary" truncate>
              {inApprovalGroup && approval
                ? `${approval.target === "banner" ? "Peek" : "Answer"}: ${approval.title} · Backspace back`
                : "Press a chord key or click an entry"}
            </Text>
          </Stack>
          <CloseAction subject="leader" onClick={onClose} />
        </Stack>
        <Box
          data-desktop-leader-layer={inApprovalGroup ? "a" : "root"}
          sx={{
            display: "grid",
            gridTemplateColumns: `repeat(auto-fill, minmax(${uiSize(168)}, 1fr))`,
            gap: uiSize(4),
          }}
        >
          {entries.map((entry) => {
            const rowSx = {
              // Fixed keycap column: every label starts on the same x.
              display: "grid",
              gridTemplateColumns: `${uiSize(30)} minmax(0, 1fr)`,
              alignItems: "center",
              justifyItems: "start",
              gap: uiSize(8),
              px: uiSize(8),
              py: uiSize(5),
              textAlign: "left",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tokens.surface.subtle,
              border: `1px solid ${entry.attention ? tokens.tones.warning.border : tokens.border.subtle}`,
              justifyContent: "flex-start",
            } as const;
            const content = (
              <>
                <Keycap keys={entry.keys} size="xs" state="active" />
                <Text role="caption" weight={UI_WEIGHT.medium} truncate sx={{ width: "100%" }}>
                  {entry.label}
                </Text>
              </>
            );
            return entry.run ? (
              <ButtonBase
                key={entry.keys}
                data-desktop-leader-entry={entry.keys}
                onClick={entry.run}
                sx={{
                  ...rowSx,
                  "&:hover": { bgcolor: tokens.accent.softBg, borderColor: tokens.accent.softBorder },
                }}
              >
                {content}
              </ButtonBase>
            ) : (
              <Box key={entry.keys} data-desktop-leader-entry={entry.keys} sx={rowSx}>
                {content}
              </Box>
            );
          })}
        </Box>
      </Stack>
    </Surface>
  );
}
