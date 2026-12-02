import { useRef, useState } from "react";
import { fetchSuperagentActivityRaw } from "./api/sessionApi";
import { productSessionSignal } from "./productSessionEnd";
import { useStoreSelector } from "./store";

export interface Activity {
  session_id: string;
  operation: string;
  created_at_ms: number;
  result: {
    kind?: string;
    status?: string;
    project?: string;
    session_id?: string;
    markdown?: string;
  } | null;
}

export function useSuperagentSessions() {
  return useStoreSelector((state) => state.sessions);
}

export function useSuperagentActivityController() {
  const [activity, setActivity] = useState<Activity[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const [error, setError] = useState<string>();
  const load = async (more = false) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const response = await fetchSuperagentActivityRaw(
        more && next ? next : null,
        productSessionSignal(),
      );
      if (!response.ok) throw new Error("Could not load supervision activity.");
      const result = await response.json();
      setActivity((old) => (more ? [...old, ...result.activity] : result.activity));
      setNext(result.next ?? null);
      setError(undefined);
    } catch (cause) {
      setError(String(cause));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  return { activity, next, loading, error, load };
}
