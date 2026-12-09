import {
  type EffectCapability,
  type MachineProviderInventory,
  type ProviderAuthenticationStatus,
  type ProviderCatalogEntry,
  type ProviderHostContext,
  resolveProviderAuthenticationPresentation,
} from "@cowboy/provider-ui";
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import { Fragment, useContext, type ReactNode } from "react";
import { PluginLifecycleHistory } from "../PluginLifecycleHistory.tsx";
import { providerAccountCardSx } from "../ProviderAccountIdentity";
import type { ProviderMachine, ProviderManagementStatusTone } from "../ProviderManagement";
import { CopyUpgradeButton } from "../upgrades/UpgradesPrimitives";
import { useUpgradeHandoff } from "../upgrades/useUpgradeHandoff";
import { AI_MANAGED_UPGRADES } from "../upgrades/upgradesModel";
import { SurfaceContext } from "../surface/SurfaceProfile";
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

const UNPUBLISHED_AUTH_EFFECTS: ReadonlySet<EffectCapability> = new Set([
  "begin_service_authentication",
]);
// The Service owns lifecycle execution for both manual and declared Machines.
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
    effect: { capability: EffectCapability },
    observation?: ProviderUiObservation,
  ) => Promise<void>;
}

function MachineUpgradeHandoff({
  machineId,
  providerId,
  blockedCapabilities,
}: {
  machineId: string | undefined;
  providerId: string;
  blockedCapabilities: ReadonlySet<EffectCapability> | undefined;
}) {
  const handoff = useUpgradeHandoff();
  const compact = useContext(SurfaceContext)?.kind !== "desktop";
  if (
    !blockedCapabilities?.has("install_on_machine") ||
    !blockedCapabilities.has("upgrade_on_machine") ||
    !blockedCapabilities.has("request_uninstall_plan")
  )
    return null;
  return (
    <Stack spacing={0.5} data-machine-upgrade-handoff>
      <Typography variant="caption" color="text.secondary">
        {AI_MANAGED_UPGRADES}
      </Typography>
      {machineId && (
        <CopyUpgradeButton
          compact={compact}
          handoff={handoff}
          target={{ kind: "plugin", machineId, pluginId: providerId }}
        />
      )}
    </Stack>
  );
}

function ProviderMissingCatalogCard({
  providerId,
  installed,
  latestCompatibleEntry,
  latestCompatibility,
  operationError,
  machineId,
  blockedCapabilities,
}: {
  providerId: string;
  installed: MachineProviderInventory;
  latestCompatibleEntry: ProviderCatalogEntry | undefined;
  latestCompatibility: ProviderInstallationCatalogJoin["latestCompatibility"];
  operationError: string | undefined;
  machineId: string | undefined;
  blockedCapabilities: ReadonlySet<EffectCapability>;
}): React.JSX.Element {
  const trustedReleaseAvailable =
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
              "The exact installed Provider package is missing from the Service Catalog. Matrix will not render a different release's UI."}
          </Alert>
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            Installed generation: {installed.generation_digest}
          </Typography>
          {trustedReleaseAvailable && latestCompatibleEntry && (
            <Typography variant="caption" color="text.secondary">
              Trusted release available: {latestCompatibleEntry.provider_version}
            </Typography>
          )}
          <MachineUpgradeHandoff
            machineId={machineId}
            providerId={providerId}
            blockedCapabilities={blockedCapabilities}
          />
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
        onEffect={(effect, observation) => onRunEffect(operationEntry, effect, observation)}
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
      onEffect={(effect, observation) => onRunEffect(operationEntry, effect, observation)}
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
      onEffect={(effect, observation) => onRunEffect(operationEntry, effect, observation)}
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
    scope === "machine"
      ? SERVICE_MANAGED_EFFECTS
      : releaseReady
        ? undefined
        : UNPUBLISHED_AUTH_EFFECTS;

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

function MachineProviderDetails({
  machine,
  row,
  entry,
  authPresentation,
  blockedCapabilities,
}: {
  machine: ProviderMachine | undefined;
  row: ProviderManagementRowModel;
  entry: ProviderCatalogEntry;
  authPresentation: ReturnType<typeof resolveProviderAuthenticationPresentation>;
  blockedCapabilities: ReadonlySet<EffectCapability> | undefined;
}) {
  const { providerId, installed, latestCompatibility, latestCompatibleEntry } = row;
  return (
    <>
      <MachineUpgradeHandoff
        machineId={machine?.id}
        providerId={providerId}
        blockedCapabilities={blockedCapabilities}
      />
      {installed && entry.manifest.authentication.required && (
        <Box sx={{ pl: 6 }}>
          <Chip
            size="small"
            variant="outlined"
            label={machineCredentialLabel(installed.materialization_state, authPresentation)}
            color={installed.materialization_state === "current" ? "success" : "warning"}
          />
        </Box>
      )}
      {latestCompatibility &&
        (!latestCompatibleEntry ||
          latestCompatibleEntry.artifact_digest === installed?.generation_digest) && (
          <Alert severity="warning">{latestCompatibility.detail}</Alert>
        )}
    </>
  );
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
        machineId={machine?.id}
        blockedCapabilities={SERVICE_MANAGED_EFFECTS}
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
            {scope === "machine" && (
              <MachineProviderDetails
                machine={machine}
                row={row}
                entry={entry}
                authPresentation={authPresentation}
                blockedCapabilities={blockedCapabilities}
              />
            )}
            {surfaceError ? (
              <ProviderSurface
                manifest={entry.manifest}
                slot="error"
                host={host}
                blockedCapabilities={blockedCapabilities}
              />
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
