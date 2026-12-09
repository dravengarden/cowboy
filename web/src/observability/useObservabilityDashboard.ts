import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildPerfHandoffPrompt,
  fetchObservabilityOverview,
  fetchUiAnomalies,
  ObservabilityReadError,
  UI_ANOMALY_LIMIT,
  type EngineFilter,
  type ObservabilityWindow,
  type OverviewQuery,
  type PerfHandoffTarget,
  type SurfaceFilter,
  type UiAnomaliesQuery,
} from "../api/observabilityApi";
import { useServices } from "../services";
import {
  anomalyDomainOptions,
  performanceSummary,
  type AnomalyDomainFilter,
  type AnomalyLevelFilter,
  type ObservabilityTab,
} from "./dashboardModel";

export type EvidenceRead<T> =
  | { status: "idle" | "loading" | "forbidden" }
  | { status: "error"; message: string }
  | { status: "ready"; data: T };

/** Object identity binds the result to its exact request. Even before the
 * effect cleanup runs, a new selection cannot render the previous result. */
function useEvidenceRead<Q extends object, T>(
  request: Q | null,
  read: (query: Q, signal: AbortSignal) => Promise<T>,
  onForbidden?: () => void,
): EvidenceRead<T> {
  const [settled, setSettled] = useState<{ request: Q; result: EvidenceRead<T> } | null>(null);
  useEffect(() => {
    if (request === null) return;
    const controller = new AbortController();
    void read(request, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setSettled({ request, result: { status: "ready", data } });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ObservabilityReadError && error.status === 403) {
          onForbidden?.();
          setSettled({ request, result: { status: "forbidden" } });
        } else {
          setSettled({
            request,
            result: {
              status: "error",
              message:
                error instanceof ObservabilityReadError
                  ? error.message
                  : "Could not read observability evidence. Try Refresh.",
            },
          });
        }
      },
    );
    return () => controller.abort();
  }, [request, read, onForbidden]);
  if (request === null) return { status: "idle" };
  return settled?.request === request ? settled.result : { status: "loading" };
}

export interface CopyFeedback {
  target: PerfHandoffTarget;
  copied: boolean;
}
export interface HandoffActions {
  onCopy: (target: PerfHandoffTarget) => void;
  copyFeedback: CopyFeedback | null;
}

function usePerfHandoff(window: ObservabilityWindow): HandoffActions {
  const { clipboard } = useServices();
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback | null>(null);
  const latestCopy = useRef(0);
  const onCopy = (target: PerfHandoffTarget) => {
    const generation = ++latestCopy.current;
    const prompt = buildPerfHandoffPrompt(window, target);
    void clipboard
      .copyText(prompt)
      .catch(() => false)
      .then((copied) => {
        if (generation === latestCopy.current) setCopyFeedback({ target, copied });
      });
  };
  return { onCopy, copyFeedback };
}

function anomalyQuery(
  window: ObservabilityWindow,
  domain: AnomalyDomainFilter,
  level: AnomalyLevelFilter,
): UiAnomaliesQuery {
  return {
    window,
    limit: UI_ANOMALY_LIMIT,
    ...(domain === "all" || domain === "incidents" ? {} : { domain }),
    ...(level === "all" ? {} : { level }),
  };
}

/** This controller is mounted only while Settings shows the dashboard.
 * There are no subscriptions, timers, prefetches or retry/polling loops.
 * Read anomalies only on that tab, after the overview authorizes the read. */
export function useObservabilityDashboard(initialTab: ObservabilityTab = "performance") {
  const [tab, setTab] = useState(initialTab);
  const [request, setRequest] = useState<OverviewQuery>({
    window: "24h",
    surface: "all",
    engine: "all",
  });
  const [domain, setDomain] = useState<AnomalyDomainFilter>("all");
  const [level, setLevel] = useState<AnomalyLevelFilter>("all");
  const [deniedRequest, setDeniedRequest] = useState<OverviewQuery | null>(null);
  const overview = useEvidenceRead(request, fetchObservabilityOverview);
  const report = overview.status === "ready" && deniedRequest !== request ? overview.data : null;
  const canReadAnomalies = report !== null && tab === "anomalies" && domain !== "incidents";
  const uiRequest = useMemo(
    () => (canReadAnomalies ? anomalyQuery(request.window, domain, level) : null),
    [canReadAnomalies, request, domain, level],
  );
  // A denial from either endpoint invalidates all the operator evidence,
  // including on another tab. Only a new explicit read can restore access.
  const onAnomalyDenied = useCallback(() => setDeniedRequest(request), [request]);
  const anomalies = useEvidenceRead(uiRequest, fetchUiAnomalies, onAnomalyDenied);
  const handoff = usePerfHandoff(request.window);
  const performance = useMemo(() => (report ? performanceSummary(report) : null), [report]);
  const domains = useMemo(() => (report ? anomalyDomainOptions(report) : null), [report]);

  function selectWindow(window: ObservabilityWindow) {
    setRequest((current) =>
      current.window === window ? current : { ...current, window, refresh: false },
    );
  }
  function selectSurface(surface: SurfaceFilter) {
    setRequest((current) =>
      current.surface === surface ? current : { ...current, surface, refresh: false },
    );
  }
  function selectEngine(engine: EngineFilter) {
    setRequest((current) =>
      current.engine === engine ? current : { ...current, engine, refresh: false },
    );
  }
  function refresh() {
    setRequest((current) => ({ ...current, refresh: true }));
  }

  return {
    tab,
    setTab,
    window: request.window,
    surface: request.surface,
    engine: request.engine,
    selectWindow,
    selectSurface,
    selectEngine,
    refresh,
    domain,
    setDomain,
    level,
    setLevel,
    overview,
    report,
    performance,
    domains,
    anomalies,
    handoff,
    forbidden:
      overview.status === "forbidden" ||
      deniedRequest === request ||
      anomalies.status === "forbidden",
  };
}
