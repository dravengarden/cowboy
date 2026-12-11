import { apiFetchJson } from "./api/httpClient";
import { useEffect, useState } from "react";
import { fetchServiceMetricsRaw } from "./api/machineApi";
import { expectHttpOk } from "./httpResponse";

export interface ServiceMetrics {
  db_bytes: number;
  events_rows: number;
  sessions_live: number;
  sessions_deleted: number;
  daemon_rss_bytes: number;
  observability_pending: number;
  observability_accepted_batches: number;
  observability_dropped_batches: number;
  observability_failed_log_batches: number;
  observability_failed_metric_batches: number;
  observability_failed_trace_batches?: number;
}

export function useServiceMetricsController() {
  const [metrics, setMetrics] = useState<ServiceMetrics | null>(null);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setError(undefined);
    void (async () => {
      try {
        const response = await fetchServiceMetricsRaw(ctrl.signal);
        await expectHttpOk(response, "Could not load Service metrics");
        const next = (await apiFetchJson(response)) as ServiceMetrics;
        const required = [
          "db_bytes",
          "events_rows",
          "sessions_live",
          "sessions_deleted",
          "daemon_rss_bytes",
          "observability_pending",
          "observability_accepted_batches",
          "observability_dropped_batches",
          "observability_failed_log_batches",
          "observability_failed_metric_batches",
        ] as const;
        if (!next || required.some((key) => !Number.isFinite(next[key]) || next[key] < 0)) {
          throw new Error("Service metrics are unavailable in this response.");
        }
        if (!ctrl.signal.aborted) setMetrics(next);
      } catch (cause) {
        if (!ctrl.signal.aborted) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      }
    })();
    return () => ctrl.abort();
  }, [attempt]);
  return { metrics, error, retry: () => setAttempt((value) => value + 1) };
}
