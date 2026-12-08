import { DeleteOutlineOutlined, EditNoteOutlined, MoreVert } from "@mui/icons-material";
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
  size = 15,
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
const ROW_MENU_EXTRA = 14; // room for the dropdown caret beside S
export const sidebarActionGroupWidth = (count: number) =>
  `calc(${uiSize(ROW_CHIP_WIDTH * count)} + 2px)`;
const sessionActionGroupWidth = (count: number, extra: number) =>
  `calc(${uiSize(ROW_CHIP_WIDTH * count + ROW_MENU_EXTRA + extra)} + 2px)`;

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
          "& > span:first-of-type": { fontSize: UI_ICON.sm },
          "& kbd": { minWidth: uiSize(12), px: uiSize(1) },
        },
        "& > [data-ui-chrome-action]:has([data-ui-dropdown-caret])": {
          width: uiSize(ROW_CHIP_WIDTH + ROW_MENU_EXTRA),
          "& [data-ui-dropdown-caret]": {
            ml: 0,
            "& svg": { fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm },
          },
        },
      }}
    >
      {children}
    </ChromeGroup>
  );
}

/** At narrow sidebar widths the S (More actions) menu keeps every verb reachable.
 * Add direct R/X actions as the text area grows. Queries are relative to
 * the row's own text area/font scale, not the window or pointer type. */
const actionSelector = (key: string) => `& [data-ui-chrome-action][aria-label$='(${key})']`;
const sessionActionLayoutSx = (property: "minWidth" | "pr", extra = 0) => ({
  [property]: `min(${sessionActionGroupWidth(1, extra)}, 100%)`,
  [actionSelector("R")]: { display: "none" },
  [actionSelector("X")]: { display: "none" },
  "@container sidebar-row-text (min-width: calc(8.7em + 8px))": {
    [property]: sessionActionGroupWidth(2, extra),
    [actionSelector("R")]: { display: "inline-flex" },
  },
  "@container sidebar-row-text (min-width: calc(12.5em + 8px))": {
    [property]: sessionActionGroupWidth(3, extra),
    [actionSelector("X")]: { display: "inline-flex" },
  },
});
const sessionActionVisibilitySx = {
  [actionSelector("R")]: { display: "none" },
  [actionSelector("X")]: { display: "none" },
  "@container sidebar-row-text (min-width: calc(8.7em + 8px))": {
    [actionSelector("R")]: { display: "inline-flex" },
  },
  "@container sidebar-row-text (min-width: calc(12.5em + 8px))": {
    [actionSelector("X")]: { display: "inline-flex" },
  },
};
const sessionActionSlotSx = sessionActionLayoutSx("minWidth");
// Reserve the action lane ONLY when actions are actually mounted (hovered,
// focused, or menu-open). Resting rows give the session title 100% width so
// short titles never truncate prematurely beside empty trailing space.
const sessionActionInsetSx = sessionActionLayoutSx("pr", 4);

/** Keyboard S can arrive before the row's hover/focus chrome has mounted.
 * Resolve its visible trigger when the menu measures its anchor. */
export function desktopSessionMenuAnchor(el: HTMLElement): HTMLElement {
  const row = el.closest<HTMLElement>("[data-desktop-item]") ?? el;
  const trigger = row.querySelector<HTMLElement>(
    "[data-ui-chrome-action][aria-label$='(S)'], [data-desktop-session-more]",
  );
  return trigger?.getClientRects().length ? trigger : row;
}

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
          ...(sessionCommands &&
            !subtitle && {
              position: "relative",
              ...(actions ? sessionActionInsetSx : sessionActionVisibilitySx),
            }),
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
                ...(sessionCommands
                  ? { position: "absolute", right: 0, top: 0, bottom: 0 }
                  : { ml: "auto", flex: "0 0 auto" }),
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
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
  menuOpen = false,
  runCommand,
}: {
  session: SessionMeta;
  focused: boolean;
  menuOpen?: boolean | undefined;
  runCommand: (command: SessionRowCommand, el: HTMLElement) => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const run = (command: SessionRowCommand) => () => {
    const row = anchor.current?.closest<HTMLElement>("[data-desktop-item]");
    if (!row) return;
    // Overlay focus restoration must target the persistent row, not a chrome
    // chip that disappears as soon as the modal takes focus.
    row.focus({ preventScroll: true });
    runCommand(command, command === "settings" ? desktopSessionMenuAnchor(row) : row);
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
          label="Move to Trash"
          icon={<DeleteOutlineOutlined />}
          shortcut="X"
          inScope={focused}
          onClick={run("trash")}
        />
        <ChromeAction
          label="More actions"
          icon={<MoreVert />}
          shortcut="S"
          active={menuOpen}
          dropdown={menuOpen ? "open" : true}
          inScope={focused}
          onClick={run("settings")}
        />
      </SidebarChromeGroup>
    </Box>
  );
}
