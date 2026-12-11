import { apiFetchStatus } from "./httpClient";

export async function setSessionSidebarDetached(sessionId: string, detached = true): Promise<void> {
  const response = await apiFetchStatus(`/api/sessions/${encodeURIComponent(sessionId)}/sidebar-detach`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ detached }),
  });
  if (!response.ok) throw new Error(`Sidebar detach failed (${response.status})`);
}
