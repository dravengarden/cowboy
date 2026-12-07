// Shared by the page and its service worker, including protected image loads.
// The private CryptoKey is non-exportable and never leaves this origin's IDB.
(() => {
  if (globalThis.CowboyDeviceProof) return;
  const rawFetch = globalThis.fetch.bind(globalThis);
  const CHALLENGE = "/api/auth/browser/challenge";
  const ATTEMPT_TIMEOUT_MS = 8_000;
  const RECOVERY_BUDGET_MS = 20_000;
  const MAX_ATTEMPTS = 3;
  let identityPromise;
  let challengePromise;
  let cachedChallenge;
  let lastChallengeFailure;
  let failedBursts = 0;
  let retryAfter = 0;
  let terminalDiagnostic;
  let installed = false;

  function base64(bytes) {
    return btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  }

  function usable(keys) {
    return keys?.privateKey instanceof CryptoKey && keys.publicKey instanceof CryptoKey;
  }

  async function identity() {
    if (identityPromise) return identityPromise;
    identityPromise = (async () => {
      const db = await new Promise((resolve, reject) => {
        const opening = indexedDB.open("cowboy-device-identity", 1);
        opening.onupgradeneeded = () => opening.result.createObjectStore("keys");
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(opening.error);
        opening.onblocked = () => reject(new Error("Device identity storage is blocked"));
      });
      db.onversionchange = () => db.close();
      try {
        const saved = await new Promise((resolve, reject) => {
          const tx = db.transaction("keys", "readonly");
          const read = tx.objectStore("keys").get("identity");
          tx.oncomplete = () => resolve(read.result);
          tx.onabort = () => reject(tx.error);
        });
        if (usable(saved)) return saved;
        const candidate = await crypto.subtle.generateKey(
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          ["sign", "verify"],
        );
        // Generation is asynchronous. Recheck under the writer transaction so
        // a concurrent tab/worker cannot replace a just-registered key.
        return await new Promise((resolve, reject) => {
          const tx = db.transaction("keys", "readwrite");
          const store = tx.objectStore("keys");
          const read = store.get("identity");
          let selected;
          read.onsuccess = () => {
            if (usable(read.result)) {
              selected = read.result;
              return;
            }
            // WebKit reads a stored CryptoKey it can no longer unwrap as
            // undefined while the record still exists. add() then failed with
            // ConstraintError on every load, so the device could never sign
            // again. Replace the unreadable identity; this forces a new sign-in.
            selected = candidate;
            store.put(candidate, "identity");
          };
          tx.oncomplete = () => resolve(selected);
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    })().catch((error) => {
      identityPromise = undefined;
      throw error;
    });
    return identityPromise;
  }

  function challengeError(kind, reason, status) {
    const message =
      kind === "auth"
        ? "Device authentication was refused."
        : kind === "rejected"
          ? "Matrix could not provide a valid device challenge."
          : "Connection interrupted while preparing device authentication.";
    // Shared with the page's recovery classifier. Do not infer authentication
    // failure from an engine-specific network exception or retry a real 401.
    return Object.assign(new Error(message), {
      cowboyFailureKind: kind,
      cowboyFailureReason: reason,
      cowboyHttpStatus: status,
    });
  }

  function transient(error) {
    return ["network", "timeout", "gateway"].includes(error.cowboyFailureKind);
  }

  function transportError(cause) {
    if (cause?.cowboyFailureKind) return cause;
    if (cause?.name === "TimeoutError" || cause?.name === "AbortError") {
      return challengeError("timeout", "challenge_timeout");
    }
    if (cause?.name === "TypeError" || cause?.name === "NetworkError") {
      const reason = String(cause.message).includes("FetchEvent.respondWith")
        ? "service_worker_fetch"
        : "challenge_network";
      return challengeError("network", reason);
    }
    return challengeError("rejected", "invalid_challenge");
  }

  // Diagnostics use closed codes only, never a response body, epoch, or proof.
  // The page forwards these through its existing client observability queue.
  function diagnostic(event, error, attempt, delay = 0) {
    if (typeof globalThis.CustomEvent !== "function") return;
    const reason = error?.cowboyFailureReason ?? "recovered";
    const status = error?.cowboyHttpStatus ?? 0;
    if (event === "failed" && delay === 0) {
      const key = `${reason}:${status}`;
      if (terminalDiagnostic?.key === key && Date.now() - terminalDiagnostic.at < 15_000) return;
      terminalDiagnostic = { key, at: Date.now() };
    }
    try {
      globalThis.dispatchEvent?.(
        new CustomEvent("cowboy:device-challenge", {
          detail: { event, attempt, delay_ms: delay, reason, status },
        }),
      );
    } catch {
      // Diagnostics must not change whether a challenge succeeds.
    }
  }

  async function fetchChallenge(timeoutMs) {
    // This precedes the WebSocket upgrade watchdog. Bound both the headers and
    // the body, even if a suspended WebKit fetch does not promptly honor abort.
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(challengeError("timeout", "challenge_timeout"));
        controller.abort();
      }, timeoutMs);
    });
    try {
      return await Promise.race([
        deadline,
        (async () => {
          const response = await rawFetch(CHALLENGE, {
            credentials: "omit",
            cache: "no-store",
            redirect: "error",
            signal: controller.signal,
          });
          if (!response.ok) {
            const status = response.status;
            const kind =
              status === 401 || status === 403
                ? "auth"
                : [502, 503, 504].includes(status)
                  ? "gateway"
                  : "rejected";
            throw challengeError(kind, "challenge_http", status);
          }
          const body = await response.json();
          if (typeof body?.epoch !== "string" || !Number.isSafeInteger(body.server_time_ms)) {
            throw challengeError("rejected", "invalid_challenge");
          }
          return { epoch: body.epoch, offset: body.server_time_ms - Date.now() };
        })(),
      ]);
    } catch (cause) {
      controller.abort();
      throw transportError(cause);
    } finally {
      clearTimeout(timer);
    }
  }

  function jitter(ms) {
    return Math.ceil(ms * (0.75 + Math.random() * 0.5));
  }

  async function recoverChallenge() {
    const deadline = Date.now() + RECOVERY_BUDGET_MS;
    for (let attempt = 1; ; attempt++) {
      try {
        const boot = await fetchChallenge(Math.min(ATTEMPT_TIMEOUT_MS, deadline - Date.now()));
        if (attempt > 1 || failedBursts > 0 || terminalDiagnostic)
          diagnostic("recovered", undefined, attempt);
        lastChallengeFailure = undefined;
        failedBursts = 0;
        retryAfter = 0;
        terminalDiagnostic = undefined;
        return boot;
      } catch (error) {
        const delay = jitter(500 * 2 ** (attempt - 1));
        if (transient(error) && attempt < MAX_ATTEMPTS && Date.now() + delay < deadline) {
          diagnostic("retry", error, attempt, delay);
          await new Promise((resolve) => setTimeout(resolve, delay));
          if (Date.now() < deadline) continue;
        }
        if (transient(error)) {
          // All callers share the failed burst too. Repeated renders, reconnect
          // timers and a manual retry cannot spin new bursts during an outage.
          const cooldown = Math.min(30_000, jitter(2_000 * 2 ** Math.min(failedBursts++, 4)));
          lastChallengeFailure = error;
          retryAfter = Date.now() + cooldown;
          diagnostic("failed", error, attempt, cooldown);
        } else {
          lastChallengeFailure = undefined;
          retryAfter = 0;
          diagnostic("failed", error, attempt);
        }
        throw error;
      }
    }
  }

  async function challenge() {
    if (cachedChallenge) return cachedChallenge;
    if (challengePromise) return challengePromise;
    if (lastChallengeFailure && Date.now() < retryAfter) throw lastChallengeFailure;
    challengePromise = recoverChallenge()
      .then((boot) => {
        cachedChallenge = boot;
        return boot;
      })
      .finally(() => {
        challengePromise = undefined;
      });
    return challengePromise;
  }

  // Invalidating a cached epoch must not split a running recovery into
  // concurrent fetches. A fresh in-flight challenge is already the refresh.
  function resetChallenge() {
    cachedChallenge = undefined;
  }

  // Explicit user-driven retry or network-return recovery clears a stale outage
  // cooldown so the next attempt probes immediately instead of failing in 0ms.
  // An active in-flight recovery is still shared rather than split.
  function clearChallengeCooldown() {
    lastChallengeFailure = undefined;
    retryAfter = 0;
    failedBursts = 0;
  }

  // Name the failed step. A proof failure happens before dispatch, so the
  // server never sees it; the sign-in bridge shows this message instead.
  async function step(name, operation) {
    try {
      return await operation;
    } catch (error) {
      if (error?.cowboyFailureKind) throw error;
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      throw new Error(`${name} failed (${detail})`, { cause: error });
    }
  }

  async function buildProof(url, method = "GET") {
    const target = new URL(url, globalThis.location.origin);
    if (target.protocol === "wss:") target.protocol = "https:";
    if (target.origin !== globalThis.location.origin || target.protocol !== "https:") {
      throw new Error("Device proofs require the Matrix HTTPS origin");
    }
    const [keys, boot] = await Promise.all([
      step("Device identity", identity()),
      step("Device challenge", challenge()),
    ]);
    const key = base64(
      new Uint8Array(
        await step("Device key export", crypto.subtle.exportKey("raw", keys.publicKey)),
      ),
    );
    const value = {
      key,
      epoch: boot.epoch,
      origin: target.origin,
      time: Date.now() + boot.offset,
      nonce: base64(crypto.getRandomValues(new Uint8Array(32))),
    };
    const message = [
      "cowboy-browser-proof-v1",
      value.epoch,
      value.origin,
      key,
      method.toUpperCase(),
      target.pathname + target.search,
      value.time,
      value.nonce,
    ].join("\n");
    value.signature = base64(
      new Uint8Array(
        await step(
          "Device signature",
          crypto.subtle.sign(
            { name: "ECDSA", hash: "SHA-256" },
            keys.privateKey,
            new TextEncoder().encode(message),
          ),
        ),
      ),
    );
    return { value: base64(new TextEncoder().encode(JSON.stringify(value))), boot };
  }

  async function proof(url, method) {
    return (await buildProof(url, method)).value;
  }

  async function proofForRequest(request) {
    const { signal } = request;
    if (signal.aborted) throw signal.reason;
    let abort;
    const cancelled = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    try {
      // Cancelling one caller does not cancel the challenge shared by others.
      return await Promise.race([buildProof(request.url, request.method), cancelled]);
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }

  async function signedFetch(input, init) {
    const request = new Request(
      input instanceof Request ? input : new URL(input, location.href),
      init,
    );
    const url = new URL(request.url);
    if (
      request.mode === "navigate" ||
      url.origin !== location.origin ||
      !url.pathname.startsWith("/api/") ||
      url.pathname === CHALLENGE
    ) {
      return rawFetch(request);
    }
    // Retain a copy before sending, including streaming/FormData bodies. Retry
    // only the explicit pre-dispatch proof rejection, never a business failure.
    const retained = request.clone();
    let signedWith;
    async function send(source, refresh) {
      let outgoing;
      try {
        const headers = new Headers(source.headers);
        if (refresh || !headers.has("x-cowboy-browser-proof")) {
          const { value, boot } = await proofForRequest(source);
          signedWith = boot;
          headers.set("x-cowboy-browser-proof", value);
        }
        if (source.signal.aborted) throw source.signal.reason;
        outgoing = new Request(source, { headers, mode: "same-origin", redirect: "error" });
      } catch (error) {
        // Never mark an exception from the transport below as pre-dispatch.
        // Use a fresh wrapper (the abort reason and challenge may be shared).
        throw Object.assign(new Error(error?.message ?? "Device proof failed", { cause: error }), {
          cowboyBeforeDispatch: true,
        });
      }
      return rawFetch(outgoing);
    }
    const response = await send(request, false);
    if (response.status === 401 && response.headers.get("x-cowboy-device-proof") === "required") {
      if (!signedWith || signedWith === cachedChallenge) resetChallenge();
      return send(retained, true);
    }
    return response;
  }

  globalThis.CowboyDeviceProof = {
    proof,
    resetChallenge,
    clearChallengeCooldown,
    install() {
      if (!installed) {
        globalThis.fetch = signedFetch;
        installed = true;
      }
    },
  };
})();
