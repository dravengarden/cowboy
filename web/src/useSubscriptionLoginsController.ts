import { apiFetchJson } from "./api/httpClient";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchProviderAccountLoginsPageRaw } from "./api/providerApi";
import { productSessionSignal } from "./productSessionEnd";
import { productSyncPrincipal } from "./productSyncIdentity";
import { useStoreSelector } from "./store";
import type { LoginScope } from "./subscriptionLoginController";

export interface SubscriptionLoginRow {
  request_id: string;
  account_id: string;
  provider_id: string;
  machine_id: string;
  status: string;
  cancel_requested: boolean;
  /** The Machine now runs another Provider release; this login no longer admits sessions there. */
  outdated?: { signed_in_version: string; installed_version: string };
  /** Advisory renewal observation: credentials on this Machine expired or were rejected. */
  renewal_required?: { reason: string };
}

export interface SubscriptionLoginsPage {
  logins: SubscriptionLoginRow[];
  next_after_machine: string | null;
}

export const isSubscriptionLoginOutdated = (login: SubscriptionLoginRow): boolean =>
  login.status === "completed" && Boolean(login.outdated);

export const isSubscriptionLoginRenewalRequired = (login: SubscriptionLoginRow): boolean =>
  login.status === "completed" &&
  !isSubscriptionLoginOutdated(login) &&
  Boolean(login.renewal_required);

export const needsSubscriptionReSignIn = (login: SubscriptionLoginRow): boolean =>
  isSubscriptionLoginOutdated(login) || isSubscriptionLoginRenewalRequired(login);

export function subscriptionLoginsPage(
  value: unknown,
  scope: LoginScope,
  after = "",
): SubscriptionLoginsPage {
  const body = value as
    | (SubscriptionLoginsPage & { account_id: string; provider_id: string })
    | null;
  const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,512}$/.test(v);
  if (
    !body ||
    body.account_id !== scope.account ||
    body.provider_id !== scope.provider ||
    !Array.isArray(body.logins) ||
    body.logins.length > 50 ||
    !(body.next_after_machine === null || id(body.next_after_machine))
  ) {
    throw new Error("Invalid login list.");
  }
  let previous = after;
  for (const login of body.logins) {
    if (
      !login ||
      login.account_id !== scope.account ||
      login.provider_id !== scope.provider ||
      !id(login.request_id) ||
      !id(login.machine_id) ||
      login.machine_id <= previous ||
      typeof login.status !== "string" ||
      typeof login.cancel_requested !== "boolean" ||
      (login.renewal_required !== undefined &&
        (typeof login.renewal_required !== "object" ||
          login.renewal_required === null ||
          Array.isArray(login.renewal_required) ||
          typeof login.renewal_required.reason !== "string" ||
          login.renewal_required.reason.length === 0))
    ) {
      throw new Error("Login list does not match this account.");
    }
    previous = login.machine_id;
  }
  if (
    body.next_after_machine !== null &&
    (body.logins.length === 0 || body.next_after_machine !== previous)
  ) {
    throw new Error("Invalid login cursor.");
  }
  return { logins: body.logins, next_after_machine: body.next_after_machine };
}

export function useSubscriptionLoginsController(scope: LoginScope) {
  const machines = useStoreSelector((state) => state.machines);
  const connected = useStoreSelector((state) => state.connected);
  const [page, setPage] = useState<SubscriptionLoginsPage>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const inFlight = useRef<number | null>(null);
  const activeAbort = useRef<AbortController | null>(null);
  const queuedReload = useRef(false);
  const wasConnected = useRef(connected);
  const load = useCallback(
    async (after = "") => {
      if (!after && inFlight.current !== null && inFlight.current === sequence.current) {
        queuedReload.current = true;
        return;
      }
      activeAbort.current?.abort();
      const abort = new AbortController();
      activeAbort.current = abort;
      const current = ++sequence.current;
      if (!after) inFlight.current = current;
      setBusy(true);
      setError("");
      try {
        const response = await fetchProviderAccountLoginsPageRaw(
          scope.account,
          after,
          AbortSignal.any([abort.signal, productSessionSignal()]),
        );
        if (!response.ok) throw new Error("Could not load sign-ins.");
        const next = subscriptionLoginsPage(await apiFetchJson(response), scope, after);
        if (
          sequence.current === current &&
          !abort.signal.aborted &&
          productSyncPrincipal() === scope.owner &&
          !productSessionSignal().aborted
        ) {
          setPage((old) => ({
            logins: after ? [...(old?.logins ?? []), ...next.logins] : next.logins,
            next_after_machine: next.next_after_machine,
          }));
        }
      } catch {
        if (sequence.current === current && !abort.signal.aborted) {
          setError("Sign-in status is unavailable. Refresh to check again.");
        }
      } finally {
        if (inFlight.current === current) inFlight.current = null;
        if (activeAbort.current === abort) activeAbort.current = null;
        if (sequence.current === current) {
          setBusy(false);
          if (!after && queuedReload.current) {
            queuedReload.current = false;
            void load();
          }
        }
      }
    },
    [scope.account, scope.dataset, scope.owner, scope.provider],
  );
  useEffect(() => {
    void load();
    const onUsageChanged = (event: Event) => {
      if (
        (event as CustomEvent<string>).detail === scope.owner &&
        productSyncPrincipal() === scope.owner &&
        !productSessionSignal().aborted
      ) {
        void load();
      }
    };
    window.addEventListener("cowboy:account-usage-changed", onUsageChanged);
    return () => {
      window.removeEventListener("cowboy:account-usage-changed", onUsageChanged);
      activeAbort.current?.abort();
      activeAbort.current = null;
      inFlight.current = null;
      queuedReload.current = false;
      ++sequence.current;
    };
  }, [load, scope.owner]);
  useEffect(() => {
    if (connected && !wasConnected.current) {
      void load();
    }
    wasConnected.current = connected;
  }, [connected, load]);

  return { machines, page, error, busy, load };
}
