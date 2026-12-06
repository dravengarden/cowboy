import {
  BedtimeOutlined,
  Check as CheckIcon,
  DeleteOutline,
  DriveFileMoveOutlined,
  DriveFileRenameOutline,
  ForkRightOutlined,
  InfoOutlined,
  NorthEastRounded,
  NotificationsOffOutlined,
  NotificationsOutlined,
  Refresh as RefreshIcon,
  Settings as SettingsIcon,
} from "@mui/icons-material";
import {
  Box,
  Button,
  Divider,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Menu,
  MenuItem,
  Stack,
  Typography,
} from "@mui/material";
import type React from "react";
import { desktopImeOwnsKey } from "../desktop/commands/imeShortcut";
import { workspaceCommandKey } from "../desktop/commands/workspaceCommandKey";
import { DesktopModal as DesktopModalShell } from "../desktop/DesktopModal";
import { Kbd } from "../Kbd";
import { isManagedChild } from "../managedCalls";
import { requestPickSession } from "../sessionPickRequest";
import { openSessionSettings, requestNewFrom } from "../sessionSettingsOpen";
import { DesktopSessionInfoPanel } from "./SessionListChrome";
import type { SessionListOverlaysProps } from "./SessionListOverlays";

function MobileSessionViewModeAndTrash({
  menuAnchor,
  setMenuAnchor,
  menuProjection,
  setMenuProjection,
  onRequestDelete,
}: Pick<
  SessionListOverlaysProps,
  "setMenuAnchor" | "menuProjection" | "setMenuProjection" | "onRequestDelete"
> & {
  menuAnchor: NonNullable<SessionListOverlaysProps["menuAnchor"]>;
}): React.JSX.Element {
  return (
    <>
      <Divider />
      <ListSubheader sx={{ lineHeight: "32px", bgcolor: "transparent" }}>View mode</ListSubheader>
      {(
        [
          { v: "history", label: "Conversation" },
          { v: "explore", label: "Page view" },
        ] as const
      ).map((opt) => {
        const current = menuProjection === opt.v;
        return (
          <MenuItem key={opt.v} selected={current} onClick={(): void => setMenuProjection(opt.v)}>
            <ListItemIcon>{current ? <CheckIcon fontSize="medium" /> : null}</ListItemIcon>
            <ListItemText primary={opt.label} />
          </MenuItem>
        );
      })}
      <Divider />
      <MenuItem
        onClick={(): void => {
          onRequestDelete(menuAnchor.row);
          setMenuAnchor(null);
        }}
        sx={{ color: "error.main" }}
      >
        <ListItemIcon>
          <DeleteOutline fontSize="medium" color="error" />
        </ListItemIcon>
        <ListItemText primary="Move to Trash" />
      </MenuItem>
    </>
  );
}

export function MobileSessionMenu(props: SessionListOverlaysProps): React.JSX.Element | null {
  const {
    desktop,
    menuAnchor,
    setMenuAnchor,
    menuHandedOff,
    menuSessionMuted,
    toggleMenuSessionNotifications,
    menuHibernate,
    hibernateMenuSession,
    menuProjection,
    setMenuProjection,
    requestRenameFromMenu,
    folderOf,
    parentOf,
    detachChildSession,
    moveItem,
    setMovePicker,
    onRequestInfo,
    onRequestDelete,
  } = props;
  if (desktop || menuAnchor === null) return null;
  return (
    <Menu
      anchorEl={menuAnchor.el}
      open
      onClose={(): void => setMenuAnchor(null)}
      slotProps={{ paper: { sx: { minWidth: 180 } } }}
    >
      <MenuItem
        onClick={(): void => {
          onRequestInfo(menuAnchor.row);
          setMenuAnchor(null);
        }}
      >
        <ListItemIcon>
          <InfoOutlined fontSize="medium" />
        </ListItemIcon>
        <ListItemText primary="Info" />
      </MenuItem>
      <MenuItem onClick={requestRenameFromMenu}>
        <ListItemIcon>
          <DriveFileRenameOutline fontSize="medium" />
        </ListItemIcon>
        <ListItemText primary="Rename" />
      </MenuItem>
      <MenuItem
        onClick={(): void => {
          setMovePicker({ kind: "session", id: menuAnchor.row.id });
          setMenuAnchor(null);
        }}
      >
        <ListItemIcon>
          <DriveFileMoveOutlined fontSize="medium" />
        </ListItemIcon>
        <ListItemText primary="Move to folder…" />
      </MenuItem>
      {parentOf.has(menuAnchor.row.id) && (
        <MenuItem
          data-session-menu-detach
          onClick={(): void => {
            const id = menuAnchor.row.id;
            setMenuAnchor(null);
            detachChildSession(id);
          }}
        >
          <ListItemIcon>
            <NorthEastRounded fontSize="medium" />
          </ListItemIcon>
          <ListItemText primary="Detach to top-level" />
        </MenuItem>
      )}
      {!menuHandedOff && !menuAnchor.row.system && !isManagedChild(menuAnchor.row) && (
        <MenuItem
          data-session-new-from
          onClick={(): void => {
            const row = menuAnchor.row;
            setMenuAnchor(null);
            requestPickSession(row.id, row);
            requestNewFrom(row.id);
          }}
        >
          <ListItemIcon>
            <ForkRightOutlined fontSize="medium" />
          </ListItemIcon>
          <ListItemText primary="Replace or fork" />
        </MenuItem>
      )}
      {folderOf.get(menuAnchor.row.id) && (
        <MenuItem
          onClick={(): void => {
            moveItem({ kind: "session", id: menuAnchor.row.id }, null);
            setMenuAnchor(null);
          }}
        >
          <ListItemIcon>
            <DriveFileMoveOutlined fontSize="medium" />
          </ListItemIcon>
          <ListItemText primary="Move to Global" secondary="Outside all folders" />
        </MenuItem>
      )}
      <MenuItem onClick={toggleMenuSessionNotifications}>
        <ListItemIcon>
          {menuSessionMuted ? (
            <NotificationsOutlined fontSize="medium" />
          ) : (
            <NotificationsOffOutlined fontSize="medium" />
          )}
        </ListItemIcon>
        <ListItemText primary={menuSessionMuted ? "Unmute notifications" : "Mute notifications"} />
      </MenuItem>
      {menuHibernate && (
        <MenuItem disabled={menuHibernate === "busy"} onClick={hibernateMenuSession}>
          <ListItemIcon>
            <BedtimeOutlined fontSize="medium" />
          </ListItemIcon>
          <ListItemText
            primary="Hibernate"
            secondary={
              menuHibernate === "busy"
                ? "Available after the current turn"
                : "Free its memory; resumes when opened"
            }
          />
        </MenuItem>
      )}
      <MobileSessionViewModeAndTrash
        menuAnchor={menuAnchor}
        setMenuAnchor={setMenuAnchor}
        menuProjection={menuProjection}
        setMenuProjection={setMenuProjection}
        onRequestDelete={onRequestDelete}
      />
    </Menu>
  );
}

function DesktopSessionViewModeAndTrash({
  menuAnchor,
  setMenuAnchor,
  menuProjection,
  setMenuProjection,
  onRequestDelete,
}: Pick<
  SessionListOverlaysProps,
  "setMenuAnchor" | "menuProjection" | "setMenuProjection" | "onRequestDelete"
> & {
  menuAnchor: NonNullable<SessionListOverlaysProps["menuAnchor"]>;
}): React.JSX.Element {
  return (
    <>
      <Divider sx={{ my: 0.5 }} />
      <Typography variant="overline" color="text.secondary" sx={{ px: 1 }}>
        View mode
      </Typography>
      {(
        [
          { v: "history", label: "Conversation", shortcut: "C" },
          { v: "explore", label: "Page view", shortcut: "P" },
        ] as const
      ).map((opt) => {
        const current = menuProjection === opt.v;
        return (
          <Button
            data-session-shortcut={opt.shortcut.toLowerCase()}
            key={opt.v}
            fullWidth
            startIcon={current ? <CheckIcon /> : <Box sx={{ width: 24 }} />}
            onClick={(): void => setMenuProjection(opt.v)}
            sx={{ justifyContent: "flex-start" }}
          >
            <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
              {opt.label}
            </Box>
            <Kbd keys={opt.shortcut} />
          </Button>
        );
      })}
      <Divider sx={{ my: 0.5 }} />
      <Button
        data-session-shortcut="x"
        color="error"
        fullWidth
        startIcon={<DeleteOutline />}
        onClick={(): void => {
          onRequestDelete(menuAnchor.row);
          setMenuAnchor(null);
        }}
        sx={{ justifyContent: "flex-start" }}
      >
        <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
          Move to Trash
        </Box>
        <Kbd keys="X" />
      </Button>
    </>
  );
}

function DesktopSessionLifecycleActions({
  menuAnchor,
  setMenuAnchor,
  menuSessionMuted,
  toggleMenuSessionNotifications,
  menuHibernate,
  hibernateMenuSession,
  onRequestReload,
}: Pick<
  SessionListOverlaysProps,
  | "setMenuAnchor"
  | "menuSessionMuted"
  | "toggleMenuSessionNotifications"
  | "menuHibernate"
  | "hibernateMenuSession"
  | "onRequestReload"
> & {
  menuAnchor: NonNullable<SessionListOverlaysProps["menuAnchor"]>;
}): React.JSX.Element {
  return (
    <>
      <Button
        data-session-shortcut="l"
        fullWidth
        startIcon={<RefreshIcon />}
        onClick={(): void => {
          onRequestReload(menuAnchor.row);
          setMenuAnchor(null);
        }}
        sx={{ justifyContent: "flex-start" }}
      >
        <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
          Reload
        </Box>
        <Kbd keys="L" />
      </Button>
      <Button
        data-session-shortcut="n"
        fullWidth
        startIcon={menuSessionMuted ? <NotificationsOutlined /> : <NotificationsOffOutlined />}
        onClick={toggleMenuSessionNotifications}
        sx={{ justifyContent: "flex-start" }}
      >
        <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
          {menuSessionMuted ? "Unmute notifications" : "Mute notifications"}
        </Box>
        <Kbd keys="N" />
      </Button>
      {menuHibernate && (
        <Button
          data-session-shortcut="z"
          fullWidth
          disabled={menuHibernate === "busy"}
          startIcon={<BedtimeOutlined />}
          onClick={hibernateMenuSession}
          sx={{ justifyContent: "flex-start" }}
        >
          <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
            {menuHibernate === "busy" ? "Hibernate after this turn" : "Hibernate"}
          </Box>
          <Kbd keys="Z" />
        </Button>
      )}
    </>
  );
}

function DesktopSessionMenuActions(
  props: SessionListOverlaysProps & {
    menuAnchor: NonNullable<SessionListOverlaysProps["menuAnchor"]>;
  },
): React.JSX.Element {
  const {
    menuAnchor,
    setMenuAnchor,
    menuHandedOff,
    menuSessionMuted,
    toggleMenuSessionNotifications,
    menuHibernate,
    hibernateMenuSession,
    menuProjection,
    setMenuProjection,
    requestRenameFromMenu,
    parentOf,
    detachChildSession,
    setMovePicker,
    onRequestReload,
    onRequestDelete,
  } = props;
  return (
    <Stack data-desktop-session-actions spacing={0.5}>
      <Typography variant="overline" color="text.secondary" sx={{ px: 1 }}>
        Actions
      </Typography>
      <Button
        data-session-shortcut=","
        autoFocus
        fullWidth
        startIcon={<SettingsIcon />}
        onClick={(): void => {
          const row = menuAnchor.row;
          setMenuAnchor(null);
          requestPickSession(row.id, row);
          openSessionSettings("agent", row.id);
        }}
        sx={{ justifyContent: "flex-start" }}
      >
        <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
          Settings…
        </Box>
        <Kbd keys="," />
      </Button>
      <Button
        data-session-shortcut="r"
        fullWidth
        startIcon={<DriveFileRenameOutline />}
        onClick={requestRenameFromMenu}
        sx={{ justifyContent: "flex-start" }}
      >
        <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
          Rename
        </Box>
        <Kbd keys="R" />
      </Button>
      <Button
        data-session-shortcut="m"
        fullWidth
        startIcon={<DriveFileMoveOutlined />}
        onClick={(): void => {
          setMovePicker({ kind: "session", id: menuAnchor.row.id });
          setMenuAnchor(null);
        }}
        sx={{ justifyContent: "flex-start" }}
      >
        <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
          Move to folder…
        </Box>
        <Kbd keys="M" />
      </Button>
      {parentOf.has(menuAnchor.row.id) && (
        <Button
          data-session-shortcut="d"
          data-session-menu-detach
          fullWidth
          startIcon={<NorthEastRounded />}
          onClick={(): void => {
            const id = menuAnchor.row.id;
            setMenuAnchor(null);
            detachChildSession(id);
          }}
          sx={{ justifyContent: "flex-start" }}
        >
          <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
            Detach to top-level
          </Box>
          <Kbd keys="D" />
        </Button>
      )}
      {!menuHandedOff && !menuAnchor.row.system && !isManagedChild(menuAnchor.row) && (
        <Button
          data-session-shortcut="f"
          data-session-new-from
          fullWidth
          startIcon={<ForkRightOutlined />}
          onClick={(): void => {
            const row = menuAnchor.row;
            setMenuAnchor(null);
            requestPickSession(row.id, row);
            requestNewFrom(row.id);
          }}
          sx={{ justifyContent: "flex-start" }}
        >
          <Box component="span" sx={{ flex: 1, textAlign: "left" }}>
            Replace or fork
          </Box>
          <Kbd keys="F" />
        </Button>
      )}
      <DesktopSessionLifecycleActions
        menuAnchor={menuAnchor}
        setMenuAnchor={setMenuAnchor}
        menuSessionMuted={menuSessionMuted}
        toggleMenuSessionNotifications={toggleMenuSessionNotifications}
        menuHibernate={menuHibernate}
        hibernateMenuSession={hibernateMenuSession}
        onRequestReload={onRequestReload}
      />
      <DesktopSessionViewModeAndTrash
        menuAnchor={menuAnchor}
        setMenuAnchor={setMenuAnchor}
        menuProjection={menuProjection}
        setMenuProjection={setMenuProjection}
        onRequestDelete={onRequestDelete}
      />
    </Stack>
  );
}

export function DesktopSessionMenu(props: SessionListOverlaysProps): React.JSX.Element | null {
  const { desktop, menuAnchor, setMenuAnchor } = props;
  if (!desktop || menuAnchor === null) return null;
  return (
    <DesktopModalShell
      open
      onClose={(): void => setMenuAnchor(null)}
      title="Session"
      description={`${menuAnchor.row.title} · ${menuAnchor.row.cwd}`}
      width={920}
      onShortcutKeyDown={(event): void => {
        if (
          desktopImeOwnsKey(event.nativeEvent) ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        ) {
          return;
        }
        const key = workspaceCommandKey(event.nativeEvent).toLowerCase();
        const directAction = event.currentTarget.querySelector<HTMLButtonElement>(
          `[data-session-shortcut="${key}"]`,
        );
        if (directAction) {
          event.preventDefault();
          event.stopPropagation();
          directAction.click();
          return;
        }
        if (key !== "j" && key !== "k") return;
        const items = [
          ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "[data-desktop-session-actions] button:not(:disabled)",
          ),
        ];
        if (items.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          current < 0
            ? 0
            : Math.max(0, Math.min(items.length - 1, current + (key === "j" ? 1 : -1)));
        items[next]?.focus();
      }}
      shortcutGroups={[
        {
          label: "Navigate",
          slots: [
            { shortcut: "J/K", label: "Move" },
            { shortcut: "Enter", label: "Select" },
          ],
        },
        { slots: [{ shortcut: "Esc", label: "Close" }] },
      ]}
    >
      <Box sx={{ p: 2 }}>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1.2fr) minmax(280px, 0.8fr)",
            gap: 2.5,
          }}
        >
          <DesktopSessionInfoPanel session={menuAnchor.row} />
          <DesktopSessionMenuActions {...props} menuAnchor={menuAnchor} />
        </Box>
      </Box>
    </DesktopModalShell>
  );
}
