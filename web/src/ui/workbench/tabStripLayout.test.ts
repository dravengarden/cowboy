import { describe, expect, it } from "bun:test";
import {
  computeAdaptiveTabLayout,
  estimateTabPreferredWidth,
  type TabWidthSpec,
} from "./tabStripLayout";

function makeTab(id: string, label: string, overrides: Partial<TabWidthSpec> = {}): TabWidthSpec {
  return {
    id,
    label,
    active: false,
    hasLeadingDot: false,
    hasIcon: true,
    hasDirty: false,
    showClose: false,
    ...overrides,
  };
}

describe("web/src/ui/workbench/tabStripLayout", () => {
  it("gives longer titles proportionally more width on wide screens without over-stretching short tabs", () => {
    const items = [
      makeTab("a", "D1 · stg"),
      makeTab("b", "garden-typography-redesign-workbench", { active: true, showClose: true }),
      makeTab("c", "Browser"),
    ];
    const layout = computeAdaptiveTabLayout({ items, availableWidth: 900, level: "t1" });
    expect(layout.hiddenIds).toEqual([]);
    const a = layout.visible.find((v) => v.id === "a")!;
    const b = layout.visible.find((v) => v.id === "b")!;
    const c = layout.visible.find((v) => v.id === "c")!;
    expect(b.width).toBeGreaterThan(a.width);
    expect(b.width).toBeGreaterThan(c.width);
    expect(b.compressed).toBe(false);
  });

  it("compresses tabs proportionally on medium viewports while fitting within budget", () => {
    const items = [
      makeTab("t1", "cowboy-ui-redesign", { active: true, showClose: true }),
      makeTab("t2", "cowboy-better-auth-migration"),
      makeTab("t3", "extensible-engine-architecture.md"),
      makeTab("t4", "OVH Chromium · Husky"),
      makeTab("t5", "D1 · cowboy-prod"),
    ];
    const budget = 640;
    const layout = computeAdaptiveTabLayout({ items, availableWidth: budget, level: "t1", gap: 3 });
    expect(layout.hiddenIds).toEqual([]);
    const totalW =
      layout.visible.reduce((s, v) => s + v.width, 0) + (layout.visible.length - 1) * 3;
    expect(totalW).toBeLessThanOrEqual(budget);
    expect(layout.visible[0]!.width).toBeGreaterThanOrEqual(132);
    expect(layout.visible.some((v) => v.compressed)).toBe(true);
  });

  it("overflows gracefully on narrow screens and always keeps the active tab visible", () => {
    const items = [
      makeTab("t1", "cowboy-ui-redesign"),
      makeTab("t2", "cowboy-better-auth"),
      makeTab("t3", "extensible-engine.md"),
      makeTab("t4", "OVH Browser"),
      makeTab("t5", "D1 · cowboy-prod"),
      makeTab("t6", "stormbird-ebpf-tuning", { active: true, showClose: true }),
    ];
    const layout = computeAdaptiveTabLayout({
      items,
      availableWidth: 420,
      level: "t1",
      overflowButtonWidth: 64,
      gap: 3,
    });
    expect(layout.hiddenIds.length).toBeGreaterThan(0);
    expect(layout.visible.some((v) => v.id === "t6")).toBe(true);
    const totalW =
      layout.visible.reduce((s, v) => s + v.width, 0) + (layout.visible.length - 1) * 3;
    expect(totalW).toBeLessThanOrEqual(420 - 64 - 3);
  });

  it("reserves close-button width strictly for active closable tabs", () => {
    const activeW = estimateTabPreferredWidth(
      makeTab("x", "Plan · Lasso", { active: true, showClose: true }),
      "t2",
      false,
    );
    const inactiveW = estimateTabPreferredWidth(
      makeTab("x", "Plan · Lasso", { active: false, showClose: false }),
      "t2",
      false,
    );
    expect(activeW - inactiveW).toBeGreaterThanOrEqual(18);
  });
});
