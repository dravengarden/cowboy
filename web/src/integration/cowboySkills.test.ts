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
    assertEquals(expandCowboySkillCommand(` /cowboy:${id}\nPlease verify.\nKeep scope.`), expanded);
    assertEquals(expandCowboySkillCommand(`/${command.name}`), expanded.split("\n\n")[0]);
  }
});

test("unknown commands and literal paths do not expand", () => {
  for (const text of [
    "/matrix:reviewer",
    "/matrix:perf/file",
    "/matrix:upgrade/file",
    "/cowboy:upgrade/file",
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
    { name: "matrix:review", description: "existing" },
    { name: "cowboy:review", description: "legacy" },
    { name: "compact", description: "compact" },
  ];
  assertEquals(mergeCowboySkillCommands(native).length, 6);
  assertEquals(
    mergeCowboySkillCommands(native).some((c) => c.name.startsWith("cowboy:")),
    false,
  );
  assertEquals(native.length, 3);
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
