import { useEffect, useState } from "react";
import { expectHttpOk } from "./httpResponse";
import {
  Box,
  Button,
  LinearProgress,
  Stack,
  Typography,
} from "@mui/material";
import { decisionActionEmphasis } from "./decisionShelf";
import { beginDecisionPress } from "./decisionPress";
import {
  type JsonRecord,
  num,
  type ProviderUsage,
  record,
} from "./usageLimits";
import {
  usageActivityAgentIds,
  usageActivityModelIds,
} from "./usageHostMap";
import {
  ActiveFilterChips,
  FilterButton,
  MultiSelectChipGroup,
  TimeRangeButton,
} from "./ObservabilityFilters";
import {
  type ObservabilityTimeRange,
  timeRangeQuery,
} from "./observabilityTimeRange";
import { Sheet } from "./Sheet";


import {
  activityAgentOptions,
  activityModelOptions,
  agentName,
  DEFAULT_ACTIVITY_TIME_RANGE,
  deriveProviderActivityStats,
  persistProviderFilter,
  providerActivityStorageKey,
  storedProviderMultiFilter,
  storedProviderTimeRange,
  str,
} from "./usage/providerUsageActivityModel";
import { ProviderUsageTelemetryCards } from "./usage/ProviderUsageTelemetryCards";
import { ProviderUsageDetailsAccordion } from "./usage/ProviderUsageDetailsAccordion";

export function ProviderUsageActivityDetails(
  { usage }: { usage: ProviderUsage },
): React.JSX.Element {
  const activityAgentIds = usageActivityAgentIds(usage.provider);
  const activityModelIds = usageActivityModelIds(usage.provider);
  const agentOptions = activityAgentOptions(usage.provider);
  const modelOptions = activityModelOptions(usage.provider);
  const [timeRange, setTimeRange] = useState<ObservabilityTimeRange>(
    () => storedProviderTimeRange(usage.provider),
  );
  const [modelFilters, setModelFilters] = useState<string[]>(() =>
    storedProviderMultiFilter(
      providerActivityStorageKey(usage.provider, "model"),
      activityModelIds,
    )
  );
  const [agentFilters, setAgentFilters] = useState<string[]>(() =>
    storedProviderMultiFilter(
      providerActivityStorageKey(usage.provider, "agent"),
      activityAgentIds,
    )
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
    void fetch(
      `/api/usage/${
        encodeURIComponent(usage.provider)
      }/activity?${query.toString()}`,
      { signal: controller.signal },
    ).then(async (response) => {
      await expectHttpOk(response, "Could not load usage activity");
      const next = record(await response.json());
      if (!next) throw new Error("Invalid activity response");
      setActivity(next);
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setActivityError(
        cause instanceof Error ? cause.message : "Activity unavailable",
      );
    }).finally(() => {
      if (!controller.signal.aborted) setActivityLoading(false);
    });
    return (): void => controller.abort();
  }, [
    timeRange,
    modelFilters,
    agentFilters,
    usage.observed_at_ms,
    usage.provider,
  ]);
  const updateTimeRange = (value: ObservabilityTimeRange): void => {
    persistProviderFilter(
      providerActivityStorageKey(usage.provider, "window"),
      value,
    );
    setTimeRange(value);
  };
  const updateModels = (value: string[]): void => {
    persistProviderFilter(
      providerActivityStorageKey(usage.provider, "model"),
      value,
    );
    setModelFilters(value);
  };
  const updateAgents = (value: string[]): void => {
    persistProviderFilter(
      providerActivityStorageKey(usage.provider, "agent"),
      value,
    );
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
  const accountViews = Array.isArray(usage.account?.accounts)
    ? usage.account.accounts.map(record).filter((
      value,
    ): value is JsonRecord => value !== undefined)
    : [];
  const legacyBalances = Array.isArray(usage.account?.balanceInfos)
    ? usage.account.balanceInfos
    : [];
  const balanceAccounts = accountViews.length > 0
    ? accountViews
    : legacyBalances.length > 0
    ? [{ balanceInfos: legacyBalances }]
    : [];
  const accountErrors = Array.isArray(usage.account?.adapterErrors)
    ? usage.account.adapterErrors.filter((value): value is string =>
      typeof value === "string"
    )
    : [];
  const formatMoney = (value: unknown, currency: string): string => {
    const amount = typeof value === "string" ? Number(value) : num(value);
    if (amount === undefined || !Number.isFinite(amount)) return "—";
    return new Intl.NumberFormat(undefined, { style: "currency", currency })
      .format(amount);
  };
  const stats = deriveProviderActivityStats({
    usage,
    activity,
    activityError: activityError ?? null,
    agentFilters,
    activityAgentIds,
  });
  const {
    pricingCurrency,
    requests,
    machineCount,
    hasTelemetryActivity,
    telemetryError,
  } = stats;
  return (
    <Stack spacing={1.15}>
      {balanceAccounts.map((account, index) => {
        const balances = Array.isArray(account.balanceInfos)
          ? account.balanceInfos.map(record).filter((
            value,
          ): value is JsonRecord => value !== undefined)
          : [];
        const preferred = balances.find((balance) =>
          pricingCurrency !== undefined && balance.currency === pricingCurrency
        ) ?? balances[0];
        if (!preferred) {
          return null;
        }
        const currency = str(preferred.currency);
        if (!currency) {
          return null;
        }
        const agents = Array.isArray(account.agents)
          ? account.agents.filter((value): value is string =>
            typeof value === "string"
          )
          : [];
        const lanes = agents.map((agent) =>
          agentName(agent, usage.provider)
        )
          .join(" + ");
        return (
          <Box
            key={str(account.accountFingerprint) ?? index}
            sx={{ borderRadius: 1.5, bgcolor: "action.hover", px: 1.25, py: 1 }}
          >
            <Typography variant="caption" color="text.secondary">
              Available balance · Provider official{lanes ? ` · ${lanes}` : ""}
            </Typography>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {formatMoney(preferred.total_balance, currency)}
            </Typography>
            <Stack direction="row" spacing={2}>
              <Typography variant="caption" color="text.secondary">
                Funded {formatMoney(preferred.topped_up_balance, currency)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Granted {formatMoney(preferred.granted_balance, currency)}
              </Typography>
            </Stack>
          </Box>
        );
      })}
      {accountErrors.length > 0 && (
        <Typography variant="caption" color="warning.main">
          {String(accountErrors.length)}{" "}
          Provider account lane{accountErrors.length === 1 ? "" : "s"}{" "}
          could not refresh; other available balances are still shown.
        </Typography>
      )}
      <Stack spacing={0.75} sx={{ width: "100%", maxWidth: 560 }}>
        <Stack
          direction="row"
          spacing={0.75}
          alignItems="center"
          sx={{ minWidth: 0 }}
        >
          <TimeRangeButton
            value={timeRange}
            onChange={updateTimeRange}
            defaultValue={DEFAULT_ACTIVITY_TIME_RANGE}
            maxDurationMs={30 * 86_400_000}
          />
          <FilterButton
            count={modelFilters.length + agentFilters.length}
            onClick={openFilters}
          />
        </Stack>
        <ActiveFilterChips
          items={[
            ...modelFilters.map((value) => ({
              key: `model:${value}`,
              label:
                modelOptions.find((option) => option.value === value)?.label ??
                  value,
              color: modelOptions.find((option) => option.value === value)
                ?.color,
              onDelete: () =>
                updateModels(modelFilters.filter((item) => item !== value)),
            })),
            ...agentFilters.map((value) => ({
              key: `agent:${value}`,
              label:
                agentOptions.find((option) => option.value === value)?.label ??
                  value,
              color: agentOptions.find((option) => option.value === value)
                ?.color,
              onDelete: () =>
                updateAgents(agentFilters.filter((item) => item !== value)),
            })),
          ]}
        />
      </Stack>
      <Sheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        portal
        title="Filter Provider usage"
        desktopMaxWidth={520}
        mobileDismiss="none"
        floatingActions={false}
      >
        <Stack spacing={2} sx={{ pt: 0.5, pb: 1 }}>
          <MultiSelectChipGroup
            label="Model"
            options={modelOptions}
            value={draftModels}
            onChange={setDraftModels}
          />
          <MultiSelectChipGroup
            label="Runtime"
            options={agentOptions}
            value={draftAgents}
            onChange={setDraftAgents}
          />
          <Stack
            direction="row"
            spacing={1}
            justifyContent="space-between"
            // Same stationary press / tonal Cancel as every sheet footer. Only the
            // PLATE is footer-only chrome; the decision buttons are one design
            // everywhere (decisionShelf.ts).
            sx={(theme) => decisionActionEmphasis(theme)}
            onPointerDownCapture={beginDecisionPress}
          >
            <Stack direction="row" spacing={0.5}>
              <Button
                onClick={() => {
                  setDraftModels([]);
                  setDraftAgents([]);
                }}
              >
                Clear selections
              </Button>
              <Button onClick={resetFilters}>Reset</Button>
            </Stack>
            <Stack direction="row" spacing={1}>
              <Button onClick={() => setFilterOpen(false)}>Cancel</Button>
              <Button
                variant="contained"
                onClick={() => {
                  updateModels(draftModels);
                  updateAgents(draftAgents);
                  setFilterOpen(false);
                }}
              >
                Apply
              </Button>
            </Stack>
          </Stack>
        </Stack>
      </Sheet>
      {activityLoading && (
        <LinearProgress aria-label="Loading Provider activity" />
      )}
      {hasTelemetryActivity
        ? (
          <>
            <ProviderUsageTelemetryCards
              usage={usage}
              stats={stats}
              timeRange={timeRange}
            />
            <ProviderUsageDetailsAccordion
              usage={usage}
              activity={activity}
              stats={stats}
            />
          </>
        )
        : null}
      {!activityLoading && (requests === undefined || requests === 0) &&
        !telemetryError && (
        <Stack spacing={0.15}>
          <Typography variant="body2">No Cowboy usage recorded yet.</Typography>
          <Typography variant="caption" color="text.secondary">
            {machineCount > 0
              ? `${String(machineCount)} Machines reporting. `
              : ""}
            Cowboy has not received request telemetry from a Columbus Provider
            gateway in this window.
          </Typography>
        </Stack>
      )}
      {telemetryError && (
        <Typography variant="caption" color="warning.main">
          Request telemetry unavailable; balance is current.
        </Typography>
      )}
    </Stack>
  );
}
