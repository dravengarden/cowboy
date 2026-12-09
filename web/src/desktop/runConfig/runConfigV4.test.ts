import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionCacheStrategyView, TurnCacheFact } from "../../cacheMetricsApi";
import type { ConfigOption } from "../../protocol";
import type { SessionContext } from "../../sessionContext";
import { UI_RADIUS, uiSize } from "../../ui";
import { ConfigOptionControl, RecommendedPresetControls } from "../RunConfigControls";
import { runConfigPanelSx } from "../RunConfigurationDialogView";
import { RunConfigHeader, runConfigStatusHints } from "./RunConfigModal";
import type { ModalCockpitFocus } from "../../ui/workbench/Overlay";
import { RunConfigFooter } from "./RunConfigFooter";
import { RunConfigPane } from "./RunConfigPane";
import { RunConfigReplaceCard } from "./RunConfigReplaceCard";
import { runConfigCacheSummary, runConfigLinkedCount } from "./runConfigFacts";

const noop = () => {};
const model: ConfigOption = {
  id: "model",
  name: "Model",
  currentValue: "opus",
  options: [
    { value: "opus", name: "Opus" },
    { value: "sonnet", name: "Sonnet" },
  ],
};
const latest: TurnCacheFact = {
  turn_end_seq: 10,
  occurred_at_ms: 20_000,
  model: "opus",
  stop_reason: "end_turn",
  prompt_origin: "owner",
  idle_gap_ms: 60_000,
  renewed: false,
  compacted: false,
  usage_observed: true,
  inclusive_input_tokens: 100_000,
  cached_read_tokens: 90_000,
  cache_write_tokens: 5_000,
  uncached_input_tokens: 10_000,
  other_uncached_input_tokens: 5_000,
  output_tokens: 800,
  reasoning_tokens: null,
  cached_input_share: 0.9,
  accounting_source: "turn_end",
};
const strategy: SessionCacheStrategyView = {
  effective_mode: "idle_rollover",
  rollover: {
    availability: "available",
    supported: true,
    enabled: true,
    inherited: true,
    session_override: null,
    idle_minutes: 20,
    min_context_tokens: 80_000,
    due: false,
  },
  gateway_keepalive: { supported: false, enabled: false },
};
const warm = {
  context_used: 100_000,
  context_stale: false,
  idle_ms: 6 * 60_000,
  strategy,
  recent_turns: [latest],
};

test("v4 keeps the three pane order, narrow stack, and wider split", () => {
  expect(runConfigPanelSx.gridTemplateAreas).toBe('"agent" "tools" "context"');
  const wide = runConfigPanelSx["@media (min-width: 980px)"];
  expect(wide.gridTemplateAreas).toBe('"agent context" "tools context"');
  expect(wide["&:has([data-context-workbench='split'])"].gridTemplateColumns).toBe(
    "minmax(0, 0.8fr) minmax(0, 1.6fr)",
  );
  const pane = renderToStaticMarkup(
    createElement(RunConfigPane, {
      pane: "context",
      active: true,
      title: "3 · CONTEXT",
      caption: "2 linked",
      children: "Session tree",
    }),
  );
  expect(pane).toContain('data-config-pane="context"');
  expect(pane).toContain('data-config-pane-active="true"');
  expect(pane).toContain("3 · CONTEXT");
  expect(pane).toContain(`border-radius:${UI_RADIUS.panel}px`);
  expect(pane).toContain("var(--cb-surface-canvas)");
  expect(pane).toContain("var(--cb-border-focus)");
  expect(pane).toContain('data-modal-pane="context"');
});

test("inline cache uses the latest non-compacted prefix, observed age, and only supplied estimates", () => {
  expect(runConfigCacheSummary(null)).toBeUndefined();
  expect(runConfigCacheSummary(warm)).toBe("95k cached · warm · 14m to renewal");
  expect(runConfigCacheSummary(warm, 60_000)).toBe("95k cached · warm · 13m to renewal");
  expect(runConfigCacheSummary(warm, 0, true)).toBe("95k cached · Active turn");
  expect(runConfigCacheSummary(warm, 0, false, "≈ $1.10")).toEndWith("re-write ≈ $1.10");
  const disabled = { ...strategy, rollover: { ...strategy.rollover, enabled: false } };
  expect(runConfigCacheSummary({ ...warm, strategy: disabled })).toBe(
    "95k cached · last used 6m ago",
  );
  expect(runConfigCacheSummary({ ...warm, context_stale: true })).toBe(
    "Cache tokens not reported · Warm age unknown",
  );
  expect(
    runConfigCacheSummary({ ...warm, recent_turns: [{ ...latest, compacted: true }] }),
  ).not.toContain("95k");
  expect(runConfigCacheSummary({ ...warm, idle_ms: 31 * 60_000 })).toBe("95k cached · Cold cache");
  const restricted = { ...strategy, rollover: { ...strategy.rollover, policy_restricted: true } };
  expect(runConfigCacheSummary({ ...warm, strategy: restricted })).toBe(
    "95k cached · last used 6m ago",
  );
});

test("header identifies the session and exposes cache controls without a bulky body card", () => {
  const html = renderToStaticMarkup(
    createElement(RunConfigHeader, {
      titleId: "run-config-title",
      subject: "Run configuration",
      sessionTitle: "Refactor",
      providerLabel: "Claude",
      accountLabel: "Mole",
      cacheSummary: runConfigCacheSummary(warm),
      cacheOpen: false,
      onToggleCache: noop,
      onReplace: noop,
      onClose: noop,
    }),
  );
  expect(html).toContain("Run Configuration · Refactor");
  expect(html).toContain("Claude · Mole · agent edits stage until Apply");
  expect(html).toContain("95k cached · warm · 14m to renewal");
  expect(html).toMatch(/data-run-config-cache-summary="true"[^>]*aria-expanded="false"/);
  expect(html).toContain("Replace / Fork");
  expect(html).not.toContain("data-prompt-cache-card");
  const noAccount = renderToStaticMarkup(
    createElement(RunConfigHeader, {
      titleId: "run",
      subject: "Run configuration",
      providerLabel: "Codex",
      onClose: noop,
      onToggleCache: noop,
      cacheOpen: true,
    }),
  );
  expect(noAccount).toContain("Codex · agent edits stage until Apply");
  expect(noAccount).toContain('aria-label="Prompt cache"');
  expect(noAccount).toContain('aria-expanded="true"');
});

test("pinned Replace/Fork card is a single accessible action and hides in the split", () => {
  const card = renderToStaticMarkup(createElement(RunConfigReplaceCard, { onOpen: noop }));
  expect(card).toContain("data-run-config-replace-card");
  expect(card).toContain('aria-label="Replace or fork"');
  expect(card).toContain('aria-keyshortcuts="R"');
  expect(card).toContain('aria-expanded="false"');
  expect(card).toContain("Continue with another agent, or keep both sessions");
  expect(card).toContain('aria-label="R"');
  const forkOnly = renderToStaticMarkup(
    createElement(RunConfigReplaceCard, { onOpen: noop, disabled: true, forkOnly: true }),
  );
  expect(forkOnly).toContain('aria-label="Fork"');
  expect(forkOnly).toContain('data-shortcut-state="inactive"');
  const pane = renderToStaticMarkup(
    createElement(RunConfigPane, {
      pane: "context",
      active: false,
      title: "3 · CONTEXT",
      caption: "",
      footer: createElement(RunConfigReplaceCard, { onOpen: noop }),
      children: "Tree",
    }),
  );
  expect(pane).toContain(":has([data-context-workbench='split'])");
  expect(pane.indexOf("Tree")).toBeLessThan(pane.lastIndexOf("data-run-config-replace-card"));
});

test("agent options keep real model choices, full-list picker, and staged-value warning", () => {
  const html = renderToStaticMarkup(
    createElement(ConfigOptionControl, {
      option: model,
      disabled: false,
      savedName: "Sonnet",
      onChange: noop,
    }),
  );
  expect(html).toContain('data-config-shortcut="m"');
  expect(html).toContain("data-config-select");
  expect(html).toContain('aria-pressed="true"');
  expect(html).toContain("was Sonnet");
  expect(html).toContain("data-ui-cache-impact");
  expect(html).toContain("flex-wrap:wrap");
  const presets = renderToStaticMarkup(
    createElement(RecommendedPresetControls, {
      presets: [
        {
          id: "deep",
          name: "Deep",
          detail: "Opus · careful review",
          isDefault: true,
          values: { model: "opus" },
        },
      ],
      options: [model],
      onChange: noop,
    }),
  );
  expect(presets).toContain('data-config-preset="0"');
  expect(presets).toContain('aria-pressed="true"');
  expect(presets).toContain('aria-label="1"');
  expect(presets).toContain("var(--cb-accent-bg)");
  expect(presets).toContain("var(--cb-accent-border)");
  expect(presets).toContain(uiSize(150));

  const effort: ConfigOption = {
    id: "effort",
    name: "Effort",
    currentValue: "high",
    options: [
      { value: "high", name: "High" },
      { value: "max", name: "Max" },
    ],
  };
  const preservedHtml = renderToStaticMarkup(
    createElement(ConfigOptionControl, {
      option: effort,
      disabled: false,
      cacheImpactContext: {
        provider: "claude-code",
        model: "claude-opus-5-5",
        policy: { preserving_options: ["claude-code:effort"], breaking_options: [] },
      },
      onChange: noop,
    }),
  );
  expect(preservedHtml).not.toContain("data-ui-cache-impact");

  const agThought: ConfigOption = {
    id: "thought_level",
    name: "Thinking Level",
    currentValue: "high",
    options: [{ value: "high", name: "High" }],
  };
  const breakingHtml = renderToStaticMarkup(
    createElement(ConfigOptionControl, {
      option: agThought,
      disabled: false,
      cacheImpactContext: {
        provider: "antigravity",
        model: "gemini-4-neon",
        policy: { preserving_options: ["claude-code:effort", "codex:reasoning_effort"], breaking_options: [] },
      },
      onChange: noop,
    }),
  );
  expect(breakingHtml).toContain("data-ui-cache-impact");
});

test("linked count uses confirmed persisted and pending IDs without duplicates", () => {
  const context: SessionContext = {
    revision: 2,
    applied_revision: 1,
    sources: [],
    next_agent: null,
    source_sessions: [],
    links: [
      { id: "one", available: true },
      { id: "two", available: false },
    ],
    pending_links: ["two", "three"],
    delivery: null,
    max_sources: 32,
  };
  expect(runConfigLinkedCount(undefined)).toBeUndefined();
  expect(runConfigLinkedCount(context)).toBe(3);
});

test("the footer preserves the dirty-draft action and guarded close receipt", () => {
  const footer = renderToStaticMarkup(
    createElement(RunConfigFooter, {
      apply: {
        count: 2,
        error: "",
        applying: false,
        discardArmed: true,
        onApply: noop,
        onDiscard: noop,
      },
    }),
  );
  expect(footer).toContain("data-config-apply-bar");
  expect(footer).toContain("Esc again discards them");
  expect(footer).toContain("Discard");
  expect(footer).toContain('data-leader-key="s"');
  expect(footer).toContain("Apply");
});

test("Run Config's status strip advertises only the active pane and picker grammar", () => {
  const groups = [
    {
      slots: [
        { shortcut: "1–6", label: "Preset" },
        { shortcut: "M", label: "Direct" },
        { shortcut: "J/K", label: "Field" },
        { shortcut: "⌘↵", label: "Apply" },
      ],
    },
  ];
  const agent: ModalCockpitFocus = {
    pane: "agent",
    paneLabel: "Agent",
    mode: "NORMAL",
    motionKeys: "⌃H/J/K/L",
    hasTextField: true,
    tabs: 0,
    escapeClaim: false,
  };
  expect(runConfigStatusHints(agent, groups).map((h) => h.label)).toEqual([
    "Preset",
    "Direct",
    "Field",
    "Apply",
  ]);
  expect(runConfigStatusHints({ ...agent, pane: "tools" }, groups).map((h) => h.label)).toEqual([
    "Field",
    "Apply",
  ]);
  expect(
    runConfigStatusHints(
      { ...agent, pane: "context", mode: "PICKER", escapeClaim: true },
      groups,
    ).map((h) => h.label),
  ).toEqual(["Move", "Fold/Open", "Half page", "Pane", "Leave search", "Apply"]);
});
