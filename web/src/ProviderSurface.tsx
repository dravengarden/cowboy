import {
  assertNever,
  type EffectCapability,
  evaluateExpression,
  initialProviderState,
  type ProviderHostContext,
  type ProviderState,
  type ProviderUiManifest,
  resolveText,
  type SurfaceSlot,
  type UiAsset,
  type UiNode,
} from "@cowboy/provider-ui";
import {
  Alert,
  AlertTitle,
  Button,
  Chip,
  CircularProgress,
  Divider,
  Stack,
  Typography,
} from "@mui/material";
import type { ReactNode } from "react";
import { memo, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { providerPresentationEntry, useProviderCatalog } from "./providerCatalog";
import { LegacyProviderActivity, ProviderActivity } from "./providerSurface/ProviderActivity";
import { ProviderAssetGraphic } from "./providerSurface/ProviderMarks";
import { desktopSize } from "./surface/desktopSize";
import {
  createProviderUiOwner,
  type ProviderUiEffectHandler,
  type ProviderUiOwner,
} from "./providerUiOwner";

export {
  ProviderAssetGraphic,
  ProviderMark,
  ProviderMarkStack,
  readableProviderMarkColor,
} from "./providerSurface/ProviderMarks";

export const ProviderRuntimeSurface = memo(function ProviderRuntimeSurface({
  provider,
  providerVersion,
  providerDigest,
  slot,
  fallback = null,
}: {
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  slot: SurfaceSlot;
  fallback?: ReactNode;
}): React.JSX.Element {
  const { catalog } = useProviderCatalog();
  const entries = catalog?.providers ?? [];
  const entry = providerPresentationEntry(entries, provider, providerVersion, providerDigest);
  if (!entry) return <>{fallback}</>;
  const authentication =
    catalog?.authentications.find((candidate) => candidate.provider_id === provider) ??
    catalog?.authentications.find(
      (candidate) => candidate.authentication_scope === entry.authentication_scope,
    );
  return (
    <ProviderSurface
      manifest={entry.manifest}
      slot={slot}
      host={{
        provider_version: entry.provider_version,
        installation_state: "active",
        authentication_state: authentication?.authentication_state ?? "signed_out",
        distribution_state: authentication?.distribution_state ?? "none",
        machine_name: "",
        error_detail: "",
        installed: true,
        auth_ready:
          !entry.manifest.authentication.required ||
          authentication?.authentication_state === "ready",
        auth_required: entry.manifest.authentication.required,
        machine_online: true,
        upgrade_available: false,
      }}
    />
  );
});

interface ProviderSurfaceProps {
  manifest: ProviderUiManifest;
  slot: SurfaceSlot;
  host: ProviderHostContext;
  onEffect?: ProviderUiEffectHandler;
  blockedCapabilities?: ReadonlySet<EffectCapability> | undefined;
  /** Core target + exact execution binding; never a display name. */
  ownerKey?: string | undefined;
}

function hasButtons(node: UiNode): boolean {
  return (
    node.component === "button" || (node.component === "stack" && node.children.some(hasButtons))
  );
}

export function ProviderSurface(props: ProviderSurfaceProps): React.JSX.Element {
  const interactive = useMemo(
    () => hasButtons(props.manifest.ui.surfaces[props.slot]),
    [props.manifest, props.slot],
  );
  return interactive ? <OwnedProviderSurface {...props} /> : <ProviderPresentation {...props} />;
}

/** Pure card/activity/information views acquire no resource owner or scope. */
function ProviderPresentation({ manifest, slot, host }: ProviderSurfaceProps) {
  const state = useMemo(() => initialProviderState(manifest), [manifest]);
  const assets = useMemo(
    () => new Map(manifest.ui.assets.map((asset) => [asset.id, asset])),
    [manifest],
  );
  if (slot === "loading" && manifest.ui.schema_version === 1) {
    return <LegacyProviderActivity />;
  }
  return (
    <ProviderNode
      node={manifest.ui.surfaces[slot]}
      manifest={manifest}
      host={host}
      state={state}
      assets={assets}
      owner={null}
      path={slot}
    />
  );
}

function OwnedProviderSurface({
  manifest,
  slot,
  host,
  onEffect,
  blockedCapabilities,
  ownerKey,
}: ProviderSurfaceProps): React.JSX.Element {
  // Catalog refreshes may replace an object without changing its signed data.
  // Do not retire an in-flight owner on such a refresh. This is local identity
  // stabilization, not a global cache or an authority/fingerprint substitute.
  const serialized = useMemo(() => JSON.stringify(manifest), [manifest]);
  const [stable, setStable] = useState({ serialized, manifest });
  if (stable.serialized !== serialized) setStable({ serialized, manifest });
  const [mounted, setMounted] = useState<{
    input: ProviderUiManifest;
    ownerKey: string | undefined;
    owner: ProviderUiOwner;
  } | null>(null);
  useLayoutEffect(() => {
    const owner = createProviderUiOwner(stable.manifest, slot);
    setMounted({ input: stable.manifest, ownerKey, owner });
    return () => {
      void owner.dispose();
    };
  }, [stable, slot, ownerKey]);
  const owner =
    mounted?.input === stable.manifest &&
    mounted.owner.slot === slot &&
    mounted.ownerKey === ownerKey
      ? mounted.owner
      : null;
  useLayoutEffect(() => {
    owner?.updateContext({
      host,
      blockedCapabilities,
      // Interactive surfaces must have a core target binding. Read-only
      // session chrome can omit it and cannot invoke a lifecycle capability.
      ...(onEffect && ownerKey ? { onEffect } : {}),
    });
  }, [owner, host, blockedCapabilities, onEffect, ownerKey]);
  const snapshot = useSyncExternalStore(
    owner?.subscribe ?? subscribeToNothing,
    owner?.snapshot ?? noSnapshot,
    noSnapshot,
  );
  const assets = useMemo(
    () => new Map(owner?.manifest.ui.assets.map((asset) => [asset.id, asset])),
    [owner],
  );
  if (!owner || !snapshot) return <></>;
  if (slot === "loading" && manifest.ui.schema_version === 1) {
    return <LegacyProviderActivity />;
  }
  return (
    <>
      {snapshot.problem && (
        <Alert severity="warning">Provider actions require a compatible host.</Alert>
      )}
      <ProviderNode
        node={owner.manifest.ui.surfaces[slot]}
        manifest={owner.manifest}
        host={host}
        state={snapshot.state}
        assets={assets}
        owner={owner}
        path={slot}
      />
    </>
  );
}

function subscribeToNothing(): () => void {
  return () => {};
}
function noSnapshot(): null {
  return null;
}

function ProviderNode({
  node,
  manifest,
  host,
  state,
  assets,
  owner,
  path,
}: {
  node: UiNode;
  manifest: ProviderUiManifest;
  host: ProviderHostContext;
  state: ProviderState;
  assets: ReadonlyMap<string, UiAsset>;
  owner: ProviderUiOwner | null;
  path: string;
}): React.JSX.Element | null {
  switch (node.component) {
    case "stack": {
      if (!evaluateExpression(node.visible_when, state, host)) return null;
      const legacyResponsive = manifest.ui.schema_version === 1 && node.direction === "responsive";
      const direction =
        node.direction === "responsive"
          ? legacyResponsive
            ? "row"
            : ({ xs: "column", sm: "row" } as const)
          : node.direction;
      const wrap = node.wrap === true || legacyResponsive;
      const spacing = { xs: 0.5, sm: 1, md: 2, lg: 3 }[node.gap];
      return (
        <Stack
          direction={direction}
          spacing={spacing}
          alignItems={node.direction === "row" || legacyResponsive ? "center" : undefined}
          flexWrap={wrap ? "wrap" : "nowrap"}
          useFlexGap={wrap}
          sx={{ minWidth: 0 }}
        >
          {node.children.map((child, index) => (
            <ProviderNode
              key={`${path}.${index}`}
              node={child}
              manifest={manifest}
              host={host}
              state={state}
              assets={assets}
              owner={owner}
              path={`${path}.${index}`}
            />
          ))}
        </Stack>
      );
    }
    case "text":
      return (
        <Typography
          variant={
            node.variant === "title"
              ? "subtitle1"
              : node.variant === "caption"
                ? "caption"
                : "body2"
          }
          color={toneColor(node.tone)}
          component="span"
          sx={{
            overflowWrap: "anywhere",
            ...(node.variant === "title" ? { fontWeight: 720 } : {}),
            ...(node.variant === "code" ? { fontFamily: "monospace" } : {}),
          }}
        >
          {resolveText(node.value, state, host)}
        </Typography>
      );
    case "asset": {
      const asset = assets.get(node.asset);
      if (!asset) return null;
      const size = { sm: 18, md: 24, lg: 40, fill: 64 }[node.size];
      return <ProviderAssetGraphic asset={asset} size={size} />;
    }
    case "badge":
      return (
        <Chip
          size="small"
          label={resolveText(node.label, state, host)}
          color={toneChip(node.tone)}
          variant="outlined"
        />
      );
    case "progress":
      return (
        <Stack direction="row" spacing={1} alignItems="center">
          <CircularProgress size={desktopSize(18)} />
          <Typography variant="body2">{resolveText(node.label, state, host)}</Typography>
        </Stack>
      );
    case "activity":
      return (
        <ProviderActivity
          node={node}
          manifest={manifest}
          host={host}
          state={state}
          assets={assets}
        />
      );
    case "alert":
      return (
        <Alert severity={toneAlert(node.tone)}>
          <AlertTitle>{resolveText(node.title, state, host)}</AlertTitle>
          {resolveText(node.body, state, host)}
        </Alert>
      );
    case "divider":
      return <Divider flexItem />;
    case "button": {
      if (!owner) return null;
      const { effect, busy, blocked, disabled } = owner.buttonState(node);
      if (blocked) return null;
      const destructive =
        node.style === "destructive" || effect?.capability === "logout_service_authentication";
      return (
        <Button
          size="small"
          variant={node.style === "primary" ? "contained" : "outlined"}
          color={destructive ? "error" : "primary"}
          data-provider-destructive-action={destructive ? "true" : undefined}
          disabled={disabled}
          startIcon={busy ? <CircularProgress size={desktopSize(14)} /> : undefined}
          onClick={() => void owner.emit(node).catch(() => undefined)}
        >
          {resolveText(node.label, state, host)}
        </Button>
      );
    }
    default:
      return assertNever(node);
  }
}

function toneColor(tone: UiNode extends never ? never : ToneOrUndefined): string | undefined {
  if (!tone || tone === "neutral") return "text.secondary";
  return `${tone}.main`;
}

type ToneOrUndefined = "neutral" | "primary" | "success" | "warning" | "error" | undefined;

function toneChip(
  tone: Exclude<ToneOrUndefined, undefined>,
): "default" | "primary" | "success" | "warning" | "error" {
  return tone === "neutral" ? "default" : tone;
}

function toneAlert(
  tone: Exclude<ToneOrUndefined, undefined>,
): "info" | "success" | "warning" | "error" {
  if (tone === "success" || tone === "warning" || tone === "error") return tone;
  return "info";
}
