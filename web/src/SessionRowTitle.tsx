import type { ReactNode } from "react";
import {
  CloudOffOutlined,
  DragIndicator,
  FolderOpenOutlined,
  FolderOutlined,
  FolderSpecialOutlined,
  LabelOutlined,
} from "@mui/icons-material";
import { Box, Chip, IconButton, Stack, Typography } from "@mui/material";
import { HintTooltip } from "./HintTooltip";
import { SessionAttentionMenu } from "./SessionAttention";
import type { SessionFoldersValue } from "./sessionFolders";
import type { FolderRow } from "./sessionTree";
import { contextModel } from "./modelUsage";
import { providerName } from "./providerPresentation";
import { sessionMachinePresentation } from "./sessionExecution";
import { sessionListProjectLabel } from "./sessionProject";
import { desktopSize } from "./surface/desktopSize";
import { UI_FONT_FAMILY, UI_ICON, UI_TYPE, UI_WEIGHT, uiSize } from "./ui/tokens/designTokens";
import { tokenVar } from "./ui/themes/variables";
import { StatusDot as UiStatusDot } from "./ui/primitives/StatusBadge";
import {
  DesktopRowLeading,
  DesktopRowProviderIcon,
  DesktopSidebarRowText,
} from "./sessions/DesktopSidebarRowChrome";
import { desktopSessionFacts, DesktopSessionFactLine } from "./sessions/DesktopSessionRowFacts";
import { useDesktopSessionRowFacts } from "./sessions/useDesktopSessionRowFacts";
import type { SubscriptionSnapshot } from "./subscriptionAccounts";
import { useSessionModelOption } from "./useSessionMetaStore";
import type { useSortable } from "./useSortable";
import { useLiveAwaiting } from "./usePeerWatches";
import type { SessionAwaiting, SessionMeta } from "./protocol";
import { StatusDot } from "./SessionStatusDot";
import { ProviderIcon } from "./ProviderIcon";
import { SessionCallsBadge, SessionCallsBadgeView } from "./SessionCallsBadge";
import { SessionCacheGlyph, SessionCacheGlyphView } from "./SessionOfflineBadges";

function DelegatedCount({
  awaiting,
}: {
  awaiting?: SessionAwaiting | undefined;
}): React.JSX.Element | null {
  if (!awaiting?.delegations) return null;
  return (
    <Typography
      variant="caption"
      color={awaiting.needs_owner ? "warning.main" : "text.secondary"}
      noWrap
      sx={{ flexShrink: 0 }}
    >
      {awaiting.delegations} delegated
    </Typography>
  );
}

export function SessionRowTitleView({
  session: s,
  providerIcon,
  runningCalls = 0,
  uncached = false,
}: {
  session: SessionMeta;
  providerIcon?: ReactNode;
  runningCalls?: number;
  uncached?: boolean;
}): React.JSX.Element {
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
      <StatusDot
        status={s.status}
        awaiting={s.awaiting}
        backgroundTasks={s.background_tasks}
        providerUpdate={s.provider_update}
        resourceWait={s.resource_wait}
      />
      {providerIcon ?? (
        <ProviderIcon
          provider={s.provider}
          providerVersion={s.provider_version}
          providerDigest={s.provider_generation_digest}
          sx={{ fontSize: "1.125rem", flexShrink: 0 }}
        />
      )}
      <Typography variant="body2" noWrap sx={{ minWidth: 0 }}>
        {s.title}
      </Typography>
      <DelegatedCount awaiting={s.awaiting} />
      <SessionCallsBadgeView running={runningCalls} />
      <SessionCacheGlyphView visible={uncached} />
    </Stack>
  );
}

export function SessionRowTitle({
  session: s,
  active,
}: {
  session: SessionMeta;
  active: boolean;
}): React.JSX.Element {
  const awaiting = useLiveAwaiting(s.awaiting);
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
      <StatusDot
        status={s.status}
        awaiting={awaiting}
        backgroundTasks={s.background_tasks}
        providerUpdate={s.provider_update}
        resourceWait={s.resource_wait}
      />
      <ProviderIcon
        provider={s.provider}
        providerVersion={s.provider_version}
        providerDigest={s.provider_generation_digest}
        sx={{ fontSize: "1.125rem", flexShrink: 0 }}
      />
      <Typography variant="body2" noWrap sx={{ minWidth: 0 }}>
        {s.title}
      </Typography>
      <DelegatedCount awaiting={awaiting} />
      <SessionCallsBadge sessionId={s.id} />
      <SessionCacheGlyph sessionId={s.id} active={active} />
    </Stack>
  );
}

export function SessionRailStatus({ session }: { session: SessionMeta }): React.JSX.Element {
  const awaiting = useLiveAwaiting(session.awaiting);
  return (
    <StatusDot
      status={session.status}
      awaiting={awaiting}
      backgroundTasks={session.background_tasks}
      providerUpdate={session.provider_update}
      resourceWait={session.resource_wait}
    />
  );
}

/** Desktop consumes the row's already-known model option, not a per-row
 * network request. A dormant session with no model observation still names
 * its Provider. Host/route facts are read-only, with full detail on hover. */
export function DesktopSessionRowTitle({
  session: s,
  active,
  grip,
  accounts,
  handedOff,
  foldedChildren,
  foldControl,
  actions,
}: {
  session: SessionMeta;
  active: boolean;
  grip: ReactNode;
  accounts: SubscriptionSnapshot | undefined;
  handedOff: boolean;
  foldedChildren: readonly SessionMeta[] | undefined;
  foldControl: ReactNode;
  actions: ReactNode;
}): React.JSX.Element {
  const facts = useDesktopSessionRowFacts({ session: s, active, accounts, foldedChildren });
  const configuredModel = useSessionModelOption(s.id);
  const model =
    configuredModel ||
    contextModel(s) ||
    providerName(s.provider, s.provider_version, s.provider_generation_digest);
  const machine = sessionMachinePresentation(s);
  const subtitle = `${machine.label} · ${model}`;
  const title = s.title.startsWith(`${s.provider} · `)
    ? s.title.slice(s.provider.length + 3)
    : s.title;
  const glyph = facts.uncached ? (
    <CloudOffOutlined
      aria-label="Not cached on this device"
      sx={{
        fontSize: UI_ICON.sm,
        width: UI_ICON.sm,
        height: UI_ICON.sm,
        color: tokenVar("status.error.fg"),
      }}
    />
  ) : facts.attention ? (
    <UiStatusDot tone="warning" size={7} label={facts.attention} />
  ) : (
    <StatusDot
      status={s.status}
      awaiting={facts.awaiting}
      backgroundTasks={s.background_tasks}
      providerUpdate={s.provider_update}
      resourceWait={s.resource_wait}
    />
  );
  return (
    <Stack sx={{ flex: 1, minWidth: 0, justifyContent: "center", gap: uiSize(2) }}>
      <Box
        data-desktop-row-line="title"
        sx={{ display: "flex", alignItems: "center", minWidth: 0, gap: uiSize(4) }}
      >
        <DesktopRowLeading glyph={glyph} grip={grip} />
        <DesktopRowProviderIcon session={s} />
        <DesktopSidebarRowText
          title={title}
          titleHint={s.title}
          titleDetail={sessionListProjectLabel(s)}
          active={active}
          subtitle={subtitle}
          subtitleDetail={machine.description}
          subtitleColor={
            machine.unavailable ? tokenVar("status.warning.fg") : tokenVar("text.muted")
          }
          actions={actions}
          sessionCommands
        />
      </Box>
      <DesktopSessionFactLine
        badges={desktopSessionFacts(s, facts, handedOff)}
        fold={foldControl}
      />
    </Stack>
  );
}

/** The count is part of the folder identity, not a right-aligned badge. */
export function DesktopFolderIdentity({ row }: { row: FolderRow }): React.JSX.Element {
  const f = row.folder;
  const bound = f.project || f.defaults?.project || f.defaults?.review_directory;
  const Icon = bound ? FolderSpecialOutlined : FolderOutlined;
  const activity = [
    row.activity.attention ? `${row.activity.attention} need attention` : null,
    row.activity.working ? `${row.activity.working} working` : null,
    row.activity.live ? `${row.activity.live} ready` : null,
  ];
  const detail = [bound, `${row.sessionCount} sessions`, ...activity].filter(Boolean).join(" · ");
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        minWidth: 0,
        gap: uiSize(4),
        overflow: "hidden",
      }}
    >
      <Icon
        data-desktop-folder-icon={bound ? "bound" : "folder"}
        sx={{ flexShrink: 0, fontSize: UI_TYPE.base, color: tokenVar("accent.solid") }}
      />
      <HintTooltip title={f.name} detail={detail} enterDelay={500}>
        <Typography
          noWrap
          sx={{
            flex: "0 1 auto",
            minWidth: 0,
            fontSize: UI_TYPE.sm,
            fontWeight: UI_WEIGHT.heading,
            color: tokenVar("text.primary"),
          }}
        >
          {f.name}
        </Typography>
      </HintTooltip>
      <Typography
        data-desktop-folder-count
        sx={{
          flexShrink: 0,
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.xs,
          color: tokenVar("text.muted"),
        }}
      >
        {row.sessionCount}
      </Typography>
    </Box>
  );
}

/** Folder identity shares the desktop row's compact visual vocabulary, but
 * the touch drawer retains the project chip and original spacing. */
export function SessionFolderTitle({
  row,
  desktop,
  sessions,
  folders,
  onPick,
}: {
  row: FolderRow;
  desktop: boolean;
  sessions: readonly SessionMeta[];
  folders: SessionFoldersValue;
  onPick: (id: string) => void;
}) {
  const f = row.folder;
  if (desktop)
    return (
      <Box sx={{ display: "flex", flex: 1, minWidth: 0, alignItems: "center", gap: uiSize(4) }}>
        <DesktopFolderIdentity row={row} />
        {/* At large text scales the global inbox remains reachable; keep
            the folder identity and actions from colliding in a narrow pane. */}
        <Box
          sx={{
            display: "flex",
            flexShrink: 0,
            "&:empty": { display: "none" },
            "@container sidebar-folder (max-width: calc(10em + 6px))": { display: "none" },
          }}
        >
          <SessionAttentionMenu
            sessions={sessions}
            folder={f.id}
            folders={folders}
            onPick={onPick}
            compact
          />
        </Box>
      </Box>
    );
  const Icon = row.expanded ? FolderOpenOutlined : FolderOutlined;
  const name = (
    <Typography
      variant="body2"
      noWrap
      sx={{
        minWidth: 0,
        fontWeight: 600,
      }}
    >
      {f.name}
    </Typography>
  );
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
      <Icon
        fontSize="medium"
        sx={{
          flexShrink: 0,
          color: "text.secondary",
        }}
      />
      {name}
      {f.project && (
        <Chip
          size="small"
          icon={<LabelOutlined sx={{ fontSize: `${uiSize(12.5)} !important` }} />}
          label={f.project}
          variant="outlined"
          sx={{
            height: uiSize(19),
            maxWidth: "8rem",
            fontSize: UI_TYPE.xs,
            "& .MuiChip-label": {
              px: uiSize(6),
              overflow: "hidden",
              textOverflow: "ellipsis",
            },
          }}
        />
      )}
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{
          flexShrink: 0,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {row.sessionCount}
      </Typography>
      <SessionAttentionMenu sessions={sessions} folder={f.id} folders={folders} onPick={onPick} />
    </Stack>
  );
}

export function SessionRowGrip({
  desktop,
  deleting,
  sessionId,
  sortable,
}: {
  desktop: boolean;
  deleting: boolean;
  sessionId: string;
  sortable: ReturnType<typeof useSortable>;
}): React.JSX.Element {
  const button = (
    <IconButton
      disableRipple={desktop}
      className="cowboy-session-grip"
      {...(deleting ? {} : sortable.handleProps(sessionId))}
      disabled={deleting}
      aria-label="Drag to reorder"
      sx={{
        width: desktop ? uiSize(20) : desktopSize(44),
        height: desktop ? uiSize(24) : desktopSize(44),
        color: "text.disabled",
      }}
    >
      <DragIndicator sx={{ fontSize: desktop ? UI_ICON.sm : "1.25rem" }} />
    </IconButton>
  );
  if (desktop)
    return (
      <HintTooltip
        title="Drag to reorder"
        shortcut="O"
        detail="Order mode · J/K move · Esc done"
        placement="right"
        enterDelay={600}
        enterNextDelay={600}
      >
        {button}
      </HintTooltip>
    );
  return (
    <Box
      className="cowboy-session-grip-slot"
      sx={{
        position: "relative",
        width: desktopSize(44),
        height: desktopSize(44),
        flexShrink: 0,
        display: "grid",
        placeItems: "center",
      }}
    >
      {button}
    </Box>
  );
}
