import { apiFetch, apiFetchStatus } from "./httpClient";

export function fetchServiceMetricsRaw(signal?: AbortSignal): Promise<Response> {
  return apiFetch("/api/metrics", { ...(signal === undefined ? {} : { signal }) });
}

export function refreshMachineInventoryRaw(machineId: string): Promise<Response> {
  return apiFetchStatus(`/api/machines/${encodeURIComponent(machineId)}/refresh`, { method: "POST" });
}

export function revokeMachineRaw(machineId: string): Promise<Response> {
  return apiFetchStatus(`/api/machines/${encodeURIComponent(machineId)}/revoke`, {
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
  return apiFetchStatus("/api/machines/enrollment", {
    method: "DELETE",
    cache: "no-store",
    credentials: "same-origin",
    ...init,
  });
}
