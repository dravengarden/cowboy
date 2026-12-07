import { GroupsOutlined, PushPinOutlined } from "@mui/icons-material";
import { Box, ButtonBase, Popover, Stack } from "@mui/material";
import { useRef } from "react";
import { HintTooltip } from "../../HintTooltip";
import { ProviderIcon } from "../../ProviderIcon";
import {
  Action,
  ChromeAction,
  Keycap,
  KeyScope,
  StatusGlyph,
  Text,
  UI_CHIP_LABEL,
  UI_RADIUS,
  UI_WEIGHT,
  uiHitSlop,
  uiSize,
  useUiTokens,
} from "../../ui";
import { DesktopCallCleanup } from "../attention";
import type { PaneSlotId } from "../stage/tilingStore";
import { DESKTOP_JUMP_LABELS } from "../commands/workspaceShortcuts";
import { useAgentsGroup } from "./agentsContext";
import { AGENT_SECTIONS, type StageAgent } from "./agentsModel";
import { selectInlineAgentRows } from "./inlineAgentTabs";
import { activeTab, agentPinned, childKeyOf, PINNED_AGENT_PREFIX } from "./stageModel";
import { useDesktopStage } from "./stageContext";
import { useAgentsFlyout } from "./useAgentsFlyout";

function AgentRow({
  row,
  selected,
  pinned,
  label,
  onClick,
  onFocus,
}: {
  row: StageAgent;
  selected: boolean;
  pinned: boolean;
  label?: string | undefined;
  onClick: () => void;
  onFocus: () => void;
}) {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      role="menuitem"
      data-agent-row={row.key}
      aria-current={selected || undefined}
      onClick={onClick}
      onFocus={onFocus}
      sx={{
        display: "flex",
        width: "100%",
        alignItems: "center",
        justifyContent: "start",
        textAlign: "left",
        minHeight: uiSize(36),
        gap: uiSize(7),
        px: uiSize(9),
        py: uiSize(3),
        borderRadius: 1,
        bgcolor: selected ? tokens.accent.softBg : undefined,
        "&:hover, &:focus-visible": { bgcolor: tokens.surface.hover },
      }}
    >
      <StatusGlyph
        status={row.section === "running" ? "running" : row.section === "needs" ? "failed" : "done"}
        label={row.state}
      />
      <Stack sx={{ flex: 1, minWidth: 0 }}>
        <Text truncate weight={UI_WEIGHT.strong}>
          {row.title}
        </Text>
        <Text truncate tone="muted" role="caption">
          {row.detail}
        </Text>
      </Stack>
      {pinned && <PushPinOutlined sx={{ fontSize: uiSize(13) }} />}
      {label && <Keycap keys={label.toUpperCase()} size="xs" state="active" />}
    </ButtonBase>
  );
}

function AgentsFlyout({
  paneId,
  anchor,
  selected,
}: {
  paneId: PaneSlotId;
  anchor: HTMLElement | null;
  selected: string | null;
}) {
  const stage = useDesktopStage();
  const agents = useAgentsGroup();
  const open = stage.agentsPane === paneId && anchor !== null;
  const cleanupRef = useRef<HTMLDivElement>(null);
  const close = () => stage.setAgentsPane(null);
  const clear = () => {
    agents.clearFinished();
    cleanupRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.click();
  };
  const ctrl = useAgentsFlyout({
    open,
    rows: agents.rows,
    selected,
    close,
    choose: (row) => agents.pick(paneId, row),
    pin: (row) => agents.togglePin(paneId, row),
    clear,
  });
  const calls = agents.background.calls.filter(
    (call) => !agentPinned(stage.state, `task:${agents.parentId}:call:${call.call_id}`),
  );
  return (
    <Popover
      open={open}
      anchorEl={anchor}
      onClose={close}
      anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
      slotProps={{
        paper: {
          "data-ui-exclusive-layer": "",
          "data-desktop-keys": "own",
          sx: {
            width: uiSize(420),
            maxWidth: "calc(100vw - 24px)",
            maxHeight: "70vh",
            overflow: "auto",
          },
        } as object,
      }}
    >
      <KeyScope focused>
        <Stack
          ref={ctrl.ref}
          role="menu"
          aria-label="Agents"
          tabIndex={-1}
          onKeyDown={ctrl.onKeyDown}
          sx={{ outline: "none", p: uiSize(6) }}
        >
          {AGENT_SECTIONS.map(({ id, title }) => {
            const rows = agents.rows.filter((row) => row.section === id);
            return rows.length > 0 ? (
              <Box key={id}>
                <Text
                  role="overline"
                  tone="muted"
                  sx={{ px: uiSize(8), py: uiSize(5), display: "block" }}
                >
                  {title} · {rows.length}
                </Text>
                {rows.map((row) => (
                  <AgentRow
                    key={row.key}
                    row={row}
                    selected={ctrl.focused?.key === row.key}
                    pinned={agentPinned(stage.state, row.key)}
                    label={ctrl.labels ? DESKTOP_JUMP_LABELS[agents.rows.indexOf(row)] : undefined}
                    onFocus={() => ctrl.focusRow(row)}
                    onClick={() => agents.pick(paneId, row)}
                  />
                ))}
              </Box>
            ) : null;
          })}
          {agents.rows.length === 0 && (
            <Text tone="muted" sx={{ p: uiSize(8) }}>
              No child agents or background tasks.
            </Text>
          )}
          <Stack direction="row" flexWrap="wrap" gap={uiSize(4)} sx={{ p: uiSize(5) }}>
            <Action
              shortcut="P"
              disabled={!ctrl.focused}
              onClick={() => ctrl.focused && agents.togglePin(paneId, ctrl.focused)}
            >
              {ctrl.focused && agentPinned(stage.state, ctrl.focused.key)
                ? "Return to Agents"
                : "Pin as tab"}
            </Action>
            <Action shortcut="X" onClick={clear}>
              Clear finished
            </Action>
            <Action
              onClick={() => {
                stage.showTab(paneId, {
                  id: "tasks:all",
                  surface: { kind: "tasks", sessionId: agents.parentId, itemId: "all" },
                });
                close();
              }}
            >
              All background tasks
            </Action>
          </Stack>
          <Box ref={cleanupRef} sx={{ px: uiSize(5) }}>
            <DesktopCallCleanup
              parent={agents.parentId}
              calls={calls}
              onChange={agents.background.refreshCalls}
            />
          </Box>
        </Stack>
      </KeyScope>
    </Popover>
  );
}

function InlineAgentTab({
  row,
  selected,
  provider,
  providerVersion,
  providerDigest,
  onClick,
}: {
  row: StageAgent;
  selected: boolean;
  provider?: string | undefined;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  onClick: () => void;
}) {
  const tokens = useUiTokens();
  const iconSize = uiSize(11.5);
  return (
    <HintTooltip title={row.title} detail={row.detail}>
      <ButtonBase
        role="tab"
        aria-selected={selected}
        data-inline-agent-tab={row.key}
        onClick={onClick}
        sx={{
          ...UI_CHIP_LABEL,
          ...uiHitSlop(24, "block"),
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(4),
          height: uiSize(24),
          maxWidth: uiSize(124),
          minWidth: 0,
          px: uiSize(6),
          borderRadius: `${UI_RADIUS.control}px`,
          border: `1px solid ${selected ? tokens.accent.softBorder : "transparent"}`,
          bgcolor: selected ? tokens.accent.softBg : "transparent",
          color: selected ? tokens.accent.fg : tokens.text.secondary,
          boxShadow: selected ? tokens.shadow.control : "none",
          flexShrink: 0,
          "&:hover": {
            bgcolor: selected ? tokens.accent.softBg : tokens.surface.hover,
            color: selected ? tokens.accent.fg : tokens.text.primary,
          },
        }}
      >
        <StatusGlyph
          status={row.section === "running" ? "running" : row.section === "needs" ? "failed" : "done"}
          size="xs"
          label={row.state}
        />
        {provider ? (
          <ProviderIcon
            provider={provider}
            providerVersion={providerVersion}
            providerDigest={providerDigest}
            sx={{ fontSize: iconSize, width: iconSize, height: iconSize, flexShrink: 0 }}
          />
        ) : null}
        <Box
          component="span"
          sx={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            minWidth: 0,
          }}
        >
          {row.title}
        </Box>
      </ButtonBase>
    </HintTooltip>
  );
}

export function DesktopAgentsGroup({
  paneId,
  compact = false,
  inlineLimit = 0,
  pinnedKeys,
}: {
  paneId: PaneSlotId;
  compact?: boolean;
  inlineLimit?: number;
  pinnedKeys?: ReadonlySet<string> | undefined;
}) {
  const stage = useDesktopStage();
  const agents = useAgentsGroup();
  const anchor = useRef<HTMLDivElement>(null);
  const tokens = useUiTokens();
  const tab = activeTab(stage.state, paneId);
  const activeKey = tab && !tab.id.startsWith(PINNED_AGENT_PREFIX) ? childKeyOf(tab) : null;
  const viewed = activeKey ? agents.all.find((row) => row.key === activeKey) : undefined;
  const { inline, foldedCount } = selectInlineAgentRows({
    rows: agents.rows,
    pinnedKeys: pinnedKeys ?? new Set<string>(),
    activeKey,
    maxInline: inlineLimit,
  });
  const viewedInline = Boolean(viewed && inline.some((row) => row.key === viewed.key));
  const open = stage.agentsPane === paneId;
  const needs = agents.rows.some((row) => row.section === "needs");
  const running = agents.rows.some((row) => row.section === "running");
  const active = Boolean((viewed && !viewedInline) || open);
  const summaryText =
    inline.length > 0
      ? foldedCount > 0
        ? `+${foldedCount}`
        : undefined
      : viewed && !compact
        ? `${agents.rows.length} · ${viewed.title}`
        : String(agents.rows.length);
  return (
    <>
      {inline.map((row) => {
        const session = row.sessionId ? stage.sessions.get(row.sessionId) : undefined;
        return (
          <InlineAgentTab
            key={row.key}
            row={row}
            selected={activeKey === row.key}
            provider={session?.provider}
            providerVersion={session?.provider_version}
            providerDigest={session?.provider_generation_digest}
            onClick={() => agents.pick(paneId, row)}
          />
        );
      })}
      <Box
        ref={anchor}
        sx={{
          flexShrink: 0,
          maxWidth: uiSize(190),
          "& > button": {
            maxWidth: "100%",
            bgcolor: active ? tokens.accent.softBg : "transparent",
            borderColor: active ? tokens.accent.softBorder : "transparent",
            boxShadow: active ? tokens.shadow.control : "none",
            "&:hover": {
              bgcolor: active ? tokens.accent.softBg : tokens.surface.hover,
              borderColor: active ? tokens.accent.softBorder : "transparent",
            },
            "& > span:nth-of-type(2)": {
              minWidth: 0,
              maxWidth: uiSize(100),
              overflow: "hidden",
              textOverflow: "ellipsis",
            },
          },
        }}
      >
        <ChromeAction
          label={
            inline.length > 0 && foldedCount === 0
              ? `All ${agents.rows.length} agents shown`
              : viewed && !viewedInline
                ? `Agents · ${viewed.title}`
                : `Agents (${agents.rows.length})`
          }
          icon={
            <Box
              component="span"
              sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3) }}
            >
              <GroupsOutlined />
              {running && <StatusGlyph status="running" size="xs" />}
            </Box>
          }
          dot={needs ? "warning" : undefined}
          text={summaryText}
          shortcut="␣G"
          active={active}
          dropdown={open ? "open" : true}
          onClick={() => {
            stage.focusPane(paneId);
            stage.setAgentsPane(open ? null : paneId);
          }}
          inScope={stage.state.focusedPaneId === paneId}
        />
      </Box>
      {open && <AgentsFlyout paneId={paneId} anchor={anchor.current} selected={childKeyOf(tab)} />}
    </>
  );
}
