import { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_ABOUT_VALUES, useAboutPreferences } from "../aboutPreferences";
import { useNativeAccountUsage } from "../nativeAccountUsage";
import { useProviderCatalog } from "../providerCatalog";
import { loadUsageSnapshot, useStoreSelector } from "../store";
import { useSubscriptionAccounts } from "../subscriptionAccounts";
import { registeredUsageAccounts } from "../usageAccounts";
import { readUsageExecutors, type UsageExecutionSettings } from "../usageApi";
import { usageRefreshing } from "../usageLimits";
import { refreshAllUsage } from "../usageRefresh";
import { usageWidgetForAccount, usageWidgetHasBalance } from "../usageWidget";

export function useUsageInfoController(accounts: ReturnType<typeof useSubscriptionAccounts>) {
  const snapshot = useStoreSelector((state) => state.usage);
  const sessions = useStoreSelector((state) => state.sessions);
  const native = useNativeAccountUsage(accounts.data?.registry.revision);
  useProviderCatalog();
  const refreshing =
    usageRefreshing(snapshot) || native.accounts.some((account) => account.refreshing);
  const [execution, setExecution] = useState<UsageExecutionSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const load = useCallback(
    async (manual: boolean): Promise<void> => {
      setError(null);
      try {
        await (manual ? Promise.all([refreshAllUsage(), accounts.refresh()]) : loadUsageSnapshot());
        setExecution(await readUsageExecutors());
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Refresh failed");
      }
    },
    [accounts.refresh],
  );
  useEffect(() => {
    void load(false);
  }, []); // load only when Info mounts
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return (): void => window.clearInterval(timer);
  }, []);
  const nextRefreshMinutes = snapshot?.next_refresh_at_ms
    ? Math.max(0, Math.ceil((snapshot.next_refresh_at_ms - clock) / 60_000))
    : null;

  return {
    snapshot,
    sessions,
    native,
    refreshing,
    execution,
    error,
    clock,
    load,
    nextRefreshMinutes,
  };
}

export function useInfoContentController() {
  const connected = useStoreSelector((state) => state.connected);
  const layout = useAboutPreferences(connected);
  const accounts = useSubscriptionAccounts(connected);
  const usageSnapshot = useStoreSelector((state) => state.usage);
  // The collector's observations carry per-group quotas (Antigravity), which
  // the editor offers as separate top-bar toggles.
  const native = useNativeAccountUsage(accounts.data?.registry.revision);
  const [editing, setEditing] = useState(false);
  const values = layout.data?.preferences.values ?? DEFAULT_ABOUT_VALUES;
  const choices = useMemo(
    () =>
      layout.data
        ? {
            ...layout.data.choices,
            usage_order: registeredUsageAccounts(
              usageSnapshot,
              accounts.data,
              [],
              native.accounts,
            ).map((item) => {
              const widget = usageWidgetForAccount(item.usage);
              const groups = widget && !usageWidgetHasBalance(widget) ? widget.groups : undefined;
              return {
                id: item.id,
                name: item.title,
                ...(groups
                  ? { groups: groups.map((group) => ({ id: group.id, name: group.label })) }
                  : {}),
              };
            }),
          }
        : undefined,
    [layout.data, usageSnapshot, accounts.data, native.accounts],
  );

  return {
    layout,
    accounts,
    editing,
    setEditing,
    values,
    choices,
  };
}
