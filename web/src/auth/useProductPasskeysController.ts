import { useCallback, useEffect, useState } from "react";
import {
  AuthApiError,
  authApi,
  type ProductMe,
  type ProductPasskey,
  type ProductPasskeyServerPolicy,
  type ProductSessionServerPolicy,
} from "./authApi";
import { useProductAuth } from "./ProductAuthGate";
import {
  passkeyErrorMessage,
  passkeyFlowCancelled,
  passkeyFlowSupported,
  passkeyRegistrationNeedsUserGestureResume,
  registerPasskey,
  verifyPasskey,
} from "./passkeyFlow";
import {
  DEFAULT_PASSKEY_REAUTH_INTERVAL_MS,
  normalizePasskeyReauthInterval,
  PASSKEY_REAUTH_INTERVALS,
} from "./passkeyIntervals";
import { retryWithRecentProductAuth } from "./recentAuth";
import { sessionPolicyDuration } from "./sessionProtection";

export type PasskeyListState = "loading" | "ready" | "error";
export type PasskeyNotice = { severity: "info" | "success"; message: string };

export interface ProductPasskeysController {
  me: ProductMe;
  policy: ProductPasskeyServerPolicy | undefined;
  sessionPolicy: ProductSessionServerPolicy | undefined;
  passkeys: ProductPasskey[];
  listState: PasskeyListState;
  loadError: string | null;
  nickname: string;
  setNickname: (value: string) => void;
  showAddAnother: boolean;
  setShowAddAnother: (value: boolean) => void;
  enabled: boolean;
  reauthAfterMs: number;
  error: string | null;
  notice: PasskeyNotice | null;
  busy: boolean;
  refreshEnabled: boolean;
  refreshIntervals: ReadonlyArray<{ label: string; value: number }>;
  canCreate: boolean;
  passkeyStatusLabel: string;
  passkeyDescription: string;
  reload: () => void;
  add: () => void;
  revoke: (id: string) => void;
  toggle: (next: boolean) => void;
  changeInterval: (next: number) => void;
  verifyCurrentSession: () => void;
}

function buildPasskeyStatusCopy(
  listState: PasskeyListState,
  knownPasskeyCount: number,
  enabled: boolean,
  reauthAfterMs: number,
): { label: string; description: string } {
  const label =
    listState === "loading"
      ? "Checking…"
      : listState === "error"
        ? "Unavailable"
        : knownPasskeyCount === 0
          ? "Not set up"
          : enabled
            ? `${knownPasskeyCount} · checks on`
            : `${knownPasskeyCount} registered`;
  const description =
    knownPasskeyCount === 0
      ? "Optional phishing-resistant verification for this account."
      : enabled
        ? `Periodic verification is on for this account every ${sessionPolicyDuration(reauthAfterMs)}.`
        : "Ready to verify this account; periodic checks are off.";
  return { label, description };
}

interface PasskeyActionDeps {
  me: ProductMe;
  sessionPolicy: ProductSessionServerPolicy | undefined;
  passkeys: ProductPasskey[];
  nickname: string;
  enabled: boolean;
  reauthAfterMs: number;
  busy: boolean;
  reauthenticate: ReturnType<typeof useProductAuth>["reauthenticate"];
  publishMe: (next: ProductMe) => void;
  setPasskeys: React.Dispatch<React.SetStateAction<ProductPasskey[]>>;
  setListState: (state: PasskeyListState) => void;
  setLoadError: (value: string | null) => void;
  setNickname: (value: string) => void;
  setShowAddAnother: (value: boolean) => void;
  setEnabled: (value: boolean) => void;
  setReauthAfterMs: (value: number) => void;
  setError: (value: string | null) => void;
  setNotice: (value: PasskeyNotice | null) => void;
  setBusy: (value: boolean) => void;
}

function createAddPasskeyAction(deps: PasskeyActionDeps): () => void {
  return (): void => {
    if (deps.busy || !passkeyFlowSupported() || deps.nickname.trim() === "") return;
    const requestedNickname = deps.nickname.trim();
    deps.setBusy(true);
    deps.setError(null);
    deps.setNotice(null);
    void (async () => {
      const created = await retryWithRecentProductAuth(
        () => registerPasskey(requestedNickname),
        deps.reauthenticate,
        {
          resumeLabel: "Continue to Passkey",
          resumeWithUserGesture: passkeyRegistrationNeedsUserGestureResume(),
        },
      );
      deps.setPasskeys((current) => [
        created,
        ...current.filter((passkey) => passkey.id !== created.id),
      ]);
      deps.setListState("ready");
      deps.setLoadError(null);
      deps.setNickname("");
      deps.setShowAddAnother(false);
      deps.setNotice({
        severity: "success",
        message: `${created.nickname} was added and is ready to use.`,
      });
      deps.publishMe({
        ...deps.me,
        passkey_count: Math.max(1, (deps.me.passkey_count ?? 0) + 1),
      });
      void authApi
        .listPasskeys()
        .then((body) => {
          deps.setPasskeys(body.passkeys);
          deps.setReauthAfterMs(
            normalizePasskeyReauthInterval(
              body.reauth_after_ms,
              deps.sessionPolicy?.passkey_max_age_ms ?? body.reauth_after_ms,
            ),
          );
        })
        .catch(() => undefined);
      void authApi
        .me()
        .then(deps.publishMe)
        .catch(() => undefined);
    })()
      .catch((reason: unknown) => {
        if (passkeyFlowCancelled(reason)) {
          deps.setNotice({
            severity: "info",
            message: "Passkey setup was cancelled. Nothing changed.",
          });
          return;
        }
        deps.setError(passkeyErrorMessage(reason, "Could not add a Passkey", "register"));
      })
      .finally(() => deps.setBusy(false));
  };
}

function createRevokePasskeyAction(deps: PasskeyActionDeps): (id: string) => void {
  return (id: string): void => {
    if (deps.busy) return;
    deps.setBusy(true);
    deps.setError(null);
    deps.setNotice(null);
    void retryWithRecentProductAuth(() => authApi.deletePasskey(id), deps.reauthenticate)
      .then(() => {
        const remaining = deps.passkeys.filter((passkey) => passkey.id !== id);
        deps.setPasskeys(remaining);
        if (remaining.length === 0) deps.setEnabled(false);
        deps.publishMe({
          ...deps.me,
          passkey_count: remaining.length,
          passkey_reauth_enabled: remaining.length === 0 ? false : deps.enabled,
        });
        deps.setNotice({
          severity: "success",
          message: "Passkey revoked from this Matrix account.",
        });
        void authApi
          .me()
          .then(deps.publishMe)
          .catch(() => undefined);
      })
      .catch((reason: unknown) => {
        if (passkeyFlowCancelled(reason)) {
          deps.setNotice({ severity: "info", message: "Revocation was cancelled." });
          return;
        }
        deps.setError(reason instanceof AuthApiError ? reason.message : "Could not revoke Passkey");
      })
      .finally(() => deps.setBusy(false));
  };
}

function createToggleReauthAction(deps: PasskeyActionDeps): (next: boolean) => void {
  return (next: boolean): void => {
    deps.setBusy(true);
    deps.setError(null);
    deps.setNotice(null);
    void (async () => {
      let updated = await authApi.setPasskeyReauth(next, deps.reauthAfterMs);
      if (next) {
        try {
          updated = await verifyPasskey();
        } catch (reason) {
          await authApi.setPasskeyReauth(false, deps.reauthAfterMs).catch(() => undefined);
          throw reason;
        }
      }
      return updated;
    })()
      .then((updated) => {
        deps.setEnabled(updated.passkey_reauth_enabled === true);
        deps.publishMe(updated);
        deps.setNotice({
          severity: "success",
          message:
            updated.passkey_reauth_enabled === true
              ? "Periodic Passkey verification is on."
              : "Periodic Passkey verification is off.",
        });
      })
      .catch((reason: unknown) => {
        if (passkeyFlowCancelled(reason)) {
          deps.setEnabled(false);
          deps.setNotice({
            severity: "info",
            message: "Verification was cancelled. Periodic checks remain off.",
          });
          return;
        }
        deps.setError(passkeyErrorMessage(reason, "Could not save setting"));
      })
      .finally(() => deps.setBusy(false));
  };
}

function createIntervalAndVerifyActions(deps: PasskeyActionDeps): {
  changeInterval: (next: number) => void;
  verifyCurrentSession: () => void;
} {
  const changeInterval = (next: number): void => {
    deps.setBusy(true);
    deps.setError(null);
    deps.setNotice(null);
    void authApi
      .setPasskeyReauth(deps.enabled, next)
      .then((updated) => {
        deps.setReauthAfterMs(
          normalizePasskeyReauthInterval(
            updated.passkey_reauth_after_ms ?? next,
            deps.sessionPolicy?.passkey_max_age_ms ?? Number.MAX_SAFE_INTEGER,
          ),
        );
        deps.publishMe(updated);
        deps.setNotice({ severity: "success", message: "Verification frequency updated." });
      })
      .catch((reason: unknown) => {
        deps.setError(reason instanceof AuthApiError ? reason.message : "Could not save setting");
      })
      .finally(() => deps.setBusy(false));
  };

  const verifyCurrentSession = (): void => {
    if (deps.busy) return;
    deps.setBusy(true);
    deps.setError(null);
    deps.setNotice(null);
    void verifyPasskey()
      .then((updated) => {
        deps.publishMe(updated);
        deps.setNotice({
          severity: "success",
          message: "This browser is now protected by periodic verification.",
        });
      })
      .catch((reason: unknown) => {
        if (passkeyFlowCancelled(reason)) {
          deps.setNotice({
            severity: "info",
            message: "Verification was cancelled. Nothing changed.",
          });
          return;
        }
        deps.setError(passkeyErrorMessage(reason, "Could not verify this browser"));
      })
      .finally(() => deps.setBusy(false));
  };

  return { changeInterval, verifyCurrentSession };
}

export function useProductPasskeysController(
  onMe?: (me: ProductMe) => void,
): ProductPasskeysController {
  const {
    me,
    passkeys: policy,
    session: sessionPolicy,
    reauthenticate,
    updateMe,
  } = useProductAuth();
  const [passkeys, setPasskeys] = useState<ProductPasskey[]>([]);
  const [listState, setListState] = useState<PasskeyListState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nickname, setNickname] = useState("");
  const [showAddAnother, setShowAddAnother] = useState(false);
  const [enabled, setEnabled] = useState(me.passkey_reauth_enabled === true);
  const [reauthAfterMs, setReauthAfterMs] = useState(
    normalizePasskeyReauthInterval(
      me.passkey_reauth_after_ms ?? DEFAULT_PASSKEY_REAUTH_INTERVAL_MS,
      sessionPolicy?.passkey_max_age_ms ?? Number.MAX_SAFE_INTEGER,
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<PasskeyNotice | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setListState("loading");
    setLoadError(null);
    try {
      const body = await authApi.listPasskeys();
      setPasskeys(body.passkeys);
      setReauthAfterMs(
        normalizePasskeyReauthInterval(
          body.reauth_after_ms,
          sessionPolicy?.passkey_max_age_ms ?? body.reauth_after_ms,
        ),
      );
      setListState("ready");
    } catch (reason) {
      setListState("error");
      setLoadError(
        reason instanceof AuthApiError ? reason.message : "Could not load registered Passkeys.",
      );
    }
  }, [sessionPolicy?.passkey_max_age_ms]);

  useEffect(() => {
    if (me.auth_enabled === false || policy?.enabled === false) return;
    void load();
  }, [load, me.auth_enabled, policy?.enabled]);

  useEffect(() => {
    setEnabled(me.passkey_reauth_enabled === true);
  }, [me.passkey_reauth_enabled]);

  useEffect(() => {
    if (typeof me.passkey_reauth_after_ms !== "number") return;
    setReauthAfterMs(
      normalizePasskeyReauthInterval(
        me.passkey_reauth_after_ms,
        sessionPolicy?.passkey_max_age_ms ?? Number.MAX_SAFE_INTEGER,
      ),
    );
  }, [me.passkey_reauth_after_ms, sessionPolicy?.passkey_max_age_ms]);

  const publishMe = (next: ProductMe): void => {
    updateMe(next);
    onMe?.(next);
  };

  const deps: PasskeyActionDeps = {
    me,
    sessionPolicy,
    passkeys,
    nickname,
    enabled,
    reauthAfterMs,
    busy,
    reauthenticate,
    publishMe,
    setPasskeys,
    setListState,
    setLoadError,
    setNickname,
    setShowAddAnother,
    setEnabled,
    setReauthAfterMs,
    setError,
    setNotice,
    setBusy,
  };
  const { changeInterval, verifyCurrentSession } = createIntervalAndVerifyActions(deps);
  const knownPasskeyCount = listState === "ready" ? passkeys.length : (me.passkey_count ?? 0);
  const statusCopy = buildPasskeyStatusCopy(listState, knownPasskeyCount, enabled, reauthAfterMs);

  return {
    me,
    policy,
    sessionPolicy,
    passkeys,
    listState,
    loadError,
    nickname,
    setNickname,
    showAddAnother,
    setShowAddAnother,
    enabled,
    reauthAfterMs,
    error,
    notice,
    busy,
    refreshEnabled: policy?.session_refresh_enabled !== false,
    refreshIntervals: PASSKEY_REAUTH_INTERVALS.filter(
      (option) => option.value <= (sessionPolicy?.passkey_max_age_ms ?? Number.MAX_SAFE_INTEGER),
    ),
    canCreate: passkeyFlowSupported(),
    passkeyStatusLabel: statusCopy.label,
    passkeyDescription: statusCopy.description,
    reload: () => void load(),
    add: createAddPasskeyAction(deps),
    revoke: createRevokePasskeyAction(deps),
    toggle: createToggleReauthAction(deps),
    changeInterval,
    verifyCurrentSession,
  };
}
