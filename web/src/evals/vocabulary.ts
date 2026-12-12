// Dependency-free vocabulary shared by the eager deep-link parser and the
// lazy workspace chunk.
export const EVALS_FILTER_DIMS = [
  "provider",
  "model",
  "execution_mode",
  "session_origin",
  "account_id",
  "machine_id",
] as const;
export type EvalsFilterDim = (typeof EVALS_FILTER_DIMS)[number];
export type EvalsFilters = Partial<Record<EvalsFilterDim, readonly string[]>>;
