import { apiFetch, apiFetchJson, apiReadBody } from "../api/httpClient";
async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await apiFetch(path, {
    cache: "no-store",
    credentials: "same-origin",
    ...init,
  });
  if (!response.ok) {
    await apiReadBody(response, async () => { await response.body?.cancel(); }, false, "http");
    throw new Error(
      "The operation could not be completed. Refresh installation status before trying again.",
    );
  }
  return response;
}

export async function extensionManagementJson<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  return apiFetchJson(await request(path, init));
}

/** Installation and removal acknowledge success with HTTP 204. */
export async function changeExtensionInstallation(
  path: string,
  init: RequestInit,
): Promise<void> {
  const response = await request(path, init);
  await apiReadBody(response, async () => { await response.body?.cancel(); }, true, "http");
}
