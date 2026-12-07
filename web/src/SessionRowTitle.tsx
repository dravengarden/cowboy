import type { ReactNode } from "react";
import {
  DragIndicator,
  FolderOpenOutlined,
  FolderOutlined,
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
import {
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
} from "./ui/tokens/designTokens";
import { tokenVar } from "./ui/themes/variables";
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
  children,
  grip,
}: {
  session: SessionMeta;
  active: boolean;
  children: ReactNode;
  grip: ReactNode;
}): React.JSX.Element {
  const awaiting = useLiveAwaiting(s.awaiting);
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
  return (
    <Stack sx={{ flex: 1, minWidth: 0, justifyContent: "center", gap: uiSize(1) }}>
      <Stack direction="row" alignItems="center" sx={{ minWidth: 0, gap: uiSize(4) }}>
        <Box
          component="span"
          sx={{
            position: "relative",
            width: uiSize(15),
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            "& .cowboy-session-grip-slot": {
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
            },
          }}
        >
          <Box component="span" data-desktop-row-status sx={{ display: "inline-flex" }}>
            <StatusDot
              status={s.status}
              awaiting={awaiting}
              backgroundTasks={s.background_tasks}
              providerUpdate={s.provider_update}
              resourceWait={s.resource_wait}
            />
          </Box>
          {grip}
        </Box>
        <HintTooltip title={s.title} detail={sessionListProjectLabel(s)} enterDelay={500}>
          <Typography
            noWrap
            sx={{
              flex: "1 1 auto",
              minWidth: 0,
              fontSize: UI_TYPE.md,
              lineHeight: 1.25,
              fontWeight: active ? UI_WEIGHT.strong : UI_WEIGHT.medium,
            }}
          >
            {title}
          </Typography>
        </HintTooltip>
        <HintTooltip title={subtitle} detail={machine.description} enterDelay={500}>
          <Typography
            data-desktop-session-subtitle
            noWrap
            sx={{
              flex: "0 1 auto",
              minWidth: 0,
              maxWidth: "45%",
              textAlign: "right",
              color: machine.unavailable ? "warning.main" : tokenVar("text.muted"),
              fontSize: UI_TYPE.sm,
              lineHeight: 1.25,
            }}
          >
            {subtitle}
          </Typography>
        </HintTooltip>
      </Stack>
      {/* The optional facts line fits inside the same 32px row; an approval
          or pending send changing state must not grow the sidebar's rows. */}
      <Box
        data-desktop-row-facts
        sx={{
          display: "flex",
          alignItems: "center",
          minWidth: 0,
          gap: uiSize(4),
          pl: uiSize(19),
          height: uiSize(14),
          overflowX: "auto",
          overflowY: "hidden",
          scrollbarWidth: "none",
          "&:empty": { display: "none" },
          "&::-webkit-scrollbar": { display: "none" },
          "& > *": { flexShrink: 0 },
          "& .MuiChip-root, & [data-session-calls]": {
            height: uiSize(13),
            border: 0,
            borderRadius: `${UI_RADIUS.tail}px`,
            fontSize: UI_TYPE.xs,
            minWidth: 0,
            bgcolor: "transparent",
            px: 0,
          },
          "& .MuiChip-label": { px: uiSize(2), fontSize: UI_TYPE.xs },
          "& .MuiTypography-root": { fontSize: UI_TYPE.xs, lineHeight: 1 },
          "& .MuiSvgIcon-root": { fontSize: UI_ICON.xs },
        }}
      >
        {children}
        <DelegatedCount awaiting={awaiting} />
        <SessionCallsBadge sessionId={s.id} />
        <SessionCacheGlyph sessionId={s.id} active={active} />
      </Box>
    </Stack>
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
  const Icon = row.expanded ? FolderOpenOutlined : FolderOutlined;
  const name = (
    <Typography
      variant="body2"
      noWrap
      sx={{
        minWidth: 0,
        fontWeight: 600,
        ...(desktop && { flex: 1, fontSize: UI_TYPE.md, fontWeight: UI_WEIGHT.strong }),
      }}
    >
      {f.name}
    </Typography>
  );
  return (
    <Stack
      direction="row"
      spacing={desktop ? 0 : 0.75}
      alignItems="center"
      sx={{ minWidth: 0, ...(desktop && { gap: uiSize(4) }) }}
    >
      <Icon
        fontSize="medium"
        sx={{
          flexShrink: 0,
          color: "text.secondary",
          ...(desktop && { fontSize: UI_ICON.sm }),
        }}
      />
      {desktop ? (
        <HintTooltip title={f.name} detail={f.project ?? undefined} enterDelay={500}>
          {name}
        </HintTooltip>
      ) : (
        name
      )}
      {f.project && !desktop && (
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
          ...(desktop && {
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.sm,
            color: tokenVar("text.muted"),
          }),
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
      <DragIndicator sx={{ fontSize: "1.25rem" }} />
    </IconButton>
  );
  return (
    <Box
      className="cowboy-session-grip-slot"
      sx={{
        position: "relative",
        width: desktop ? uiSize(16) : desktopSize(44),
        height: desktop ? uiSize(24) : desktopSize(44),
        flexShrink: 0,
        display: "grid",
        placeItems: "center",
      }}
    >
      {desktop ? (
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
      ) : (
        button
      )}
    </Box>
  );
}
