import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Alert, Box, Stack } from "@mui/material";
import { PREFERENCES_CHANGED } from "./aboutPreferences";
import {
  buildDisjointCacheSegments,
  COLD_RESUME_ADVISORY_MIN_CONTEXT_TOKENS,
  COLD_RESUME_ADVISORY_MIN_IDLE_MS,
  fetchSessionCacheMetrics,
  formatColdResumeAdvisory,
  type SessionCacheMetricsResponse,
} from "./cacheMetricsApi";
import type { DeepseekCacheProtectionStatus } from "./ComposerSheet";
import { useCacheProtectionStatus } from "./ContextRolloverSettings";
import { SessionCacheSparkline } from "./SessionCacheSparkline";
import { currentProviderEntry, useProviderCatalog } from "./providerCatalog";
import {
  deriveCacheWindowState,
  deriveSessionCacheStrategyBadge,
  formatTelemetryBadge,
} from "./sessionCacheUi";
import { useStoreSelector } from "./store";
import { useLatestTurnEndSeq } from "./turnEndWatermark";

const WRITE_BEHIND_RETRY_DELAYS_MS = [300, 600, 1_200, 2_000] as const;

export function useSessionCacheMetricsData(
  sessionId: string,
  refreshKey: number,
): {
  currentData: SessionCacheMetricsResponse | null;
  loadedAtMs: number;
  syncPending: boolean;
  liveActiveTurn: boolean;
  livePendingWork: boolean;
} {
  const [state, setState] = useState<{
    data: SessionCacheMetricsResponse | null;
    loadedAtMs: number;
  }>({ data: null, loadedAtMs: 0 });
  const [syncPending, setSyncPending] = useState(false);
  const [policyRefreshTick, setPolicyRefreshTick] = useState(0);
  const liveWatermark = useLatestTurnEndSeq(sessionId);
  const timelineWatermark = useStoreSelector((snapshot) => {
    const timeline = snapshot.timelines.get(sessionId);
    if (!timeline) return 0;
    for (let i = timeline.length - 1; i >= 0; i -= 1) {
      const env = timeline[i];
      if (env && env.kind === "turn_end") return env.seq;
    }
    return 0;
  });
  const latestTurnEndSeq = Math.max(liveWatermark, timelineWatermark);
  const liveSignal = useStoreSelector((snapshot) => {
    const session = snapshot.sessionsById.get(sessionId);
    const queueCount = snapshot.queues.get(sessionId)?.length ?? 0;
    const backgroundTasks = session?.background_tasks ?? 0;
    const att = session?.attention;
    const attentionCount = (att?.approvals ?? 0) + (att?.questions ?? 0) + (att?.other ?? 0);
    const options = snapshot.configOptions.get(sessionId);
    const optionSig = options
      ? options.map((opt) => `${opt.id}=${String(opt.currentValue)}`).join(";")
      : "";
    return session
      ? `${session.status}:${session.usage?.observed_at_ms ?? 0}:${session.context_used}:${queueCount}:${backgroundTasks}:${attentionCount}|${optionSig}`
      : `${queueCount}|${optionSig}`;
  });
  const liveActiveTurn = useStoreSelector((snapshot) => {
    const status = snapshot.sessionsById.get(sessionId)?.status;
    return status === "busy" || status === "starting";
  });
  const livePendingWork = useStoreSelector((snapshot) => {
    const session = snapshot.sessionsById.get(sessionId);
    const queueCount = snapshot.queues.get(sessionId)?.length ?? 0;
    const backgroundTasks = session?.background_tasks ?? 0;
    const att = session?.attention;
    const attentionCount = (att?.approvals ?? 0) + (att?.questions ?? 0) + (att?.other ?? 0);
    return queueCount > 0 || backgroundTasks > 0 || attentionCount > 0;
  });

  useEffect(() => {
    const onPrefsChanged = (event: Event): void => {
      const scopes = (event as CustomEvent<Record<string, number> | undefined>).detail;
      if (scopes && !scopes.context_rollover) return;
      setPolicyRefreshTick((tick) => tick + 1);
    };
    const onVisible = (): void => {
      if (document.visibilityState === "visible") setPolicyRefreshTick((tick) => tick + 1);
    };
    window.addEventListener(PREFERENCES_CHANGED, onPrefsChanged);
    document.addEventListener("visibilitychange", onVisible);
    return (): void => {
      window.removeEventListener(PREFERENCES_CHANGED, onPrefsChanged);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timerId: ReturnType<typeof globalThis.setTimeout> | null = null;
    const load = (attempt: number): void => {
      void fetchSessionCacheMetrics(sessionId, 25, controller.signal)
        .then((response) => {
          if (controller.signal.aborted) return;
          setState({ data: response, loadedAtMs: Date.now() });
          const projectedMaxSeq =
            response.recent_turns.length > 0
              ? Math.max(...response.recent_turns.map((turn) => turn.turn_end_seq))
              : 0;
          const behind = latestTurnEndSeq > 0 && projectedMaxSeq < latestTurnEndSeq;
          if (behind && attempt < WRITE_BEHIND_RETRY_DELAYS_MS.length) {
            setSyncPending(true);
            timerId = globalThis.setTimeout(() => {
              if (!controller.signal.aborted) load(attempt + 1);
            }, WRITE_BEHIND_RETRY_DELAYS_MS[attempt]);
          } else {
            setSyncPending(behind);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setState({ data: null, loadedAtMs: 0 });
        });
    };
    load(0);
    return (): void => {
      controller.abort();
      if (timerId !== null) globalThis.clearTimeout(timerId);
    };
  }, [sessionId, refreshKey, latestTurnEndSeq, liveSignal, policyRefreshTick]);

  const currentData =
    state.data !== null && state.data.session_id === sessionId ? state.data : null;

  useEffect(() => {
    if (
      !currentData ||
      currentData.capabilities.policy_restricted !== true ||
      currentData.context_stale !== false ||
      currentData.active_turn !== false ||
      currentData.pending_work !== false ||
      typeof currentData.context_used !== "number" ||
      currentData.context_used < COLD_RESUME_ADVISORY_MIN_CONTEXT_TOKENS ||
      typeof currentData.idle_ms !== "number" ||
      currentData.idle_ms >= COLD_RESUME_ADVISORY_MIN_IDLE_MS
    ) {
      return;
    }
    const remainingMs = COLD_RESUME_ADVISORY_MIN_IDLE_MS - currentData.idle_ms + 1_000;
    const timer = globalThis.setTimeout(() => {
      setPolicyRefreshTick((tick) => tick + 1);
    }, remainingMs);
    return (): void => {
      globalThis.clearTimeout(timer);
    };
  }, [currentData]);

  // Re-fetch authoritative rollover.due/dormant once displayed idle time crosses
  // the session's rollover threshold so open cards update even without events.
  useEffect(() => {
    if (
      !currentData ||
      currentData.active_turn === true ||
      currentData.strategy.rollover.enabled !== true ||
      currentData.strategy.rollover.due === true ||
      typeof currentData.strategy.rollover.idle_minutes !== "number" ||
      currentData.strategy.rollover.idle_minutes <= 0 ||
      typeof currentData.idle_ms !== "number"
    ) {
      return;
    }
    const ttlMs = currentData.strategy.rollover.idle_minutes * 60_000;
    if (currentData.idle_ms >= ttlMs) return;
    const remainingMs = Math.min(2_147_483_647, Math.max(1_000, ttlMs - currentData.idle_ms + 1_000));
    const timer = globalThis.setTimeout(() => {
      setPolicyRefreshTick((tick) => tick + 1);
    }, remainingMs);
    return (): void => {
      globalThis.clearTimeout(timer);
    };
  }, [currentData]);

  return {
    currentData,
    loadedAtMs: state.loadedAtMs,
    syncPending,
    liveActiveTurn,
    livePendingWork,
  };
}

import {
  LiveCacheWindowBox,
  useVisibleClockMs,
  PromptCacheControls,
  PromptCacheEfficiency,
  PromptCacheHeader,
  RecentTurnsDisclosure,
} from "./cache/PromptCacheSections";
export {
  LiveCacheWindowBox,
  PromptCacheControls,
  PromptCacheEfficiency,
  PromptCacheHeader,
  RecentTurnsDisclosure,
} from "./cache/PromptCacheSections";

export function SessionPromptCacheCard({
  sessionId,
  compact = false,
  readOnly = false,
  refreshKey = 0,
  keepaliveStatus,
  keepaliveUnavailable,
  keepaliveSlot,
  onPolicyChange,
  onNavigateToDefaults,
}: {
  sessionId: string;
  compact?: boolean;
  readOnly?: boolean;
  refreshKey?: number;
  keepaliveStatus?: DeepseekCacheProtectionStatus | null;
  keepaliveUnavailable?: boolean;
  keepaliveSlot?: ReactNode;
  onPolicyChange?: () => void;
  onNavigateToDefaults?: () => void;
}): React.JSX.Element | null {
  const [internalNonce, setInternalNonce] = useState(0);
  const clockMs = useVisibleClockMs(30_000);
  const { currentData, loadedAtMs, syncPending, liveActiveTurn, livePendingWork } =
    useSessionCacheMetricsData(sessionId, refreshKey + internalNonce);
  const { catalog } = useProviderCatalog();
  const sessionMeta = useStoreSelector((snapshot) => snapshot.sessionsById.get(sessionId));
  const supportsKeepalive = useMemo(() => {
    if (!sessionMeta || !catalog) return false;
    const entry = currentProviderEntry(
      sessionMeta.provider,
      sessionMeta.provider_version,
      sessionMeta.provider_generation_digest,
    );
    return entry?.manifest.host.features.includes("cache_protection_v1") === true;
  }, [catalog, sessionMeta]);
  const pollOwnKeepalive =
    keepaliveSlot === undefined && keepaliveStatus === undefined && supportsKeepalive;
  const ownKeepalive = useCacheProtectionStatus(pollOwnKeepalive, sessionId);
  const effectiveKeepalive =
    keepaliveStatus ?? (pollOwnKeepalive ? ownKeepalive.cacheProtection : null);
  const effectiveKeepaliveUnavailable =
    keepaliveUnavailable ?? (pollOwnKeepalive ? ownKeepalive.cacheProtectionUnavailable : false);

  const segments = useMemo(
    () => (currentData ? buildDisjointCacheSegments(currentData.totals) : []),
    [currentData],
  );

  const handlePolicyChange = (): void => {
    setInternalNonce((n) => n + 1);
    if (pollOwnKeepalive) ownKeepalive.refreshCacheProtection();
    onPolicyChange?.();
  };

  if (!currentData) {
    if (readOnly) return null;
    return (
      <Box data-prompt-cache-card={sessionId} tabIndex={-1} sx={{ outline: "none" }}>
        <PromptCacheControls
          sessionId={sessionId}
          keepaliveSlot={keepaliveSlot}
          pollOwnKeepalive={pollOwnKeepalive}
          ownKeepaliveStatus={ownKeepalive.cacheProtection}
          ownKeepaliveUnavailable={ownKeepalive.cacheProtectionUnavailable}
          clockMs={clockMs}
          onPolicyChange={handlePolicyChange}
        />
      </Box>
    );
  }

  const liveData: SessionCacheMetricsResponse = {
    ...currentData,
    active_turn: currentData.active_turn === true || liveActiveTurn,
    pending_work: currentData.pending_work === true || livePendingWork,
  };
  const elapsedMs = loadedAtMs > 0 ? Math.max(0, clockMs - loadedAtMs) : 0;
  const strategyBadge = deriveSessionCacheStrategyBadge(liveData, effectiveKeepalive);
  const windowState = deriveCacheWindowState(liveData, elapsedMs, {
    keepaliveStatus: effectiveKeepalive,
    keepaliveUnavailable: effectiveKeepaliveUnavailable,
    nowMs: clockMs,
  });
  const telemetryBadge = formatTelemetryBadge(liveData.capabilities);
  const coldResumeAdvisory = formatColdResumeAdvisory(liveData);

  return (
    <Stack
      spacing={compact ? 0.85 : 1.05}
      data-session-cache-metrics={sessionId}
      data-prompt-cache-card={sessionId}
      tabIndex={-1}
      sx={{ pt: compact ? 0.5 : 0.75, outline: "none" }}
    >
      <PromptCacheHeader
        badge={strategyBadge}
        telemetry={telemetryBadge}
        readOnly={readOnly}
        {...(onNavigateToDefaults ? { onNavigateToDefaults } : {})}
      />

      <LiveCacheWindowBox windowState={windowState} />

      {coldResumeAdvisory && (
        <Alert
          severity="warning"
          variant="outlined"
          data-cold-resume-advisory
          sx={{
            py: 0.5,
            px: 1.1,
            "& .MuiAlert-message": { py: 0.25, fontSize: "0.75rem", lineHeight: 1.45 },
          }}
        >
          {coldResumeAdvisory}
        </Alert>
      )}

      {!readOnly && (
        <PromptCacheControls
          sessionId={sessionId}
          keepaliveSlot={keepaliveSlot}
          pollOwnKeepalive={pollOwnKeepalive}
          ownKeepaliveStatus={ownKeepalive.cacheProtection}
          ownKeepaliveUnavailable={ownKeepalive.cacheProtectionUnavailable}
          effectiveKeepalive={effectiveKeepalive}
          clockMs={clockMs}
          metrics={liveData}
          onPolicyChange={handlePolicyChange}
        />
      )}

      <PromptCacheEfficiency
        data={liveData}
        segments={segments}
        compact={compact}
        syncPending={syncPending}
      />

      <SessionCacheSparkline turns={liveData.recent_turns} compact={compact} />
      <RecentTurnsDisclosure turns={liveData.recent_turns} />
    </Stack>
  );
}
