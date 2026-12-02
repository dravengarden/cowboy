import {
  type EffectCapability,
  type MachineProviderInventory,
  type ProviderAuthenticationStatus,
  type ProviderCatalogEntry,
  type ProviderHostContext,
  resolveProviderAuthenticationPresentation,
} from "@cowboy/provider-ui";
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import { Fragment, type ReactNode } from "react";
import { PluginLifecycleHistory } from "../PluginLifecycleHistory.tsx";
import { providerAccountCardSx } from "../ProviderAccountIdentity";
import type { ProviderMachine, ProviderManagementStatusTone } from "../ProviderManagement";
import { ProviderSurface } from "../ProviderSurface";
import type { joinProviderInstallations } from "../providerCatalog";
type ProviderInstallationCatalogJoin = ReturnType<typeof joinProviderInstallations>[number];
import type { ProviderUiObservation } from "../providerUiOwner";
import type { SubscriptionCards } from "../SubscriptionManagement";
import {
  ProviderManagementCard,
  ProviderManagementIdentity,
  ProviderManagementLifecycleSurface,
  providerCredentialTitle,
} from "./ProviderManagementCards";
import {
  authenticationCopy,
  machineCredentialLabel,
  providerHost,
  providerInstallationSummary,
  providerServiceHost,
  serviceAuthenticationLabel,
} from "./providerManagementCopy";

const UNPUBLISHED_RELEASE_EFFECTS: ReadonlySet<EffectCapability> = new Set([
  "install_on_machine",
  "upgrade_on_machine",
]);
const UNPUBLISHED_AUTH_EFFECTS: ReadonlySet<EffectCapability> = new Set([
  "begin_service_authentication",
]);
const SERVICE_MANAGED_EFFECTS: ReadonlySet<EffectCapability> = new Set([
  "install_on_machine",
  "upgrade_on_machine",
  "request_uninstall_plan",
]);

export interface ProviderManagementRowModel {
  providerId: string;
  latestEntry: ProviderCatalogEntry | undefined;
  latestCompatibleEntry: ProviderCatalogEntry | undefined;
  latestCompatibility: ProviderInstallationCatalogJoin["latestCompatibility"];
  installed: MachineProviderInventory | undefined;
  installedEntry: ProviderCatalogEntry | undefined;
}

export interface ProviderRowCardProps {
  row: ProviderManagementRowModel;
  scope: "service" | "machine";
  machine: ProviderMachine | undefined;
  embedded: boolean;
  accounts: SubscriptionCards | undefined;
  errors: Record<string, string>;
  latestEntries: readonly ProviderCatalogEntry[];
  serviceCredentialGroups: readonly {
    authenticationScope: string;
    entries: readonly [ProviderCatalogEntry, ...ProviderCatalogEntry[]];
  }[];
  expandedCredentialScopes: ReadonlySet<string>;
  authenticationForEntry: (entry: ProviderCatalogEntry) => ProviderAuthenticationStatus | undefined;
  onToggleCredentialScope: (authenticationScope: string) => void;
  onRunEffect: (
    entry: ProviderCatalogEntry,
    installed: MachineProviderInventory | undefined,
    effect: { capability: EffectCapability },
    observation?: ProviderUiObservation,
  ) => Promise<void>;
  onRequestUninstallPlan: (providerId: string) => Promise<void>;
  onRowError: (providerId: string, message: string) => void;
}

function ProviderMissingCatalogCard({
  providerId,
  installed,
  latestCompatibleEntry,
  latestCompatibility,
  operationError,
  onUpgrade,
  onUninstall,
}: {
  providerId: string;
  installed: MachineProviderInventory;
  latestCompatibleEntry: ProviderCatalogEntry | undefined;
  latestCompatibility: ProviderInstallationCatalogJoin["latestCompatibility"];
  operationError: string | undefined;
  onUpgrade: (entry: ProviderCatalogEntry) => void;
  onUninstall: () => void;
}): React.JSX.Element {
  const canUpgrade =
    latestCompatibleEntry?.release_state === "ready" &&
    latestCompatibleEntry.artifact_digest !== null &&
    latestCompatibleEntry.artifact_digest !== installed.generation_digest;
  return (
    <ProviderManagementCard
      pluginId={providerId}
      pluginVersion={installed.provider_version}
      artifactDigest={installed.generation_digest}
    >
      <Paper variant="outlined" sx={{ p: 1.25, minWidth: 0, borderRadius: 1.25 }}>
        <Stack spacing={1.1}>
          <Typography variant="subtitle1" fontWeight={700}>
            {providerId}
          </Typography>
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
            <Chip
              size="small"
              variant="outlined"
              color="warning"
              label={`Machine ${installed.provider_version}`}
            />
            <Chip size="small" variant="outlined" label={installed.state} />
          </Stack>
          <Alert severity="warning">
            {operationError ||
              latestCompatibility?.detail ||
              "The exact installed Provider package is missing from the Service Catalog. Cowboy will not render a different release's UI."}
          </Alert>
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            Installed generation: {installed.generation_digest}
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {canUpgrade && latestCompatibleEntry ? (
              <Button variant="contained" onClick={() => onUpgrade(latestCompatibleEntry)}>
                Upgrade to trusted {latestCompatibleEntry.provider_version}
              </Button>
            ) : null}
            <Button color="error" variant="outlined" onClick={onUninstall}>
              Uninstall…
            </Button>
          </Stack>
        </Stack>
      </Paper>
    </ProviderManagementCard>
  );
}

function renderLifecycleSurface({
  scope,
  machineId,
  entry,
  operationEntry,
  installed,
  host,
  blockedCapabilities,
  onRunEffect,
}: {
  scope: "service" | "machine";
  machineId: string | undefined;
  entry: ProviderCatalogEntry;
  operationEntry: ProviderCatalogEntry;
  installed: MachineProviderInventory | undefined;
  host: ProviderHostContext;
  blockedCapabilities: ReadonlySet<EffectCapability> | undefined;
  onRunEffect: ProviderRowCardProps["onRunEffect"];
}): ReactNode {
  const artifactProps =
    entry.artifact_digest === null
      ? {}
      : {
          providerVersion: entry.provider_version,
          artifactDigest: entry.artifact_digest,
        };
  if (scope === "service") {
    if (!entry.manifest.authentication.required) return null;
    return (
      <ProviderManagementLifecycleSurface
        ownerKey={JSON.stringify([
          scope,
          entry.authentication_scope,
          operationEntry.provider_id,
          operationEntry.provider_version,
          operationEntry.artifact_digest,
        ])}
        providerId={entry.provider_id}
        {...artifactProps}
        manifest={entry.manifest}
        slot="setup"
        host={host}
        blockedCapabilities={blockedCapabilities}
        onEffect={(effect, observation) =>
          onRunEffect(operationEntry, undefined, effect, observation)
        }
      />
    );
  }
  return !installed ? (
    <ProviderManagementLifecycleSurface
      ownerKey={JSON.stringify([
        scope,
        machineId,
        operationEntry.provider_id,
        operationEntry.provider_version,
        operationEntry.artifact_digest,
      ])}
      providerId={entry.provider_id}
      {...artifactProps}
      manifest={entry.manifest}
      slot="empty"
      host={host}
      blockedCapabilities={blockedCapabilities}
      onEffect={(effect, observation) =>
        onRunEffect(operationEntry, installed, effect, observation)
      }
    />
  ) : (
    <ProviderManagementLifecycleSurface
      ownerKey={JSON.stringify([
        scope,
        machineId,
        operationEntry.provider_id,
        operationEntry.provider_version,
        operationEntry.artifact_digest,
      ])}
      providerId={entry.provider_id}
      {...artifactProps}
      manifest={entry.manifest}
      slot="settings"
      host={host}
      blockedCapabilities={blockedCapabilities}
      onEffect={(effect, observation) =>
        onRunEffect(operationEntry, installed, effect, observation)
      }
    />
  );
}

const embeddedSessionActionsSx = {
  "& .MuiButton-root": {
    width: "100%",
    minHeight: 44,
    justifyContent: "center",
    px: 1.5,
    borderRadius: 1,
    textTransform: "none",
    fontWeight: 650,
    letterSpacing: 0,
    boxShadow: "none",
  },
  "& .MuiButton-contained": {
    bgcolor: "transparent",
    color: "primary.main",
    border: "1px solid",
    borderColor: "divider",
    "&:hover": { bgcolor: "action.hover" },
  },
  "& .MuiStack-root, & .MuiBox-root": { width: "100%" },
} as const;

function resolveManagementStatus({
  scope,
  machine,
  entry,
  latestEntry,
  latestCompatibleEntry,
  latestCompatibility,
  installed,
  auth,
  authPresentation,
  latestEntries,
}: {
  scope: "service" | "machine";
  machine: ProviderMachine | undefined;
  entry: ProviderCatalogEntry;
  latestEntry: ProviderCatalogEntry;
  latestCompatibleEntry: ProviderCatalogEntry | undefined;
  latestCompatibility: ProviderInstallationCatalogJoin["latestCompatibility"];
  installed: MachineProviderInventory | undefined;
  auth: ProviderAuthenticationStatus | undefined;
  authPresentation: ReturnType<typeof resolveProviderAuthenticationPresentation>;
  latestEntries: readonly ProviderCatalogEntry[];
}): { managementStatus: string; managementStatusTone: ProviderManagementStatusTone } {
  const machineManagementStatus =
    scope === "machine"
      ? providerInstallationSummary(
          installed,
          latestCompatibleEntry,
          latestEntry,
          latestCompatibility?.detail,
        )
      : "";
  const managementStatus =
    scope === "service"
      ? entry.manifest.authentication.required
        ? (serviceAuthenticationLabel(
            auth,
            authPresentation,
            latestEntries.filter((c) => c.authentication_scope === entry.authentication_scope)
              .length > 1,
          ).split(" · ")[0] ?? authenticationCopy(authPresentation).empty)
        : "no sign-in"
      : machine?.plugin_lifecycle === "managed" && machineManagementStatus === "update available"
        ? "Service update available"
        : machineManagementStatus;
  const managementStatusTone: ProviderManagementStatusTone =
    scope === "service"
      ? !entry.manifest.authentication.required || auth?.authentication_state === "ready"
        ? "success"
        : "warning"
      : managementStatus === "active"
        ? "success"
        : managementStatus === "update available" || managementStatus === "Service update available"
          ? "warning"
          : "default";
  return { managementStatus, managementStatusTone };
}

function resolveRowPresentation(props: ProviderRowCardProps) {
  const { row, scope, machine, errors, latestEntries, serviceCredentialGroups, accounts } = props;
  const { latestEntry, latestCompatibleEntry, latestCompatibility, installed, installedEntry } =
    row;
  if (!latestEntry) return null;
  const operationEntry = latestCompatibleEntry ?? latestEntry;
  const entry = installedEntry ?? operationEntry;
  const auth = props.authenticationForEntry(entry);
  const authPresentation = resolveProviderAuthenticationPresentation(entry.manifest.authentication);
  const error = errors[entry.provider_id] || "";
  const releaseError =
    operationEntry.release_state === "ready"
      ? ""
      : operationEntry.release_detail || "Provider release unavailable";
  const surfaceError = error || (scope === "machine" ? releaseError : "");
  const host =
    scope === "service" || !machine
      ? providerServiceHost(entry, auth, error)
      : providerHost(entry, latestCompatibleEntry, installed, auth, machine, surfaceError);
  const releaseReady =
    operationEntry.release_state === "ready" &&
    operationEntry.artifact_digest !== null &&
    (scope === "service" || latestCompatibleEntry !== undefined);
  const { managementStatus, managementStatusTone } = resolveManagementStatus({
    scope,
    machine,
    entry,
    latestEntry,
    latestCompatibleEntry,
    latestCompatibility,
    installed,
    auth,
    authPresentation,
    latestEntries,
  });
  const credentialGroup =
    scope === "service"
      ? serviceCredentialGroups.find((g) => g.authenticationScope === entry.authentication_scope)
      : undefined;
  const credentialEntries = credentialGroup?.entries ?? [entry];
  const readyCredential =
    scope === "service" &&
    entry.manifest.authentication.required &&
    auth?.authentication_state === "ready";
  const credentialManagementOpen =
    (readyCredential || Boolean(accounts)) &&
    props.expandedCredentialScopes.has(entry.authentication_scope);
  const blockedCapabilities: ReadonlySet<EffectCapability> | undefined =
    scope === "machine" && machine?.plugin_lifecycle === "managed"
      ? SERVICE_MANAGED_EFFECTS
      : releaseReady
        ? undefined
        : scope === "service"
          ? UNPUBLISHED_AUTH_EFFECTS
          : UNPUBLISHED_RELEASE_EFFECTS;

  return {
    operationEntry,
    entry,
    authPresentation,
    surfaceError,
    host,
    managementStatus,
    managementStatusTone,
    credentialGroup,
    credentialEntries,
    sharedCredential: credentialEntries.length > 1,
    readyCredential,
    credentialManagementOpen,
    blockedCapabilities,
  };
}

export function ProviderRowCard(props: ProviderRowCardProps): React.JSX.Element | null {
  const { row, scope, machine, embedded, accounts, errors } = props;
  const { providerId, latestCompatibleEntry, latestCompatibility, installed, installedEntry } = row;

  if (scope === "machine" && installed && !installedEntry) {
    return (
      <ProviderMissingCatalogCard
        providerId={providerId}
        installed={installed}
        latestCompatibleEntry={latestCompatibleEntry}
        latestCompatibility={latestCompatibility}
        operationError={errors[providerId]}
        onUpgrade={(target) =>
          void props
            .onRunEffect(target, installed, { capability: "upgrade_on_machine" })
            .catch(() => undefined)
        }
        onUninstall={() =>
          void props.onRequestUninstallPlan(providerId).catch((cause: unknown) => {
            props.onRowError(
              providerId,
              cause instanceof Error ? cause.message : "Could not prepare Provider uninstall",
            );
          })
        }
      />
    );
  }

  const presentation = resolveRowPresentation(props);
  if (!presentation) return null;
  const {
    operationEntry,
    entry,
    authPresentation,
    surfaceError,
    host,
    managementStatus,
    managementStatusTone,
    credentialGroup,
    credentialEntries,
    sharedCredential,
    readyCredential,
    credentialManagementOpen,
    blockedCapabilities,
  } = presentation;

  const lifecycleSurface = renderLifecycleSurface({
    scope,
    machineId: machine?.id,
    entry,
    operationEntry,
    installed,
    host,
    blockedCapabilities,
    onRunEffect: props.onRunEffect,
  });

  const identityActions =
    readyCredential || accounts ? (
      <Button
        size="small"
        variant={credentialManagementOpen || accounts ? "text" : "outlined"}
        aria-expanded={credentialManagementOpen}
        aria-controls={`provider-credential-management-${entry.authentication_scope}`}
        onClick={() => props.onToggleCredentialScope(entry.authentication_scope)}
      >
        {credentialManagementOpen ? "Done" : "Manage"}
      </Button>
    ) : (
      lifecycleSurface
    );

  return (
    <Fragment>
      <ProviderManagementCard
        pluginId={entry.provider_id}
        {...(entry.artifact_digest === null
          ? {}
          : {
              pluginVersion: entry.provider_version,
              artifactDigest: entry.artifact_digest,
            })}
      >
        <Paper
          variant="outlined"
          sx={embedded ? { ...providerAccountCardSx, p: 0, border: 0 } : providerAccountCardSx}
          data-provider-management-card
          data-provider-credential-card={scope === "service" ? "true" : undefined}
        >
          <Stack spacing={1}>
            {embedded ? (
              <Box data-provider-session-actions sx={embeddedSessionActionsSx}>
                {lifecycleSurface}
              </Box>
            ) : (
              <>
                <ProviderManagementIdentity
                  manifest={entry.manifest}
                  providerId={entry.provider_id}
                  version={host.provider_version}
                  statusLabel={managementStatus}
                  statusTone={managementStatusTone}
                  actions={identityActions}
                  title={
                    credentialGroup
                      ? providerCredentialTitle(credentialGroup.entries)
                      : entry.manifest.display.name
                  }
                  summary={accounts ? entry.manifest.display.name : entry.manifest.display.summary}
                  accountSurface={Boolean(accounts)}
                  expanded={credentialManagementOpen}
                  consumers={sharedCredential ? credentialEntries : []}
                />
                {credentialManagementOpen ? (
                  <Box
                    id={`provider-credential-management-${entry.authentication_scope}`}
                    data-provider-credential-management
                    sx={{ pl: { xs: 0, sm: 5.25 } }}
                  >
                    <Stack spacing={1}>{lifecycleSurface}</Stack>
                  </Box>
                ) : null}
              </>
            )}
            {scope === "machine" && installed && entry.manifest.authentication.required ? (
              <Box sx={{ pl: 6 }}>
                <Chip
                  size="small"
                  variant="outlined"
                  label={machineCredentialLabel(installed.materialization_state, authPresentation)}
                  color={installed.materialization_state === "current" ? "success" : "warning"}
                />
              </Box>
            ) : null}
            {scope === "machine" &&
            latestCompatibility &&
            (!latestCompatibleEntry ||
              latestCompatibleEntry.artifact_digest === installed?.generation_digest) ? (
              <Alert severity="warning">{latestCompatibility.detail}</Alert>
            ) : null}
            {surfaceError ? (
              <ProviderSurface manifest={entry.manifest} slot="error" host={host} />
            ) : null}
            {scope === "machine" && machine && (
              <PluginLifecycleHistory machine={machine.id} plugin={entry.provider_id} />
            )}
          </Stack>
        </Paper>
      </ProviderManagementCard>
      {accounts?.named
        .filter((card) =>
          credentialEntries.some((provider) => provider.provider_id === card.provider),
        )
        .map((card) => card.content)}
    </Fragment>
  );
}
