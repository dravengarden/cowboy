import { apiFetch } from "./httpClient";

export async function fetchWithRecoveryTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 4_000,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), timeoutMs);
  try {
    return await apiFetch(input, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

export function fetchCardeaPasskeyOptionsRaw(url: string, signal?: AbortSignal): Promise<Response> {
  return apiFetch(url, {
    expectedStatuses: [404, 409, 428],
    method: "POST",
    credentials: "same-origin",
    headers: { accept: "application/json" },
    ...(signal === undefined ? {} : { signal }),
  });
}

export function verifyCardeaPasskeyAssertionRaw(
  url: string,
  responsePayload: unknown,
): Promise<Response> {
  return apiFetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ response: responsePayload }),
  });
}
