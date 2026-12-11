import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renameSlot, sidebarRenameSlot } from "./renameSlots";
import { SidebarRenameFrame } from "./SidebarRenameFrame";
import { sidebarRenameLayoutSx } from "./sidebarRenameLayout";
import { SIDEBAR_CHILD_PEEK_WRAP_QUERY } from "../sessions/sessionListRowStyles";

test("only Desktop Navigator title slots opt into the row-width editor", () => {
  assert.deepEqual(sidebarRenameSlot("item"), {
    ...renameSlot("item", "sidebar"),
    "data-rename-row-slot": "",
  });
  for (const surface of ["sidebar", "tab", "title"] as const)
    assert.equal("data-rename-row-slot" in renameSlot("item", surface), false);

  assert.deepEqual(Object.keys(sidebarRenameLayoutSx), ["& > [data-ui-inline-editing]"]);
  const editedRow = sidebarRenameLayoutSx["& > [data-ui-inline-editing]"];
  assert.deepEqual(editedRow["& [data-rename-row-slot], & [data-rename-lane]"], {
    flex: "1 1 0",
    minWidth: 0,
  });
  assert.equal(
    editedRow["&:has([data-rename-row-slot]):has([data-desktop-row-facts])"][
      "& [data-desktop-row-facts]"
    ].visibility,
    "hidden",
  );
  assert.deepEqual(
    editedRow["&[data-session-child-row] > [data-sidebar-peek-host]"][
      SIDEBAR_CHILD_PEEK_WRAP_QUERY
    ],
    { display: "inline-flex", visibility: "hidden", pointerEvents: "none" },
    "a wrapped Peek slot retains its line, without paint or hit targets",
  );
});

test("the sidebar rename frame has one native field, one Save, one Cancel and local validation", () => {
  const markup = renderToStaticMarkup(
    createElement(SidebarRenameFrame, {
      children: createElement("input", {
        "data-rename-input": "",
        "aria-errormessage": "invalid-name",
      }),
      validation: "Enter a valid name.",
      validationId: "invalid-name",
      finish: () => {},
    }),
  );
  for (const attribute of [
    "data-rename-frame",
    "data-rename-input",
    'data-rename-action="save"',
    'data-rename-action="cancel"',
    'id="invalid-name"',
  ]) {
    assert.equal(markup.split(attribute).length - 1, 1, attribute);
  }
  assert.ok(markup.includes('aria-label="Save name (Enter)"'));
  assert.ok(markup.includes('aria-label="Cancel name (Esc)"'));
  assert.ok(markup.includes('role="alert"'));
  assert.ok(!markup.includes("data-ui-context-dock"));
});
