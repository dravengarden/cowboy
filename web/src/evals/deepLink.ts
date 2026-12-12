// The Evals workspace state that a link can carry: `?evals=<base64url JSON>`.
// Decoding validates every field and drops what it does not recognise, so a
// stale or hand-edited link opens the nearest valid view instead of failing.
import { EVALS_FILTER_DIMS, type EvalsFilters } from "./vocabulary";

export const EVALS_SECTIONS = ["scorecard", "explorer", "health"] as const;
export type EvalsSection = (typeof EVALS_SECTIONS)[number];
export const EVALS_WINDOWS = ["1d", "7d", "28d", "90d"] as const;
export type EvalsWindow = (typeof EVALS_WINDOWS)[number];
export const EVALS_GRANULARITIES = ["auto", "hour", "day"] as const;
export type EvalsGranularity = (typeof EVALS_GRANULARITIES)[number];

export type EvalsCompareSpec =
  | { mode: "windows"; a_window: EvalsWindow; b_window: EvalsWindow }
  | { mode: "strata"; dim: string; a: string; b: string };

export interface EvalsViewState {
  section: EvalsSection;
  window: EvalsWindow;
  filters: EvalsFilters;
  metric: string | null;
  granularity: EvalsGranularity;
  by: string | null;
  sharedY: boolean;
  dim: string | null;
  compare: EvalsCompareSpec | null;
  /** The chart a copied link points at; scrolled into view on open. */
  chart: string | null;
}

export const DEFAULT_EVALS_STATE: EvalsViewState = {
  section: "scorecard",
  window: "7d",
  filters: {},
  metric: null,
  granularity: "auto",
  by: null,
  sharedY: true,
  dim: null,
  compare: null,
  chart: null,
};

const TOKEN = /^[A-Za-z0-9_.:/@+-]{1,96}$/;
const token = (value: unknown): string | null =>
  typeof value === "string" && TOKEN.test(value) ? value : null;
const member = <T extends string>(values: readonly T[], value: unknown, fallback: T): T =>
  values.includes(value as T) ? (value as T) : fallback;

function filters(value: unknown): EvalsFilters {
  if (typeof value !== "object" || value === null) return {};
  const result: Record<string, string[]> = {};
  for (const dim of EVALS_FILTER_DIMS) {
    const raw = (value as Record<string, unknown>)[dim];
    if (!Array.isArray(raw)) continue;
    const values = [...new Set(raw.map(token).filter((item): item is string => item !== null))];
    if (values.length > 0) result[dim] = values.slice(0, 16);
  }
  return result;
}

function compare(value: unknown): EvalsCompareSpec | null {
  if (typeof value !== "object" || value === null) return null;
  const spec = value as Record<string, unknown>;
  if (spec.mode === "windows") {
    const a = member(EVALS_WINDOWS, spec.a_window, "7d");
    const b = member(EVALS_WINDOWS, spec.b_window, "28d");
    return { mode: "windows", a_window: a, b_window: b };
  }
  const dim = token(spec.dim);
  const a = token(spec.a);
  const b = token(spec.b);
  return spec.mode === "strata" && dim && a && b ? { mode: "strata", dim, a, b } : null;
}

export function normalizeEvalsState(value: unknown): EvalsViewState {
  if (typeof value !== "object" || value === null) return DEFAULT_EVALS_STATE;
  const raw = value as Record<string, unknown>;
  const metric = token(raw.metric);
  return {
    section: member(EVALS_SECTIONS, raw.section, metric ? "explorer" : "scorecard"),
    window: member(EVALS_WINDOWS, raw.window, DEFAULT_EVALS_STATE.window),
    filters: filters(raw.filters),
    metric,
    granularity: member(EVALS_GRANULARITIES, raw.granularity, "auto"),
    by: token(raw.by),
    sharedY: raw.sharedY !== false,
    dim: token(raw.dim),
    compare: compare(raw.compare),
    chart: token(raw.chart),
  };
}

function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64url(value: string): string {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

/** Only fields that differ from the defaults are written. */
export function encodeEvalsState(state: EvalsViewState): string {
  const compact: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(state)) {
    const fallback = DEFAULT_EVALS_STATE[key as keyof EvalsViewState];
    if (JSON.stringify(value) !== JSON.stringify(fallback)) compact[key] = value;
  }
  return base64url(JSON.stringify(compact));
}

export function decodeEvalsState(value: string): EvalsViewState | null {
  if (!/^[A-Za-z0-9_-]{0,4096}$/.test(value)) return null;
  try {
    return normalizeEvalsState(JSON.parse(fromBase64url(value)));
  } catch {
    return null;
  }
}

export function buildEvalsLink(href: string, state: EvalsViewState): string {
  const url = new URL(href);
  url.hash = "";
  url.search = "";
  url.searchParams.set("evals", encodeEvalsState(state));
  return url.toString();
}

/** Read and strip the deep link: the state (null when absent or invalid)
 * and the URL to put back without `evals`. */
export function consumeEvalsDeepLink(href: string): {
  present: boolean;
  state: EvalsViewState | null;
  cleaned: string;
} {
  const url = new URL(href);
  const raw = url.searchParams.get("evals");
  if (raw === null) return { present: false, state: null, cleaned: href };
  url.searchParams.delete("evals");
  return {
    present: true,
    state: decodeEvalsState(raw),
    cleaned: `${url.pathname}${url.search}${url.hash}`,
  };
}
