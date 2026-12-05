import { describe, expect, test } from "bun:test";
import { formatRecentAge, rankFuzzyItems, type FuzzyRankableItem } from "./fuzzyScore";

const NOW = 1_800_000_000_000;

const ITEMS: readonly FuzzyRankableItem[] = [
  {
    id: "auth",
    title: "cowboy-better-auth",
    subtitle: "columbus · Lark",
    category: "Sessions",
    lastUsedAt: NOW - 15 * 60_000,
  },
  {
    id: "ui",
    title: "cowboy-ui-redesign",
    subtitle: "columbus · Husky",
    category: "Sessions",
    lastUsedAt: NOW - 2 * 60_000,
  },
  {
    id: "plan",
    title: "decision.md · Plan v2",
    subtitle: "work-items/active",
    category: "Docs",
    lastUsedAt: NOW - 45 * 60_000,
  },
  {
    id: "db",
    title: "D1 · prod",
    subtitle: "Cloudflare D1 · ARMED",
    category: "Surfaces",
    lastUsedAt: NOW - 4 * 60_000,
  },
  {
    id: "ebpf",
    title: "stormbird-ebpf-tuning",
    subtitle: "columbus · Pika",
    category: "Sessions",
    lastUsedAt: NOW - 5 * 3600_000,
  },
];

describe("web/src/ui/workbench/fuzzyScore", () => {
  test("empty query sorts strictly by most recently used (MRU)", () => {
    const ranked = rankFuzzyItems(ITEMS, "");
    expect(ranked.map((r) => r.item.id)).toEqual(["ui", "db", "auth", "plan", "ebpf"]);
    expect(ranked.every((r) => r.mode === "recent")).toBe(true);
  });

  test("non-empty query switches to fuzzy similarity ranking and highlights title spans", () => {
    const ranked = rankFuzzyItems(ITEMS, "d1 prod");
    expect(ranked.length).toBe(1);
    expect(ranked[0]?.item.id).toBe("db");
    expect(ranked[0]?.mode).toBe("fuzzy");
    expect(ranked[0]?.titleMatches.length).toBeGreaterThanOrEqual(6);
  });

  test("prefix and word-boundary matches outrank weaker subsequence matches", () => {
    const ranked = rankFuzzyItems(ITEMS, "cui");
    expect(ranked[0]?.item.id).toBe("ui");
    expect(ranked[0]?.score).toBeGreaterThan(0);

    const exactPrefix = rankFuzzyItems(ITEMS, "storm");
    expect(exactPrefix[0]?.item.id).toBe("ebpf");
  });

  test("formatRecentAge formats compact relative timestamps", () => {
    expect(formatRecentAge(NOW - 10_000, NOW)).toBe("now");
    expect(formatRecentAge(NOW - 14 * 60_000, NOW)).toBe("14m");
    expect(formatRecentAge(NOW - 3 * 3600_000, NOW)).toBe("3h");
    expect(formatRecentAge(NOW - 48 * 3600_000, NOW)).toBe("2d");
  });
});
