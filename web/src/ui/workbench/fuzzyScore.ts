/**
 * Pure TypeScript MRU + Fuzzy Similarity ranking engine for Cowboy's
 * Neovim-style `FuzzyPicker` primitive.
 *
 * - Empty query: strictly ordered by `lastUsedAt` descending (MRU).
 * - Non-empty query: multi-token fzf/Telescope-style subsequence scoring
 *   rewarding exact prefix, word/path/camelCase boundaries, and consecutive
 *   runs, with MRU as a deterministic tie-breaker.
 */

export interface FuzzyRankableItem {
  readonly id: string;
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

function isWordBoundary(text: string, index: number): boolean {
  if (index === 0) return true;
  const prev = text[index - 1] ?? "";
  const curr = text[index] ?? "";
  if (/[\s\-_/.:·]/.test(prev)) return true;
  return prev >= "a" && prev <= "z" && curr >= "A" && curr <= "Z";
}

function scoreTokenInField(
  field: string,
  token: string,
): { score: number; indices: number[] } | null {
  const lower = field.toLowerCase();
  const qLen = token.length;
  if (qLen === 0) return { score: 0, indices: [] };

  // Prefer contiguous substring first for crisp visual highlight & higher score.
  const exactIdx = lower.indexOf(token);
  if (exactIdx !== -1) {
    const indices = Array.from({ length: qLen }, (_, offset) => exactIdx + offset);
    let score = qLen * 18;
    if (exactIdx === 0) score += 45;
    else if (isWordBoundary(field, exactIdx)) score += 28;
    // Slight bonus for shorter fields (tighter match).
    score += Math.max(0, 16 - Math.floor((field.length - qLen) / 3));
    return { score, indices };
  }

  // Subsequence scan preferring word boundaries when multiple positions exist.
  const indices: number[] = [];
  let searchFrom = 0;
  let streak = 0;
  let score = 0;
  for (let qi = 0; qi < qLen; qi++) {
    const ch = token[qi]!;
    let chosen = -1;
    for (let i = searchFrom; i < lower.length; i++) {
      if (lower[i] !== ch) continue;
      if (chosen === -1) chosen = i;
      if (isWordBoundary(field, i)) {
        chosen = i;
        break;
      }
    }
    if (chosen === -1) return null;
    const consecutive = indices.length > 0 && chosen === indices[indices.length - 1]! + 1;
    streak = consecutive ? streak + 1 : 0;
    score += 8 + streak * 10 + (isWordBoundary(field, chosen) ? 18 : 0);
    if (chosen === 0) score += 22;
    indices.push(chosen);
    searchFrom = chosen + 1;
  }

  // Penalize large spans between first and last matched characters.
  const span = (indices[indices.length - 1] ?? 0) - (indices[0] ?? 0) + 1;
  score -= Math.min(24, Math.max(0, span - qLen));
  return { score: Math.max(1, score), indices };
}

function mergeIndices(a: readonly number[], b: readonly number[]): number[] {
  const set = new Set<number>(a);
  for (const idx of b) set.add(idx);
  return Array.from(set).sort((x, y) => x - y);
}

/**
 * Rank items by MRU when `query` is empty, or by multi-token fuzzy similarity
 * when `query` has characters.
 */
export function rankFuzzyItems<T extends FuzzyRankableItem>(
  items: readonly T[],
  query: string,
): FuzzyRankedResult<T>[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return [...items]
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt || a.title.localeCompare(b.title))
      .map((item) => ({
        item,
        mode: "recent" as const,
        score: 0,
        confidence: 100,
        titleMatches: [],
      }));
  }

  const scored: Array<{ item: T; score: number; titleMatches: number[] }> = [];

  for (const item of items) {
    let totalScore = 0;
    let titleMatches: number[] = [];
    let matchedAll = true;
    const extraHaystack = [item.category ?? "", ...(item.keywords ?? [])].join(" ").trim();

    for (const token of tokens) {
      const titleHit = scoreTokenInField(item.title, token);
      const subHit = item.subtitle ? scoreTokenInField(item.subtitle, token) : null;
      const extraHit = extraHaystack ? scoreTokenInField(extraHaystack, token) : null;

      const best = Math.max(
        titleHit ? Math.round(titleHit.score * 1.6) : 0,
        subHit ? subHit.score : 0,
        extraHit ? Math.round(extraHit.score * 0.85) : 0,
      );
      if (best <= 0) {
        matchedAll = false;
        break;
      }
      totalScore += best;
      if (titleHit) {
        titleMatches = mergeIndices(titleMatches, titleHit.indices);
      }
    }

    if (matchedAll) {
      scored.push({ item, score: totalScore, titleMatches });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.item.lastUsedAt - a.item.lastUsedAt ||
      a.item.title.localeCompare(b.item.title),
  );

  const topScore = scored[0]?.score ?? 1;
  return scored.map((entry) => ({
    item: entry.item,
    mode: "fuzzy" as const,
    score: entry.score,
    confidence: Math.max(12, Math.min(99, Math.round((entry.score / Math.max(1, topScore)) * 99))),
    titleMatches: entry.titleMatches,
  }));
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
