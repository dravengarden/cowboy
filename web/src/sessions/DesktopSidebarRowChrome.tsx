import {
  DeleteOutlineOutlined,
  DriveFileMoveOutlined,
  EditNoteOutlined,
  MoreVert,
} from "@mui/icons-material";
import { Box, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { useRef } from "react";
import { HintTooltip } from "../HintTooltip";
import type { SessionMeta } from "../protocol";
import { ProviderIcon } from "../ProviderIcon";
import { ChromeAction, ChromeGroup } from "../ui";
import { UI_ICON, UI_TYPE, UI_WEIGHT, uiSize } from "../ui/tokens/designTokens";
import { tokenVar } from "../ui/themes/variables";
import type { SessionRowCommand } from "./useSessionListCommands";

/** Status and grip occupy exactly the same slot, even when Order mode
 * replaces the status glyph. The provider logo never moves. */
export function DesktopRowLeading({ glyph, grip }: { glyph: ReactNode; grip: ReactNode }) {
  return (
    <Box
      component="span"
      data-desktop-row-leading
      sx={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: uiSize(15),
        height: uiSize(18),
        flexShrink: 0,
      }}
    >
      <Box component="span" data-desktop-row-status sx={{ display: "inline-flex" }}>
        {glyph}
      </Box>
      {grip}
    </Box>
  );
}

/** Reserve the logo's slot even before the installed Provider catalog loads. */
export function DesktopRowProviderIcon({
  session: s,
  size = 13.5,
}: {
  session: SessionMeta;
  size?: number;
}) {
  const scaled = uiSize(size);
  return (
    <Box
      component="span"
      data-desktop-provider-icon={s.provider}
      sx={{
        display: "inline-flex",
        width: scaled,
        height: scaled,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <ProviderIcon
        provider={s.provider}
        providerVersion={s.provider_version}
        providerDigest={s.provider_generation_digest}
        sx={{ fontSize: scaled, width: scaled, height: scaled, flexShrink: 0 }}
      />
    </Box>
  );
}

// A compact version of the joined ChromeGroup, not another action/keycap
// primitive. Its fixed width per action lets the title reserve precisely the
// same space before and after the group is revealed.
const ROW_CHIP_WIDTH = 28;
export const sidebarActionGroupWidth = (count: number) =>
  `calc(${uiSize(ROW_CHIP_WIDTH * count)} + 2px)`;

export function SidebarChromeGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ChromeGroup
      label={label}
      sx={{
        "& > [data-ui-chrome-action]": {
          width: uiSize(ROW_CHIP_WIDTH),
          height: uiSize(20),
          px: uiSize(1),
          gap: uiSize(1),
          "& > span:first-of-type": { fontSize: UI_ICON.xs },
          "& kbd": { minWidth: uiSize(12), px: uiSize(1) },
        },
      }}
    >
      {children}
    </ChromeGroup>
  );
}

/** At narrow sidebar widths the S (Actions) menu keeps every verb reachable.
 * Add direct R/M/X actions as the text area grows. Queries are relative to
 * the row's own text area/font scale, not the window or pointer type. */
const actionSelector = (key: string) => `& [data-ui-chrome-action][aria-label$='(${key})']`;
const sessionActionVisibilitySx = {
  [actionSelector("R")]: { display: "none" },
  [actionSelector("M")]: { display: "none" },
  [actionSelector("X")]: { display: "none" },
  "@container sidebar-row-text (min-width: calc(8.7em + 8px))": {
    [actionSelector("R")]: { display: "inline-flex" },
  },
  "@container sidebar-row-text (min-width: calc(12.5em + 8px))": {
    [actionSelector("M")]: { display: "inline-flex" },
  },
  "@container sidebar-row-text (min-width: calc(15.5em + 4px))": {
    [actionSelector("X")]: { display: "inline-flex" },
  },
};
const sessionActionSlotSx = {
  ...sessionActionVisibilitySx,
  "@container sidebar-row-text (min-width: calc(8.7em + 8px))": {
    minWidth: sidebarActionGroupWidth(2),
    [actionSelector("R")]: { display: "inline-flex" },
  },
  "@container sidebar-row-text (min-width: calc(12.5em + 8px))": {
    minWidth: sidebarActionGroupWidth(3),
    [actionSelector("M")]: { display: "inline-flex" },
  },
  "@container sidebar-row-text (min-width: calc(15.5em + 4px))": {
    minWidth: sidebarActionGroupWidth(4),
    [actionSelector("X")]: { display: "inline-flex" },
  },
};

export function DesktopSidebarRowText({
  title,
  titleHint,
  titleDetail,
  active,
  subtitle,
  subtitleDetail,
  subtitleColor = tokenVar("text.muted"),
  actions,
  sessionCommands = false,
}: {
  title: string;
  titleHint?: string | undefined;
  titleDetail?: string | undefined;
  active: boolean;
  subtitle?: string | undefined;
  subtitleDetail?: string | undefined;
  subtitleColor?: string | undefined;
  actions?: ReactNode;
  sessionCommands?: boolean | undefined;
}) {
  return (
    <Box
      sx={{
        flex: 1,
        minWidth: 0,
        containerType: "inline-size",
        containerName: "sidebar-row-text",
        fontSize: UI_TYPE.base,
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(4),
          minWidth: 0,
          height: uiSize(22),
        }}
      >
        <HintTooltip title={titleHint ?? title} detail={titleDetail} enterDelay={500}>
          <Typography
            data-desktop-row-title
            noWrap
            sx={{
              flex: "0 1 auto",
              minWidth: subtitle ? "40%" : 0,
              ...(subtitle
                ? { "@container sidebar-row-text (max-width: calc(5em + 8px))": { minWidth: 0 } }
                : {}),
              fontSize: UI_TYPE.md,
              lineHeight: 1.25,
              fontWeight: active ? UI_WEIGHT.strong : UI_WEIGHT.medium,
              color: tokenVar("text.primary"),
            }}
          >
            {title}
          </Typography>
        </HintTooltip>
        {subtitle ? (
          <Box
            sx={{
              flex: "1 1 0",
              minWidth: `min(${sidebarActionGroupWidth(1)}, 100%)`,
              position: "relative",
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              height: uiSize(22),
              ...(sessionCommands && sessionActionSlotSx),
            }}
          >
            <HintTooltip title={subtitle} detail={subtitleDetail} enterDelay={500}>
              <Typography
                data-desktop-session-subtitle
                noWrap
                sx={{
                  flex: "1 1 0",
                  minWidth: 0,
                  textAlign: "right",
                  fontSize: UI_TYPE.xs,
                  color: subtitleColor,
                  lineHeight: 1.25,
                  visibility: actions ? "hidden" : "visible",
                }}
              >
                {subtitle}
              </Typography>
            </HintTooltip>
            {actions && (
              <Box
                data-desktop-row-actions
                data-desktop-claims="Enter"
                sx={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-end",
                }}
              >
                {actions}
              </Box>
            )}
          </Box>
        ) : (
          actions && (
            <Box
              data-desktop-row-actions
              data-desktop-claims="Enter"
              sx={{
                ml: "auto",
                flex: "0 0 auto",
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                ...(sessionCommands && sessionActionVisibilitySx),
              }}
            >
              {actions}
            </Box>
          )
        )}
      </Box>
    </Box>
  );
}

export function DesktopSessionRowActions({
  session,
  focused,
  runCommand,
}: {
  session: SessionMeta;
  focused: boolean;
  runCommand: (command: SessionRowCommand, row: HTMLElement) => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const run = (command: SessionRowCommand) => () => {
    const row = anchor.current?.closest<HTMLElement>("[data-desktop-item]");
    if (!row) return;
    // Modal focus restoration must target the persistent row, not a chrome
    // chip that disappears as soon as the modal takes focus.
    row.focus({ preventScroll: true });
    runCommand(command, row);
  };
  return (
    <Box
      ref={anchor}
      sx={{ display: "inline-flex" }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <SidebarChromeGroup label={`${session.title} actions`}>
        <ChromeAction
          label="Rename"
          icon={<EditNoteOutlined />}
          shortcut="R"
          inScope={focused}
          onClick={run("rename")}
        />
        <ChromeAction
          label="Move to folder or tab"
          icon={<DriveFileMoveOutlined />}
          shortcut="M"
          inScope={focused}
          onClick={run("move")}
        />
        <ChromeAction
          label="Move to Trash"
          icon={<DeleteOutlineOutlined />}
          shortcut="X"
          inScope={focused}
          onClick={run("trash")}
        />
        <ChromeAction
          label="Actions"
          icon={<MoreVert />}
          shortcut="S"
          inScope={focused}
          onClick={run("settings")}
        />
      </SidebarChromeGroup>
    </Box>
  );
}
