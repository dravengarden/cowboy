import { cssTint, tokenVar } from "../ui/themes/variables";
import { Add } from "@mui/icons-material";
import { Box, Button, ButtonBase, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import type React from "react";
import { lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import { DesktopShortcut } from "../desktop/commands/DesktopKeycap";
import { DESKTOP_SHORTCUTS } from "../desktop/commands/workspaceShortcuts";
import { desktopEmbeddedControlSx } from "../desktop/DesktopEmbeddedControl";
import { Kbd } from "../Kbd";
import type { SessionMeta } from "../protocol";
import { SessionAttentionMenu } from "../SessionAttention";
import type { useSessionFoldControl } from "../SessionFoldControl";
import { ShortcutKeycap } from "../ShortcutKeycap";
import type { SessionTreeRow } from "../sessionTree";
import { UI_RADIUS, UI_TYPE, uiSize } from "../ui/tokens/designTokens";
import { MovePickLabel, type MovePickSubject, SessionsSpotlight } from "./SessionListChrome";

export const DesktopSessionShortcut = lazy(async () => {
  const module = await import("../desktop/DesktopSessionShortcut");
  return { default: module.DesktopSessionShortcut };
});

export let desktopPaneCollapseModule: typeof import("../desktop/DesktopPaneCollapse") | null = null;

export const loadDesktopPaneCollapse = async (): Promise<
  typeof import("../desktop/DesktopPaneCollapse")
> => {
  desktopPaneCollapseModule = await import("../desktop/DesktopPaneCollapse");
  return desktopPaneCollapseModule;
};

export const DesktopSidebarAction = lazy(async () => {
  // The Sessions bar renders first; warm the collapsed rail's module with it.
  void loadDesktopPaneCollapse();
  const module = await import("../desktop/DesktopSidebarAction");
  return { default: module.DesktopSidebarAction };
});

export interface SessionListTopBarProps {
  /** Cockpit has a single header; this slot owns only mode banners. */
  unifiedHeader?: boolean;
  desktop: boolean;
  mobileDrawer: boolean;
  allowNewSession: boolean;
  desktopHeaderActions: HTMLElement | null;
  sessions: SessionMeta[];
  listRef: React.RefObject<HTMLUListElement | null>;
  copyTarget: SessionTreeRow | undefined;
  movePicking: boolean;
  movePick: MovePickSubject | null;
  movePrefix: string;
  moveLabelOf: (folder: string | null) => string | undefined;
  performMove: (folder: string | null) => void;
  pinned: boolean;
  fold: ReturnType<typeof useSessionFoldControl>;
  runFoldersAction: (action: string, rowKey: string | null) => void;
  onNew: () => void;
  onPick: (id: string) => void;
}

function SessionMovePickBanner({
  movePick,
  movePrefix,
  moveLabelOf,
  performMove,
}: {
  movePick: MovePickSubject;
  movePrefix: string;
  moveLabelOf: (folder: string | null) => string | undefined;
  performMove: (folder: string | null) => void;
}): React.JSX.Element {
  return (
    <Box
      role="status"
      data-move-pick-banner
      sx={{
        mb: 0.75,
        p: 1,
        borderRadius: 1.25,
        border: 1.5,
        borderColor: "primary.main",
        bgcolor: cssTint(tokenVar("accent.solid"), 0.1),
      }}
    >
      <Typography variant="body2" noWrap sx={{ fontWeight: 700 }}>
        Move “{movePick.title}” to…
      </Typography>
      {moveLabelOf(null) !== undefined && (
        <ButtonBase
          onPointerDown={(event): void => {
            event.preventDefault();
            performMove(null);
          }}
          sx={{
            mt: 0.75,
            width: "100%",
            justifyContent: "flex-start",
            borderRadius: 1,
            py: 0.25,
          }}
        >
          <MovePickLabel label={moveLabelOf(null)!} typed={movePrefix} />
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            Top level
          </Typography>
        </ButtonBase>
      )}
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.75}
        sx={{ mt: 0.75, color: "text.secondary" }}
      >
        <ShortcutKeycap keyLabel="Esc" availability="active" accent />
        <Typography variant="caption">cancel</Typography>
        <Box sx={{ flex: 1 }} />
        <Typography variant="caption">press a folder’s letter</Typography>
      </Stack>
    </Box>
  );
}

function SessionListReorderBanner(): React.JSX.Element {
  return (
    <Box
      role="status"
      sx={{
        mt: 0.75,
        minHeight: 32,
        px: 1,
        display: "flex",
        alignItems: "center",
        gap: 0.75,
        border: 1,
        borderColor: "primary.main",
        borderRadius: 1.25,
        color: "primary.main",
        bgcolor: cssTint(tokenVar("accent.solid"), 0.055),
      }}
    >
      <Typography variant="caption" sx={{ fontWeight: 750, letterSpacing: "0.045em" }}>
        REORDER
      </Typography>
      <Box sx={{ flex: 1 }} />
      <Kbd keys="J/K" />
      <Typography variant="caption" color="text.secondary">
        Move
      </Typography>
      <Kbd keys="Esc" />
      <Typography variant="caption" color="text.secondary">
        Done
      </Typography>
    </Box>
  );
}

function SessionListCopyNotice({ title, floating }: { title: string; floating: boolean }) {
  return (
    <Box
      role="status"
      sx={{
        px: 2,
        py: 0.75,
        fontSize: "0.75rem",
        color: "primary.main",
        ...(floating && {
          position: "absolute",
          top: uiSize(4),
          left: uiSize(4),
          right: uiSize(4),
          zIndex: 2,
          pointerEvents: "none",
          borderRadius: `${UI_RADIUS.control}px`,
          bgcolor: tokenVar("surface.elevated"),
          border: `1px solid ${tokenVar("border.subtle")}`,
          boxShadow: tokenVar("shadow.overlay"),
        }),
      }}
    >
      Add to {title} · Original kept
    </Box>
  );
}

function SessionListAttentionInbox({
  sessions,
  onPick,
  floating,
  hidden,
}: {
  sessions: readonly SessionMeta[];
  onPick: (id: string) => void;
  floating: boolean;
  hidden: boolean;
}) {
  if (!floating) return <SessionAttentionMenu sessions={sessions} onPick={onPick} />;
  if (hidden) return null;
  // Keep the attention inbox out of the tree's hit targets. The previous
  // floating inbox covered folder counts and their revealed row actions.
  // An empty inbox still costs no vertical space.
  return (
    <Box
      sx={{
        display: "flex",
        flexShrink: 0,
        justifyContent: "flex-end",
        px: uiSize(6),
        pt: uiSize(2),
        "&:empty": { display: "none" },
        "& [data-session-attention-inbox]": {
          minHeight: uiSize(20),
          height: uiSize(20),
          px: uiSize(4),
          py: 0,
          fontSize: UI_TYPE.sm,
          textTransform: "none",
          bgcolor: tokenVar("surface.panel"),
          border: `1px solid ${tokenVar("border.subtle")}`,
          borderRadius: `${UI_RADIUS.inset}px`,
          "@media (pointer: fine)": { minHeight: uiSize(20) },
        },
      }}
    >
      <SessionAttentionMenu sessions={sessions} onPick={onPick} />
    </Box>
  );
}

export function SessionListTopBar({
  unifiedHeader = false,
  desktop,
  mobileDrawer,
  allowNewSession,
  desktopHeaderActions,
  sessions,
  listRef,
  copyTarget,
  movePicking,
  movePick,
  movePrefix,
  moveLabelOf,
  performMove,
  pinned,
  fold,
  runFoldersAction,
  onNew,
  onPick,
}: SessionListTopBarProps): React.JSX.Element {
  const legacyControls = !unifiedHeader && !desktopHeaderActions;
  return (
    <>
      {copyTarget?.kind === "session" && (
        <SessionListCopyNotice title={copyTarget.session.title} floating={unifiedHeader} />
      )}
      {movePicking && movePick && <SessionsSpotlight anchor={listRef} />}
      {/* Desktop keeps this row as low as the top bar's controls: the
          list below is what the sidebar is for. */}
      {desktopHeaderActions &&
        createPortal(
          <Suspense fallback={null}>
            {allowNewSession && (
              <DesktopSidebarAction
                data-desktop-new-session="true"
                label="Create"
                detail="Session, Draft or Folder · in the current directory"
                shortcut={DESKTOP_SHORTCUTS.newSession}
                disabled={movePicking}
                onClick={(): void => runFoldersAction("newSession", null)}
              >
                <Add />
              </DesktopSidebarAction>
            )}
            {fold.action && (
              <DesktopSidebarAction
                data-desktop-sessions-fold="true"
                label={fold.label}
                shortcut={DESKTOP_SHORTCUTS.sessionsFold}
                disabled={movePicking}
                onClick={fold.run}
              >
                {fold.icon}
              </DesktopSidebarAction>
            )}
          </Suspense>,
          desktopHeaderActions,
        )}
      {!mobileDrawer && (legacyControls || movePicking || pinned) && (
        <Box sx={{ p: 1, ...(desktop && { py: 0.5 }) }}>
          {movePicking && movePick && (
            <SessionMovePickBanner
              movePick={movePick}
              movePrefix={movePrefix}
              moveLabelOf={moveLabelOf}
              performMove={performMove}
            />
          )}
          {legacyControls && (
            <Stack
              direction="row"
              spacing={0.75}
              alignItems="stretch"
              justifyContent="flex-end"
              sx={movePicking ? { opacity: 0.35, pointerEvents: "none" } : undefined}
            >
              {allowNewSession && (
                <Button
                  data-desktop-new-session={desktop ? "true" : undefined}
                  fullWidth
                  variant="outlined"
                  startIcon={<Add />}
                  onClick={onNew}
                  sx={
                    desktop
                      ? {
                          ...desktopEmbeddedControlSx(),
                          minHeight: "2.25rem",
                          py: 0,
                          fontSize: "0.875rem",
                          minWidth: 0,
                          flexWrap: "wrap",
                          gap: "0.25rem",
                          textTransform: "none",
                          letterSpacing: "normal",
                        }
                      : undefined
                  }
                >
                  Create
                  {desktop && <DesktopShortcut shortcut={DESKTOP_SHORTCUTS.newSession} quiet />}
                </Button>
              )}
              {fold.action && (
                <Tooltip title={fold.label} describeChild>
                  <IconButton
                    aria-label={fold.label}
                    aria-keyshortcuts={desktop ? DESKTOP_SHORTCUTS.sessionsFold : undefined}
                    onClick={fold.run}
                    sx={{
                      ...(desktop && desktopEmbeddedControlSx()),
                      // Desktop carries its `␣SZ` slot beside the glyph.
                      width: desktop ? "auto" : 48,
                      minWidth: desktop ? "2.25rem" : undefined,
                      px: desktop ? "0.5rem" : undefined,
                      py: desktop ? 0 : undefined,
                      gap: desktop ? "0.375rem" : undefined,
                      minHeight: desktop ? "2.25rem" : 48,
                      // The theme sizes every icon button as a 44px
                      // target; this one sets the row's height.
                      height: desktop ? "2.25rem" : undefined,
                      borderRadius: 1.25,
                      flexShrink: 0,
                      fontSize: "1.1rem",
                    }}
                  >
                    {fold.icon}
                    {desktop && <DesktopShortcut shortcut={DESKTOP_SHORTCUTS.sessionsFold} quiet />}
                  </IconButton>
                </Tooltip>
              )}
            </Stack>
          )}
          {desktop && pinned && <SessionListReorderBanner />}
        </Box>
      )}
      <SessionListAttentionInbox
        sessions={sessions}
        onPick={onPick}
        floating={unifiedHeader}
        hidden={movePicking || pinned || !!copyTarget}
      />
    </>
  );
}

export function DesktopSessionRowKeyLegend(): React.JSX.Element {
  return (
    <Box
      data-sessions-row-keys
      aria-hidden
      sx={{
        display: "none",
        "[data-desktop-region='sessions.list'][data-desktop-focused='true'] &": {
          display: "flex",
        },
        flexShrink: 0,
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: 1,
        rowGap: 0.5,
        px: 1,
        py: 0.75,
        borderTop: 1,
        borderColor: "divider",
        typography: "caption",
        color: "text.secondary",
        "& > span": { display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" },
        "& .MuiBox-root, & kbd": { ml: "0 !important", mr: 0.5 },
      }}
    >
      {(
        [
          ["Enter", "Open"],
          ["R", "Rename"],
          ["M", "Move"],
          ["X", "Trash"],
          [",", "Settings"],
          ["A", "New here"],
          ["F", "Replace or fork"],
          ["S", "More"],
        ] as const
      ).map(([key, label]) => (
        <span key={key}>
          <Kbd keys={key} />
          {label}
        </span>
      ))}
    </Box>
  );
}
