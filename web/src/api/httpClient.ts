/**
 * Single sanctioned HTTP transport boundary for frontend API modules.
 * UI (.tsx) components must never call fetch() directly; they import typed
 * domain operations from web/src/api/* or feature controller modules.
 */
export function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return globalThis.fetch(input, init);
}
