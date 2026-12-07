import { CleaningServices, Compress, ExpandMore, Refresh } from "@mui/icons-material";
import {
  Box,
  Button,
  ButtonBase,
  Chip,
  Collapse,
  LinearProgress,
  List,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useId, useState } from "react";
import { type SessionAction } from "../agentCommands";
import { CacheProtectionDisableButton, useCacheProtectionStatus } from "../ContextRolloverSettings";
import { COMPACTED_CONTEXT_HINT, contextStaleAfterCompaction } from "../contextUsageRecord";
import {
  fetchSessionExperiments,
  formatSessionAssignmentBadge,
  type SessionExperimentAssignment,
} from "../experimentsApi";
import { haptic } from "../haptic";
import { isImeKeyEvent } from "../imeKey";
import { originLabel, type SessionMeta } from "../protocol";
import { currentProviderEntry } from "../providerCatalog";
import { providerName } from "../providerPresentation";
import { ProviderUpdateCard } from "../ProviderUpdateCard";
import { keepaliveScheduleSuffix } from "../sessionCacheUi";
import { sessionExecution } from "../sessionExecution";
import { sessionProjectLabel } from "../sessionProject";
import { SessionPromptCacheCard } from "../SessionPromptCacheCard";
import { useComposerSheetMachines } from "./useComposerSheetStore";
import { usageCacheIntervalLabel, usageCacheMinHitTokens, usageCacheOptionName } from "../usageHostMap";
import { SheetDetailRow } from "./ComposerSheetControls";

function SessionCacheProtectionSummary({
  sessionId,
  cacheProtection,
  cacheProtectionUnavailable,
  cacheOptionName,
  cacheBaseInterval,
  cacheIntervalDetail,
  sessionProviderName,
  onDisabled,
}: {
  sessionId: string;
  cacheProtection: ReturnType<typeof useCacheProtectionStatus>["cacheProtection"];
  cacheProtectionUnavailable: boolean;
  cacheOptionName: string;
  cacheBaseInterval: string;
  cacheIntervalDetail: string;
  sessionProviderName: string;
  onDisabled: () => void;
}): React.JSX.Element {
  return (
<Stack spacing={0.35} alignItems="flex-start">
                <Tooltip
                  title={cacheProtection?.state === "protected"
                    ? `${cacheProtection.configuredEnabled === false ? "Retained keepalive (configured off): snapshot may replay until revoked. " : ""}${cacheIntervalDetail}. Last verified ${
                      cacheProtection.last_verified_at_ms
                        ? new Date(cacheProtection.last_verified_at_ms)
                          .toLocaleString()
                        : "recently"
                    }. Next attempt ${
                      cacheProtection.next_attempt_at_ms
                        ? new Date(cacheProtection.next_attempt_at_ms)
                          .toLocaleString()
                        : "is being scheduled"
                    }. Real agent work always preempts it.`
                    : cacheProtection?.state === "disabled"
                    ? `Automatic ${sessionProviderName} cache protection is disabled for this session. Base interval is ${cacheBaseInterval}.`
                    : cacheProtectionUnavailable
                    ? "The owning Machine could not report cache status. Agent work is unaffected."
                    : "This session is large enough for protection; Matrix is waiting for a verified ≥90% cache hit before scheduling a keepalive."}
                >
                  <Chip
                    size="small"
                    variant="outlined"
                    color={cacheProtection?.state === "protected"
                      ? cacheProtection.configuredEnabled === false ? "warning" : "success"
                      : cacheProtectionUnavailable ? "warning" : "default"}
                    label={cacheProtection?.state === "protected"
                      ? `${cacheProtection.configuredEnabled === false ? "Cache protected (retained)" : "Cache protected"} · ${
                        compactCacheTokens(cacheProtection.protected_tokens)
                      }`
                      : cacheProtection?.state === "disabled"
                      ? `${cacheOptionName} off`
                      : cacheProtectionUnavailable
                      ? "Cache status unavailable"
                      : `${cacheOptionName} learning`}
                    sx={{ alignSelf: "flex-start" }}
                  />
                </Tooltip>
                {cacheProtection && !cacheProtectionUnavailable && (
                  <Typography variant="caption" color="text.secondary">
                    {cacheIntervalDetail} · adaptive learning{keepaliveScheduleSuffix(cacheProtection, cacheBaseInterval)}
                  </Typography>
                )}
                <CacheProtectionDisableButton sessionId={sessionId} status={cacheProtection} onDisabled={onDisabled} />
              </Stack>
  );
}

function SessionActionsDisclosure({
  actionsPanelId,
  actionsExpanded,
  onActionsExpandedChange,
  compactAction,
  clearAction,
  compacting,
  onSessionAction,
  onReload,
}: {
  actionsPanelId: string;
  actionsExpanded: boolean;
  onActionsExpandedChange: (expanded: boolean) => void;
  compactAction: SessionAction | null;
  clearAction: SessionAction | null;
  compacting: boolean;
  onSessionAction: (action: SessionAction) => void;
  onReload: () => void;
}): React.JSX.Element {
  return (
        <Box sx={{ pt: 0.5 }}>
          <ButtonBase
            aria-label={actionsExpanded
              ? "Collapse session actions"
              : "Expand session actions"}
            aria-expanded={actionsExpanded}
            aria-controls={actionsPanelId}
            onClick={(): void => {
              haptic();
              onActionsExpandedChange(!actionsExpanded);
            }}
            sx={{
              width: "100%",
              minHeight: 44,
              px: 0.5,
              borderRadius: 1.5,
              justifyContent: "space-between",
              color: "text.secondary",
              textAlign: "left",
              "&:active": { bgcolor: "action.hover" },
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 650 }}>
              Session actions
            </Typography>
            <ExpandMore
              fontSize="small"
              sx={{
                transform: actionsExpanded ? "rotate(180deg)" : "none",
                transition: (theme) => theme.transitions.create("transform"),
              }}
            />
          </ButtonBase>
          <Collapse id={actionsPanelId} in={actionsExpanded} unmountOnExit>
            <Stack spacing={1} sx={{ pt: 0.75 }}>
              <Button
                fullWidth
                variant="outlined"
                startIcon={<Refresh />}
                aria-label="reload session from session settings"
                onClick={(event): void => {
                  event.currentTarget.blur();
                  onReload();
                }}
                sx={{ minHeight: 44, textTransform: "none" }}
              >
                Reload runtime
              </Button>
              {compactAction && (
                <Button
                  fullWidth
                  variant="outlined"
                  startIcon={<Compress />}
                  disabled={compacting}
                  aria-label="compact conversation from session settings"
                  onClick={(event): void => {
                    event.currentTarget.blur();
                    onSessionAction(compactAction);
                  }}
                  sx={{ minHeight: 44, textTransform: "none" }}
                >
                  {compacting ? "Compacting…" : "Compact"}
                </Button>
              )}
              {clearAction && (
                <Button
                  fullWidth
                  variant="outlined"
                  color="error"
                  startIcon={<CleaningServices />}
                  aria-label="clear conversation from session settings"
                  onClick={(event): void => {
                    event.currentTarget.blur();
                    onSessionAction(clearAction);
                  }}
                  sx={{ minHeight: 44, textTransform: "none" }}
                >
                  Clear
                </Button>
              )}
            </Stack>
          </Collapse>
        </Box>
  );
}

export function compactCacheTokens(tokens: number | undefined): string {
  if (tokens === undefined || !Number.isFinite(tokens) || tokens < 0) return "";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000).toLocaleString()}K`;
  return tokens.toLocaleString();
}

export function compactCacheDuration(milliseconds: number | undefined): string {
  if (
    milliseconds === undefined || !Number.isFinite(milliseconds) ||
    milliseconds <= 0
  ) {
    return "";
  }
  const totalMinutes = Math.max(1, Math.round(milliseconds / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

function SessionIdentityFields({
  session,
  title,
  titleInputRef,
  onTitleChange,
  onTitleFocusChange,
  onTitleSave,
  saveOnBlur,
  onProviderUpdate,
  rows,
}: {
  session: SessionMeta;
  title: string;
  titleInputRef: React.RefObject<HTMLInputElement | null>;
  onTitleChange: (title: string) => void;
  onTitleFocusChange: (focused: boolean) => void;
  onTitleSave: () => void;
  saveOnBlur: boolean;
  onProviderUpdate: () => void;
  rows: { label: string; value: string; mono?: boolean }[];
}): React.JSX.Element {
  return (
    <>
      <Box sx={{ pt: 0.5, pb: 0.25 }}>
        <Typography
          variant="overline"
          color="text.secondary"
          sx={{ letterSpacing: 0.8, lineHeight: 1.6 }}
        >
          Session
        </Typography>
      </Box>
      <ProviderUpdateCard session={session} onUpdate={onProviderUpdate} />
      <TextField
        inputRef={titleInputRef}
        name="session-title"
        size="small"
        label="Title"
        value={title}
        onChange={(e): void => onTitleChange(e.target.value)}
        onFocus={(e): void => {
          onTitleFocusChange(true);
          // Select the whole title on focus, so tapping it to rename lets you
          // replace it in one go (instead of fiddling a caret into a long string).
          // Deferred a frame — iOS collapses a synchronous select() back to a caret
          // as it finishes installing focus/the keyboard.
          const input = e.target as HTMLInputElement;
          requestAnimationFrame(() => input.select());
        }}
        onBlur={(): void => {
          onTitleFocusChange(false);
          if (saveOnBlur) onTitleSave();
        }}
        onKeyDown={(event): void => {
          // Desktop retains its compact field convention. Mobile Enter belongs
          // to the system keyboard and never submits the rename.
          if (
            saveOnBlur && event.key === "Enter" &&
            !isImeKeyEvent(event.nativeEvent)
          ) {
            (event.target as HTMLInputElement).blur();
          }
        }}
        fullWidth
        sx={{ mt: 1, mb: 0.5 }}
      />
      <List dense disablePadding>
        {rows.map((r) => (
          <SheetDetailRow
            key={r.label}
            label={r.label}
            value={r.value}
            mono={r.mono === true}
          />
        ))}
      </List>
    </>
  );
}

function SessionContextMeter({
  hasContext,
  contextStale,
  contextPercent,
  contextUsed,
  contextSize,
}: {
  hasContext: boolean;
  contextStale: boolean;
  contextPercent: number;
  contextUsed: number;
  contextSize: number;
}): React.JSX.Element {
  return (
    <>
        <Stack
          direction="row"
          alignItems="baseline"
          justifyContent="space-between"
          spacing={2}
        >
          <Typography variant="caption" color="text.secondary">
            Context
          </Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {contextStale
              ? "Unknown"
              : hasContext
              ? `${Math.round(contextPercent)}% used`
              : "Waiting for usage"}
          </Typography>
        </Stack>
        <LinearProgress
          variant="determinate"
          value={contextPercent}
          color={contextPercent >= 90
            ? "error"
            : contextPercent >= 75
            ? "warning"
            : "primary"}
          aria-label="session context usage"
          sx={{
            height: 7,
            borderRadius: 99,
            bgcolor: "action.selected",
            "& .MuiLinearProgress-bar": { borderRadius: 99 },
          }}
        />
        {hasContext && (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ textAlign: "right" }}
          >
            {contextStale && `${COMPACTED_CONTEXT_HINT} · before: `}
            {contextUsed.toLocaleString()} / {contextSize.toLocaleString()}{" "}
            tokens
          </Typography>
        )}
    </>
  );
}

function useSessionExperimentRows(
  sessionId: string,
): { label: string; value: string; mono?: boolean }[] {
  const [assignments, setAssignments] = useState<SessionExperimentAssignment[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void fetchSessionExperiments(sessionId, controller.signal)
      .then((resp) => {
        if (!controller.signal.aborted) {
          setAssignments(resp.assignments.filter((a) => a.arm_id !== null));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setAssignments([]);
      });
    return (): void => controller.abort();
  }, [sessionId]);
  return assignments.map((assignment) => ({
    label: `Experiment (${assignment.layer})`,
    value: formatSessionAssignmentBadge(assignment),
    mono: true,
  }));
}

function buildSessionInfoRows(
  session: SessionMeta,
  project: string,
  execution: ReturnType<typeof sessionExecution>,
  machineName: (id: string | undefined) => string,
  experimentRows: { label: string; value: string; mono?: boolean }[],
): { label: string; value: string; mono?: boolean }[] {
  return [
    { label: "Project", value: project },
    { label: "Working dir", value: execution.cwd, mono: true },
    ...(execution.state === "local" ? [] : [
      { label: "Agent runtime", value: machineName(session.machine_id) },
      { label: "Environment", value: execution.machineId ? machineName(execution.machineId) : "Unavailable" },
    ]),
    { label: "Source", value: originLabel(session.origin) },
    { label: "Status", value: session.status },
    ...experimentRows,
    { label: "Session id", value: session.id, mono: true },
  ];
}

export function SessionInfoSection({
  session,
  title,
  titleInputRef,
  onTitleChange,
  onTitleFocusChange,
  onTitleSave,
  saveOnBlur,
  compactAction,
  clearAction,
  compacting,
  actionsExpanded,
  onActionsExpandedChange,
  onSessionAction,
  onReload,
  onProviderUpdate,
  onNavigateToDefaults,
}: {
  session: SessionMeta;
  title: string;
  titleInputRef: React.RefObject<HTMLInputElement | null>;
  onTitleChange: (title: string) => void;
  onTitleFocusChange: (focused: boolean) => void;
  onTitleSave: () => void;
  saveOnBlur: boolean;
  compactAction: SessionAction | null;
  clearAction: SessionAction | null;
  compacting: boolean;
  actionsExpanded: boolean;
  onActionsExpandedChange: (expanded: boolean) => void;
  onSessionAction: (action: SessionAction) => void;
  onReload: () => void;
  onProviderUpdate: () => void;
  onNavigateToDefaults?: () => void;
}): React.JSX.Element {
  // Title is editable right here — this sheet already shows the session's identity,
  // so the rename (edit-title) belongs with it rather than off in app Settings.
  // Strip the auto "provider · " prefix like the navbar does, so you edit the
  // DISPLAY title, not the machine string. The parent owns the draft because
  // mobile replaces the footer Close action with an explicit Save action while
  // this field is being edited. Plain Enter is intentionally not a commit path.
  const project = sessionProjectLabel(session) ?? "Not recorded";
  const machines = useComposerSheetMachines();
  const execution = sessionExecution(session);
  const machineName = (id: string | undefined): string =>
    machines.find((machine) => machine.id === id)?.display_name ?? id ?? "Local";
  const contextUsed = session.context_used ?? 0;
  const contextSize = session.context_size ?? 0;
  const hasContext = contextSize > 0;
  // A completed compaction left the reading as history: unknown until the next report.
  const contextStale = hasContext && contextStaleAfterCompaction(session);
  const contextPercent = hasContext && !contextStale
    ? Math.min(100, Math.max(0, contextUsed / contextSize * 100))
    : 0;
  const providerEntry = currentProviderEntry(
    session.provider,
    session.provider_version,
    session.provider_generation_digest,
  );
  const usageAccount = providerEntry?.manifest.host.account_usage?.provider ??
    session.provider;
  const cacheOptionName = usageCacheOptionName(usageAccount);
  const cacheProtectionSupported = providerEntry?.manifest.host.features.includes("cache_protection_v1") === true;
  const cacheProtectionAboveThreshold = contextUsed >= usageCacheMinHitTokens(usageAccount);
  const sessionProviderName = providerName(session.provider, session.provider_version, session.provider_generation_digest);
  const { cacheProtection, cacheProtectionUnavailable, refreshCacheProtection } = useCacheProtectionStatus(cacheProtectionSupported, session.id);
  const cacheProtectionVisible = cacheProtectionSupported && (cacheProtectionAboveThreshold || cacheProtection?.state === "protected");
  const [cacheMetricsNonce, setCacheMetricsNonce] = useState(0);
  const experimentRows = useSessionExperimentRows(session.id);
  const rows = buildSessionInfoRows(session, project, execution, machineName, experimentRows);
  const cacheBaseInterval =
    compactCacheDuration(cacheProtection?.base_interval_ms) ||
    usageCacheIntervalLabel(usageAccount);
  const cacheAdaptiveInterval = compactCacheDuration(
    cacheProtection?.adaptive_interval_ms,
  );
  const cacheScheduledInterval = compactCacheDuration(
    cacheProtection?.scheduled_interval_ms,
  );
  const actionsPanelId = useId();
  const cacheIntervalDetail = cacheProtection?.state === "protected"
    ? `Base ${cacheBaseInterval} · next ${
      cacheScheduledInterval || cacheAdaptiveInterval || "learning"
    }`
    : `Base ${cacheBaseInterval} · adaptive target ${
      cacheAdaptiveInterval || "learning"
    }`;
  return (
    <>
      <SessionIdentityFields
        session={session}
        title={title}
        titleInputRef={titleInputRef}
        onTitleChange={onTitleChange}
        onTitleFocusChange={onTitleFocusChange}
        onTitleSave={onTitleSave}
        saveOnBlur={saveOnBlur}
        onProviderUpdate={onProviderUpdate}
        rows={rows}
      />
      <Stack spacing={0.65} sx={{ pt: 0.75, pb: 1 }}>
        <SessionContextMeter
          hasContext={hasContext}
          contextStale={contextStale}
          contextPercent={contextPercent}
          contextUsed={contextUsed}
          contextSize={contextSize}
        />
        <SessionPromptCacheCard
          sessionId={session.id}
          refreshKey={cacheMetricsNonce}
          keepaliveStatus={cacheProtection}
          keepaliveUnavailable={cacheProtectionUnavailable}
          keepaliveSlot={cacheProtectionVisible &&
            (cacheProtection || cacheProtectionUnavailable)
            ? (
              <SessionCacheProtectionSummary
                sessionId={session.id}
                cacheProtection={cacheProtection}
                cacheProtectionUnavailable={cacheProtectionUnavailable}
                cacheOptionName={cacheOptionName}
                cacheBaseInterval={cacheBaseInterval}
                cacheIntervalDetail={cacheIntervalDetail}
                sessionProviderName={sessionProviderName}
                onDisabled={(): void => {
                  refreshCacheProtection();
                  setCacheMetricsNonce((n) => n + 1);
                }}
              />
            )
            : null}
          onPolicyChange={(): void => setCacheMetricsNonce((n) => n + 1)}
          {...(onNavigateToDefaults ? { onNavigateToDefaults } : {})}
        />
        <SessionActionsDisclosure
          actionsPanelId={actionsPanelId}
          actionsExpanded={actionsExpanded}
          onActionsExpandedChange={onActionsExpandedChange}
          compactAction={compactAction}
          clearAction={clearAction}
          compacting={compacting}
          onSessionAction={onSessionAction}
          onReload={onReload}
        />
      </Stack>
    </>
  );
}

