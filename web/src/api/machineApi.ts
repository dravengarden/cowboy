import { apiFetch } from "./httpClient";

export function fetchServiceMetricsRaw(signal?: AbortSignal): Promise<Response> {
  return apiFetch("/api/metrics", { ...(signal === undefined ? {} : { signal }) });
}

export function refreshMachineInventoryRaw(machineId: string): Promise<Response> {
  return apiFetch(`/api/machines/${encodeURIComponent(machineId)}/refresh`, { method: "POST" });
}

export function reconcileMachineComponentRaw(
  machineId: string,
  kind: string,
  slot: string,
): Promise<Response> {
  return apiFetch(`/api/machines/${encodeURIComponent(machineId)}/components/reconcile-one`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, slot }),
  });
}

export function updateMachineNpmComponentRaw(
  machineId: string,
  kind: string,
  slot: string,
): Promise<Response> {
  return apiFetch(`/api/machines/${encodeURIComponent(machineId)}/components/update-npm`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, slot }),
  });
}

export function revokeMachineRaw(machineId: string): Promise<Response> {
  return apiFetch(`/api/machines/${encodeURIComponent(machineId)}/revoke`, {
    method: "POST",
    credentials: "same-origin",
  });
}

export function issueMachineEnrollmentRaw(init: RequestInit): Promise<Response> {
  return apiFetch("/api/machines/enrollment", {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    ...init,
  });
}

export function revokeMachineEnrollmentRaw(init: RequestInit): Promise<Response> {
  return apiFetch("/api/machines/enrollment", {
    method: "DELETE",
    cache: "no-store",
    credentials: "same-origin",
    ...init,
  });
}
