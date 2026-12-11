import { apiFetchJson } from "../api/httpClient";
import { useEffect, useState } from "react";
import { fetchProviderUsageActivityRaw } from "../api/providerApi";
import { expectHttpOk } from "../httpResponse";
import { type ObservabilityTimeRange, timeRangeQuery } from "../observabilityTimeRange";
import { usageActivityAgentIds, usageActivityModelIds } from "../usageHostMap";
import { type JsonRecord, type ProviderUsage, record } from "../usageLimits";
import {
  activityAgentOptions,
  activityModelOptions,
  DEFAULT_ACTIVITY_TIME_RANGE,
  persistProviderFilter,
  providerActivityStorageKey,
  storedProviderMultiFilter,
  storedProviderTimeRange,
} from "./providerUsageActivityModel";

export function useProviderUsageActivityController(usage: ProviderUsage) {
  const activityAgentIds = usageActivityAgentIds(usage.provider);
  const activityModelIds = usageActivityModelIds(usage.provider);
  const agentOptions = activityAgentOptions(usage.provider);
  const modelOptions = activityModelOptions(usage.provider);
  const [timeRange, setTimeRange] = useState<ObservabilityTimeRange>(() =>
    storedProviderTimeRange(usage.provider),
  );
  const [modelFilters, setModelFilters] = useState<string[]>(() =>
    storedProviderMultiFilter(
      providerActivityStorageKey(usage.provider, "model"),
      activityModelIds,
    ),
  );
  const [agentFilters, setAgentFilters] = useState<string[]>(() =>
    storedProviderMultiFilter(
      providerActivityStorageKey(usage.provider, "agent"),
      activityAgentIds,
    ),
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftModels, setDraftModels] = useState<string[]>([]);
  const [draftAgents, setDraftAgents] = useState<string[]>([]);
  const [activity, setActivity] = useState<JsonRecord | undefined>();
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState<string | undefined>();
  useEffect(() => {
    const controller = new AbortController();
    setActivityLoading(true);
    setActivityError(undefined);
    setActivity(undefined);
    const range = timeRangeQuery(timeRange);
    const query = new URLSearchParams(range);
    if (modelFilters.length > 0) query.set("model", modelFilters.join(","));
    if (agentFilters.length > 0) query.set("agent", agentFilters.join(","));
    void fetchProviderUsageActivityRaw(usage.provider, query.toString(), controller.signal)
      .then(async (response) => {
        await expectHttpOk(response, "Could not load usage activity");
        const next = record(await apiFetchJson(response));
        if (!next) throw new Error("Invalid activity response");
        setActivity(next);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setActivityError(cause instanceof Error ? cause.message : "Activity unavailable");
      })
      .finally(() => {
        if (!controller.signal.aborted) setActivityLoading(false);
      });
    return (): void => controller.abort();
  }, [timeRange, modelFilters, agentFilters, usage.observed_at_ms, usage.provider]);
  const updateTimeRange = (value: ObservabilityTimeRange): void => {
    persistProviderFilter(providerActivityStorageKey(usage.provider, "window"), value);
    setTimeRange(value);
  };
  const updateModels = (value: string[]): void => {
    persistProviderFilter(providerActivityStorageKey(usage.provider, "model"), value);
    setModelFilters(value);
  };
  const updateAgents = (value: string[]): void => {
    persistProviderFilter(providerActivityStorageKey(usage.provider, "agent"), value);
    setAgentFilters(value);
  };
  const openFilters = (): void => {
    setDraftModels([...modelFilters]);
    setDraftAgents([...agentFilters]);
    setFilterOpen(true);
  };
  const resetFilters = (): void => {
    updateTimeRange({ ...DEFAULT_ACTIVITY_TIME_RANGE });
    updateModels([]);
    updateAgents([]);
    setDraftModels([]);
    setDraftAgents([]);
    setFilterOpen(false);
  };

  return {
    activityAgentIds,
    agentOptions,
    modelOptions,
    timeRange,
    modelFilters,
    agentFilters,
    filterOpen,
    setFilterOpen,
    draftModels,
    setDraftModels,
    draftAgents,
    setDraftAgents,
    activity,
    activityLoading,
    activityError,
    updateTimeRange,
    updateModels,
    updateAgents,
    openFilters,
    resetFilters,
  };
}
