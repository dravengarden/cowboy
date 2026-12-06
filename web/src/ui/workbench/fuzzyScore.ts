import { parseFuzzyQuery, type FuzzyQuery, type FuzzyTerm } from "./fuzzyQuery";
import { frecencyScore, type FrecencyStore } from "./fuzzyFrecency";
import { pinyinFields } from "./fuzzyPinyin";

export interface FuzzyRankableItem {
  readonly id: string;
  readonly scope?: string | undefined;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly category?: string | undefined;
  readonly keywords?: readonly string[] | undefined;
  /** Epoch milliseconds of most recent open/use (higher = more recent). */
  readonly lastUsedAt: number;
}

export interface FuzzyRankedResult<T extends FuzzyRankableItem> {
  readonly item: T;
  readonly mode: "recent" | "fuzzy";
  /** Raw similarity score (`0` in recent mode). */
  readonly score: number;
  /** Normalized 0..100 confidence score for display in fuzzy mode. */
  readonly confidence: number;
  /** Sorted character indices inside `item.title` that matched the query. */
  readonly titleMatches: readonly number[];
}

/** Format compact MRU age (`now`, `4m`, `2h`, `3d`). */
export function formatRecentAge(lastUsedAt: number, now: number): string {
  const mins = Math.floor(Math.max(0, now - lastUsedAt) / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${String(mins)}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${String(hours)}h`;
  return `${String(Math.floor(hours / 24))}d`;
}

export interface FuzzySearchItem<T> {
  id: string;
  scope: string;
  title: string;
  fields: readonly { name: string; label: string; text: string; weight: number }[];
  facets?: Record<string, string | string[]>;
  shortcut?: string;
  lastUsedAt?: number;
  payload: T;
}

export interface FuzzySearchResult<T> {
  item: FuzzySearchItem<T>;
  score: number;
  matches: { field: string; indices: number[] }[];
  reason: { field: string; label: string };
}
export interface FuzzySearchOptions<T> {
  now: number;
  frecency?: FrecencyStore;
  limit?: number;
  scope?: string;
  boosts?: (item: FuzzySearchItem<T>) => number;
}

type Hit = { score: number; indices: number[]; typo?: boolean };
type Field = FuzzySearchItem<unknown>["fields"][number];

function boundary(text: string, i: number): number {
  if (!i) return 24;
  const prev = text[i - 1] ?? "";
  const curr = text[i] ?? "";
  return /[\s\-_/.:·]/.test(prev) ||
    (/[a-z]/.test(prev) && /[A-Z]/.test(curr)) ||
    /\d/.test(prev) !== /\d/.test(curr)
    ? 12
    : 0;
}

function span(start: number, length: number): number[] {
  return Array.from({ length }, (_, i) => start + i);
}

// Optimal alignment: each cell keeps the best path ending at this character.
// A running maximum of prior nonadjacent endpoints gives affine gap costs.
function align(text: string, hay: string, needle: string, original: string): Hit | null {
  let cursor = 0;
  for (let i = 0; i < needle.length; i++) {
    const next = hay.indexOf(needle[i]!, cursor);
    if (next < 0) return null;
    cursor = next + 1;
  }
  const n = hay.length;
  const paths = new Int32Array(n * needle.length).fill(-1);
  let prev = new Float64Array(n).fill(-Infinity);
  for (let q = 0; q < needle.length; q++) {
    const row = new Float64Array(n).fill(-Infinity);
    let gap = -Infinity;
    let gapIndex = -1;
    for (let i = 0; i < n; i++) {
      if (i >= 2 && prev[i - 2]! + 4 * (i - 2) > gap) {
        gap = prev[i - 2]! + 4 * (i - 2);
        gapIndex = i - 2;
      }
      if (hay[i] !== needle[q]) continue;
      const reward = 16 + boundary(text, i) + (text[i] === original[q] ? 2 : 0);
      if (!q) row[i] = reward;
      else {
        const adjacent = i ? prev[i - 1]! + 14 : -Infinity;
        const distant = gap - 4 * i - 3;
        row[i] = reward + Math.max(adjacent, distant);
        paths[q * n + i] = adjacent >= distant ? i - 1 : gapIndex;
      }
    }
    prev = row;
  }
  let end = 0;
  for (let i = 1; i < n; i++) if (prev[i]! > prev[end]!) end = i;
  const score = Math.max(1, prev[end]! + Math.max(0, 12 - n));
  const indices: number[] = [];
  for (let q = needle.length - 1; q >= 0; q--) {
    indices.push(end);
    end = paths[q * n + end]!;
  }
  return { score, indices: indices.reverse() };
}

// One edit against a contiguous window; exact/subsequence matches take precedence.
function typo(hay: string, needle: string): Hit | null {
  const n = needle.length;
  for (let start = 0; start <= hay.length - n + 1; start++) {
    let i = 0;
    while (i < n && hay[start + i] === needle[i]) i++;
    const tail = needle.slice(i + 1);
    const at = start + i;
    if (i === n) continue;
    let length = 0;
    if (hay.startsWith(tail, at)) length = n - 1;
    else if (at < hay.length && hay.startsWith(tail, at + 1)) length = n;
    else if (at < hay.length && hay.startsWith(needle.slice(i), at + 1)) length = n + 1;
    else if (
      i + 1 < n &&
      hay[at] === needle[i + 1] &&
      hay[at + 1] === needle[i] &&
      hay.startsWith(needle.slice(i + 2), at + 2)
    )
      length = n;
    if (length && start + length <= hay.length)
      return { score: 0.25, indices: span(start, length), typo: true };
  }
  return null;
}

function matchText(text: string, term: FuzzyTerm): Hit | null {
  const needle = term.caseSensitive ? term.value : term.value.toLowerCase();
  const hay = term.caseSensitive ? text : text.toLowerCase();
  const op = term.operator ?? term.kind;
  const start =
    op === "prefix"
      ? hay.startsWith(needle)
        ? 0
        : -1
      : op === "suffix"
        ? hay.endsWith(needle)
          ? hay.length - needle.length
          : -1
        : hay.indexOf(needle);
  if (op !== "term" || hay.length > 512) {
    return start < 0
      ? null
      : { score: needle.length * 32 + boundary(text, start), indices: span(start, needle.length) };
  }
  const aligned = align(text, hay, needle, term.value);
  return aligned ?? (needle.length >= 4 ? typo(hay, needle) : null);
}

function matchField(id: string, field: Field, term: FuzzyTerm): Hit | null {
  let hit = matchText(field.text, term);
  for (const mapped of pinyinFields(id, field.text)) {
    const candidate = matchText(mapped.text, term);
    if (candidate && (!hit || candidate.score * 0.9 > hit.score)) {
      hit = {
        ...candidate,
        score: candidate.score * 0.9,
        indices: [...new Set(candidate.indices.map((i) => mapped.indices[i]!))],
      };
    }
  }
  return hit;
}

function fieldsFor<T>(item: FuzzySearchItem<T>): Field[] {
  return [
    {
      name: "title",
      label: "Title",
      text: item.title,
      weight: Math.max(1.6, ...item.fields.map((f) => f.weight + 0.1)),
    },
    ...item.fields.filter((f) => f.name !== "title"),
    ...(item.shortcut
      ? [{ name: "shortcut", label: "Shortcut", text: item.shortcut, weight: 1 }]
      : []),
  ];
}

function bestTerm<T>(item: FuzzySearchItem<T>, fields: Field[], term: FuzzyTerm) {
  const facet = term.key ? item.facets?.[term.key] : undefined;
  const candidates = term.key
    ? (typeof facet === "string" ? [facet] : (facet ?? [])).map((text) => ({
        name: term.key!,
        label: term.key!,
        weight: 1,
        text,
      }))
    : fields;
  let best: { field: Field; hit: Hit; score: number } | undefined;
  for (const field of candidates) {
    const hit = matchField(item.id, field, term);
    if (!hit) continue;
    const score = hit.typo ? hit.score : hit.score * field.weight;
    if (!best || score > best.score) best = { field, hit, score };
  }
  if (term.kind === "negate")
    return best ? undefined : { field: fields[0]!, hit: { score: 0, indices: [] }, score: 0 };
  return best;
}

function scopeMatches(scope: string | undefined, actual: string): boolean {
  return !scope || scope === actual || (scope === "doc" && actual === "draft");
}

function evaluate<T>(item: FuzzySearchItem<T>, query: FuzzyQuery, options: FuzzySearchOptions<T>) {
  if (!scopeMatches(query.scope, item.scope) || !scopeMatches(options.scope, item.scope))
    return null;
  const fields = fieldsFor(item);
  let score = 0;
  let reason = { field: "title", label: "Title" };
  let reasonScore = 0;
  let typos = 0;
  const matches = new Map<string, number[]>();
  for (const group of query.groups) {
    let winner: ReturnType<typeof bestTerm<T>>;
    for (const term of group) {
      const hit = bestTerm(item, fields, term);
      if (hit && (!winner || hit.score > winner.score)) winner = hit;
    }
    if (!winner) return null;
    score += winner.score;
    if (winner.hit.typo) typos++;
    const { name, label } = winner.field;
    if (winner.hit.indices.length) {
      matches.set(
        name,
        [...new Set([...(matches.get(name) ?? []), ...winner.hit.indices])].sort((a, b) => a - b),
      );
      if (name !== "title" && winner.score > reasonScore) {
        reason = { field: name, label };
        reasonScore = winner.score;
      }
    }
  }
  const frequency = frecencyScore(options.frecency, item.id, options.now, item.lastUsedAt);
  score = query.groups.length
    ? score + Math.min(1, frequency) * 5 + (options.boosts?.(item) ?? 0)
    : frequency;
  return {
    item,
    score,
    reason,
    matches: [...matches].map(([field, indices]) => ({ field, indices })),
    frequency,
    typos,
  };
}

export function searchFuzzy<T>(
  items: readonly FuzzySearchItem<T>[],
  query: FuzzyQuery | string,
  options: FuzzySearchOptions<T> = { now: Date.now() },
): FuzzySearchResult<T>[] {
  const parsed = typeof query === "string" ? parseFuzzyQuery(query) : query;
  const results = items
    .map((item) => evaluate(item, parsed, options))
    .filter((result) => result !== null);
  results.sort(
    (a, b) =>
      a.typos - b.typos ||
      b.score - a.score ||
      b.frequency - a.frequency ||
      a.item.title.localeCompare(b.item.title) ||
      a.item.id.localeCompare(b.item.id),
  );
  return results
    .slice(0, options.limit)
    .map(({ frequency: _frequency, typos: _typos, ...result }) => result);
}

export function countByScope<T>(results: readonly FuzzySearchResult<T>[]): Record<string, number> {
  const counts: Record<string, number> = Object.create(null);
  for (const { item } of results) counts[item.scope] = (counts[item.scope] ?? 0) + 1;
  return counts;
}

// Narrow only monotone positive groups. Crossing the typo threshold or changing
// operators can introduce new candidates, so those edits require a full scan.
function canNarrow(previous: FuzzyQuery, next: FuzzyQuery): boolean {
  return (
    previous.scope === next.scope &&
    previous.groups.length === next.groups.length &&
    previous.groups.every(
      (group, i) =>
        group.length === 1 &&
        next.groups[i]?.length === 1 &&
        group.every((term) => {
          const other = next.groups[i]![0]!;
          return (
            term.raw === other.raw ||
            (term.kind === other.kind &&
              ["term", "exact", "prefix"].includes(term.kind) &&
              other.value.startsWith(term.value) &&
              (term.kind !== "term" || term.value.length >= 4 || other.value.length < 4))
          );
        }),
    )
  );
}

export function createFuzzySearcher<T>(
  items: readonly FuzzySearchItem<T>[],
  options: FuzzySearchOptions<T> = { now: Date.now() },
) {
  let previous: FuzzyQuery | undefined;
  let candidates = items;
  const { limit, ...unlimited } = options;
  return {
    search(query: string | FuzzyQuery) {
      const parsed = typeof query === "string" ? parseFuzzyQuery(query) : query;
      const results = searchFuzzy(
        previous && canNarrow(previous, parsed) ? candidates : items,
        parsed,
        unlimited,
      );
      previous = parsed;
      candidates = results.map((r) => r.item);
      return results.slice(0, limit);
    },
  };
}

export function rankFuzzyItems<T extends FuzzyRankableItem>(
  items: readonly T[],
  query: string,
): FuzzyRankedResult<T>[] {
  if (!query.trim())
    return [...items]
      .sort(
        (a, b) =>
          b.lastUsedAt - a.lastUsedAt || a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
      )
      .map((item) => ({
        item,
        mode: "recent",
        score: 0,
        confidence: 100,
        titleMatches: [],
      }));
  const mapped = items.map((item) => ({
    id: item.id,
    title: item.title,
    scope: item.scope ?? item.category?.toLowerCase().replace(/s$/, "") ?? "",
    lastUsedAt: item.lastUsedAt,
    payload: item,
    fields: [
      { name: "subtitle", label: "Subtitle", text: item.subtitle ?? "", weight: 1 },
      {
        name: "keywords",
        label: "Keywords",
        text: [item.category ?? "", ...(item.keywords ?? [])].join(" "),
        weight: 0.85,
      },
    ],
  }));
  const results = searchFuzzy(mapped, query);
  const top = results[0]?.score ?? 1;
  return results.map((result) => ({
    item: result.item.payload,
    mode: "fuzzy",
    score: result.score,
    confidence: Math.max(12, Math.min(99, Math.round((result.score / Math.max(1, top)) * 99))),
    titleMatches: result.matches.find((m) => m.field === "title")?.indices ?? [],
  }));
}
