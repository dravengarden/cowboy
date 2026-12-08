import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserProductTheme } from "../../browserProductTheme";
import { DesktopPromptCompanionLayout } from "../DesktopPromptCompanionRail";
import { DesktopWorkspaceProvider } from "../DesktopWorkspaceController";
import { DesktopCommandProvider } from "../commands/DesktopCommandProvider";
import {
  captureCompanionReturn,
  companionReturnRow,
  type CompanionReturnPoint,
  type CompanionTab,
  promptWorkbenchMode,
  restoreCompanionReturn,
} from "./promptCompanionModel";

const noop = () => {};

function renderLayout(
  tab: CompanionTab | null,
  editing = false,
  hasUnsentPrompt = true,
  draftCount = 1,
) {
  return renderToStaticMarkup(
    createElement(
      BrowserProductTheme,
      null,
      createElement(
        DesktopWorkspaceProvider,
        null,
        createElement(
          DesktopCommandProvider,
          null,
          createElement(DesktopPromptCompanionLayout, {
            sessionId: "companion-model-fixture",
            containerRef: createRef<HTMLDivElement>(),
            tab,
            toggle: noop,
            editing,
            hasUnsentPrompt,
            planSlot: createElement("div", { "data-test-plan": "" }),
            pendingSlot: createElement("div", { "data-test-list": "" }),
            onFocusPrompt: noop,
            onReturnToCompose: noop,
            children: createElement("div", { "data-test-composer": "" }),
            queueCount: 2,
            draftCount,
            paused: true,
          }),
        ),
      ),
    ),
  );
}

function slotTag(html: string, name: string): string {
  return (
    html.match(new RegExp(`<div[^>]*data-desktop-prompt-${name}-slot="(?:true|)"[^>]*>`))?.[0] ?? ""
  );
}

test("compose, browse, and drill-down edit keep one stable editor slot and exclusive bodies", () => {
  for (const [tab, editing, mode] of [
    [null, false, "compose"],
    ["queued", false, "browse"],
    ["draft", false, "browse"],
    ["plan", false, "browse"],
    ["queued", true, "edit"],
    ["draft", true, "edit"],
  ] as const) {
    assert.equal(promptWorkbenchMode(tab, editing), mode);
    const html = renderLayout(tab, editing);
    assert.match(html, new RegExp(`data-desktop-prompt-state="${mode}"`));
    assert.equal((html.match(/data-test-composer=""/g) ?? []).length, 1);
    assert.equal((html.match(/data-test-list=""/g) ?? []).length, 1);
    assert.equal((html.match(/data-test-plan=""/g) ?? []).length, 1);
    const canvas = slotTag(html, "canvas");
    const companion = slotTag(html, "companion");
    assert(canvas && companion);
    assert.equal(canvas.includes('hidden=""'), mode === "browse");
    assert.equal(companion.includes('hidden=""'), mode !== "browse");
    assert.equal(html.includes("data-desktop-compose-return"), mode === "browse");
    assert.equal(html.includes("data-desktop-unsent-prompt"), mode === "browse");
  }
});

test("an empty Compose buffer has a return control without the unsent dot", () => {
  const html = renderLayout("queued", false, false);
  assert(html.includes("data-desktop-compose-return"));
  assert(!html.includes("data-desktop-unsent-prompt"));
});

test("Drafts is a first-class companion even when its count is zero", () => {
  for (const tab of [null, "draft"] as const) {
    const html = renderLayout(tab, false, false, 0);
    const chip = html.match(
      /<button[^>]*data-composer-action="companion-drafts"[^>]*>[\s\S]*?<\/button>/,
    )?.[0];
    assert(chip, "The zero-count Drafts chip is rendered");
    assert(chip.includes('aria-label="Drafts · saved prompts"'));
    assert(chip.includes('aria-label="Space D"'));
    assert(chip.includes(">0</span>"));
    assert(!chip.includes('disabled=""'));
    assert(chip.includes(`aria-expanded="${tab === "draft"}"`));
  }
});

test("the return identity follows the originating list and nearest surviving neighbors", () => {
  const point: CompanionReturnPoint = {
    tab: "queued",
    rowId: "b",
    order: ["a", "b", "c", "d"],
    scrollTop: 140,
  };
  assert.equal(companionReturnRow(point, ["d", "b", "a"]), "b");
  assert.equal(companionReturnRow(point, ["a", "c", "d"]), "c");
  assert.equal(companionReturnRow(point, ["a", "d"]), "a");
  assert.equal(companionReturnRow(point, ["other-a", "other-b"]), "other-b");
  assert.equal(companionReturnRow(point, []), null);
});

test("restoring an edit scrolls the original list and focuses the exact row without a jump", () => {
  const calls: unknown[] = [];
  const list = { scrollTop: 135 };
  const row = (id: string) => ({
    dataset: { desktopItem: id },
    focus: (options: FocusOptions) => calls.push(["focus", id, options]),
    scrollIntoView: (options: ScrollIntoViewOptions) => calls.push(["scroll", id, options]),
  });
  let rows = ["one", "two", "three"].map(row);
  const region = {
    querySelector: () => list,
    querySelectorAll: () => rows,
  };
  const root = {
    querySelector: (selector: string) => {
      assert.equal(selector, '[data-desktop-region="prompt.draft"]');
      return region;
    },
  } as unknown as ParentNode;
  const point = captureCompanionReturn(root, "draft", "two");
  assert.deepEqual(point, {
    tab: "draft",
    rowId: "two",
    order: ["one", "two", "three"],
    scrollTop: 135,
  });
  list.scrollTop = 0;
  assert(restoreCompanionReturn(root, point));
  assert.equal(list.scrollTop, 135);
  assert.deepEqual(calls, [
    ["focus", "two", { preventScroll: true }],
    ["scroll", "two", { block: "nearest", inline: "nearest" }],
  ]);
  rows = ["one", "three"].map(row);
  calls.length = 0;
  assert(restoreCompanionReturn(root, point));
  assert.deepEqual(calls, [
    ["focus", "three", { preventScroll: true }],
    ["scroll", "three", { block: "nearest", inline: "nearest" }],
  ]);
  rows = [];
  calls.length = 0;
  assert.equal(restoreCompanionReturn(root, point), null);
  assert.deepEqual(calls, []);
});
