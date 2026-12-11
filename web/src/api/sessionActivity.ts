import { apiFetch, apiFetchJson } from "./httpClient";

/** Opt-in, bounded info projection. An older Controller ignores the query
 * and returns its usual session info, with no activity_preview field. */
export async function readSessionActivity(
  id: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const response = await apiFetch(
    `/api/sessions/${encodeURIComponent(id)}/info?activity_only=true`,
    { cache: "no-store", signal },
  );
  if (!response.ok) throw new Error("Session activity unavailable");
  const value = (await apiFetchJson(response)) as { activity_preview?: unknown };
  return typeof value.activity_preview === "string" ? value.activity_preview : undefined;
}
