import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useConfirmEnter } from "../../Kbd";
import type { ConfigOption, SessionMeta } from "../../protocol";
import type { ProviderConfigOptionPresentation } from "../../providerConfigOptions";
import {
  type RunConfigDraft,
  runConfigDraftChanges,
  runConfigDraftEdit,
  withRunConfigDraft,
} from "../../runConfigPresets";
import { setSessionConfigOptions } from "../useDesktopStoreControllers";
import { currentOptionName } from "../runConfigOptions";
import { syncCacheImpactPolicy, useCacheImpactPolicy } from "../../providerCatalog";
import { useSessionCacheMetricsData } from "../../SessionPromptCacheCard";
import {
  type CacheImpactContext,
  currentModelOptionValue,
  describeCacheImpact,
  requiresCacheImpactConfirm,
} from "../cacheImpactPolicy";
import { stagedRunConfigImpact } from "./stagedRunConfigImpact";
import { useRunConfigFork } from "./useRunConfigFork";
const applyingSessions = new Set<string>();
const applyingListeners = new Set<() => void>();
function setSessionApplying(sessionId: string, active: boolean): void {
  if (applyingSessions.has(sessionId) === active) return;
  if (active) applyingSessions.add(sessionId);
  else applyingSessions.delete(sessionId);
  for (const listener of applyingListeners) listener();
}
function subscribeApplying(listener: () => void): () => void {
  applyingListeners.add(listener);
  return () => applyingListeners.delete(listener);
}
function useSessionApplying(sessionId: string): boolean {
  return useSyncExternalStore(
    subscribeApplying,
    () => applyingSessions.has(sessionId),
    () => false,
  );
}

function savedOptionNames(
  options: readonly ConfigOption[],
  draftChanges: readonly { configId: string }[],
): Map<string, string> {
  return new Map(
    draftChanges.map(({ configId }) => {
      const saved = options.find((option) => option.id === configId);
      return [configId, saved ? currentOptionName(saved) : ""] as const;
    }),
  );
}

function useRunConfigCacheImpactContext(
  session: SessionMeta | undefined,
  options: readonly ConfigOption[],
  metricsPolicy: ReturnType<typeof useCacheImpactPolicy> | undefined,
): CacheImpactContext {
  const catalogPolicy = useCacheImpactPolicy();
  useEffect(() => {
    if (metricsPolicy) syncCacheImpactPolicy(metricsPolicy);
  }, [metricsPolicy]);
  return useMemo(
    () => ({
      provider: session?.provider,
      model: currentModelOptionValue(options),
      policy: metricsPolicy ?? catalogPolicy,
    }),
    [session?.provider, options, metricsPolicy, catalogPolicy],
  );
}

/** The Agent pane's draft: what it shows, what Apply sends, and the
 *  close that warns before it discards. */
export function useRunConfigDraft(
  sessionId: string,
  options: readonly ConfigOption[],
  configOpen: boolean,
  onClose: () => void,
  panelRef: React.RefObject<HTMLDivElement | null>,
  session: SessionMeta | undefined,
  presentations: ReadonlyMap<string, ProviderConfigOptionPresentation>,
) {
  // Agent options are edited as a draft and sent together on Apply: stepping
  // through choices must not switch the live agent (and its context or
  // cache) once per key. Tools and linked sessions keep their own saves.
  const [configDraft, setConfigDraft] = useState<RunConfigDraft>({});
  const [discardArmed, setDiscardArmed] = useState(false);
  const applying = useSessionApplying(sessionId);
  const [applyError, setApplyError] = useState("");
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const draftOptions = useMemo(
    () => withRunConfigDraft(options, configDraft),
    [options, configDraft],
  );
  const draftChanges = useMemo(
    () => runConfigDraftChanges(options, configDraft),
    [options, configDraft],
  );
  const unsaved = draftChanges.length > 0;
  useEffect(() => {
    if (configOpen) return;
    setConfigDraft({});
    setDiscardArmed(false);
    setApplyError("");
  }, [configOpen, sessionId]);
  const editConfig = useCallback(
    (id: string, value: string | boolean): void => {
      setConfigDraft((draft) => runConfigDraftEdit(draft, options, id, value));
      setDiscardArmed(false);
      setApplyError("");
    },
    [options],
  );
  const discardConfig = useCallback((): void => {
    setConfigDraft({});
    setDiscardArmed(false);
    setApplyError("");
  }, []);
  const [confirming, setConfirming] = useState(false);
  const [cacheRefreshKey, setCacheRefreshKey] = useState(0);
  const cacheMetrics = useSessionCacheMetricsData(sessionId, cacheRefreshKey);
  const { currentData } = cacheMetrics;
  const cacheImpactContext = useRunConfigCacheImpactContext(session, options, currentData?.cache_impact_policy);
  const refreshCache = () => setCacheRefreshKey((key) => key + 1);
  const changes = stagedRunConfigImpact(options, draftOptions, draftChanges, presentations, cacheImpactContext);
  const cache = describeCacheImpact(currentData);
  const forkPlan = useRunConfigFork(sessionId, session, draftChanges, onClose);
  const fork = {
    available: forkPlan.available,
    run: () => {
      if (applyingSessions.has(sessionId)) return;
      setConfirming(false);
      setSessionApplying(sessionId, true);
      setApplyError("");
      void forkPlan
        .run()
        .catch((cause: unknown) => {
          if (mountedRef.current)
            setApplyError(cause instanceof Error ? cause.message : "Fork failed");
        })
        .finally(() => setSessionApplying(sessionId, false));
    },
  };
  const requestApply = () => {
    if (applyingSessions.has(sessionId) || !unsaved) return;
    if (requiresCacheImpactConfirm(changes, currentData)) setConfirming(true);
    else void applyConfig();
  };
  const applyConfig = async (): Promise<void> => {
    if (applyingSessions.has(sessionId) || !unsaved) return;
    setConfirming(false);
    setSessionApplying(sessionId, true);
    setApplyError("");
    try {
      await setSessionConfigOptions(sessionId, draftChanges);
      if (mountedRef.current) {
        setConfigDraft({});
        setDiscardArmed(false);
      }
    } catch (cause) {
      if (mountedRef.current) {
        setApplyError(cause instanceof Error ? cause.message : "Could not apply changes");
      }
    } finally {
      setSessionApplying(sessionId, false);
    }
  };
  // Closing never drops edits silently: the first Esc warns, the second
  // discards them.
  const closeConfig = (): void => {
    if (unsaved && !discardArmed) {
      setDiscardArmed(true);
      return;
    }
    onClose();
  };
  useConfirmEnter(configOpen && unsaved && !confirming, requestApply, {
    suppressBareEnter: false,
    // Replace or fork submits its own form.
    ignoreWithin: "[data-new-session-editor], [data-new-session-footer], [data-ui-delegated-inputs-section]",
    owner: panelRef,
  });
  const savedNames = savedOptionNames(options, draftChanges);
  return {
    configDraft,
    draftOptions,
    draftChanges,
    unsaved,
    discardArmed,
    applying,
    applyError,
    editConfig,
    discardConfig,
    applyConfig,
    closeConfig,
    savedNames,
    confirming,
    setConfirming,
    changes,
    cache,
    cacheImpactContext,
    cacheMetrics,
    refreshCache,
    requestApply,
    fork,
  };
}
