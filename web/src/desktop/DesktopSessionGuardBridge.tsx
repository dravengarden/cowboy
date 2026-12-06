import { FingerprintRounded, LoginRounded } from "@mui/icons-material";
import { Box } from "@mui/material";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useProductAuth } from "../auth/ProductAuthGate";
import {
  productSessionAlertVisible,
  subscribeProductSessionAlertVisible,
} from "../auth/productSessionAlertHost";
import {
  nextSessionClockDelay,
  sessionAlertState,
  sessionCountdownLabel,
} from "../auth/sessionSchedule";
import { ChromeAction } from "../ui/workbench";
import { type DesktopCommand, useDesktopCommand } from "./commands/DesktopCommandProvider";
import { DESKTOP_WORKSPACE_PREFIX } from "./commands/workspaceShortcuts";

const FINAL_WARNING_MS = 30 * 60 * 1_000;

/** Locate the active ProductSessionGuard reminder button in Desktop DOM. */
export function findDesktopSessionGuardButton(): HTMLButtonElement | null {
  if (typeof document === "undefined") return null;
  return (
    document.querySelector<HTMLButtonElement>(
      "[data-product-session-alert-button][data-desktop-topbar-action='reauth']:not(:disabled)",
    ) ??
    document.querySelector<HTMLButtonElement>(
      "[data-desktop-topbar-action='reauth']:not(:disabled)",
    )
  );
}

/**
 * Activate ProductSessionGuard's verification dialog via the established
 * `data-desktop-topbar-action="reauth"` trigger when present, or fall back to
 * `ProductAuthGate`'s `reauthenticate` flow directly.
 */
export function triggerDesktopSessionGuardReauth(
  reauthenticate: ReturnType<typeof useProductAuth>["reauthenticate"],
  purpose?: "passkey" | "primary",
): void {
  const button = findDesktopSessionGuardButton();
  if (button && button.dataset.productSessionGuardBridgeTrigger !== "true") {
    button.click();
    return;
  }
  void reauthenticate({
    ...(purpose ? { purpose } : {}),
    resumeLabel: "Verify this browser",
  }).catch(() => undefined);
}

function useLiveSessionAlert() {
  const { me, session, reauthenticate } = useProductAuth();
  const [clientNow, setClientNow] = useState(Date.now);
  const [clockOffset, setClockOffset] = useState(() =>
    typeof me.session_server_now_ms === "number" ? me.session_server_now_ms - Date.now() : 0,
  );
  useEffect(() => {
    if (typeof me.session_server_now_ms === "number") {
      setClockOffset(me.session_server_now_ms - Date.now());
      setClientNow(Date.now());
    }
  }, [me.session_server_now_ms]);
  const serverNow = clientNow + clockOffset;
  const alert = useMemo(() => sessionAlertState(me, serverNow), [me, serverNow]);
  useEffect(() => {
    if (me.auth_enabled === false || !session) return undefined;
    const timer = globalThis.setTimeout(
      () => setClientNow(Date.now()),
      nextSessionClockDelay(me, serverNow, alert),
    );
    return () => globalThis.clearTimeout(timer);
  }, [alert, me, serverNow, session]);
  return { me, session, alert, serverNow, reauthenticate };
}

/**
 * Cockpit v4 session-lock reminder chip (`␣TA`) for `DesktopShellResilienceHost`'s
 * `sessionGuardTrigger` slot (see `web/src/desktop/shell/INTEGRATION.md`).
 * Preserves `data-desktop-topbar-action="reauth"` without modifying `src/auth/*`.
 */
export function DesktopSessionGuardTrigger(): React.JSX.Element | null {
  const { me, session, alert, serverNow, reauthenticate } = useLiveSessionAlert();
  const alertVisible = useSyncExternalStore(
    subscribeProductSessionAlertVisible,
    productSessionAlertVisible,
    productSessionAlertVisible,
  );
  if (me.auth_enabled === false || !session || !alert || alert.phase === "required") {
    return null;
  }
  const remaining = Math.max(0, alert.dueAtMs - serverNow);
  const urgent = remaining <= FINAL_WARNING_MS;
  const remainingLabel = sessionCountdownLabel(remaining);
  const actionLabel = alert.kind === "passkey" ? "Passkey" : "Sign in";
  const fullLabel =
    alert.kind === "passkey"
      ? `Passkey check in ${remainingLabel}`
      : `Sign in again within ${remainingLabel}`;
  return (
    <Box
      data-product-session-guard-trigger
      data-product-session-alert-visible={alertVisible ? "true" : "false"}
      sx={{ display: "inline-flex", alignItems: "center", flexShrink: 0 }}
    >
      <Box
        component="span"
        data-desktop-topbar-action="reauth"
        data-product-session-guard-bridge-trigger="true"
        onClick={() => triggerDesktopSessionGuardReauth(reauthenticate, alert.kind)}
        sx={{ display: "inline-flex" }}
      >
        <ChromeAction
          label={fullLabel}
          icon={
            alert.kind === "passkey" ? (
              <FingerprintRounded fontSize="inherit" />
            ) : (
              <LoginRounded fontSize="inherit" />
            )
          }
          text={`${actionLabel} · ${remainingLabel}`}
          shortcut="␣TA"
          tone={urgent ? "danger" : "neutral"}
          dot={urgent ? undefined : "warning"}
          opens
          scope="global"
          onClick={() => triggerDesktopSessionGuardReauth(reauthenticate, alert.kind)}
        />
      </Box>
    </Box>
  );
}

/**
 * App-level bridge mounted in `DesktopApp.tsx` so `␣TA` (ProductSessionGuard
 * verification) stays reachable even when no session top bar is mounted (empty
 * workspace, standalone draft). Yields cleanly to `topbar.reauthenticate` when
 * `DesktopTopBarControls` is mounted via `fallback: true`.
 */
export function DesktopSessionGuardBridge(): React.JSX.Element {
  const { me } = useProductAuth();
  if (me.auth_enabled === false) return <></>;
  return <EnabledDesktopSessionGuardBridge />;
}

function EnabledDesktopSessionGuardBridge(): React.JSX.Element {
  const { alert, reauthenticate } = useLiveSessionAlert();
  const alertVisible = useSyncExternalStore(
    subscribeProductSessionAlertVisible,
    productSessionAlertVisible,
    productSessionAlertVisible,
  );
  const command = useMemo<DesktopCommand>(
    () => ({
      id: "account.reauthenticate",
      title: "Verify Product Session",
      description: "Verify your Passkey or primary sign-in without interrupting running agents",
      group: "Account",
      sequence: [DESKTOP_WORKSPACE_PREFIX, "T", "A"],
      leaderAnywhere: true,
      fallback: true,
      when: () => alertVisible || alert !== null || findDesktopSessionGuardButton() !== null,
      run: () => triggerDesktopSessionGuardReauth(reauthenticate, alert?.kind),
    }),
    [alert, alertVisible, reauthenticate],
  );
  useDesktopCommand(command);
  return <></>;
}
