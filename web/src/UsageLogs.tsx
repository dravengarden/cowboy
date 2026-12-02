import { useCallback, useEffect, useRef, useState } from "react";
import { fetchDiagnosticLogDetailRaw, fetchDiagnosticLogsRaw } from "./api/providerApi";
import { copyText } from "./clipboard";
import {
  cloneDiagnosticLogFilters,
  DEFAULT_DIAGNOSTIC_LOG_FILTERS,
  type DiagnosticLogDetail,
  type DiagnosticLogFilters,
  type DiagnosticLogPage,
  type DiagnosticLogSummary,
  diagnosticLogUrl,
  loadDiagnosticLogFilters,
  persistDiagnosticLogFilters,
} from "./diagnosticLogs";
import { type DiagnosticLogDetailState, UsageLogsView } from "./usage/UsageLogsView";

export { LogDetail } from "./usage/UsageLogDetail";
export { UsageLogsView, type UsageLogsViewProps } from "./usage/UsageLogsView";

export function UsageLogs({ dense = false }: { dense?: boolean }): React.JSX.Element {
  const [filters, setFilters] = useState<DiagnosticLogFilters>(() => loadDiagnosticLogFilters());
  const [draftFilters, setDraftFilters] = useState<DiagnosticLogFilters>(() =>
    loadDiagnosticLogFilters(),
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const [logs, setLogs] = useState<DiagnosticLogSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, DiagnosticLogDetailState>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const rangeAnchorMs = useRef(Date.now());

  useEffect(() => {
    persistDiagnosticLogFilters(filters);
  }, [filters]);

  const loadPage = useCallback(
    async (cursor: string | undefined, append: boolean, signal?: AbortSignal): Promise<void> => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        if (!append) rangeAnchorMs.current = Date.now();
        const response = await fetchDiagnosticLogsRaw(
          diagnosticLogUrl(filters, cursor, rangeAnchorMs.current),
          signal,
        );
        if (!response.ok) {
          throw new Error((await response.text()) || `HTTP ${String(response.status)}`);
        }
        const page = (await response.json()) as DiagnosticLogPage;
        setLogs((current) => {
          if (!append) return page.items;
          const merged = new Map(current.map((item) => [item.id, item]));
          for (const item of page.items) merged.set(item.id, item);
          return [...merged.values()];
        });
        setNextCursor(page.next_cursor ?? null);
        setError(null);
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Could not load diagnostic logs");
      } finally {
        if (append) setLoadingMore(false);
        else setLoading(false);
      }
    },
    [filters],
  );

  const refresh = useCallback(() => loadPage(undefined, false), [loadPage]);

  useEffect(() => {
    const controller = new AbortController();
    setExpandedId(null);
    void loadPage(undefined, false, controller.signal);
    return () => controller.abort();
  }, [loadPage]);

  const openFilters = (): void => {
    setDraftFilters(cloneDiagnosticLogFilters(filters));
    setFilterOpen(true);
  };
  const resetFilters = (): void => {
    const next = cloneDiagnosticLogFilters(DEFAULT_DIAGNOSTIC_LOG_FILTERS);
    setFilters(next);
    setDraftFilters(cloneDiagnosticLogFilters(next));
    setFilterOpen(false);
  };

  const copy = (key: string, value: string): void => {
    void copyText(value).then((copied) => {
      if (!copied) return;
      setCopiedKey(key);
      globalThis.setTimeout(
        () => setCopiedKey((current) => (current === key ? null : current)),
        1_500,
      );
    });
  };

  const toggleDetail = (entry: DiagnosticLogSummary): void => {
    if (expandedId === entry.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(entry.id);
    setDetails((current) => ({ ...current, [entry.id]: { loading: true } }));
    void fetchDiagnosticLogDetailRaw(entry.id)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error((await response.text()) || `HTTP ${String(response.status)}`);
        }
        return response.json() as Promise<DiagnosticLogDetail>;
      })
      .then((value) =>
        setDetails((current) => ({
          ...current,
          [entry.id]: { loading: false, value },
        })),
      )
      .catch((cause) =>
        setDetails((current) => ({
          ...current,
          [entry.id]: {
            loading: false,
            error: cause instanceof Error ? cause.message : "Could not load detail",
          },
        })),
      );
  };

  return (
    <UsageLogsView
      dense={dense}
      filters={filters}
      draftFilters={draftFilters}
      filterOpen={filterOpen}
      logs={logs}
      nextCursor={nextCursor}
      loading={loading}
      loadingMore={loadingMore}
      error={error}
      expandedId={expandedId}
      details={details}
      copiedKey={copiedKey}
      onRefresh={refresh}
      onLoadMore={() => {
        if (nextCursor) void loadPage(nextCursor, true);
      }}
      onFiltersChange={setFilters}
      onDraftFiltersChange={setDraftFilters}
      onOpenFilters={openFilters}
      onCloseFilters={() => setFilterOpen(false)}
      onApplyFilters={() => {
        setFilters(draftFilters);
        setFilterOpen(false);
      }}
      onResetFilters={resetFilters}
      onToggleDetail={toggleDetail}
      onCopy={copy}
    />
  );
}
