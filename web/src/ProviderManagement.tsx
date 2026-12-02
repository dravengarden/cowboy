import {
  type EffectCapability,
  type MachineProviderInventory,
  type PluginContractInventory,
  type ProviderAuthenticationStatus,
  type ProviderCatalogEntry,
  type ProviderContractInventory,
  projectAgentPluginInventory,
  resolveProviderAuthenticationPresentation,
} from "@cowboy/provider-ui";
import { Alert, Box, Chip, Stack, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { withoutNamedOnly } from "./accountControls.ts";
import { copyText } from "./clipboard";
import { isNativeShell } from "./nativeShell";
import {
  closeAuthenticationBrowser,
  hasNativeAuthenticationBrowser,
  openAuthenticationUrl,
} from "./openExternal";
import { createPluginInstallRequest } from "./pluginInstallation.ts";
import {
  providerAuthenticationCompleted,
  providerAuthenticationPromoting,
} from "./providerAuthenticationFlow.ts";
import { groupProviderAuthentications } from "./providerAuthenticationGroups.ts";
import { namedOnlyPlacement, sortByProviderCardOrder } from "./providerCardOrder.ts";
import {
  joinProviderInstallations,
  latestProviderEntries,
  loadProviderCatalog,
  providerAuthenticationExecutorEntry,
  serviceAuthenticationProviderEntries,
  useProviderCatalog,
} from "./providerCatalog";
import { expectProviderResponse as expectSuccess } from "./providerDialogOwner";
import { ProviderAuthenticationDialog } from "./providerManagement/ProviderAuthenticationDialog";
import { providerCredentialTitle } from "./providerManagement/ProviderManagementCards";
import { assertUnhandled, authenticationCopy } from "./providerManagement/providerManagementCopy";
import { ProviderRowCard } from "./providerManagement/ProviderRowCard";
import { ProviderUninstallSheet } from "./providerManagement/ProviderUninstallSheet";
import type { ProviderUiObservation } from "./providerUiOwner";
import { useServiceSignInBrowser } from "./ServiceSignInPage";
import { type SubscriptionCards, SubscriptionManagement } from "./SubscriptionManagement";
import {
  RETIRED_SESSION_GUIDANCE,
  retiredDefaultProvider,
  useSubscriptionAccounts,
} from "./subscriptionAccounts";
import { useProviderManagementDialogs } from "./useProviderManagementDialogs";
import { useReliableTouchTap } from "./useReliableTouchTap";

export interface ProviderMachine {
  id: string;
  display_name: string;
  platform: "linux" | "macos";
  architecture: "x86_64" | "aarch64";
  status: string;
  schedulable: boolean;
  /** Absent on a daemon that predates Service-side Plugin membership. */
  plugin_lifecycle?: "manual" | "managed";
  plugins: readonly unknown[];
  provider_contracts?: ProviderContractInventory;
  plugin_contracts?: PluginContractInventory;
}

type ProviderManagementProps =
  | {
      scope: "service";
      accounts?: SubscriptionCards;
      machine?: never;
      focusProviderId?: string | undefined;
      autoBeginAuthentication?: boolean;
      authenticationRequestId?: number | undefined;
      embedded?: boolean;
    }
  | {
      scope: "machine";
      accounts?: never;
      machine: ProviderMachine;
      focusProviderId?: string | undefined;
      autoBeginAuthentication?: boolean;
      authenticationRequestId?: number | undefined;
      embedded?: boolean;
    };

export function ProviderAuthenticationManagement({
  focusProviderId,
  autoBeginAuthentication = false,
  authenticationRequestId,
}: {
  focusProviderId?: string | undefined;
  autoBeginAuthentication?: boolean | undefined;
  authenticationRequestId?: number | undefined;
} = {}): React.JSX.Element {
  return (
    <SubscriptionManagement
      renderAccounts={(accounts) => (
        <ProviderManagement
          scope="service"
          accounts={accounts}
          focusProviderId={focusProviderId}
          autoBeginAuthentication={autoBeginAuthentication}
          authenticationRequestId={authenticationRequestId}
        />
      )}
    />
  );
}

/** Session-sheet slice of Service authentication. Settings keeps the full
 *  catalog; this mounts only the current session's Provider and its sign-in
 *  flow. */
export function SessionProviderAccess({ providerId }: { providerId: string }): React.JSX.Element {
  const { data, error } = useSubscriptionAccounts();
  // A retired legacy card has no Service sign-in: its session continues in a new agent.
  if (!data && !error)
    return (
      <Typography variant="caption" color="text.secondary">
        Checking this session’s account…
      </Typography>
    );
  if (retiredDefaultProvider(data, providerId))
    return (
      <Alert severity="info" data-retired-session-account>
        {RETIRED_SESSION_GUIDANCE}
      </Alert>
    );
  return <ProviderManagement scope="service" focusProviderId={providerId} embedded />;
}

export function MachineProviderManagement({
  machine,
}: {
  machine: ProviderMachine;
}): React.JSX.Element {
  return <ProviderManagement key={machine.id} scope="machine" machine={machine} />;
}

export type ProviderManagementStatusTone = "default" | "success" | "warning";

/** Project Service and installation facts into the shared account layout. */
export {
  ProviderManagementCard,
  ProviderManagementIdentity,
  ProviderManagementLifecycleSurface,
} from "./providerManagement/ProviderManagementCards";

function ProviderManagement({
  scope,
  machine,
  focusProviderId,
  autoBeginAuthentication = false,
  authenticationRequestId,
  embedded = false,
  accounts,
}: ProviderManagementProps): React.JSX.Element {
  const { catalog, error: catalogError, refresh: refreshCatalog } = useProviderCatalog();
  const inventory = useMemo<MachineProviderInventory[]>(
    () => (scope === "machine" ? projectAgentPluginInventory(machine.plugins) : []),
    [machine?.plugins, scope],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { owners, authentication, uninstall } = useProviderManagementDialogs({
    fetch: (url, init) => fetch(url, init),
    executor: async (provider, method) =>
      providerAuthenticationExecutorEntry(
        await loadProviderCatalog(true),
        provider,
        method,
        scope === "machine" ? machine.id : undefined,
      ),
    refresh: () => loadProviderCatalog(true),
    closeBrowser: () => closeAuthenticationBrowser(),
    copy: (code) => copyText(code),
  });
  const flow = authentication.value?.flow ?? null;
  const loginInput = authentication.value?.input ?? "";
  const authenticationPendingMethod =
    authentication.busy === "start" ? (authentication.value?.pendingMethod ?? "") : "";
  const authenticationError = authentication.error;
  const authenticationClipboardNotice = authentication.value?.clipboardNotice ?? "";
  const uninstallPlan = uninstall.value?.phase === "ready" ? uninstall.value.plan : null;
  const confirmActive = uninstall.value?.phase === "ready" && uninstall.value.confirmActive;
  const consumedAuthenticationRequestId = useRef<number | undefined>(undefined);
  const [expandedCredentialScopes, setExpandedCredentialScopes] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const detailsId =
    scope === "service"
      ? "provider-service-management"
      : `provider-machine-management-${machine?.id ?? "unknown"}`;
  const latestEntries = useMemo(() => latestProviderEntries(catalog?.providers ?? []), [catalog]);
  // A named-only Provider has no Service credential: its accounts are the
  // named cards, and a Service sign-in could only be refused.
  const namedOnly = accounts?.namedOnly.join("\n") ?? "";
  const serviceEntries = useMemo(
    () =>
      withoutNamedOnly(
        serviceAuthenticationProviderEntries(catalog?.providers ?? []),
        namedOnly.split("\n"),
      ),
    [catalog, namedOnly],
  );
  const serviceCredentialGroups = useMemo(
    () => groupProviderAuthentications(serviceEntries),
    [serviceEntries],
  );
  const allProviderRows = useMemo(
    () =>
      sortByProviderCardOrder(
        scope === "machine"
          ? joinProviderInstallations(catalog?.providers ?? [], inventory, {
              platform: machine.platform,
              architecture: machine.architecture,
              ...(machine.provider_contracts
                ? { provider_contracts: machine.provider_contracts }
                : {}),
              ...(machine.plugin_contracts ? { plugin_contracts: machine.plugin_contracts } : {}),
            })
          : serviceCredentialGroups.map((group) => {
              const latestEntry =
                group.entries.find(
                  (entry) => entry.release_state === "ready" && entry.artifact_digest !== null,
                ) ?? group.entries[0];
              return {
                providerId: group.authenticationScope,
                latestEntry,
                latestCompatibleEntry: latestEntry,
                latestCompatibility: undefined,
                installed: undefined,
                installedEntry: undefined,
              };
            }),
        (row) =>
          serviceCredentialGroups
            .find((group) => group.authenticationScope === row.providerId)
            ?.entries.map((entry) => entry.provider_id) ?? [row.providerId],
      ),
    [catalog, inventory, machine, scope, serviceCredentialGroups],
  );
  const providerRows = useMemo(() => {
    if (!focusProviderId) return allProviderRows;
    return allProviderRows.filter((row) => {
      if (row.providerId === focusProviderId) return true;
      if (row.latestEntry?.provider_id === focusProviderId) return true;
      if (row.installedEntry?.provider_id === focusProviderId) return true;
      const group = serviceCredentialGroups.find(
        (candidate) => candidate.authenticationScope === row.latestEntry?.authentication_scope,
      );
      return group?.entries.some((entry) => entry.provider_id === focusProviderId) === true;
    });
  }, [allProviderRows, focusProviderId, serviceCredentialGroups]);
  // Named-only Providers (Antigravity) have no row; their account cards take
  // their place in the deliberate order (providerCardOrder.ts).
  const namedOnlyCards = namedOnlyPlacement(
    providerRows.map((row) => ({
      key: row.providerId,
      providers: serviceCredentialGroups
        .find((group) => group.authenticationScope === row.providerId)
        ?.entries.map((entry) => entry.provider_id) ?? [row.providerId],
    })),
    [
      ...new Set(
        accounts?.named
          .filter(
            (card) =>
              !serviceCredentialGroups.some((group) =>
                group.entries.some((provider) => provider.provider_id === card.provider),
              ),
          )
          .map((card) => card.provider),
      ),
    ],
  );
  const namedCards = (providers: readonly string[] = []) =>
    accounts?.named
      .filter((card) => providers.includes(card.provider))
      .map((card) => card.content) ?? [];
  // Unbound catalog declarations are not running publication jobs. Warn only
  // when this screen has no signed runtime to perform the sign-in action.
  const unavailableAuthenticationEntries = providerRows.flatMap((row) =>
    row.latestEntry &&
    (row.latestEntry.release_state !== "ready" || !row.latestEntry.artifact_digest)
      ? [row.latestEntry]
      : [],
  );
  const authentications = useMemo(
    () => new Map((catalog?.authentications ?? []).map((status) => [status.provider_id, status])),
    [catalog],
  );
  const authenticationsByScope = useMemo(
    () =>
      new Map(
        (catalog?.authentications ?? []).map((status) => [status.authentication_scope, status]),
      ),
    [catalog],
  );
  const authenticationForEntry = useCallback(
    (entry: ProviderCatalogEntry): ProviderAuthenticationStatus | undefined =>
      authentications.get(entry.provider_id) ??
      authenticationsByScope.get(entry.authentication_scope),
    [authentications, authenticationsByScope],
  );
  const beginServiceAuthentication = useCallback(
    (entry: ProviderCatalogEntry): void => {
      const credentialEntries = serviceCredentialGroups.find(
        (group) => group.authenticationScope === entry.authentication_scope,
      )?.entries ?? [entry];
      owners?.authentication.open({
        provider: entry,
        sharedProviderNames: credentialEntries.map((candidate) => candidate.manifest.display.name),
        credentialTitle: providerCredentialTitle(credentialEntries),
      });
    },
    [owners, serviceCredentialGroups],
  );
  useEffect(() => {
    if (
      !owners ||
      scope !== "service" ||
      !autoBeginAuthentication ||
      authenticationRequestId === undefined ||
      !focusProviderId ||
      consumedAuthenticationRequestId.current === authenticationRequestId
    )
      return;
    const entry =
      serviceEntries.find((candidate) => candidate.provider_id === focusProviderId) ??
      serviceEntries.find((candidate) => candidate.authentication_scope === focusProviderId);
    if (!entry) {
      return;
    }
    consumedAuthenticationRequestId.current = authenticationRequestId;
    const authentication = authenticationForEntry(entry);
    if (
      !entry.manifest.authentication.required ||
      authentication?.authentication_state === "ready" ||
      authentication?.authentication_state === "authenticating"
    ) {
      return;
    }
    beginServiceAuthentication(entry);
  }, [
    authenticationForEntry,
    authenticationRequestId,
    autoBeginAuthentication,
    beginServiceAuthentication,
    focusProviderId,
    owners,
    scope,
    serviceEntries,
  ]);
  const requestUninstallPlan = async (
    providerId: string,
    observation?: ProviderUiObservation,
  ): Promise<void> => {
    if (scope !== "machine" || !machine) {
      throw new Error("Machine Provider lifecycle is unavailable from Service authentication");
    }
    await owners?.uninstall.prepare(machine.id, providerId, observation);
  };

  const run = async (
    entry: ProviderCatalogEntry,
    installed: MachineProviderInventory | undefined,
    effect: { capability: EffectCapability },
    observation?: ProviderUiObservation,
  ): Promise<void> => {
    setErrors((current) => ({ ...current, [entry.provider_id]: "" }));
    try {
      switch (effect.capability) {
        case "install_on_machine":
        case "upgrade_on_machine": {
          if (scope !== "machine" || !machine) {
            throw new Error(
              "Machine Provider lifecycle is unavailable from Service authentication",
            );
          }
          if (entry.release_state !== "ready" || !entry.artifact_digest) {
            throw new Error(entry.release_detail ?? "No signed runtime release is published");
          }
          const response = await fetch(
            `/api/machines/${encodeURIComponent(machine.id)}/plugins/${encodeURIComponent(
              entry.provider_id,
            )}`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(
                createPluginInstallRequest(entry.provider_version, entry.artifact_digest),
              ),
            },
          );
          await expectSuccess(response, "Provider installation failed");
          return;
        }
        case "begin_service_authentication":
          if (scope !== "service") {
            throw new Error("Provider authentication is managed at Cowboy Service scope");
          }
          beginServiceAuthentication(entry);
          return;
        case "logout_service_authentication": {
          if (scope !== "service") {
            throw new Error("Provider authentication is managed at Cowboy Service scope");
          }
          const copy = authenticationCopy(
            resolveProviderAuthenticationPresentation(entry.manifest.authentication),
          );
          const response = await fetch(
            `/api/plugins/${encodeURIComponent(entry.provider_id)}/auth`,
            {
              method: "DELETE",
            },
          );
          await expectSuccess(response, copy.clearFailed);
          await refreshCatalog();
          return;
        }
        case "request_uninstall_plan": {
          if (!installed) {
            throw new Error("Provider is not installed on this Machine");
          }
          await requestUninstallPlan(entry.provider_id, observation);
          return;
        }
        case "open_external_documentation":
          throw new Error("This Provider did not supply a documentation target");
        default:
          return assertUnhandled(effect.capability);
      }
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "Provider operation failed";
      if (observation?.active !== false) {
        setErrors((current) => ({ ...current, [entry.provider_id]: detail }));
      }
      throw cause;
    }
  };

  const startAuthentication = (method: string) => owners?.authentication.start(method);
  const returnToAuthenticationMethods = () => owners?.authentication.back();
  const cancelAuthentication = () => owners?.authentication.cancel();
  const dismissAuthentication = () => owners?.authentication.dismiss();
  const submitAuthentication = () =>
    owners?.authentication.submit(
      flowCopy?.submitFailed ?? "Could not submit Provider authentication",
    );
  const confirmUninstall = () => owners?.uninstall.confirm();

  const challenge = flow?.events.findLast((event) => event.event === "login_challenge");
  const loginState = flow?.events.findLast((event) => event.event === "login_state");
  const loginSucceeded = providerAuthenticationCompleted(flow?.events ?? []);
  const loginPromoting = providerAuthenticationPromoting(flow?.events ?? []);
  const flowCopy = flow
    ? authenticationCopy(
        resolveProviderAuthenticationPresentation(flow.provider.manifest.authentication),
        flow.sharedProviderNames.length > 1,
      )
    : null;
  const copyAuthenticationCode = () => owners?.authentication.copyCode();
  const signInBrowser = useServiceSignInBrowser(flow?.provider.provider_id);
  const openAuthenticationPage = () => {
    // The device page exists only where no Machine browser serves the card.
    if (signInBrowser?.kind !== "device") return;
    const current = owners?.authentication.snapshot();
    const activeFlow = current?.value?.flow;
    const challenge = activeFlow?.events.findLast((event) => event.event === "login_challenge");
    if (
      !activeFlow ||
      current?.busy ||
      !challenge ||
      providerAuthenticationCompleted(activeFlow.events) ||
      providerAuthenticationPromoting(activeFlow.events)
    )
      return;
    if (isNativeShell() && !hasNativeAuthenticationBrowser()) {
      owners?.authentication.error(
        "Update Cowboy in TestFlight or the App Store, reopen the app, then try sign-in again.",
      );
      return;
    }
    owners?.authentication.error("");
    copyAuthenticationCode();
    openAuthenticationUrl(challenge.verification_url);
  };
  const authenticationPageTap = useReliableTouchTap<HTMLButtonElement>(openAuthenticationPage);
  const authenticationSubmitTap = useReliableTouchTap<HTMLButtonElement>(() => {
    if (!authentication.busy && loginInput.trim()) void submitAuthentication();
  });

  return (
    <Stack
      spacing={1.25}
      data-provider-management-root
      sx={(theme) => ({
        "& .MuiButton-root": {
          borderRadius: 1,
          // Provider actions keep a fixed touch target, but their labels follow
          // the application-wide font-size setting like the surrounding copy.
          fontSize: "0.8125rem",
          fontWeight: 700,
          letterSpacing: "0.035em",
        },
        "& .MuiButton-outlinedPrimary": {
          backgroundColor: alpha(theme.palette.primary.main, 0.055),
          boxShadow: theme.shadows[1],
        },
        "& .MuiButton-outlinedError": {
          backgroundColor: alpha(theme.palette.error.main, 0.045),
          boxShadow: theme.shadows[1],
        },
      })}
    >
      {!embedded && !accounts && (
        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
          <Box>
            <Typography variant="overline" color="text.secondary">
              {scope === "service" ? "Cowboy Service authentication" : "Providers"}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {scope === "service"
                ? "Configure once; encrypted credentials synchronize to every enrolled Machine"
                : machine.plugin_lifecycle === "managed"
                  ? "Plugin membership and updates are managed by Cowboy Service"
                  : "Installed, upgraded, and uninstalled independently on this Machine"}
            </Typography>
          </Box>
          {catalogError ? <Chip size="small" color="error" label="Catalog unavailable" /> : null}
        </Stack>
      )}
      {catalogError ? <Alert severity="error">{catalogError}</Alert> : null}
      {scope === "machine" && machine.plugin_lifecycle === "managed" ? (
        <Alert severity="info" data-service-managed-plugins>
          Updates are applied by Cowboy Service. Lifecycle buttons are hidden because this Machine
          follows its Service declaration.
        </Alert>
      ) : null}
      {!flow && authenticationError ? <Alert severity="error">{authenticationError}</Alert> : null}
      {uninstall.value === null && uninstall.error ? (
        <Alert severity="error">{uninstall.error}</Alert>
      ) : null}
      {scope === "service" && unavailableAuthenticationEntries.length > 0 ? (
        <Alert severity="warning" data-provider-release-warning>
          Sign-in is unavailable for{" "}
          {unavailableAuthenticationEntries.map((entry) => entry.manifest.display.name).join(", ")}{" "}
          because no published runtime is available. Existing credentials stay active.
        </Alert>
      ) : null}
      {!catalog && !catalogError ? (
        <Typography variant="caption">Loading Provider Catalog…</Typography>
      ) : null}
      <Box
        id={detailsId}
        data-provider-management-grid
        sx={{
          display: "grid",
          gridTemplateColumns: embedded
            ? "1fr"
            : "repeat(auto-fit, minmax(min(100%, max(320px, 24rem)), 1fr))",
          alignItems: "start",
          gap: 1,
        }}
      >
        {embedded && providerRows.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Provider details are unavailable.
          </Typography>
        ) : null}
        {providerRows.flatMap((row) => [
          ...namedCards(namedOnlyCards.before.get(row.providerId)),
          <ProviderRowCard
            key={row.providerId}
            row={row}
            scope={scope}
            machine={machine}
            embedded={embedded}
            accounts={accounts}
            errors={errors}
            latestEntries={latestEntries}
            serviceCredentialGroups={serviceCredentialGroups}
            expandedCredentialScopes={expandedCredentialScopes}
            authenticationForEntry={authenticationForEntry}
            onToggleCredentialScope={(authenticationScope) =>
              setExpandedCredentialScopes((current) => {
                const next = new Set(current);
                if (next.has(authenticationScope)) next.delete(authenticationScope);
                else next.add(authenticationScope);
                return next;
              })
            }
            onRunEffect={run}
            onRequestUninstallPlan={requestUninstallPlan}
            onRowError={(providerId, message) =>
              setErrors((current) => ({ ...current, [providerId]: message }))
            }
          />,
        ])}
        {namedCards(namedOnlyCards.trailing)}
      </Box>

      <ProviderAuthenticationDialog
        authentication={authentication}
        owner={owners?.authentication}
        flow={flow}
        loginInput={loginInput}
        authenticationPendingMethod={authenticationPendingMethod}
        authenticationError={authenticationError}
        authenticationClipboardNotice={authenticationClipboardNotice}
        challenge={challenge}
        loginState={loginState}
        loginSucceeded={loginSucceeded}
        loginPromoting={loginPromoting}
        flowCopy={flowCopy}
        signInBrowser={signInBrowser}
        authenticationPageTap={authenticationPageTap}
        authenticationSubmitTap={authenticationSubmitTap}
        onStartAuthentication={startAuthentication}
        onReturnToMethods={returnToAuthenticationMethods}
        onCancelAuthentication={cancelAuthentication}
        onDismissAuthentication={dismissAuthentication}
        copyAuthenticationCode={copyAuthenticationCode}
        onOpenPage={openAuthenticationPage}
      />

      <ProviderUninstallSheet
        uninstall={uninstall}
        uninstallPlan={uninstallPlan}
        confirmActive={confirmActive}
        latestEntries={latestEntries}
        machineDisplayName={machine?.display_name}
        owner={owners?.uninstall}
        onConfirm={confirmUninstall}
      />
    </Stack>
  );
}
