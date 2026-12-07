import { ExtensionOutlined, SettingsOutlined, UpgradeOutlined } from "@mui/icons-material";
import { Box, ListItemText, Menu, MenuItem, Stack } from "@mui/material";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useActiveCapacityState } from "../app/useAppChromeStore";
import {
  productSessionAlertVisible,
  subscribeProductSessionAlertVisible,
} from "../auth/productSessionAlertHost";
import { WorkspaceExtensionsButton } from "../extensions/WorkspaceExtensionsButton";
import type { SessionMeta } from "../protocol";
import { sessionProviderUpdate } from "../providerUpdateOffer";
import { Keycap, UI_ICON, uiSize } from "../ui";
import { tokenVar } from "../ui/themes/variables";
import { useDesktopCommandActions } from "./commands/DesktopCommandProvider";
import { DESKTOP_SHORTCUTS } from "./commands/workspaceShortcuts";
import { DesktopSidebarAction, sidebarSlotFitSx } from "./DesktopSidebarAction";
import { runShellAction, useShellActions } from "./tiling/useStageResilience";

/**
 * Legacy window-wide entries: Extensions (the installed Plugins'
 * repository resources) and Settings live with Sessions, not with the open
 * session's top bar. The collapsed rail stacks them at its foot like VS
 * Code's activity bar; the expanded sidebar's bar draws them through
 * `DesktopExtensionsActivity` and `DesktopSettingsAction`. Only one placement
 * is mounted at a time, so `␣X` and `␣,` have one owner.
 */
export function DesktopRailGlobalActions({
  sessionId,
  machineId,
  onOpenSettings,
}: {
  sessionId?: string | undefined;
  machineId?: string | undefined;
  onOpenSettings: () => void;
}): React.JSX.Element {
  return (
    <Stack
      data-desktop-global-actions="rail"
      alignItems="center"
      spacing={0.5}
      // The 56 px rail fits a glyph and its slot up to about 3.25rem.
      sx={{ alignSelf: "stretch", ...sidebarSlotFitSx(3.25) }}
    >
      <WorkspaceExtensionsButton
        context={sessionId}
        machineId={machineId}
        renderTrigger={({ disabled, open }) => (
          <DesktopSidebarAction
            data-desktop-global-action="extensions"
            label="Extensions"
            shortcut={DESKTOP_SHORTCUTS.extensions}
            detail={disabled ? "Open a session to browse its repository resources" : undefined}
            disabled={disabled}
            onClick={open}
            placement="right"
          >
            <ExtensionOutlined />
          </DesktopSidebarAction>
        )}
      />
      <DesktopSidebarAction
        data-desktop-global-action="settings"
        label="Settings"
        shortcut={DESKTOP_SHORTCUTS.settings}
        onClick={onOpenSettings}
        placement="right"
      >
        <SettingsOutlined />
      </DesktopSidebarAction>
    </Stack>
  );
}

/** Extensions as an activity beside Sessions in the expanded bar. */
export function DesktopExtensionsActivity({
  sessionId,
  machineId,
  topbar = false,
}: {
  sessionId?: string | undefined;
  machineId?: string | undefined;
  topbar?: boolean;
}): React.JSX.Element {
  return (
    <WorkspaceExtensionsButton
      context={sessionId}
      machineId={machineId}
      renderTrigger={({ disabled, open }) => (
        <DesktopSidebarAction
          data-desktop-global-action="extensions"
          data-desktop-item={topbar ? "topbar-extensions" : undefined}
          label="Extensions"
          shortcut={DESKTOP_SHORTCUTS.extensions}
          detail={disabled ? "Open a session to browse its repository resources" : undefined}
          disabled={disabled}
          onClick={open}
        >
          <ExtensionOutlined />
        </DesktopSidebarAction>
      )}
    />
  );
}

/** Settings, VS Code's Manage gear, at the bar's right end. */
export function DesktopSettingsAction({
  onOpenSettings,
}: {
  onOpenSettings: () => void;
}): React.JSX.Element {
  return (
    <DesktopSidebarAction
      data-desktop-global-action="settings"
      label="Settings"
      shortcut={DESKTOP_SHORTCUTS.settings}
      onClick={onOpenSettings}
    >
      <SettingsOutlined />
    </DesktopSidebarAction>
  );
}

/** One window-wide Settings/Extensions cluster in the cockpit. Alert dots
 * paint inside the gear's existing box; verification/capacity actions remain
 * in the overlay rail, and an offered Provider update is reachable by pointer
 * from the gear as well as via its registered ␣TN command. */
export function DesktopCockpitGlobalActions({
  root,
  session,
  onOpenSettings,
}: {
  root: SessionMeta | null;
  session: SessionMeta | null;
  onOpenSettings: () => void;
}): React.JSX.Element {
  const capacity = useActiveCapacityState();
  const reauth = useSyncExternalStore(
    subscribeProductSessionAlertVisible,
    productSessionAlertVisible,
    productSessionAlertVisible,
  );
  const shell = useShellActions();
  const offer = sessionProviderUpdate(session);
  const warning = reauth || Boolean(capacity && capacity.status !== "active") || !!shell.account;
  const update = !!offer || !!shell.update;
  const { execute } = useDesktopCommandActions();
  const gear = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [session?.id, offer?.digest]);
  const settings = () => runShellAction(shell, "␣,", onOpenSettings);
  const close = () => setMenuOpen(false);
  return (
    <Stack direction="row" alignItems="center" gap={uiSize(4)} sx={{ flexShrink: 0 }}>
      {root && (
        <WorkspaceExtensionsButton
          context={root.id}
          machineId={root.machine_id}
          renderTrigger={() => null}
        />
      )}
      <DesktopSidebarAction
        ref={gear}
        data-desktop-global-action="settings"
        data-desktop-item="topbar-settings"
        label="Settings"
        shortcut={DESKTOP_SHORTCUTS.settings}
        detail={
          warning
            ? "Attention needed — see the stage notices"
            : update
              ? "Update available"
              : undefined
        }
        active={menuOpen && !!offer}
        onClick={() => {
          if (offer) setMenuOpen(true);
          else settings();
        }}
      >
        <Box
          component="span"
          sx={{ position: "relative", display: "inline-flex", fontSize: UI_ICON.sm }}
        >
          <SettingsOutlined fontSize="inherit" />
          {(warning || update) && (
            <Box
              component="span"
              aria-hidden
              data-desktop-settings-alert={warning ? "warning" : "update"}
              sx={{
                position: "absolute",
                top: 0,
                right: uiSize(-2),
                width: uiSize(6),
                height: uiSize(6),
                borderRadius: "50%",
                bgcolor: tokenVar(warning ? "status.warning.solid" : "status.info.solid"),
                boxShadow: `0 0 0 1.5px ${tokenVar("surface.panel")}`,
              }}
            />
          )}
        </Box>
      </DesktopSidebarAction>
      <Menu open={menuOpen && !!offer} anchorEl={gear.current} onClose={close}>
        <MenuItem
          onClick={() => {
            close();
            settings();
          }}
          sx={{ gap: uiSize(8) }}
        >
          <SettingsOutlined sx={{ fontSize: UI_ICON.sm }} />
          <ListItemText>Settings</ListItemText>
          <Keycap keys="␣," size="xs" state="inactive" />
        </MenuItem>
        {offer && (
          <MenuItem
            onClick={() => {
              close();
              execute("topbar.providerUpdate", { anyScope: true });
            }}
            sx={{ gap: uiSize(8) }}
          >
            <UpgradeOutlined sx={{ fontSize: UI_ICON.sm, color: "info.main" }} />
            <ListItemText>
              {offer.when_idle
                ? "Provider update scheduled"
                : `Update Provider to ${offer.version}`}
            </ListItemText>
            <Keycap keys="␣TN" size="xs" state="inactive" />
          </MenuItem>
        )}
      </Menu>
    </Stack>
  );
}
