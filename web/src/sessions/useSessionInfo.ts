import { apiFetchJson } from "../api/httpClient";
import { useEffect, useState } from "react";
import { fetchSessionInfoRaw } from "../api/sessionApi";
import type { SessionInfoPayload } from "../sessionOverview";

export function useSessionInfo(sessionId: string | undefined): {
  info: SessionInfoPayload | null;
  error: boolean;
} {
  const [info, setInfo] = useState<SessionInfoPayload | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!sessionId) {
      setInfo(null);
      return undefined;
    }
    setInfo(null);
    setError(false);
    const ctrl = new AbortController();
    void fetchSessionInfoRaw(sessionId, ctrl.signal)
      .then((response) =>
        response.ok
          ? (apiFetchJson(response) as Promise<SessionInfoPayload>)
          : Promise.reject(new Error("not found")),
      )
      .then(setInfo)
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true);
      });
    return () => ctrl.abort();
  }, [sessionId]);
  return { info, error };
}
