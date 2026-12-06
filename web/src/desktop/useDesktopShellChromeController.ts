import { useMemo } from "react";
import { useStoreSelector } from "../store";
import { accountProviderLabel, usageRefreshing } from "../usageLimits";
import { registeredUsageAccounts, sameSessionQuotaInputs } from "../usageAccounts";
import { useSubscriptionAccounts } from "../subscriptionAccounts";
import { useNativeAccountUsage } from "../nativeAccountUsage";
import type { QuotaAccountReading } from "../ui/workbench/QuotaStrip";
import {
  usageWidgetForAccount,
  usageWidgetHasBalance,
  formatCompactCurrency,
  type UsageWidgetWindow,
} from "../usageWidget";
import { usageCountdown } from "./topBarDensity";
import type { UsageAccountCard } from "../usageAccounts";

function quotaWindow(window: UsageWidgetWindow) {
  return {
    windowLabel: window.periodLabel,
    remaining: window.remaining,
    resetIn: usageCountdown(window.resetsAt),
  };
}
export function quotaReadings(cards: readonly UsageAccountCard[]): QuotaAccountReading[] {
  return cards.flatMap((card): QuotaAccountReading[] => {
    const widget = usageWidgetForAccount(card.usage);
    if (!widget) return [];
    const identity = {
      id: card.id,
      accountName: `${accountProviderLabel(card.usage.provider)} · ${card.title}`,
    };
    if (usageWidgetHasBalance(widget))
      return [{ ...identity, balance: formatCompactCurrency(widget.balance, widget.currency) }];
    return [
      {
        ...identity,
        groups: widget.groups?.map((group) => ({
          label: group.label,
          windows: group.windows.map(quotaWindow),
        })) ?? [{ label: "", windows: (widget.windows ?? [widget]).map(quotaWindow) }],
      },
    ];
  });
}
/** Subscribe to the same Controller-owned snapshots as the existing top bar.
 * No refresh timer or upstream request is introduced here. */
export function useDesktopShellChromeController() {
  const snapshot = useStoreSelector((state) => state.usage);
  const sessions = useStoreSelector((state) => state.sessions, sameSessionQuotaInputs);
  const accounts = useSubscriptionAccounts();
  const native = useNativeAccountUsage(accounts.data?.registry.revision);
  const quota = useMemo(
    () =>
      quotaReadings(registeredUsageAccounts(snapshot, accounts.data, sessions, native.accounts)),
    [snapshot, accounts.data, sessions, native.accounts],
  );
  return {
    quota,
    loading:
      snapshot === null ||
      usageRefreshing(snapshot) ||
      native.accounts.some((account) => account.refreshing),
  };
}

export type { ShellUpdate, UncertainEffect, HeldMessage } from "./shell/resilienceModel";

export { useDesktopAccountRecoveryController } from "./shell/useDesktopAccountRecoveryController";
export { useDesktopWebUpdateController } from "./shell/useDesktopWebUpdateController";
export {
  shellActionBinding,
  resolveShellAction,
  type ShellActionInputs,
  type ShellActionKey,
} from "./shell/shellActionBindings";
