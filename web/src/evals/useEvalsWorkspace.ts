// Layer 2 controller for the Evals workspace: owns the view state (the same
// state a deep link carries), issues only GET reads for what is on screen,
// and turns 409 evals_off into the hidden state and 429 into a bounded retry.
// There is no polling: a read happens when its request changes or on Refresh.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  compareQuery,
  drilldownQuery,
  evalsReads,
  exemplarsQuery,
  mcpReadSnippet,
  metricQuery,
  overviewQuery,
  type EvalsCompareQuery,
  type EvalsDrilldownQuery,
  type EvalsExemplarsQuery,
  type EvalsFilterDim,
  type EvalsMetricDecl,
  type EvalsMetricQuery,
  type EvalsReadName,
  type EvalsWindowQuery,
} from "./api/evalsApi";
import { csvFileName, toCsv, type CsvTable } from "./csv";
import {
  buildEvalsLink,
  DEFAULT_EVALS_STATE,
  type EvalsCompareSpec,
  type EvalsGranularity,
  type EvalsSection,
  type EvalsViewState,
  type EvalsWindow,
} from "./deepLink";
import type { FrameActions } from "./ChartFrame";
import { classifyReadFailure, effectiveGranularity, type ReadFailure } from "./model";
import { setEvalsAvailability, takePendingEvalsState } from "./route";
import { useServices } from "../services";
import { requestPickSession } from "../sessionPickRequest";

export type EvalsRead<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "retrying"; attempt: number; delayMs: number }
  | { status: "off" }
  | { status: "forbidden"; message: string }
  | { status: "error"; message: string }
  | { status: "ready"; data: T };

/** The read state a failure leads to (a retry keeps reading). */
export function readStateForFailure(failure: ReadFailure): EvalsRead<never> {
  switch (failure.kind) {
    case "off":
      return { status: "off" };
    case "forbidden":
      return { status: "forbidden", message: failure.message };
    case "retry":
      return { status: "retrying", attempt: failure.attempt, delayMs: failure.delayMs };
    case "error":
      return { status: "error", message: failure.message };
  }
}

/** Object identity binds a result to its request; a stale completion can
 * never render under a newer selection. */
function useEvalsRead<Q, T>(
  request: Q | null,
  read: (query: Q, signal: AbortSignal) => Promise<T>,
  generation: number,
): EvalsRead<T> {
  const [settled, setSettled] = useState<{
    request: Q;
    generation: number;
    result: EvalsRead<T>;
  } | null>(null);
  useEffect(() => {
    if (request === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = (result: EvalsRead<T>) => {
      if (!controller.signal.aborted) setSettled({ request, generation, result });
    };
    const attempt = (count: number) => {
      read(request, controller.signal).then(
        (data) => {
          setEvalsAvailability("available");
          publish({ status: "ready", data });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          const failure = classifyReadFailure(error, count);
          if (failure.kind === "off") setEvalsAvailability("off");
          if (failure.kind === "forbidden") setEvalsAvailability("forbidden");
          publish(readStateForFailure(failure));
          if (failure.kind === "retry")
            timer = setTimeout(() => attempt(failure.attempt), failure.delayMs);
        },
      );
    };
    attempt(0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [request, read, generation]);
  if (request === null) return { status: "idle" };
  return settled?.request === request && settled.generation === generation
    ? settled.result
    : { status: "loading" };
}

const readHealth = (_query: object, signal: AbortSignal) => evalsReads.health(signal);
const readRegistry = (_query: object, signal: AbortSignal) => evalsReads.registry(signal);
const readOverview = (query: EvalsWindowQuery, signal: AbortSignal) =>
  evalsReads.overview(query, signal);
const readMetric = (query: EvalsMetricQuery, signal: AbortSignal) =>
  evalsReads.metric(query, signal);
const readCompare = (query: EvalsCompareQuery, signal: AbortSignal) =>
  evalsReads.compare(query, signal);
const readDrilldown = (query: EvalsDrilldownQuery, signal: AbortSignal) =>
  evalsReads.drilldown(query, signal);
const readExemplars = (query: EvalsExemplarsQuery, signal: AbortSignal) =>
  evalsReads.exemplars(query, signal);

const HEALTH = {};
const REGISTRY = {};
let remembered: EvalsViewState | null = null;

function compareRequest(
  base: { metric: string; window: EvalsWindow; filters: EvalsViewState["filters"] },
  spec: EvalsCompareSpec,
): EvalsCompareQuery {
  return spec.mode === "windows"
    ? { ...base, mode: "windows", a_window: spec.a_window, b_window: spec.b_window }
    : { ...base, mode: "strata", dim: spec.dim, a: spec.a, b: spec.b };
}

function downloadCsv(table: CsvTable, asOfMs: number | undefined): void {
  const url = URL.createObjectURL(
    new Blob([toCsv(table.header, table.rows)], { type: "text/csv;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = csvFileName(table.name, asOfMs);
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function useFrameActions(state: EvalsViewState): FrameActions {
  const { clipboard } = useServices();
  const [feedback, setFeedback] = useState<FrameActions["feedback"]>(null);
  const latest = useRef(0);
  const copy = useCallback(
    (chart: string, text: string, done: string) => {
      const generation = ++latest.current;
      const report = (copied: boolean) => {
        if (generation === latest.current)
          setFeedback({ chart, text: copied ? done : "Copy failed · try again" });
      };
      clipboard.copyText(text).then(report, () => report(false));
    },
    [clipboard],
  );
  return useMemo(
    () => ({
      feedback,
      copyLink: (chart: string) =>
        copy(chart, buildEvalsLink(globalThis.location.href, { ...state, chart }), "Link copied"),
      copyMcp: (chart: string, read: EvalsReadName, query: Readonly<Record<string, unknown>>) =>
        copy(chart, mcpReadSnippet(read, query), "MCP read copied"),
      exportCsv: downloadCsv,
    }),
    [copy, feedback, state],
  );
}

function useExplorerReads(
  state: EvalsViewState,
  decl: EvalsMetricDecl | null,
  enabled: boolean,
  generation: number,
) {
  const metricId = enabled && state.section === "explorer" ? state.metric : null;
  const metricRequest = useMemo(
    (): EvalsMetricQuery | null =>
      metricId === null
        ? null
        : {
            metric: metricId,
            window: state.window,
            filters: state.filters,
            granularity: effectiveGranularity(state.window, state.granularity),
            by: state.by,
          },
    [metricId, state.window, state.filters, state.granularity, state.by],
  );
  const metric = useEvalsRead(metricRequest, readMetric, generation);
  const dim = state.dim ?? decl?.strata[0] ?? null;
  const drilldownRequest = useMemo(
    (): EvalsDrilldownQuery | null =>
      metricId && dim
        ? { metric: metricId, dim, window: state.window, filters: state.filters }
        : null,
    [metricId, dim, state.window, state.filters],
  );
  const compareSpec = state.compare;
  const compareReq = useMemo(
    () =>
      metricId && compareSpec
        ? compareRequest(
            { metric: metricId, window: state.window, filters: state.filters },
            compareSpec,
          )
        : null,
    [metricId, compareSpec, state.window, state.filters],
  );
  const exemplarsRequest = useMemo(
    (): EvalsExemplarsQuery | null =>
      metricId ? { metric: metricId, window: state.window, filters: state.filters } : null,
    [metricId, state.window, state.filters],
  );
  return {
    dim,
    metricRequest,
    metric,
    drilldownRequest,
    drilldown: useEvalsRead(drilldownRequest, readDrilldown, generation),
    compareRequest: compareReq,
    compare: useEvalsRead(compareReq, readCompare, generation),
    exemplarsRequest,
    exemplars: useEvalsRead(exemplarsRequest, readExemplars, generation),
  };
}

function useScrollToChart(chart: string | null, ready: boolean) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !chart || !ready) return;
    done.current = true;
    const frame = requestAnimationFrame(() =>
      document.getElementById(`evals-chart-${chart}`)?.scrollIntoView({ block: "start" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [chart, ready]);
}

export function useEvalsWorkspace(initial?: EvalsViewState) {
  const [state, setState] = useState<EvalsViewState>(
    () => initial ?? takePendingEvalsState() ?? remembered ?? DEFAULT_EVALS_STATE,
  );
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    remembered = { ...state, chart: null };
  }, [state]);
  const health = useEvalsRead(HEALTH, readHealth, generation);
  const off = health.status === "off" || (health.status === "ready" && health.data.mode === "off");
  const registry = useEvalsRead(off ? null : REGISTRY, readRegistry, generation);
  const overviewRequest = useMemo(
    (): EvalsWindowQuery | null => (off ? null : { window: state.window, filters: state.filters }),
    [off, state.window, state.filters],
  );
  const overview = useEvalsRead(overviewRequest, readOverview, generation);
  const declared =
    registry.status === "ready"
      ? (registry.data.metrics.find((m) => m.id === state.metric) ?? null)
      : null;
  const explorer = useExplorerReads(state, declared, !off, generation);
  const decl = explorer.metric.status === "ready" ? explorer.metric.data.metric : declared;
  const hidden = off || [overview, registry, explorer.metric].some((read) => read.status === "off");
  const frame = useFrameActions(state);
  useScrollToChart(state.chart, overview.status === "ready");

  const update = useCallback((patch: Partial<EvalsViewState>) => {
    setState((current) => ({ ...current, ...patch, chart: null }));
  }, []);
  const actions = useMemo(
    () => ({
      setSection: (section: EvalsSection) => update({ section }),
      setWindow: (window: EvalsWindow) => update({ window }),
      toggleFilter: (dim: EvalsFilterDim, value: string) =>
        setState((current) => {
          const values = current.filters[dim] ?? [];
          const next = values.includes(value)
            ? values.filter((v) => v !== value)
            : [...values, value];
          const filters = { ...current.filters, [dim]: next };
          if (next.length === 0) delete filters[dim];
          return { ...current, filters, chart: null };
        }),
      clearFilters: () => update({ filters: {} }),
      openMetric: (metric: string) =>
        update({ section: "explorer", metric, by: null, dim: null, compare: null }),
      setGranularity: (granularity: EvalsGranularity) => update({ granularity }),
      setBy: (by: string | null) => update({ by }),
      setSharedY: (sharedY: boolean) => update({ sharedY }),
      setDim: (dim: string) => update({ dim }),
      setCompare: (compare: EvalsCompareSpec | null) => update({ compare }),
      refresh: () => setGeneration((value) => value + 1),
      openSession: (id: string) => requestPickSession(id),
    }),
    [update],
  );
  return {
    state,
    actions,
    frame,
    hidden,
    health,
    registry,
    overview,
    overviewQuery: overviewRequest ? overviewQuery(overviewRequest) : null,
    decl,
    explorer: {
      ...explorer,
      metricQuery: explorer.metricRequest ? metricQuery(explorer.metricRequest) : null,
      drilldownQuery: explorer.drilldownRequest ? drilldownQuery(explorer.drilldownRequest) : null,
      compareQuery: explorer.compareRequest ? compareQuery(explorer.compareRequest) : null,
      exemplarsQuery: explorer.exemplarsRequest ? exemplarsQuery(explorer.exemplarsRequest) : null,
    },
  };
}

export type EvalsWorkspaceController = ReturnType<typeof useEvalsWorkspace>;
