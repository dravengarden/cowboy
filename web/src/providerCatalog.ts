import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { ProviderCatalogResponse } from "@cowboy/provider-ui";
import type { OptionCacheImpactPolicy } from "./cacheMetricsApi";
import {
  loadProviderCatalog,
  peekCacheImpactPolicy,
  peekProviderCatalog,
  subscribeProviderCatalog,
} from "./providerCatalogRegistry";

export {
  currentProviderEntry,
  exactProviderEntry,
  joinProviderInstallations,
  latestProviderEntries,
  loadProviderCatalog,
  peekCacheImpactPolicy,
  providerEntryForIdentity,
  providerAuthenticationExecutorEntry,
  providerPresentationEntry,
  serviceAuthenticationProviderEntries,
  syncCacheImpactPolicy,
} from "./providerCatalogRegistry";

export function useCacheImpactPolicy(): OptionCacheImpactPolicy | null {
  return useSyncExternalStore(
    subscribeProviderCatalog,
    peekCacheImpactPolicy,
    () => null,
  );
}

export function useProviderCatalog(enabled = true): {
  catalog: ProviderCatalogResponse | null;
  error: string;
  refresh: () => Promise<void>;
} {
  const [, rerender] = useState(0);
  const [error, setError] = useState("");
  const refresh = useCallback(async (): Promise<void> => {
    try {
      await loadProviderCatalog(true);
      setError("");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not load Providers",
      );
    }
  }, []);
  useEffect(() => {
    if (!enabled) return undefined;
    const unsubscribe = subscribeProviderCatalog(() =>
      rerender((value) => value + 1)
    );
    void loadProviderCatalog().catch((cause: unknown) => {
      setError(
        cause instanceof Error ? cause.message : "Could not load Providers",
      );
    });
    return unsubscribe;
  }, [enabled]);
  return { catalog: peekProviderCatalog(), error, refresh };
}
