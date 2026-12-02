import { UsageLogsView } from "./usage/UsageLogsView";
import { useUsageLogsController } from "./usage/useUsageLogsController";

export { LogDetail } from "./usage/UsageLogDetail";
export { UsageLogsView, type UsageLogsViewProps } from "./usage/UsageLogsView";

export function UsageLogs({ dense = false }: { dense?: boolean }): React.JSX.Element {
  const c = useUsageLogsController();
  return (
    <UsageLogsView
      dense={dense}
      filters={c.filters}
      draftFilters={c.draftFilters}
      filterOpen={c.filterOpen}
      logs={c.logs}
      nextCursor={c.nextCursor}
      loading={c.loading}
      loadingMore={c.loadingMore}
      error={c.error}
      expandedId={c.expandedId}
      details={c.details}
      copiedKey={c.copiedKey}
      onRefresh={c.refresh}
      onLoadMore={c.loadMore}
      onFiltersChange={c.setFilters}
      onDraftFiltersChange={c.setDraftFilters}
      onOpenFilters={c.openFilters}
      onCloseFilters={() => c.setFilterOpen(false)}
      onApplyFilters={() => {
        c.setFilters(c.draftFilters);
        c.setFilterOpen(false);
      }}
      onResetFilters={c.resetFilters}
      onToggleDetail={c.toggleDetail}
      onCopy={c.copy}
    />
  );
}
