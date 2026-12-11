import { apiFetchJson } from "../api/httpClient";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchCardeaPasskeyOptionsRaw, verifyCardeaPasskeyAssertionRaw } from "../api/authExtraApi";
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

async function fetchCardeaPasskeyChallenge(
  startUrl: string,
  providerId: string,
  signal?: AbortSignal,
): Promise<{ status: "ready"; challenge: CachedChallenge } | { status: "unavailable" | "retry" }> {
  try {
    const res = await fetchCardeaPasskeyOptionsRaw(
      cardeaPasskeyOptionsPath(startUrl, providerId),
      signal,
    );
    if (res.status === 404 || res.status === 409) return { status: "unavailable" };
    if (!res.ok) return { status: "retry" };
    const data = (await apiFetchJson(res)) as CardeaPasskeyOptionsResponse;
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
  const verifyRes = await verifyCardeaPasskeyAssertionRaw(
    cardeaPasskeyVerifyPath(startUrl, providerId),
    serializeCardeaPasskeyAssertion(credential),
  );
  if (!verifyRes.ok) {
    return {
      ok: false,
      message:
        "Face ID / Passkey verification did not succeed. Tap again to retry, or continue with Cardea below.",
    };
  }
  const me = productMeFromJson(await apiFetchJson(verifyRes));
  if (!me) {
    return {
      ok: false,
      message: "Matrix returned an unexpected session response. Continue with Cardea below.",
    };
  }
  return { ok: true, me };
}

export function useCardeaPasskeyController({
  providerId,
  startUrl,
  disabled,
  onBusy,
  onAuthed,
  onVisibleChange,
}: {
  providerId: string;
  startUrl: string;
  disabled: boolean;
  onBusy?: ((busy: boolean) => void) | undefined;
  onAuthed: (me: ProductMe) => void;
  onVisibleChange: (visible: boolean) => void;
}) {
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

  const prefetch = useCallback(
    async (signal?: AbortSignal) => {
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
    },
    [providerId, startUrl],
  );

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
        setWarning(
          "Face ID / Passkey did not complete. Tap again to retry, or continue with Cardea below.",
        );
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

  return { state, visible, warning, handleSignIn };
}
