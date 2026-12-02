import {
  type EffectCapability,
  type ProviderCatalogEntry,
  type ProviderHostContext,
  type ProviderUiManifest,
} from "@cowboy/provider-ui";
import { Box } from "@mui/material";
import type { ReactNode } from "react";
import { PluginSlot } from "../pluginHost";
import { pluginHostRelease } from "../pluginHost/identity";
import { lifecycleSlotInput } from "../pluginHost/slotContracts";
import {
  ProviderAccountIdentity,
  ProviderAccountStatus,
} from "../ProviderAccountIdentity";
import { ProviderSurface } from "../ProviderSurface";
import type { ProviderManagementStatusTone } from "../ProviderManagement";
import type { ProviderUiEffectHandler } from "../providerUiOwner";

export function ProviderManagementIdentity({
  manifest,
  version,
  statusLabel,
  statusTone,
  actions,
  title = manifest.display.name,
  summary = manifest.display.summary,
  consumers = [],
  providerId,
  accountSurface = false,
  expanded = false,
}: {
  manifest: ProviderUiManifest;
  version: string;
  statusLabel: string;
  statusTone: ProviderManagementStatusTone;
  actions: ReactNode;
  title?: string;
  summary?: string;
  consumers?: readonly ProviderCatalogEntry[];
  providerId: string;
  accountSurface?: boolean;
  expanded?: boolean;
}): React.JSX.Element {
  const items = consumers.length > 0 ? consumers : [{
    manifest,
    provider_id: providerId,
  }];
  const shared = items.length > 1;
  return (
    <ProviderAccountIdentity
      manifests={items.map((item) => item.manifest)}
      title={title}
      summary={shared ? "Shared Cowboy Service credential" : summary}
      actions={actions}
    >
      <ProviderAccountStatus label={statusLabel} tone={statusTone}
        detail={[...(accountSurface && !shared ? ["Service"] : []), ...(!accountSurface || expanded ? [`v${version}`] : [])].join(" · ")} />
    </ProviderAccountIdentity>
  );
}

export function providerCredentialTitle(
  entries: readonly [ProviderCatalogEntry, ...ProviderCatalogEntry[]],
): string {
  if (entries.length === 1) return entries[0].manifest.display.name;
  const methodLabels = new Set(
    entries.flatMap((entry) =>
      entry.manifest.authentication.methods.map((method) => method.label)
    ),
  );
  return methodLabels.size === 1
    ? methodLabels.values().next().value ?? "Shared Provider credentials"
    : "Shared Provider credentials";
}

type ProviderManagementLifecycleSlot = "setup" | "empty" | "settings";

export function ProviderManagementCard({
  pluginId,
  pluginVersion,
  artifactDigest,
  children,
}: {
  pluginId: string;
  pluginVersion?: string;
  artifactDigest?: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <PluginSlot
      pluginId={pluginId}
      release={pluginHostRelease(pluginVersion, artifactDigest)}
      slot="provider.card"
      context={{ kind: "provider.card", providerId: pluginId }}
    >
      {children}
    </PluginSlot>
  );
}

export function ProviderManagementLifecycleSurface({
  providerId,
  ownerKey,
  providerVersion,
  artifactDigest,
  manifest,
  slot,
  host,
  blockedCapabilities,
  onEffect,
}: {
  providerId: string;
  ownerKey: string;
  providerVersion?: string;
  artifactDigest?: string;
  manifest: ProviderUiManifest;
  slot: ProviderManagementLifecycleSlot;
  host: ProviderHostContext;
  blockedCapabilities: ReadonlySet<EffectCapability> | undefined;
  onEffect: ProviderUiEffectHandler;
}): React.JSX.Element {
  const input = lifecycleSlotInput(slot, {
    providerId,
    ownerKey,
    manifest,
    host,
    blockedCapabilities,
    onEffect,
  });
  return (
    <PluginSlot
      pluginId={providerId}
      release={pluginHostRelease(providerVersion, artifactDigest)}
      {...input}
    >
      <Box sx={{ minWidth: 0 }}>
        <ProviderSurface
          manifest={manifest}
          ownerKey={ownerKey}
          slot={slot}
          host={host}
          blockedCapabilities={blockedCapabilities}
          onEffect={onEffect}
        />
      </Box>
    </PluginSlot>
  );
}


