import { test } from "bun:test";
import assert from "node:assert/strict";
import { deferredReceipt } from "../deferredReceipt";
import { createRenameController, renameKeyIntent, type RenameTarget } from "./renameController";

function fixture(save: RenameTarget["save"] = async () => {}) {
  const controller = createRenameController();
  const target: RenameTarget = {
    key: "session",
    kind: "session",
    title: "Original",
    surface: "sidebar",
    save,
  };
  controller.open(target);
  const id = controller.get().editing!.id;
  return { controller, target, id, change: (value: string) => controller.change(id, value) };
}

test("Enter saves exactly once, keeps pending until the receipt, then exits", async () => {
  const receipt = deferredReceipt();
  const writes: string[] = [];
  const { controller, id, change } = fixture((title) => {
    writes.push(title);
    return receipt.promise;
  });
  change("  Next  ");
  assert.equal(controller.finish(id, "save"), true);
  assert.equal(controller.finish(id, "blur"), false);
  assert.equal(controller.get().editing, null);
  assert.deepEqual(writes, ["Next"]);
  assert.equal(controller.get().pending.length, 1);
  receipt.resolve();
  await Promise.resolve();
  assert.equal(controller.get().pending.length, 0);
});

test("Escape, unchanged and empty input restore without writing", () => {
  for (const [reason, value] of [
    ["cancel", "Different"],
    ["save", "  Original  "],
    ["blur", "   "],
  ] as const) {
    const { controller, id, change } = fixture(async () => assert.fail("unexpected write"));
    change(value);
    assert.equal(controller.finish(id, reason), true);
    assert.equal(controller.get().editing, null);
    assert.equal(controller.get().pending.length, 0);
  }
});

test("a changed nonempty blur commits but does not finish a later editor", async () => {
  const receipt = deferredReceipt();
  const { controller, id, change, target } = fixture(() => receipt.promise);
  change("Blurred");
  controller.finish(id, "blur");
  assert.equal(controller.open(target), false, "no duplicate pending operation for that entity");
  controller.open({ ...target, key: "another" });
  receipt.resolve();
  await Promise.resolve();
  assert.equal(controller.get().editing?.target.key, "another");
});

test("a definitive failure reverts the optimistic title and Retry retains the exact authored value", async () => {
  let model = "Original";
  let fail = true;
  const { controller, id, change } = fixture(async (title) => {
    model = title;
    if (fail) {
      model = "Original";
      throw new Error("Controller refused");
    }
  });
  change("  Retain this  ");
  controller.finish(id, "save");
  await Promise.resolve();
  assert.equal(model, "Original");
  const [failure] = controller.get().failures;
  assert.equal(failure?.message, "Controller refused");
  assert.equal(failure?.value, "  Retain this  ");
  controller.retry(failure!);
  assert.equal(controller.get().editing?.value, "  Retain this  ");
  fail = false;
  controller.finish(controller.get().editing!.id, "save");
  await Promise.resolve();
  assert.equal(model, "Retain this");
  assert.deepEqual(controller.get().failures, []);
});

test("invalid nonempty name stays editable on Return and is recoverable on blur", () => {
  const { controller, target } = fixture();
  controller.reset();
  controller.open({ ...target, normalize: (s) => (s.length <= 3 ? s : null) }, "Too long");
  const id = controller.get().editing!.id;
  assert.equal(controller.finish(id, "save"), false);
  assert.equal(controller.get().editing?.validation, "Enter a valid name.");
  assert.equal(controller.finish(id, "blur"), true);
  assert.equal(controller.get().failures[0]?.value, "Too long");
});

test("IME owns candidate Enter and Escape, including legacy 229 and the post-composition hold", () => {
  const event = {
    key: "Enter",
    keyCode: 13,
    isComposing: false,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  };
  assert.equal(renameKeyIntent(event, false, 0, 1000), "save");
  assert.equal(renameKeyIntent({ ...event, key: "Escape" }, false, 0, 1000), "cancel");
  assert.equal(renameKeyIntent({ ...event, isComposing: true }, false, 0, 1000), null);
  assert.equal(renameKeyIntent({ ...event, keyCode: 229 }, false, 0, 1000), null);
  assert.equal(renameKeyIntent(event, true, 0, 1000), null);
  assert.equal(renameKeyIntent(event, false, 990, 1000), null);
  assert.equal(renameKeyIntent({ ...event, key: "Escape" }, true, 0, 1000), null);
});
