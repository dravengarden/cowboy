import { useEffect, useState } from "react";
import {
  fetchReviewRecognizers,
  fetchSessionPinnedDocs,
  type AdvertisedRecognizersResponse,
} from "../api/pinnedDocsApi";
import { pinDocument } from "./library";
import { matchingResourcePin } from "./model";

const cache = new Map<string, { value: AdvertisedRecognizersResponse; readAt: number }>();
const inflight = new Map<string, Promise<AdvertisedRecognizersResponse>>();

function loadRecognizers(id: string) {
  const cached = cache.get(id);
  if (cached && Date.now() - cached.readAt < 30_000) return Promise.resolve(cached.value);
  const pending = inflight.get(id);
  if (pending) return pending;
  const request = fetchReviewRecognizers(id)
    .then((res) => {
      cache.set(id, { value: res, readAt: Date.now() });
      return res;
    })
    .finally(() => inflight.delete(id));
  inflight.set(id, request);
  return request;
}

export function useReviewRecognizers(
  sessionId: string | null,
): AdvertisedRecognizersResponse | null {
  const [loaded, setLoaded] = useState<{ id: string; value: AdvertisedRecognizersResponse }>();
  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    void loadRecognizers(sessionId)
      .then((value) => {
        if (active) setLoaded({ id: sessionId, value });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [sessionId]);
  return sessionId
    ? loaded?.id === sessionId
      ? loaded.value
      : (cache.get(sessionId)?.value ?? null)
    : null;
}

const pendingPins = new Map<string, Promise<string>>();

export function openResourcePinId(sessionId: string, uri: string): Promise<string> {
  const key = JSON.stringify([sessionId, uri]);
  const pending = pendingPins.get(key);
  if (pending) return pending;
  const request = fetchSessionPinnedDocs(sessionId)
    .then(
      async (pins) =>
        matchingResourcePin(pins, uri)?.id ??
        (await pinDocument(sessionId, { source: { kind: "resource", uri } })).doc.id,
    )
    .finally(() => pendingPins.delete(key));
  pendingPins.set(key, request);
  return request;
}
