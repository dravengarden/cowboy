import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  createProviderAuthenticationOwner,
  type ProviderAuthenticationOwner,
} from "./providerAuthenticationOwner";
import {
  createProviderUninstallOwner,
  type ProviderUninstallOwner,
} from "./providerUninstallOwner";

type AuthenticationPorts = Parameters<typeof createProviderAuthenticationOwner>[0];
const empty = Object.freeze({ value: null, busy: null, error: "" });
const emptySnapshot = () => empty;
const noSubscribe = () => () => {};

/** Construct only at committed mount. StrictMode cleanup/replay creates a
 * fresh owner; speculative rendering never retires a live dialog or runs
 * a request. Production management owns Service authentication only. */
export function useProviderAuthenticationDialog(ports: AuthenticationPorts) {
  const [initialPorts] = useState(() => ports);
  const [owner, setOwner] = useState<ProviderAuthenticationOwner>();
  useLayoutEffect(() => {
    const next = createProviderAuthenticationOwner(initialPorts);
    setOwner(next);
    return () => {
      void next.dispose().catch(() => {});
    };
  }, [initialPorts]);
  const authentication = useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.snapshot ?? emptySnapshot,
    emptySnapshot,
  );
  return { owner, authentication };
}

/** Retain the committed-owner integration harness for lower-level receipt
 * conformance. Only providerManagementBrowserConformance mounts this;
 * Settings does not construct an uninstall owner or expose its effects. */
export function useProviderManagementDialogs(ports: AuthenticationPorts) {
  const { owner: authenticationOwner, authentication } = useProviderAuthenticationDialog(ports);
  const [fetchPort] = useState(() => ports.fetch);
  const [uninstallOwner, setUninstallOwner] = useState<ProviderUninstallOwner>();
  useLayoutEffect(() => {
    const next = createProviderUninstallOwner(fetchPort);
    setUninstallOwner(next);
    return () => {
      void next.dispose().catch(() => {});
    };
  }, [fetchPort]);
  const uninstall = useSyncExternalStore(
    uninstallOwner?.subscribe ?? noSubscribe,
    uninstallOwner?.snapshot ?? emptySnapshot,
    emptySnapshot,
  );
  const owners = useMemo(
    () =>
      authenticationOwner && uninstallOwner
        ? { authentication: authenticationOwner, uninstall: uninstallOwner }
        : undefined,
    [authenticationOwner, uninstallOwner],
  );
  return { owners, authentication, uninstall };
}
