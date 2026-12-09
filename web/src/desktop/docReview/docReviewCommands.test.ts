import { test } from "bun:test";
import assert from "node:assert/strict";
import { docReviewCommands } from "./docReviewCommands";
import { createCommandRegistryStore } from "../commands/commandRegistryStore";
import { buildWorkspaceCommands, type CommandHostState } from "../commands/workspaceCommands";
import {
  DESKTOP_WORKSPACE_KEYS,
  DESKTOP_SHORTCUTS,
  desktopLeaderSequence,
} from "../commands/workspaceShortcuts";
import {
  assertShortcutRegistrationAllowed,
  shortcutRegistrationConflict,
  type RegisteredShortcut,
} from "../commands/shortcutRegistrationPolicy";
import { chromeShortcutConflict } from "../commands/chromeShortcutPolicy";
import { macShortcutConflict } from "../commands/macShortcutPolicy";
import { clearImeStatus, setImeComposing } from "../vim/imeStatusStore";

function fixture(
  calls: string[],
  overrides: Partial<Parameters<typeof docReviewCommands>[0]> = {},
) {
  const action = (key: string) => () => {
    calls.push(key);
  };
  return docReviewCommands({
    current: 0,
    note: 0,
    comment: null,
    blocks: [{ translatable: true }],
    model: { notes: [{ id: "note" }], resolve: action("r"), remove: action("x") },
    target: { copy: action("copy") },
    compiled: "Review notes",
    reading: { mode: "bilingual", toggle: action("T"), cycle: action("t") },
    translation: { retry: action("R") },
    canAnnotate: true,
    canDiff: true,
    canReload: true,
    canStageNotes: true,
    canApprove: true,
    canQuickApprove: true,
    move: action("move"),
    heading: action("heading"),
    startComment: action("c"),
    selectNote: action("note"),
    toggleDiff: action("D"),
    reload: action("gR"),
    stageNotes: action("s"),
    approve: action("a"),
    openQuickApproval: action("A"),
    pin: action("p"),
    promote: action("M"),
    openSession: action("o"),
    ...overrides,
  });
}

test("the actual doc commands register without conflicts against workspace paths and review regions", () => {
  const commands = fixture([]);
  const workspace = buildWorkspaceCommands({
    current: {
      draftOpen: false,
      workspace: { collapsedPanes: { sessions: false, prompt: false, conversation: false } },
    } as CommandHostState,
  });
  // Review's file selector shares both reader regions; the other artifact
  // actions and Prompt's direct sends are confined to their own regions.
  const adjacent: RegisteredShortcut[] = [
    {
      id: "files",
      sequence: desktopLeaderSequence("F"),
      regions: ["cockpit.artifact", "cockpit.doc"],
    },
    ...["[f", "]f", "-"].map((keys) => ({
      id: "files." + keys,
      vimSequence: [...keys],
      regions: ["cockpit.artifact", "cockpit.doc"],
    })),
    ...["m", "c", "r"].map((key) => ({
      id: "artifact." + key,
      vimSequence: [key],
      regions: ["cockpit.artifact"],
    })),
    { id: "artifact.copy", sequence: desktopLeaderSequence("Y"), regions: ["cockpit.artifact"] },
    { id: "artifact.stage", shortcut: "Mod+Enter", regions: ["cockpit.artifact"] },
    { id: "composer.submit", shortcut: "Mod+Enter", regions: ["prompt.composer"] },
    { id: "composer.currentTurn", shortcut: "Mod+Shift+Enter", regions: ["prompt.composer"] },
  ];
  const registry = createCommandRegistryStore<RegisteredShortcut>();
  for (const command of [...workspace, ...adjacent]) registry.map.set(command.id, command);
  for (const command of commands) {
    assertShortcutRegistrationAllowed(command, registry.map.values());
    registry.map.set(command.id, command);
    assert.deepEqual(command.regions, ["cockpit.doc"]);
    for (const [id, path] of Object.entries(DESKTOP_WORKSPACE_KEYS)) {
      if (!path) continue;
      assert.equal(
        shortcutRegistrationConflict(command, [{ id, sequence: desktopLeaderSequence(path) }]),
        null,
      );
    }
    for (const [id, shortcut] of Object.entries(DESKTOP_SHORTCUTS)) {
      const strokes = shortcut.split(" → ");
      assert.equal(
        shortcutRegistrationConflict(command, [
          strokes.length > 1 ? { id, sequence: strokes } : { id, shortcut },
        ]),
        null,
      );
    }
    for (const mac of [false, true]) {
      assert.equal(chromeShortcutConflict(command.id, command.shortcut, mac), null);
      assert.equal(macShortcutConflict(command.id, command.shortcut, mac), null);
    }
  }
  assert.deepEqual(
    new Set(commands.flatMap((c) => (c.vimSequence ? [c.vimSequence.join("")] : []))),
    new Set([
      "j",
      "k",
      "gg",
      "G",
      "]]",
      "[[",
      "c",
      "n",
      "N",
      "r",
      "x",
      "D",
      "gR",
      "t",
      "T",
      "R",
      "s",
      "a",
      "A",
      "p",
      "M",
      "o",
    ]),
  );
  assert.equal(commands.find((c) => c.vimSequence?.join("") === "s")?.shortcut, "Mod+Enter");
  assert.equal(commands.find((c) => c.vimSequence?.join("") === "a")?.shortcut, "Mod+Shift+Enter");
  assert.deepEqual(
    commands.find((c) => c.id.endsWith(".copyNotes"))?.sequence,
    desktopLeaderSequence("Y"),
  );
});

test("every registered command yields to IME, and disabled actions cannot be invoked by the palette", () => {
  const calls: string[] = [];
  const commands = fixture(calls);
  try {
    setImeComposing(false);
    for (const command of commands) {
      assert.equal(command.when?.(), false, command.id);
      command.run();
    }
    assert.deepEqual(calls, []);
  } finally {
    clearImeStatus();
  }
  for (const key of ["s", "a", "A", "gR", "R", "p", "M", "o"])
    commands.find((command) => command.vimSequence?.join("") === key)!.run();
  assert.deepEqual(calls, ["s", "a", "A", "gR", "R", "p", "M", "o"]);
  calls.length = 0;
  const disabled = fixture(calls, {
    canAnnotate: false,
    canReload: false,
    canDiff: false,
    canApprove: false,
    canQuickApprove: false,
    canStageNotes: false,
    pin: undefined,
    promote: undefined,
    openSession: undefined,
  });
  for (const key of ["c", "r", "x", "D", "gR", "s", "a", "A"]) {
    const command = disabled.find((c) => c.vimSequence?.join("") === key)!;
    assert.equal(command.when?.(), false);
    command.run();
  }
  assert.deepEqual(calls, []);
  assert(!disabled.some((c) => ["p", "M", "o"].includes(c.vimSequence?.join("") ?? "")));
});
