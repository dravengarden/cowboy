import FingerprintRounded from "@mui/icons-material/FingerprintRounded";
import { Alert, Button, CircularProgress } from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ProductMe, productMeFromJson } from "./authApi";
import {
  browserSupportsCardeaPasskey,
  type CardeaPasskeyOptionsResponse,
  cardeaPasskeyOptionsPath,
  cardeaPasskeyVerifyPath,
  formatCardeaPasskeyDiagnostic,
  prepareCardeaPasskeyRequestOptions,
  serializeCardeaPasskeyAssertion,
} from "./cardeaPasskey";

type PasskeyState = "idle" | "ready" | "unavailable" | "busy";
type CachedChallenge = {
  publicKey: PublicKeyCredentialRequestOptions;
  expiresAtMs: number;
};

export function CardeaShieldIcon(): React.JSX.Element {
  return (
    <svg width={18} height={18} viewBox="0 0 512 512" aria-hidden="true">
      <path
        d="M256 72 C202 120, 146 136, 98 136 L98 272 C98 378, 174 440, 256 472 C338 440, 414 378, 414 272 L414 136 C366 136, 310 120, 256 72 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="36"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M256 154 L277 219 L325 182 L296 231 L362 252 L296 273 L325 322 L277 285 L256 350 L235 285 L187 322 L216 273 L150 252 L216 231 L187 182 L235 219 Z"
        fill="currentColor"
      />
    </svg>
  );
}

async function fetchCardeaPasskeyChallenge(
  startUrl: string,
  providerId: string,
  signal?: AbortSignal,
): Promise<{ status: "ready"; challenge: CachedChallenge } | { status: "unavailable" | "retry" }> {
  try {
    const res = await fetch(cardeaPasskeyOptionsPath(startUrl, providerId), {
      method: "POST",
      credentials: "same-origin",
      headers: { accept: "application/json" },
      ...(signal === undefined ? {} : { signal }),
    });
    if (res.status === 404 || res.status === 409) return { status: "unavailable" };
    if (!res.ok) return { status: "retry" };
    const data = (await res.json()) as CardeaPasskeyOptionsResponse;
    return {
      status: "ready",
      challenge: {
        publicKey: prepareCardeaPasskeyRequestOptions(data.publicKey),
        expiresAtMs: Date.now() + Math.max(15, (data.expires_in ?? 300) - 15) * 1000,
      },
    };
  } catch {
    return { status: "retry" };
  }
}

async function submitCardeaPasskeyAssertion(
  startUrl: string,
  providerId: string,
  credential: PublicKeyCredential,
): Promise<{ ok: true; me: ProductMe } | { ok: false; message: string }> {
  const verifyRes = await fetch(cardeaPasskeyVerifyPath(startUrl, providerId), {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ response: serializeCardeaPasskeyAssertion(credential) }),
  });
  if (!verifyRes.ok) {
    return {
      ok: false,
      message: "Face ID / Passkey verification did not succeed. Tap again to retry, or continue with Cardea below.",
    };
  }
  const me = productMeFromJson(await verifyRes.json());
  if (!me) {
    return {
      ok: false,
      message: "Cowboy returned an unexpected session response. Continue with Cardea below.",
    };
  }
  return { ok: true, me };
}

export function CardeaPasskeyAction({
  providerId,
  startUrl,
  disabled,
  actionSx,
  onBusy,
  onAuthed,
  onVisibleChange,
}: {
  providerId: string;
  startUrl: string;
  disabled: boolean;
  actionSx: Record<string, unknown>;
  onBusy?: ((busy: boolean) => void) | undefined;
  onAuthed: (me: ProductMe) => void;
  onVisibleChange: (visible: boolean) => void;
}): React.JSX.Element | null {
  const [state, setState] = useState<PasskeyState>(() =>
    browserSupportsCardeaPasskey() ? "idle" : "unavailable",
  );
  const [warning, setWarning] = useState<string | null>(null);
  const prefetchedRef = useRef<CachedChallenge | null>(null);
  const visible = state !== "unavailable";

  useEffect(() => {
    onVisibleChange(visible);
    return () => onVisibleChange(false);
  }, [visible, onVisibleChange]);

  const prefetch = useCallback(async (signal?: AbortSignal) => {
    if (!browserSupportsCardeaPasskey()) {
      setState("unavailable");
      return null;
    }
    const result = await fetchCardeaPasskeyChallenge(startUrl, providerId, signal);
    if (signal?.aborted) return null;
    if (result.status === "ready") {
      prefetchedRef.current = result.challenge;
      setState("ready");
      return result.challenge;
    }
    prefetchedRef.current = null;
    setState(result.status === "unavailable" ? "unavailable" : "idle");
    return null;
  }, [providerId, startUrl]);

  useEffect(() => {
    if (!browserSupportsCardeaPasskey()) return;
    const controller = new AbortController();
    void prefetch(controller.signal);
    return () => controller.abort();
  }, [prefetch]);

  const handleSignIn = useCallback(async () => {
    if (!browserSupportsCardeaPasskey() || state === "busy" || disabled) return;
    setWarning(null);
    setState("busy");
    onBusy?.(true);

    const cached = prefetchedRef.current;
    let challenge = cached !== null && cached.expiresAtMs > Date.now() ? cached : null;
    prefetchedRef.current = null;
    if (challenge === null) {
      challenge = await prefetch();
      if (challenge === null) {
        onBusy?.(false);
        setWarning("Face ID / Passkey is temporarily unavailable. Continue with Cardea below.");
        return;
      }
    }

    try {
      const credential = await navigator.credentials.get({ publicKey: challenge.publicKey });
      if (credential === null || !(credential instanceof PublicKeyCredential)) {
        setState("idle");
        onBusy?.(false);
        setWarning("Face ID / Passkey did not complete. Tap again to retry, or continue with Cardea below.");
        void prefetch();
        return;
      }
      const verified = await submitCardeaPasskeyAssertion(startUrl, providerId, credential);
      onBusy?.(false);
      if (!verified.ok) {
        setState("idle");
        setWarning(verified.message);
        void prefetch();
        return;
      }
      onAuthed(verified.me);
    } catch (err) {
      const diagnostic = formatCardeaPasskeyDiagnostic(err);
      setState("idle");
      onBusy?.(false);
      setWarning(
        diagnostic.summary !== ""
          ? `Face ID / Passkey did not complete (${diagnostic.summary}). Tap again to retry, or continue with Cardea below.`
          : "Face ID / Passkey did not complete. Tap again to retry, or continue with Cardea below.",
      );
      void prefetch();
    }
  }, [disabled, onAuthed, onBusy, prefetch, providerId, startUrl, state]);

  if (!visible) return null;
  return (
    <>
      <Button
        type="button"
        variant="contained"
        size="large"
        fullWidth
        disableElevation
        disabled={disabled || state === "busy"}
        onClick={() => void handleSignIn()}
        startIcon={state === "busy"
          ? <CircularProgress size={18} color="inherit" />
          : <FingerprintRounded />}
        sx={actionSx}
      >
        {state === "busy" ? "Verifying with Face ID…" : "Sign in with Face ID / Passkey"}
      </Button>
      {warning && <Alert severity="warning" role="alert">{warning}</Alert>}
    </>
  );
}
