import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionMeta } from "../protocol";
import { providerName } from "../providerPresentation";
import { shortcutRegistrationConflict } from "../desktop/commands/shortcutRegistrationPolicy";
import { desktopCommandShortcut } from "../desktop/commands/workspaceShortcuts";
import { SidebarSessionPeekCard, sidebarSessionPeekRows } from "./SidebarSessionPeekCard";
import { applySessionChildFold, sessionChildFoldAction } from "./sessionChildFoldKeys";
import { sidebarPeekCommand } from "./useSidebarPeekCommands";
import { placeSidebarPeek } from "./sidebarPeekPlacement";
import { SidebarPeek, SidebarPeekToggle } from "./SidebarPeekHost";

const workspace = "/home/fixture/columbus/projects/synthetic-monorepo/cowboy";
const execution = "/srv/storage/fast0/cowboy-machine/worktrees/synthetic/ss-example";
const session: SessionMeta = {
  id: "session",
  title: "Perf optimized",
  provider: "claude-code",
  status: "running",
  cwd: "/runtime/session",
  machine_id: "ovh",
  workspace_name: "columbus/cowboy",
  workspace_source_path: workspace,
  execution_binding: {
    schema: 1,
    phase: "ready",
    runtime: { machine_id: "ovh", cwd: "/runtime/session" },
    environment: { protocol: 1, machine_id: "hawk" },
    workspace: { cwd: execution },
  },
};
const account = {
  id: "fixture-account",
  label: "Claude · Lark",
  short: "Lark",
  description: "Account: Claude · Lark",
  named: true,
  available: true,
};
const props = { session, account, model: "opus", effort: "high" };

test("peek preserves full identity in one compact grid; path actions copy exact values", () => {
  const summary = { tasks: 5, forks: 0, active: 4, attention: 0 };
  const rows = sidebarSessionPeekRows({ ...props, childSummary: summary, copyPaths: true });
  assert.deepEqual(
    rows.map((row) => row.label),
    ["Project", "Account", "Run", "Workspace", "Execution directory", "Links"],
  );
  assert.equal(rows[1]!.value, `${providerName(session.provider)} · Lark`);
  assert.equal(rows[2]!.value, "opus · high · OVH → Hawk");
  const html = renderToStaticMarkup(
    createElement(SidebarSessionPeekCard, {
      ...props,
      childSummary: summary,
      copyPaths: true,
    }),
  );
  assert.match(html, /5 linked · 4 running · 5 workers/);
  assert.doesNotMatch(
    html,
    /Linked attention|0 running|0 forks|0 need attention|data-sidebar-linked-attention/,
  );
  assert.match(html, /data-ui-tooltip-kv/);
  assert.match(html, /font-variant-numeric:tabular-nums/);
  for (const [label, value] of [
    ["Workspace", workspace],
    ["Execution directory", execution],
  ]) {
    assert.ok(html.includes(`aria-label="Copy ${label}: ${value}"`));
  }
  assert.equal((html.match(/data-ui-context-dock-info-action/g) ?? []).length, 2);
  assert.match(html, /white-space:nowrap/);
  assert.match(html, /text-overflow:ellipsis/);
});

test("no zero/duplicate identity rows and warning-only linked attention", () => {
  const html = renderToStaticMarkup(
    createElement(SidebarSessionPeekCard, {
      ...props,
      childSummary: { tasks: 2, forks: 1, active: 0, attention: 1 },
      attention: "Approval needed",
    }),
  );
  assert.match(html, /3 linked · 2 workers · 1 fork/);
  assert.match(html, /data-sidebar-linked-attention/);
  assert.match(html, /var\(--cb-status-warning-fg\)/);
  assert.doesNotMatch(
    html,
    /0 running|<dt[^>]*>Status<\/dt>|<dt[^>]*>Provider<\/dt>|data-sidebar-copy-path/,
  );
  const noChildren = sidebarSessionPeekRows({
    ...props,
    childSummary: { tasks: 0, forks: 0, active: 0, attention: 0 },
    account: { ...account, available: false, short: "Account unavailable" },
  });
  assert.ok(!noChildren.some((row) => row.label === "Links"));
  assert.ok(noChildren.some((row) => row.label === "Account binding" && row.tone === "warning"));
  assert.ok(noChildren.some((row) => row.label === "Account ID" && row.value === account.id));
});

test("gh is registered only in Sessions; gg and gs remain the prefix owner's commands", () => {
  assert.deepEqual(sidebarPeekCommand.regions, ["sessions.list"]);
  assert.equal(desktopCommandShortcut(sidebarPeekCommand), "g → h");
  assert.equal(shortcutRegistrationConflict(sidebarPeekCommand, []), null);
  for (const keys of [["g", "g"], ["g", "s"], ["p"]]) {
    assert.ok(shortcutRegistrationConflict({ ...sidebarPeekCommand, vimSequence: keys }, []));
  }
  assert.ok(
    shortcutRegistrationConflict({ ...sidebarPeekCommand, regions: ["prompt.queued"] }, []),
  );
  assert.match(
    shortcutRegistrationConflict({ ...sidebarPeekCommand, id: "duplicate" }, [sidebarPeekCommand])!,
    /overlaps/,
  );
});

test("row fold keys use the chevron idempotently and never claim a leaf's za", () => {
  let expanded = false,
    clicks = 0;
  const fold = {
    getAttribute: () => String(expanded),
    click: () => {
      expanded = !expanded;
      clicks++;
    },
  };
  const parent = {
    dataset: { sessionHasChildren: "true" },
    querySelector: () => fold,
  } as unknown as HTMLElement;
  assert.equal(applySessionChildFold(parent, sessionChildFoldAction("o")), true);
  assert.equal(applySessionChildFold(parent, sessionChildFoldAction("o")), true);
  assert.equal(clicks, 1);
  assert.equal(applySessionChildFold(parent, sessionChildFoldAction("c")), true);
  assert.equal(applySessionChildFold(parent, sessionChildFoldAction("c")), true);
  assert.equal(clicks, 2);
  assert.equal(applySessionChildFold(parent, sessionChildFoldAction("a")), true);
  assert.equal(expanded, true);
  assert.equal(clicks, 3);
  assert.equal(applySessionChildFold({ dataset: {} } as HTMLElement, "toggle"), false);
  assert.equal(applySessionChildFold(parent, sessionChildFoldAction("M")), false);
});

test("joined Peek uses the row's full width, flips without a gap and never escapes any pane edge", () => {
  const bounds = { left: 6, right: 354, top: 32, bottom: 600 };
  const row = { left: 18, right: 348, top: 200, bottom: 248 };
  assert.deepEqual(placeSidebarPeek(row, bounds, 150, 42), {
    side: "bottom",
    left: 18,
    top: 200,
    width: 330,
    extensionHeight: 192,
    showDetails: true,
  });
  const bottom = { ...row, top: 540, bottom: 588 };
  assert.deepEqual(placeSidebarPeek(bottom, bounds, 150, 42), {
    side: "top",
    left: 18,
    top: 348,
    width: 330,
    extensionHeight: 192,
    showDetails: true,
  });
  for (const outside of [
    { ...row, left: 5 },
    { ...row, right: 355 },
    { ...row, top: 31 },
    { ...row, bottom: 601 },
  ])
    assert.equal(placeSidebarPeek(outside, bounds, 150, 42), null);
});

test("short panes keep a joined actionable footer rather than clipping rich copy controls", () => {
  const bounds = { left: 6, right: 354, top: 100, bottom: 300 };
  const row = { left: 18, right: 348, top: 180, bottom: 228 };
  assert.deepEqual(placeSidebarPeek(row, bounds, 150, 42), {
    side: "bottom",
    left: 18,
    top: 180,
    width: 330,
    extensionHeight: 42,
    showDetails: false,
  });
  assert.equal(placeSidebarPeek(row, bounds, 150, 0), null);
  assert.equal(placeSidebarPeek(row, bounds, 150, 90), null);
});

test("[PERF-CI-04] collapsed sidebar row hosts never mount buttons or invoke lazy details", () => {
  let calls = 0;
  const html = renderToStaticMarkup(
    createElement(SidebarPeek, {
      label: "Session details and actions",
      enabled: true,
      actions: [],
      details: () => {
        calls++;
        return "Full identity";
      },
    }),
  );
  assert.equal(calls, 0);
  assert.match(html, /data-sidebar-peek-host=/);
  assert.match(html, /data-rename-yield=/);
  assert.match(html, /data-ui-context-dock-keys="gh"/);
  assert.doesNotMatch(html, /<button|data-sidebar-peek-card|Full identity/);
});

test("gh is a real row-local toggle, with an honest pressed state and expand/collapse chevron", () => {
  for (const expanded of [false, true]) {
    const html = renderToStaticMarkup(
      createElement(SidebarPeekToggle, {
        focused: true,
        pressed: expanded,
        expanded,
        onClick: () => {},
      }),
    );
    assert.match(html, /<button[^>]*data-sidebar-peek-toggle/);
    assert.ok(html.includes(`aria-pressed="${expanded}"`));
    assert.ok(html.includes(`aria-expanded="${expanded}"`));
    assert.ok(html.includes('aria-label="Toggle details peek (gh)"'));
    assert.ok(html.includes(expanded ? "ExpandLessIcon" : "ExpandMoreIcon"));
    assert.doesNotMatch(html, /\stitle=/);
  }
});
