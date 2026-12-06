import { test } from "bun:test";
import assert from "node:assert/strict";
import { sidebarViewForDigit } from "./sidebarViews";

test("Sessions group digits select only the three Navigator views", () => {
  assert.deepEqual(["1", "2", "3"].map(sidebarViewForDigit), ["workspace", "automations", "trash"]);
  for (const key of ["", "01", "4", "s", "S"]) assert.equal(sidebarViewForDigit(key), undefined);
});

import { navigatorViewCommands } from "./navigatorViewCommands";
test("view commands route to shared title state even for an empty view", () => {
  const selected: string[] = [];
  const commands = navigatorViewCommands((view) => selected.push(view));
  commands.forEach((command) => command.run());
  assert.deepEqual(selected, ["workspace", "automations", "trash"]);
  assert.deepEqual(
    commands.map((command) => command.sequence?.slice(-2)),
    [
      ["S", "1"],
      ["S", "2"],
      ["S", "3"],
    ],
  );
});
