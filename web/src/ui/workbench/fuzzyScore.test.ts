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

import { searchFuzzy, createFuzzySearcher, countByScope, type FuzzySearchItem } from "./fuzzyScore";

function item(title: string, id = title): FuzzySearchItem<string> {
  return { id, title, scope: "session", fields: [], payload: title };
}
test("optimal alignment and acronym", () => {
  expect(searchFuzzy([item("c xxxxx d xxxxx x"), item("codex")], "cdx")[0]?.item.title).toBe(
    "codex",
  );
  expect(searchFuzzy([item("cacavac"), item("cardea-v3-cutover")], "cvc")[0]?.item.title).toBe(
    "cardea-v3-cutover",
  );
  expect(searchFuzzy([item("a abc")], "abc")[0]?.matches[0]?.indices).toEqual([2, 3, 4]);
});
test("typos rank below subsequence and exact", () => {
  const items = [item("cdoex"), item("codex"), item("c-o-d-e-x")];
  expect(searchFuzzy(items, "codex").map((r) => r.item.title)).toEqual([
    "codex",
    "c-o-d-e-x",
    "cdoex",
  ]);
  for (const t of ["codx", "codax", "cod ex"])
    expect(searchFuzzy([item(t)], "codex")).toHaveLength(1);
});
test("facets, scope, negation, smart case and reason", () => {
  const a = {
    ...item("Alpha"),
    facets: { provider: "codex" },
    fields: [{ name: "branch", label: "Branch", text: "feat/cardea", weight: 1 }],
  };
  const b = { ...item("alpha"), scope: "doc" };
  expect(searchFuzzy([a, b], "@p:cdx !old ^Al card")[0]?.reason).toEqual({
    field: "branch",
    label: "Branch",
  });
  expect(searchFuzzy([a, b], "^Al !'pha")).toHaveLength(0);
  expect(searchFuzzy([a, b], "#alpha")).toHaveLength(1);
  expect(searchFuzzy([a, b], "'Alpha | 'beta")).toHaveLength(1);
  expect(countByScope(searchFuzzy([a, b], ""))).toEqual({ session: 1, doc: 1 });
});
test("pinyin highlights original indices", () => {
  for (const query of ["shujia", "sj"])
    expect(searchFuzzy([item("书架")], query)[0]?.matches[0]?.indices).toEqual([0, 1]);
});
test("empty query frecency and deterministic ties", () => {
  const items = [item("same", "b"), item("same", "a")];
  expect(searchFuzzy(items, "").map((r) => r.item.id)).toEqual(["a", "b"]);
  expect(
    searchFuzzy(items, "", { now: NOW, frecency: { b: { count: 3, lastUsedAt: NOW } } })[0]?.item
      .id,
  ).toBe("b");
});
test("incremental results equal unrestricted search, including typo threshold and limit", () => {
  const items = ["codex", "cdoex", "codex agent", "code", "agent"].map((t) => item(t));
  const options = { now: NOW, limit: 2 };
  const searcher = createFuzzySearcher(items, options);
  for (const query of ["c", "co", "cod", "code", "codex", "codex a", "codex ag", "!codex", ""]) {
    expect(searcher.search(query)).toEqual(searchFuzzy(items, query, options));
  }
});
test("5000-item three-term benchmark", () => {
  const items = Array.from({ length: 5000 }, (_, i) =>
    item(i % 50 === 0 ? "cowboy codex agent" : `session project task ${i}`, String(i)),
  );
  const times: number[] = [];
  for (let i = 0; i < 15; i++) {
    const start = performance.now();
    searchFuzzy(items, "cow cod ag", { now: NOW });
    times.push(performance.now() - start);
  }
  const median = times.sort((a, b) => a - b)[7]!;
  console.log("Fuzzy benchmark median:", median.toFixed(2), "ms");
  expect(median).toBeLessThan(100);
});
