import {
  AlternateEmail,
  AttachFile,
  CloseFullscreen,
  EditNoteOutlined,
  MoreVert,
  OpenInFull,
  Send,
  Tune,
  VerticalAlignTop,
} from "@mui/icons-material";
import {
  Box,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { lazy, type ReactNode, Suspense, useRef, useState } from "react";
import type { Attachment } from "../attachments";
import {
  DESKTOP_WORKSPACE_KEYS,
  desktopWorkspaceSequence,
} from "../desktop/commands/workspaceShortcuts";
import { HintTooltip } from "../HintTooltip";
import { MOD_LABEL } from "../platform";
import type { ConfigOption } from "../protocol";
import { AttachmentPreviews } from "./AttachmentPreviews";

export const DesktopContextShortcut = lazy(async () => {
  const module = await import("../desktop/commands/DesktopContextShortcut");
  return { default: module.DesktopContextShortcut };
});

export const DesktopRegionShortcut = lazy(async () => {
  const module = await import("../desktop/DesktopRegionShortcut");
  return { default: module.DesktopRegionShortcut };
});

export const DesktopListJumpKeycap = lazy(async () => {
  const module = await import("../desktop/commands/DesktopListJumpKeycap");
  return { default: module.DesktopListJumpKeycap };
});

export const TOOLBAR_ICON_BTN = { flexShrink: 0 } as const;

function ComposeBarSecondaryActions({
  roomy,
  sendable,
  onJumpFront,
  onSaveDraft,
  moreRef,
  onOpenMore,
}: {
  roomy: boolean;
  sendable: boolean;
  onJumpFront?: (() => void) | undefined;
  onSaveDraft?: (() => void) | undefined;
  moreRef: React.RefObject<HTMLButtonElement | null>;
  onOpenMore: (anchor: HTMLElement) => void;
}): React.JSX.Element {
  if (!roomy) {
    return (
      <Tooltip title="More actions">
        <IconButton
          ref={moreRef}
          aria-label="more actions"
          sx={TOOLBAR_ICON_BTN}
          onClick={(e): void => onOpenMore(e.currentTarget)}
        >
          <MoreVert />
        </IconButton>
      </Tooltip>
    );
  }
  return (
    <>
      {onJumpFront && (
        <Tooltip title="Jump to front of queue">
          <span>
            <IconButton
              aria-label="jump to front of queue"
              sx={TOOLBAR_ICON_BTN}
              onClick={onJumpFront}
            >
              <VerticalAlignTop />
            </IconButton>
          </span>
        </Tooltip>
      )}
      {onSaveDraft && (
        <Tooltip title="Save as draft">
          <span>
            <IconButton
              aria-label="save as draft"
              disabled={!sendable}
              sx={TOOLBAR_ICON_BTN}
              onClick={onSaveDraft}
            >
              <EditNoteOutlined />
            </IconButton>
          </span>
        </Tooltip>
      )}
    </>
  );
}

function ComposeBarMoreMenu({
  anchorEl,
  sendable,
  onClose,
  onSaveDraft,
  onJumpFront,
}: {
  anchorEl: HTMLElement | null;
  sendable: boolean;
  onClose: () => void;
  onSaveDraft?: (() => void) | undefined;
  onJumpFront?: (() => void) | undefined;
}): React.JSX.Element {
  return (
    <Menu
      anchorEl={anchorEl}
      open={anchorEl !== null}
      onClose={onClose}
      anchorOrigin={{ vertical: "top", horizontal: "right" }}
      transformOrigin={{ vertical: "bottom", horizontal: "right" }}
    >
      {onSaveDraft && (
        <MenuItem
          disabled={!sendable}
          onClick={(): void => {
            onClose();
            onSaveDraft();
          }}
        >
          <EditNoteOutlined fontSize="small" sx={{ mr: 1 }} />
          Save as draft
        </MenuItem>
      )}
      {onJumpFront && (
        <MenuItem
          onClick={(): void => {
            onClose();
            onJumpFront();
          }}
        >
          <VerticalAlignTop fontSize="small" sx={{ mr: 1 }} />
          Jump to front of queue
        </MenuItem>
      )}
    </Menu>
  );
}

export interface ComposeBarProps {
  readonly dead: boolean;
  readonly sendable: boolean;
  readonly onTrigger: (trigger: string) => void;
  readonly onSend: () => void;
  readonly options?: ConfigOption[];
  readonly showSkeleton?: boolean;
  readonly onOpenConfig?: (() => void) | undefined;
  readonly onAttach?: (() => void) | undefined;
  readonly attachments?: Attachment[];
  readonly onRemoveAttachment?: ((id: string) => void) | undefined;
  readonly onSaveDraft?: (() => void) | undefined;
  readonly onCollapse?: (() => void) | undefined;
  readonly onExpand?: (() => void) | undefined;
  readonly onJumpFront?: (() => void) | undefined;
  readonly submitLabel?: string;
  readonly submitShortcut?: "send" | "save";
  readonly submitIcon?: React.ReactNode;
  readonly desktop?: boolean;
}

function ComposeBarPrimaryActions({
  dead,
  sendable,
  hasConfig,
  hasSecondary,
  roomy,
  desktop,
  submitLabel,
  submitShortcut,
  submitIcon,
  moreRef,
  onTrigger,
  onAttach,
  onOpenConfig,
  onJumpFront,
  onSaveDraft,
  onOpenMore,
  onSend,
  onCollapse,
  onExpand,
  desktopShortcut,
  leaderSlot,
  leaderHint,
}: {
  dead: boolean;
  sendable: boolean;
  hasConfig: boolean;
  hasSecondary: boolean;
  roomy: boolean;
  desktop: boolean;
  submitLabel: string;
  submitShortcut: "send" | "save";
  submitIcon?: ReactNode;
  moreRef: React.RefObject<HTMLButtonElement | null>;
  onTrigger: (trigger: string) => void;
  onAttach?: (() => void) | undefined;
  onOpenConfig?: (() => void) | undefined;
  onJumpFront?: (() => void) | undefined;
  onSaveDraft?: (() => void) | undefined;
  onOpenMore: (anchor: HTMLElement) => void;
  onSend: () => void;
  onCollapse?: (() => void) | undefined;
  onExpand?: (() => void) | undefined;
  desktopShortcut: (child: ReactNode, badge: string, enabled?: boolean) => ReactNode;
  leaderSlot: (child: ReactNode, key: string) => ReactNode;
  leaderHint: (key: string) => string | undefined;
}): React.JSX.Element {
  return (
    <Stack
      direction="row"
      alignItems="center"
      sx={{
        justifyContent: "flex-start",
        flexWrap: "wrap",
        gap: 0.25,
        "& .MuiSvgIcon-root": { fontSize: "1.25rem" },
      }}
    >
      <HintTooltip title="Slash command / skill" shortcut={leaderHint(DESKTOP_WORKSPACE_KEYS.composerSlash)}>
        <span>
          {leaderSlot(
            <IconButton aria-label="slash command" disabled={dead} sx={TOOLBAR_ICON_BTN} onClick={(): void => onTrigger("/")}>
              <Box component="span" sx={{ fontSize: "1.25rem", fontWeight: 700, lineHeight: 1 }}>/</Box>
            </IconButton>,
            DESKTOP_WORKSPACE_KEYS.composerSlash,
          )}
        </span>
      </HintTooltip>
      <HintTooltip title="Reference a file (@)" shortcut={leaderHint(DESKTOP_WORKSPACE_KEYS.composerReference)}>
        <span>
          {leaderSlot(
            <IconButton aria-label="reference a file" disabled={dead} sx={TOOLBAR_ICON_BTN} onClick={(): void => onTrigger("@")}>
              <AlternateEmail />
            </IconButton>,
            DESKTOP_WORKSPACE_KEYS.composerReference,
          )}
        </span>
      </HintTooltip>
      {onAttach && (
        <HintTooltip title="Attach image or file" shortcut={leaderHint(DESKTOP_WORKSPACE_KEYS.composerAttach)}>
          <span>
            {leaderSlot(
              <IconButton aria-label="attach image or file" disabled={dead} sx={TOOLBAR_ICON_BTN} onClick={onAttach}>
                <AttachFile />
              </IconButton>,
              DESKTOP_WORKSPACE_KEYS.composerAttach,
            )}
          </span>
        </HintTooltip>
      )}
      {hasConfig && onOpenConfig && (
        <Tooltip title="Options">
          <span>
            <IconButton aria-label="options" disabled={dead} sx={TOOLBAR_ICON_BTN} onClick={onOpenConfig}>
              <Tune />
            </IconButton>
          </span>
        </Tooltip>
      )}
      {hasSecondary && (
        <ComposeBarSecondaryActions
          roomy={roomy}
          sendable={sendable}
          onJumpFront={onJumpFront}
          onSaveDraft={onSaveDraft}
          moreRef={moreRef}
          onOpenMore={onOpenMore}
        />
      )}
      <HintTooltip title={submitLabel} shortcut={desktop ? (submitShortcut === "save" ? "Mod+S" : "Mod+Enter") : undefined}>
        <span>
          {desktopShortcut(
            <IconButton color="primary" aria-label={submitLabel.toLowerCase()} disabled={!sendable} sx={TOOLBAR_ICON_BTN} onClick={onSend}>
              {submitIcon ?? <Send />}
            </IconButton>,
            submitShortcut === "save" ? `${MOD_LABEL}S` : `${MOD_LABEL}↵`,
            sendable,
          )}
        </span>
      </HintTooltip>
      {onCollapse && (
        <Tooltip title="Exit fullscreen">
          <span>
            <IconButton aria-label="exit fullscreen" sx={TOOLBAR_ICON_BTN} onClick={onCollapse}>
              <CloseFullscreen />
            </IconButton>
          </span>
        </Tooltip>
      )}
      {onExpand && (
        <Tooltip title="Expand editor">
          <span>
            <IconButton aria-label="expand editor" sx={TOOLBAR_ICON_BTN} onClick={onExpand}>
              <OpenInFull />
            </IconButton>
          </span>
        </Tooltip>
      )}
    </Stack>
  );
}

/** Shared mobile fullscreen compose/edit docked bar. */
export function ComposeBar({
  dead,
  sendable,
  onTrigger,
  onSend,
  options = [],
  showSkeleton = false,
  onOpenConfig,
  onAttach,
  attachments = [],
  onRemoveAttachment,
  onSaveDraft,
  onCollapse,
  onExpand,
  onJumpFront,
  submitLabel = "Send",
  submitShortcut = "send",
  submitIcon,
  desktop = false,
}: ComposeBarProps): React.JSX.Element {
  const hasConfig = showSkeleton || options.length > 0;
  const theme = useTheme();
  const roomy = useMediaQuery(theme.breakpoints.up("sm"));
  const [moreMenu, setMoreMenu] = useState<HTMLElement | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const hasSecondary = Boolean(onSaveDraft || onJumpFront);
  const desktopShortcut = (child: ReactNode, badge: string, enabled = true): ReactNode =>
    desktop ? (
      <Suspense fallback={child}>
        <DesktopContextShortcut badge={badge} enabled={enabled}>
          {child}
        </DesktopContextShortcut>
      </Suspense>
    ) : (
      child
    );
  const leaderSlot = (child: ReactNode, key: string): ReactNode =>
    desktopShortcut(child, desktopWorkspaceSequence(key), !dead);
  const leaderHint = (key: string): string | undefined =>
    desktop ? desktopWorkspaceSequence(key) : undefined;

  return (
    <Stack direction="column" spacing={0.75} sx={{ width: "100%", pt: 1, borderTop: (t) => `1px solid ${t.palette.divider}` }}>
      {attachments.some((a) => !a.isImage) && onRemoveAttachment && (
        <AttachmentPreviews attachments={attachments.filter((a) => !a.isImage)} onRemove={onRemoveAttachment} />
      )}
      {!desktop && (
        <ComposeBarPrimaryActions
          dead={dead}
          sendable={sendable}
          hasConfig={hasConfig}
          hasSecondary={hasSecondary}
          roomy={roomy}
          desktop={desktop}
          submitLabel={submitLabel}
          submitShortcut={submitShortcut}
          submitIcon={submitIcon}
          moreRef={moreRef}
          onTrigger={onTrigger}
          onAttach={onAttach}
          onOpenConfig={onOpenConfig}
          onJumpFront={onJumpFront}
          onSaveDraft={onSaveDraft}
          onOpenMore={setMoreMenu}
          onSend={onSend}
          onCollapse={onCollapse}
          onExpand={onExpand}
          desktopShortcut={desktopShortcut}
          leaderSlot={leaderSlot}
          leaderHint={leaderHint}
        />
      )}
      <ComposeBarMoreMenu
        anchorEl={moreMenu}
        sendable={sendable}
        onClose={(): void => setMoreMenu(null)}
        onSaveDraft={onSaveDraft}
        onJumpFront={onJumpFront}
      />
    </Stack>
  );
}
