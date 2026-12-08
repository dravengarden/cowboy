import { test } from "bun:test";
import { strict as assert } from "node:assert";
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
