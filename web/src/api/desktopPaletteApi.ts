import { decodeDraft } from "../documents/model";
import type { SessionBootstrapResponse } from "../protocol";
import { apiFetch, apiFetchJson } from "./httpClient";

/** Preview only: do not join/hydrate a Session or install its snapshot. */
export async function fetchPaletteSessionBootstrap(
  id: string,
  signal: AbortSignal,
): Promise<SessionBootstrapResponse> {
  const response = await apiFetch(`/api/sessions/${encodeURIComponent(id)}/bootstrap`, {
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error("Session preview unavailable");
  return apiFetchJson(response) as Promise<SessionBootstrapResponse>;
}

/** A read of the current document; unlike opening a Draft owner it never
 * hydrates or resends that owner's pending mutations. */
export async function fetchPaletteDraft(id: string, signal: AbortSignal) {
  const response = await apiFetch(`/api/drafts/${encodeURIComponent(id)}`, {
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error("Draft preview unavailable");
  const doc = decodeDraft(await apiFetchJson(response));
  if (doc.id !== id || doc.deleted || doc.kind !== "document")
    throw new Error("Draft preview unavailable");
  return doc;
}
