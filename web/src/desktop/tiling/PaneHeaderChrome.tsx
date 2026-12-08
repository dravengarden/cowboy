import {
  CloseOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  MoreHorizOutlined,
  OpenInNewOutlined,
  SwapHorizOutlined,
} from "@mui/icons-material";
import { Box } from "@mui/material";
import { useState, type ReactNode } from "react";
import {
  ChromeAction,
  ChoiceMenu,
  KeyLayerGate,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
  useUiTokens,
} from "../../ui";
import type { PaneSlot } from "../stage/tilingStore";
import { activePaneSurface } from "../stage/tilingStore";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { paneChromeOwnsFocus } from "../verticalWorkspaceRegion";
import { useDesktopStage } from "./stageContext";
import { DESKTOP_SHORTCUTS } from "../commands/workspaceShortcuts";
import { desktopShortcutCaps } from "../commands/DesktopKeycap";
import { detachableSession, useStageDetach } from "./useAgentsGroupController";

export function PaneHeaderBadge({ pane }: { pane: PaneSlot }) {
  const stage = useDesktopStage();
  const tokens = useUiTokens();
  if (stage.visiblePanes.length <= 1) return null;
  const surface = activePaneSurface(pane);
  const target = surface?.kind === "session" && surface.sessionId === stage.prompt.bound?.sessionId;
  const focused = stage.state.focusedPaneId === pane.id;
  const pinned = target && stage.prompt.state.pinned;
  return (
    <Box
      component="span"
      data-cockpit-pane-badge={pane.id}
      data-pane-target={target ? (pinned ? "pinned" : "true") : undefined}
      title={
        pinned
          ? "Prompt target (pinned)"
          : target
            ? "Prompt target"
            : focused
              ? "Focused pane"
              : undefined
      }
      sx={{
        display: "inline-flex",
        alignItems: "center",
        px: uiSize(3),
        py: uiSize(1),
        borderRadius: `${UI_RADIUS.inset}px`,
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.md,
        fontWeight: UI_WEIGHT.strong,
        lineHeight: 1.2,
        flexShrink: 0,
        ...(pinned
          ? {
              bgcolor: tokens.tones.warning.bg,
              color: tokens.tones.warning.fg,
              border: `1px solid ${tokens.tones.warning.border}`,
            }
          : target || focused
            ? {
                bgcolor: tokens.accent.softBg,
                color: tokens.accent.fg,
                border: `1px solid ${tokens.accent.softBorder}`,
              }
            : {
                color: tokens.text.muted,
                border: "1px solid transparent",
              }),
      }}
    >
      [{pane.id}]
    </Box>
  );
}

interface PaneAction {
  key: string;
  label: string;
  icon: ReactNode;
  active?: boolean;
  disabled?: boolean;
  secondary?: boolean;
  onClick: () => void;
}

function PaneActionMenu({
  actions,
  focused,
}: {
  actions: readonly PaneAction[];
  focused: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <KeyLayerGate live={focused || open}>
      <ChoiceMenu
        label="More pane actions"
        chord="␣W"
        triggerIcon={<MoreHorizOutlined />}
        align="end"
        open={open}
        onOpenChange={setOpen}
        options={actions.map((action) => ({
          id: action.key,
          key: action.key,
          title: action.label,
          icon: action.icon,
        }))}
        onChange={(key) => {
          setOpen(false);
          const action = actions.find((item) => item.key === key);
          if (action && !action.disabled) action.onClick();
        }}
      />
    </KeyLayerGate>
  );
}

/** Inline window controls owned by the single Work Tab Strip, not another
 * pane header. The narrow rail folds whole actions, keeping live keycaps
 * together with their controls. */
export function PaneHeaderChrome({
  pane,
  fold = "none",
}: {
  pane: PaneSlot;
  fold?: "none" | "secondary" | "all";
}) {
  const stage = useDesktopStage();
  const detach = useStageDetach(stage);
  const workspace = useDesktopWorkspace();
  if (stage.root?.system) return null;
  const child = detachableSession(stage, pane.id);
  const focused =
    stage.state.focusedPaneId === pane.id &&
    paneChromeOwnsFocus(workspace.focusedPane, workspace.focusedRegion, "conversation");
  const zoomed = stage.state.zoomedPaneId === pane.id;
  const multiple = stage.visiblePanes.length > 1;
  const actions: PaneAction[] = [
    {
      key: "Z",
      label: zoomed ? "Restore panes" : "Zoom pane",
      icon: zoomed ? <FullscreenExitOutlined /> : <FullscreenOutlined />,
      active: zoomed,
      onClick: () => stage.toggleZoom(pane.id),
    },
  ];
  if (multiple)
    actions.push({
      key: "M",
      label: "Swap with master",
      icon: <SwapHorizOutlined />,
      secondary: true,
      onClick: () => stage.swapPane(pane.id),
    });
  if (child)
    actions.push({
      key: "D",
      label: "Detach to Sessions",
      icon: <OpenInNewOutlined />,
      secondary: true,
      disabled: detach.busy,
      onClick: () => void detach.detach(child.id),
    });
  if (multiple)
    actions.push({
      key: "X",
      label: "Close pane",
      icon: <CloseOutlined />,
      onClick: () => stage.closePane(pane.id),
    });

  const folded =
    fold === "all" && actions.length > 1
      ? actions
      : fold === "secondary"
        ? actions.filter((action) => action.secondary)
        : [];
  return (
    <Box
      data-desktop-pane-action-rail
      sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), flexShrink: 0 }}
    >
      {actions
        .filter((action) => !folded.includes(action))
        .map((action) => (
          <ChromeAction
            key={action.key}
            icon={action.icon}
            label={action.label}
            shortcut={
              action.key === "Z"
                ? desktopShortcutCaps(DESKTOP_SHORTCUTS.toggleZoom).join(" ")
                : `␣W${action.key}`
            }
            scope="region"
            inScope={focused}
            active={action.active}
            disabled={action.disabled}
            onClick={action.onClick}
          />
        ))}
      {folded.length > 0 && <PaneActionMenu key={fold} actions={folded} focused={focused} />}
    </Box>
  );
}
