import type { FrecencyStore } from "../../ui/workbench/fuzzyFrecency";
import type { FuzzySearchResult } from "../../ui/workbench/fuzzyScore";
import type { CompactPickerEntry } from "../../ui/workbench/FuzzyPickerCompactRows";
import { comparePalettePriority, type DesktopPaletteItem } from "./desktopPaletteItems";

export const PALETTE_SCOPES = [
  { id: "all", label: "All" },
  { id: "sessions", label: "Sessions", prefix: "@" },
  { id: "docs", label: "Docs", prefix: "#" },
  { id: "commands", label: "Commands", prefix: ">" },
  { id: "settings", label: "Settings", prefix: ":" },
] as const;

export type PaletteResult = FuzzySearchResult<DesktopPaletteItem>;
export type PaletteEntry = CompactPickerEntry<DesktopPaletteItem>;

const RECENT_GROUP_LIMIT = 12;

/** Keep the shared scorer's order within every group. In a search, the
 * highest-ranked matching group's first row leads (including exact leader
 * slots). While browsing, recent/active review picks lead once, followed by
 * the ordinary category groups. Never render a second copy of a recent row. */
export function paletteEntries(
  results: readonly PaletteResult[],
  all: boolean,
  browsing: boolean,
  frecency: FrecencyStore,
): PaletteEntry[] {
  const ranked = [...results].sort((a, b) =>
    comparePalettePriority(a.item.payload, b.item.payload),
  );
  if (!all) return ranked.map((result) => ({ result }));
  const recent = browsing
    ? ranked.filter(
        ({ item }) =>
          item.payload.available &&
          (item.payload.recent ||
            item.payload.kind === "review" ||
            frecency?.[item.id] !== undefined),
      )
    : [];
  // Active review precedence is retained, even when there are no device visits.
  const recentIds = new Set(recent.slice(0, RECENT_GROUP_LIMIT).map(({ item }) => item.id));
  const groups = new Map<string, PaletteResult[]>();
  if (recentIds.size)
    groups.set(
      "recent",
      ranked.filter(({ item }) => recentIds.has(item.id)),
    );
  if (browsing) for (const scope of PALETTE_SCOPES.slice(1)) groups.set(scope.id, []);
  for (const result of ranked) {
    if (recentIds.has(result.item.id)) continue;
    const scope = result.item.payload.scope;
    const group = groups.get(scope);
    if (group) group.push(result);
    else groups.set(scope, [result]);
  }
  return [...groups.entries()].flatMap(([id, rows]) =>
    rows.map(
      (result, index): PaletteEntry => ({
        result,
        ...(index === 0
          ? {
              group: {
                id,
                label:
                  id === "recent"
                    ? "Recent"
                    : (PALETTE_SCOPES.find((scope) => scope.id === id)?.label ?? id),
                count: rows.length,
              },
            }
          : {}),
      }),
    ),
  );
}

export function paletteScopeAfter(current: string, delta: number): string {
  const index = Math.max(
    0,
    PALETTE_SCOPES.findIndex((scope) => scope.id === current),
  );
  return PALETTE_SCOPES[(index + delta + PALETTE_SCOPES.length) % PALETTE_SCOPES.length]!.id;
}
