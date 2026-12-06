import { describe, expect, test } from "bun:test";
import {
  createPickerSearch,
  engineScope,
  tabForEngineScope,
  toSearchItem,
} from "./fuzzyPickerSearch";

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);

const ITEMS = [
  {
    id: "s1",
    scope: "sessions",
    title: "cardea-v3-follow-up",
    subtitle: "Cardea · hawk · Gemini 4 Neon",
    lastUsedAt: NOW - 60_000,
    running: true,
    badge: "Approval",
    previewMeta: [
      { label: "Account", value: "Husky" },
      { label: "Machine", value: "hawk" },
    ],
    searchFields: [{ name: "branch", label: "Branch", text: "feat/cardea-v3-outbox", weight: 0.9 }],
    facets: { provider: "antigravity" },
  },
  {
    id: "s2",
    scope: "sessions",
    title: "apns-retry-jitter",
    subtitle: "Cardea · hawk · Opus 5.5",
    lastUsedAt: NOW - 120_000,
    previewMeta: [{ label: "Machine", value: "hawk" }],
    facets: { provider: "claude-code" },
  },
  {
    id: "c1",
    scope: "commands",
    title: "Session Run Configuration",
    shortcut: "␣TR",
    lastUsedAt: NOW - 600_000,
  },
] as const;

describe("fuzzyPickerSearch", () => {
  test("maps plural tabs to engine scopes and back", () => {
    expect(engineScope("all")).toBeUndefined();
    expect(engineScope("sessions")).toBe("session");
    expect(tabForEngineScope("command")).toBe("commands");
  });

  test("derives facets from preview meta, status and caller facets", () => {
    const item = toSearchItem(ITEMS[0]);
    expect(item.facets?.machine).toBe("hawk");
    expect(item.facets?.account).toBe("Husky");
    expect(item.facets?.provider).toBe("antigravity");
    expect(item.facets?.status).toEqual(["running", "approval"]);
  });

  test("counts every tab and filters the active one", () => {
    const search = createPickerSearch(ITEMS, { now: NOW });
    const state = search("", "sessions");
    expect(state.counts.all).toBe(3);
    expect(state.counts.sessions).toBe(2);
    expect(state.counts.commands).toBe(1);
    expect(state.results.map((r) => r.item.id)).toEqual(["s1", "s2"]);
  });

  test("scope prefix overrides the tab", () => {
    const search = createPickerSearch(ITEMS, { now: NOW });
    const state = search(">run", "sessions");
    expect(state.prefixTab).toBe("commands");
    expect(state.results.map((r) => r.item.id)).toEqual(["c1"]);
  });

  test("finds commands by their leader slot", () => {
    const search = createPickerSearch(ITEMS, { now: NOW });
    expect(search("tr", "all").results[0]?.item.id).toBe("c1");
  });

  test("reports a non-title match as the reason", () => {
    const search = createPickerSearch(ITEMS, { now: NOW });
    const top = search("outbox", "all").results[0];
    expect(top?.item.id).toBe("s1");
    expect(top?.reason.label).toBe("Branch");
  });

  test("facet filters narrow results", () => {
    const search = createPickerSearch(ITEMS, { now: NOW });
    expect(search("p:claude", "all").results.map((r) => r.item.id)).toEqual(["s2"]);
    expect(search("is:approval", "all").results.map((r) => r.item.id)).toEqual(["s1"]);
  });
});
