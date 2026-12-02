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
}

export interface SubscriptionLoginsPage {
  logins: SubscriptionLoginRow[];
  next_after_machine: string | null;
}

export const isSubscriptionLoginOutdated = (login: SubscriptionLoginRow): boolean =>
  login.status === "completed" && Boolean(login.outdated);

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
      typeof login.cancel_requested !== "boolean"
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
  const [page, setPage] = useState<SubscriptionLoginsPage>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(
    async (after = "") => {
      const current = ++sequence.current;
      setBusy(true);
      setError("");
      try {
        const response = await fetchProviderAccountLoginsPageRaw(
          scope.account,
          after,
          productSessionSignal(),
        );
        if (!response.ok) throw new Error("Could not load sign-ins.");
        const next = subscriptionLoginsPage(await response.json(), scope, after);
        if (
          sequence.current === current &&
          productSyncPrincipal() === scope.owner &&
          !productSessionSignal().aborted
        ) {
          setPage((old) => ({
            logins: after ? [...(old?.logins ?? []), ...next.logins] : next.logins,
            next_after_machine: next.next_after_machine,
          }));
        }
      } catch {
        if (sequence.current === current) {
          setError("Sign-in status is unavailable. Refresh to check again.");
        }
      } finally {
        if (sequence.current === current) setBusy(false);
      }
    },
    [scope.account, scope.dataset, scope.owner, scope.provider],
  );
  useEffect(() => {
    void load();
    return () => {
      ++sequence.current;
    };
  }, [load]);

  return { machines, page, error, busy, load };
}
