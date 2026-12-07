export interface MeasuredAction {
  id: string;
  width: number;
  foldRank?: number | undefined;
  /** Room required before a secondary action may be shown inline. */
  foldBelow?: number | undefined;
}

/** Always keep required controls and the overflow anchor; fold whole chips
 * rather than remove their keycaps. Steer has the lowest rank. */
export function foldPromptActions(
  actions: readonly MeasuredAction[],
  available: number,
  gap: number,
): string[] {
  const folded: string[] = [];
  const candidates = actions
    .filter((a) => a.foldRank !== undefined)
    .sort((a, b) => a.foldRank! - b.foldRank!);
  let total = actions.reduce((n, a) => n + a.width, 0) + Math.max(0, actions.length - 1) * gap;
  for (const candidate of candidates) {
    if (available >= (candidate.foldBelow ?? 0)) continue;
    folded.push(candidate.id);
    total -= candidate.width + gap;
  }
  for (const candidate of candidates) {
    if (total <= available + 0.5) break;
    if (folded.includes(candidate.id)) continue;
    folded.push(candidate.id);
    total -= candidate.width + gap;
  }
  return folded;
}
