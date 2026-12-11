import { apiFetchJson } from "./api/httpClient";
import { useEffect, useState } from "react";
import { fetchProviderAccountsRaw } from "./api/providerApi";
import { signalBootReady } from "./bootSnapshot";
import { productSessionSignal } from "./productSessionEnd";
import { productSyncPrincipal } from "./productSyncIdentity";
import { validSubscriptionSnapshot } from "./SubscriptionManagement";
import type { LoginScope } from "./subscriptionLoginController";
import { subscriptionSignInLink } from "./subscriptionSignInLink";

export interface HandoffAccount {
  scope: LoginScope;
  label: string;
  loginAllowed: boolean;
}

export function useSubscriptionSignInHandoff(hash: string) {
  const [account, setAccount] = useState<HandoffAccount>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const reference = subscriptionSignInLink(hash);
  const accountId = reference?.account;
  useEffect(() => signalBootReady(), []);
  useEffect(() => {
    const owner = productSyncPrincipal();
    const abort = new AbortController();
    setAccount(undefined);
    setError("");
    void (async () => {
      try {
        if (!owner || !accountId) throw new Error("Invalid sign-in reference.");
        const response = await fetchProviderAccountsRaw(
          AbortSignal.any([abort.signal, productSessionSignal()]),
        );
        if (!response.ok) {
          throw new Error("Could not load this subscription. Check your Matrix login and retry.");
        }
        const value: unknown = await apiFetchJson(response);
        if (!validSubscriptionSnapshot(value, owner)) {
          throw new Error("Could not verify the subscription owner.");
        }
        const found = value.registry.accounts.find((entry) => entry.id === accountId);
        if (!found) {
          throw new Error("This subscription is not available to the current Matrix account.");
        }
        if (
          !abort.signal.aborted &&
          !productSessionSignal().aborted &&
          productSyncPrincipal() === owner
        ) {
          setAccount({
            label: found.label,
            loginAllowed: found.enabled && !found.revoking,
            scope: {
              owner,
              dataset: value.dataset.dataset_id,
              account: found.id,
              provider: found.provider_id,
            },
          });
        }
      } catch (cause) {
        if (!abort.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Could not load sign-in.");
        }
      }
    })();
    return () => abort.abort();
  }, [accountId, attempt]);

  return {
    account,
    reference,
    error,
    retry: () => setAttempt((value) => value + 1),
  };
}
