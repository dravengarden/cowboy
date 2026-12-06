import { LogoutRounded, VerifiedUserOutlined } from "@mui/icons-material";
import { Box, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ProductLogoutScope } from "../../auth/authApi";
import { corePasskeysEnabled } from "../../auth/coreSecurity";
import { ProductAccountSecurity } from "../../auth/ProductAccountSecurity";
import { useProductAuth } from "../../auth/ProductAuthGate";
import { ProductDevicesPanel } from "../../auth/ProductDevicesPanel";
import { ProductSessionCapacityPanel } from "../../auth/ProductSessionCapacityPanel";
import { retryWithRecentProductAuth } from "../../auth/recentAuth";
import { SessionPolicySummary } from "../../auth/SessionPolicySummary";
import { currentSessionProtectionItems } from "../../auth/sessionProtection";
import { useResilienceModalKeys } from "../../desktop/shell/useResilienceModalKeys";
import { Action, Notice, StatusBadge, useUiTokens } from "../../ui/primitives";
import { UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../../ui/tokens/designTokens";
import { ModalLayer, Overlay } from "../../ui/workbench";
import { SettingsCard } from "./SettingsCard";

interface SignOutConfirmSpec {
  scope: ProductLogoutScope;
  providerLogout: boolean;
  title: string;
  body: string;
  confirmLabel: string;
}

function SignOutConfirmModal({
  spec,
  busy,
  error,
  onDismiss,
  onConfirm,
}: {
  spec: SignOutConfirmSpec;
  busy: boolean;
  error: string | null;
  onDismiss: () => void;
  onConfirm: () => void;
}): React.JSX.Element | null {
  const keysRef = useResilienceModalKeys(onConfirm, undefined, !busy);
  if (!globalThis.document?.body) return null;
  return createPortal(
    <Box sx={{ position: "fixed", inset: 0, zIndex: 1400 }}>
      <ModalLayer onDismiss={busy ? () => {} : onDismiss} closeOnEscape={!busy}>
        <Overlay
          intent="confirm"
          size="compact"
          title={spec.title}
          subtitle="Running agents keep working in the background"
          onClose={busy ? undefined : onDismiss}
          footer={
            <Action
              variant="danger"
              shortcut="⌘↵"
              pending={busy}
              disabled={busy}
              onClick={onConfirm}
            >
              {spec.confirmLabel}
            </Action>
          }
        >
          <Stack ref={keysRef} spacing={1.25}>
            <Typography variant="body2" color="text.secondary">
              {spec.body}
            </Typography>
            {error && (
              <Notice tone="error" compact>
                {error}
              </Notice>
            )}
          </Stack>
        </Overlay>
      </ModalLayer>
    </Box>,
    globalThis.document.body,
  );
}

function AccountIdentityCardBody(): React.JSX.Element {
  const { me, passkeys, session, reauthenticate } = useProductAuth();
  const tokens = useUiTokens();
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [serverNowMs, setServerNowMs] = useState(me.session_server_now_ms ?? Date.now());
  useEffect(() => {
    const offset = (me.session_server_now_ms ?? Date.now()) - Date.now();
    let timer = 0;
    const tick = (): void => {
      setServerNowMs(Date.now() + offset);
      timer = globalThis.setTimeout(tick, 60_000);
    };
    tick();
    return () => globalThis.clearTimeout(timer);
  }, [me.session_server_now_ms]);

  const methodLabel =
    me.primary_auth_method === "cardea"
      ? "Cardea SSO"
      : me.primary_auth_method && me.primary_auth_method !== "password"
        ? me.primary_auth_method
        : "Password";
  const protectionRows = currentSessionProtectionItems(me, passkeys, session, serverNowMs);
  const passkeysEnabled = corePasskeysEnabled(passkeys);

  const handleVerifyNow = (): void => {
    if (verifying) return;
    setVerifying(true);
    setVerifyError(null);
    void reauthenticate({ resumeLabel: "Verify this browser" })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setVerifyError(
          reason instanceof Error ? reason.message : "Verification was not completed.",
        );
      })
      .finally(() => setVerifying(false));
  };

  return (
    <Stack spacing={1.5} data-section-8-identity>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1.25}>
        <Box sx={{ minWidth: 0 }}>
          <Box
            sx={{
              fontSize: UI_TYPE.md,
              fontWeight: UI_WEIGHT.strong,
              color: tokens.text.primary,
            }}
          >
            {me.account}
          </Box>
          <Box sx={{ fontSize: UI_TYPE.xs, color: tokens.text.secondary }}>
            Primary sign-in · {methodLabel}
            {typeof me.passkey_count === "number"
              ? ` · ${me.passkey_count} ${me.passkey_count === 1 ? "Passkey" : "Passkeys"}`
              : ""}
          </Box>
        </Box>
        <Stack direction="row" alignItems="center" spacing={0.75}>
          <StatusBadge tone="success" label="Signed in" />
          <Action
            variant="secondary"
            icon={<VerifiedUserOutlined fontSize="inherit" />}
            pending={verifying}
            disabled={verifying}
            onClick={handleVerifyNow}
          >
            Verify session
          </Action>
        </Stack>
      </Stack>
      <Box
        sx={{
          display: "grid",
          gap: uiSize(8),
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))",
        }}
      >
        {protectionRows.map((row) => (
          <Box
            key={row.label}
            sx={{
              p: uiSize(10),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              bgcolor: tokens.surface.subtle,
              border: `1px solid ${tokens.border.subtle}`,
              minWidth: 0,
            }}
          >
            <Box sx={{ fontSize: UI_TYPE.xs, color: tokens.text.secondary }}>{row.label}</Box>
            <Box
              sx={{
                fontSize: UI_TYPE.md,
                fontWeight: UI_WEIGHT.strong,
                color: tokens.text.primary,
                mt: "2px",
              }}
            >
              {row.value}
            </Box>
          </Box>
        ))}
      </Box>
      {verifyError && (
        <Notice tone="error" compact>
          {verifyError}
        </Notice>
      )}
      {!passkeysEnabled && <SessionPolicySummary me={me} passkeys={passkeys} policy={session} />}
    </Stack>
  );
}

function SignOutCardBody(): React.JSX.Element {
  const { me, providers, logout, reauthenticate, signOut } = useProductAuth();
  const [pendingConfirm, setPendingConfirm] = useState<SignOutConfirmSpec | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const providerMethod =
    me.primary_auth_method && me.primary_auth_method !== "password" ? me.primary_auth_method : null;
  const activeProvider = providerMethod
    ? providers.find((provider) => provider.id === providerMethod)
    : undefined;
  const canLogoutProvider =
    providerMethod !== null &&
    logout?.provider_logout !== "never" &&
    activeProvider?.provider_logout_supported !== false;
  const providerLabel = providerMethod === "cardea" ? "Cardea" : providerMethod;

  const confirmSignOut = useCallback((): void => {
    if (!pendingConfirm || busy) return;
    setBusy(true);
    setError(null);
    const { scope, providerLogout } = pendingConfirm;
    void retryWithRecentProductAuth(() => signOut({ scope, providerLogout }), reauthenticate, {
      resumeLabel: scope === "all" ? "Sign out all sessions" : "Sign out",
    })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") {
          setPendingConfirm(null);
          return;
        }
        setError(reason instanceof Error ? reason.message : "Could not complete sign-out.");
      })
      .finally(() => setBusy(false));
  }, [busy, pendingConfirm, reauthenticate, signOut]);

  return (
    <Stack spacing={1.25} data-section-8-signout>
      <Typography variant="body2" color="text.secondary">
        Cowboy removes its session first. Running agents keep working in the background. To end an
        individual other browser without leaving this one, use Session capacity above.
      </Typography>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Action
          variant="danger"
          icon={<LogoutRounded fontSize="inherit" />}
          onClick={() => {
            setError(null);
            setPendingConfirm({
              scope: "current",
              providerLogout: false,
              title: "Sign out on this device?",
              body: "Ends this browser's Cowboy session. Other signed-in devices and running agents continue.",
              confirmLabel: "Sign out this device",
            });
          }}
        >
          Sign out on this device ›
        </Action>
        {canLogoutProvider && providerLabel && (
          <Action
            variant="danger"
            icon={<LogoutRounded fontSize="inherit" />}
            onClick={() => {
              setError(null);
              setPendingConfirm({
                scope: "provider",
                providerLogout: true,
                title: `Sign out of Cowboy and ${providerLabel}?`,
                body: `Revokes Cowboy sessions linked to ${providerLabel} and continues to ${providerLabel} sign-out.`,
                confirmLabel: `Sign out Cowboy & ${providerLabel}`,
              });
            }}
          >
            Sign out of Cowboy and {providerLabel} ›
          </Action>
        )}
        <Action
          variant="danger"
          icon={<LogoutRounded fontSize="inherit" />}
          onClick={() => {
            setError(null);
            setPendingConfirm({
              scope: "all",
              providerLogout: false,
              title: "Sign out all Cowboy sessions?",
              body: "Ends this device and revokes every other signed-in Cowboy browser and native app session.",
              confirmLabel: "Sign out everywhere",
            });
          }}
        >
          Sign out all Cowboy sessions ›
        </Action>
      </Stack>
      {logout?.backchannel_logout && providerLabel && (
        <Typography variant="caption" color="text.secondary">
          This service accepts signed {providerLabel} logout notifications, so provider-initiated
          sign-out also revokes matching Cowboy sessions.
        </Typography>
      )}
      {pendingConfirm && (
        <SignOutConfirmModal
          spec={pendingConfirm}
          busy={busy}
          error={error}
          onDismiss={() => setPendingConfirm(null)}
          onConfirm={confirmSignOut}
        />
      )}
    </Stack>
  );
}

export function Section8Account(): React.JSX.Element {
  const { me, passkeys } = useProductAuth();
  if (me.auth_enabled === false) {
    return (
      <SettingsCard title="Account & session protection" shortcut="I" initiallyOpen>
        <Notice tone="neutral" title="Local owner mode">
          Product authentication is disabled on this Cowboy Service. Passkeys, session capacity
          limits, CLI &amp; ACP credentials, and sign-out controls are inactive.
        </Notice>
      </SettingsCard>
    );
  }
  const passkeysEnabled = corePasskeysEnabled(passkeys);
  return (
    <Stack spacing={1} data-section-8-account>
      <SettingsCard title="Identity & session protection" shortcut="I" initiallyOpen>
        <AccountIdentityCardBody />
      </SettingsCard>
      <SettingsCard title="Passkeys & periodic verification" shortcut="P">
        {passkeysEnabled ? (
          <ProductAccountSecurity />
        ) : (
          <Notice tone="neutral" compact>
            Passkeys are disabled by this Cowboy Service.
          </Notice>
        )}
      </SettingsCard>
      <SettingsCard title="Session capacity" shortcut="S">
        <ProductSessionCapacityPanel />
      </SettingsCard>
      <SettingsCard title="CLI & ACP devices" shortcut="D">
        <ProductDevicesPanel />
      </SettingsCard>
      <SettingsCard title="Sign out" shortcut="O">
        <SignOutCardBody />
      </SettingsCard>
    </Stack>
  );
}
