import { skillWrite } from "./cowboySkillsModel";
import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert";
import {
  COWBOY_SKILL_COMMANDS,
  expandCowboySkillCommand,
  mergeCowboySkillCommands,
} from "./cowboySkillExpansion";

test("registered Matrix skills expand once and preserve explicit requests", () => {
  for (const command of COWBOY_SKILL_COMMANDS) {
    const id = command.name.slice(7);
    const expanded = expandCowboySkillCommand(` /${command.name}\nPlease verify.\nKeep scope.`);
    assertEquals(
      expanded,
      `Use Matrix MCP skill "${id}" (call matrix_read({code:'return await matrix.skills.load("${id}")'}) once and follow its instructions; my explicit requirements below always override defaults).\n\nPlease verify.\nKeep scope.`,
    );
    assertEquals(expandCowboySkillCommand(expanded), expanded);
    assertEquals(expandCowboySkillCommand(`/${command.name}`), expanded.split("\n\n")[0]);
  }
});

test("unknown commands and literal paths do not expand", () => {
  for (const text of [
    "/cowboy:reviewer",
    "/cowboy:review/file",
    "/tmp/project",
    "please /cowboy:review",
  ]) {
    assertEquals(expandCowboySkillCommand(text), text);
  }
});

test("picker merges without duplicate commands", () => {
  const native = [
    { name: "cowboy:review", description: "existing" },
    { name: "compact", description: "compact" },
  ];
  assertEquals(mergeCowboySkillCommands(native).length, 4);
  assertEquals(native.length, 2);
});

test("CAS writes bind operation, dataset and revision to the submitted config", () => {
  const input = skillWrite({ dataset: "dataset-a", revision: 7 }, {});
  assertEquals(input.scope, "skills");
  assertEquals(input.dataset, "dataset-a");
  assertEquals(input.expected_revision, 7);
  assertEquals(input.changes, {});
  assertEquals(JSON.parse(JSON.stringify(input)).operation, input.operation);
  assertEquals(
    skillWrite({ dataset: "dataset-a", revision: 7 }, {}).operation === input.operation,
    false,
  );
});
