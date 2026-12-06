export type FrecencyStore = Readonly<Record<string, { count: number; lastUsedAt: number }>>;
const HALF_LIFE = 3 * 24 * 60 * 60 * 1000;

export function recordUse(store: FrecencyStore, id: string, now: number): FrecencyStore {
  return { ...store, [id]: { count: (store[id]?.count ?? 0) + 1, lastUsedAt: now } };
}

export function frecencyScore(
  store: FrecencyStore | undefined,
  id: string,
  now: number,
  lastUsedAt?: number,
): number {
  const entry = store?.[id];
  const last = entry?.lastUsedAt ?? lastUsedAt;
  if (last === undefined) return 0;
  return Math.log2(1 + (entry?.count ?? 1)) * 2 ** (-Math.max(0, now - last) / HALF_LIFE);
}
