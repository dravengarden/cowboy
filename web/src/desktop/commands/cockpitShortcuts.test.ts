import { test } from "bun:test";
import { strict as assert } from "node:assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserProductTheme } from "../../browserProductTheme";
import { approvalLeaderPath, normalizeApprovalCommand } from "./approvalLeaderKeys";
import type { DesktopCommand } from "./desktopCommandHelpers";
import { desktopLeaderGroupAvailable } from "./desktopCommandHelpers";
import { sidebarLeaderChord } from "./desktopLeaderKeydown";
import {
  buildJumplistCommands,
  buildSidebarViewCommands,
  buildStageShortcutCommands,
} from "./stageShortcutCommands";
import { spotlightPrefix } from "./useLeaderSpotlightState";
import {
  desktopLeaderGroupKey,
  desktopLeaderSequence,
  desktopTabLeaderKey,
  DESKTOP_WORKSPACE_COMMANDS,
  DESKTOP_WORKSPACE_KEYS,
} from "./workspaceShortcuts";
import { chromeShortcutConflict } from "./chromeShortcutPolicy";
import { macShortcutConflict } from "./macShortcutPolicy";
import { shortcutRegistrationConflict } from "./shortcutRegistrationPolicy";
import { spatialHintJumpCommand } from "./spatialHintJump";
import { navigatorViewCommands, openNavigatorViewMenu } from "../sidebar/navigatorViewCommands";
import { DesktopNavigatorTitle } from "../sidebar/DesktopNavigatorTitle";
import { tabPinCommands } from "../shell/useDesktopTabActions";

const action = { run: () => {} };
const path = (command: DesktopCommand) => command.sequence?.slice(1).join("");
test("one Sessions group and nested layout paths; no action advertises an unmounted surface", () => {
  const stage = buildStageShortcutCommands({
    wt: action,
    wm: action,
    wd: action,
    wx: action,
    wz: action,
    wn: action,
    wo: action,
    uz: action,
    ut: action,
    wl1: action,
    wl2: action,
    wl3: action,
    wl4: action,
    wl5: action,
  });
  assert.deepEqual(
    new Set(stage.map(path)),
    new Set([
      "WT",
      "WM",
      "WD",
      "WX",
      "Z",
      "WN",
      "WO",
      "UZ",
      "UT",
      "WL1",
      "WL2",
      "WL3",
      "WL4",
      "WL5",
    ]),
  );
  assert.equal(path(stage.find((command) => command.id === "workspace.toggleZoom")!), "Z");
  assert.equal(path(stage.find((command) => command.id === "stage.wo")!), "WO");
  const folds = ["toggleSessions", "togglePrompt", "toggleConversation", "expandAllPanes"].map(
    (key) => ({
      id: `workspace.${key}`,
      sequence: desktopLeaderSequence(
        DESKTOP_WORKSPACE_KEYS[key as keyof typeof DESKTOP_WORKSPACE_KEYS],
      ),
    }),
  );
  const all = [...stage, ...folds, spatialHintJumpCommand];
  for (const command of all) assert.equal(shortcutRegistrationConflict(command, all), null);
  const paths = all.map((command) => command.sequence!.slice(1).join(""));
  assert(
    paths.every((current) =>
      paths.every((other) => current === other || !other.startsWith(current)),
    ),
  );
  assert.deepEqual(buildStageShortcutCommands({}), []);
  const views = buildSidebarViewCommands({ workspace: action, automations: action, trash: action });
  assert.deepEqual(views.map(path), ["S1", "S2", "S3"]);
  assert.equal(DESKTOP_WORKSPACE_COMMANDS.s, "group:s");
  assert.equal(DESKTOP_WORKSPACE_KEYS.focusSessions, "SS");
  assert.deepEqual(desktopLeaderGroupKey({ sequence: desktopLeaderSequence("WL4") }), {
    group: "wl",
    key: "4",
  });
  assert.equal(desktopLeaderGroupAvailable(stage, "w", "prompt", "prompt.composer"), true);
  assert.equal(desktopLeaderGroupAvailable(stage, "wl", "prompt", "prompt.composer"), true);
  assert.deepEqual(sidebarLeaderChord("s2"), { kind: "view", view: "automations" });
  assert.deepEqual(sidebarLeaderChord("0"), { kind: "nth-tab", index: 9 });
});

test("approval letters are semantic, not provider ordering or tab digits", () => {
  const semantic = [
    ["allow_once", "AY"],
    ["allow_always", "AA"],
    ["reject_once", "AN"],
    ["change_course", "AC"],
    ["reject_always", "AX"],
    ["expand", "AE"],
  ];
  for (const [kind, slot] of semantic)
    assert.equal(approvalLeaderPath({ kind: kind!, label: "Localized wording" }), slot);
  assert.equal(approvalLeaderPath({ kind: "unknown", label: "Different" }), "AD");
  assert.equal(approvalLeaderPath({ kind: "unknown", label: "Different" }, new Set(["D"])), "AI");
  const tab: DesktopCommand = {
    id: "tabs.open.1",
    title: "Tab",
    group: "Tabs",
    sequence: desktopLeaderSequence("1"),
    run: () => {},
    fallback: true,
  };
  const legacy: DesktopCommand = {
    id: "approval.choice.1",
    title: "No",
    group: "Approval",
    sequence: desktopLeaderSequence("1"),
    run: () => {},
  };
  const normalized = normalizeApprovalCommand(legacy, [tab]);
  assert.equal(path(normalized), "AN");
  assert.equal(shortcutRegistrationConflict(normalized, [tab]), null);
  assert.equal(DESKTOP_WORKSPACE_COMMANDS.a, "group:a");
  assert.equal(DESKTOP_WORKSPACE_KEYS.composerAttach, "F");
  assert.equal(DESKTOP_WORKSPACE_KEYS.composerReference, "");
  assert.deepEqual(
    Array.from({ length: 11 }, (_, index) => desktopTabLeaderKey(index)),
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", null],
  );
});

test("sidebar opener and view digits share Sessions without taking the root Pin toggle", () => {
  const selected: string[] = [];
  const views = navigatorViewCommands((view) => selected.push(view));
  const opener = {
    id: "sessions.viewMenu",
    title: "Sidebar view",
    group: "Workspace",
    sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsViewMenu),
    ...action,
  };
  let pinned = false;
  let available = true;
  const pins = tabPinCommands(
    () => {
      pinned = !pinned;
    },
    () => available,
  );
  assert.deepEqual(pins.map(path), ["P", "BP"]);
  assert.equal(pins[0]?.id, "tabs.pin");
  assert.equal(new Set(pins.map((command) => command.id)).size, 2);
  assert.deepEqual([...views, opener].map(path), ["S1", "S2", "S3", "SV"]);
  const insert = {
    id: "workspace.insertPrompt",
    sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.insertPrompt),
  };
  const commands = [...views, opener, ...pins, insert];
  for (const command of commands)
    assert.equal(shortcutRegistrationConflict(command, commands), null);
  for (const toggle of pins) {
    assert.equal(toggle.when?.(), true);
    toggle.run();
  }
  assert.equal(pinned, false, "Root and grouped alias toggle the same tab");
  available = false;
  assert(pins.every((command) => command.when?.() === false));
  views.forEach((command) => command.run());
  assert.deepEqual(selected, ["workspace", "automations", "trash"]);
});

test("Navigator exposes the selected view's icon, caret and chord without a text label", () => {
  for (const [view, title, icon] of [
    ["workspace", "Workspaces", "FolderOutlinedIcon"],
    ["automations", "Automations", "BoltOutlinedIcon"],
    ["trash", "Trash", "DeleteOutlineIcon"],
  ] as const) {
    const html = renderToStaticMarkup(
      createElement(
        BrowserProductTheme,
        null,
        createElement(DesktopNavigatorTitle, { view, onViewChange: action.run }),
      ),
    );
    const button = html.match(
      /<button[^>]*data-ui-choice-menu="Navigator"[^>]*>[\s\S]*?<\/button>/,
    )?.[0];
    assert(button);
    assert(button.includes('data-ui-choice-appearance="chip"'));
    assert(button.includes(`data-testid="${icon}"`));
    assert(button.includes("data-ui-dropdown-caret"));
    assert(button.includes('aria-label="Space SV"'));
    assert(button.includes(`aria-label="Navigator: ${title} (␣SV)"`));
    assert(!button.includes(`>${title}<`));
    assert(html.includes('data-ui-tooltip-group="toolbar"'));
  }
});

test("the sidebar opener reveals a folded pane before opening its visible trigger", () => {
  const calls: string[] = [];
  const frames: FrameRequestCallback[] = [];
  let visible = false;
  const globals = {
    document: {
      querySelector: (selector: string) => {
        assert.equal(selector, '[data-cockpit-navigator] [data-ui-choice-menu="Navigator"]');
        return {
          getClientRects: () => (visible ? [{}] : []),
          click: () => calls.push("open"),
        };
      },
    },
    requestAnimationFrame: (run: FrameRequestCallback) => frames.push(run),
  };
  const descriptors = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  try {
    for (const [key, value] of Object.entries(globals))
      Object.defineProperty(globalThis, key, { configurable: true, value });
    const reveal = () => calls.push("reveal");
    openNavigatorViewMenu(false, reveal);
    assert.deepEqual(calls, ["reveal"]);
    assert.equal(frames.length, 1);
    visible = true;
    frames.shift()!(0);
    assert.deepEqual(calls, ["reveal", "open"]);
    openNavigatorViewMenu(true, reveal);
    assert.deepEqual(calls, ["reveal", "open", "open"]);
    assert.equal(frames.length, 0);
    visible = false;
    openNavigatorViewMenu(false, reveal);
    frames.shift()!(0);
    assert.deepEqual(calls, ["reveal", "open", "open", "reveal"], "Never open on a hidden anchor");
  } finally {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("spotlight state is derived from the actual leader layer", () => {
  assert.equal(spotlightPrefix("root"), "");
  assert.equal(spotlightPrefix("group:t"), "T");
  assert.equal(spotlightPrefix("group:wl"), "WL");
  assert.equal(spotlightPrefix("sessions"), "␣");
});

test("jumplist commands are audited on both platforms and not Chrome zoom", () => {
  assert.deepEqual(
    buildJumplistCommands(action, action, true).map((cmd) => cmd.shortcut),
    ["Ctrl+-", "Ctrl+Shift+-"],
  );
  assert.deepEqual(
    buildJumplistCommands(action, action, false).map((cmd) => cmd.shortcut),
    ["Alt+-", "Alt+Shift+-"],
  );
  for (const mac of [true, false]) {
    for (const cmd of buildJumplistCommands(action, action, mac)) {
      assert.equal(chromeShortcutConflict(cmd.id, cmd.shortcut, mac), null);
      assert.equal(macShortcutConflict(cmd.id, cmd.shortcut), null);
    }
  }
});
