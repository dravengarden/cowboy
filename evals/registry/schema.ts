// Authoring contract mirrored by cowboy-plugin-sdk's EvalMetricPack.
export type Conditions = Record<string, readonly (string | boolean | number)[]>;
export type Term = { family: string; where: Conditions } & (
  | { sum: readonly string[]; count?: never }
  | { count: string; sum?: never }
);

export interface MetricDeclaration {
  id: string;
  version: number;
  title: string;
  description: string;
  domain: string;
  role: "driver" | "guardrail" | "diagnostic";
  statistic: "proportion" | "ratio" | "mean_per_unit" | "quantile";
  numerator: Term;
  denominator: Term | null;
  quantile: number | null;
  unit: "ratio" | "percent" | "tokens" | "ms" | "bytes" | "usd" | "count";
  direction: "higher_is_better" | "lower_is_better" | "neutral";
  population: { session_origin: readonly string[] };
  strata: readonly string[];
  min_units: number;
  guardrail: { threshold: number; breach: "above" | "below" } | null;
  lifecycle: "incubating" | "active" | "deprecated" | "retired";
  owner: string;
}

export interface MetricPack {
  schema: "matrix.eval_metric_pack/v1";
  registry_api: 1;
  metrics: readonly MetricDeclaration[];
}

type FirstPartyMetric = Pick<
  MetricDeclaration,
  "id" | "title" | "description" | "role" | "statistic" | "numerator" | "unit"
> &
  Partial<Pick<MetricDeclaration, "direction" | "denominator" | "quantile">> & {
    extraStrata?: readonly string[];
  };

export function firstPartyPack(domain: string, metrics: readonly FirstPartyMetric[]): MetricPack {
  return {
    schema: "matrix.eval_metric_pack/v1",
    registry_api: 1,
    metrics: metrics.map(({ extraStrata = [], ...metric }) => ({
      version: 1,
      domain,
      denominator: null,
      quantile: null,
      direction: "lower_is_better",
      population: { session_origin: ["interactive", "managed_child"] },
      strata: ["provider", "model", "execution_mode", ...extraStrata],
      min_units: 30,
      guardrail: null,
      lifecycle: "active",
      owner: "matrix",
      ...metric,
    })),
  };
}

export function sum(family: string, ...measures: string[]): Term {
  return { family, sum: measures, where: {} };
}

export function count(family: string, where: Conditions = {}, measure = "$facts"): Term {
  return { family, count: measure, where };
}
