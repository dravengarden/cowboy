import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  resolveShellAction,
  shellActionBinding,
  type ShellActionInputs,
} from "./shellActionBindings";
const retry = () => {};
const reload = () => {};
const hold = () => {};
const pause = () => {};
const manage = () => {};
const refresh = () => {};
const verify = () => {};
const acknowledge = () => {};
const empty = () => {};
const dismiss = () => {};
const ignore = () => {};
test("state-specific key routes prefer the visible update, hold and account actions", () => {
  const input: ShellActionInputs = {
    retrySync: retry,
    verifySession: verify,
    update: { update: { phase: "countdown", version: "1", reload, pause } },
    hold: {
      message: { id: "m", text: "Message" },
      reason: "timeout",
      retry: hold,
      draft: dismiss,
      discard: dismiss,
    },
    account: { recovery: { kind: "exhausted", account: "a", detail: "d", manage, refresh } },
    empty: { newSession: empty, commands: empty, settings: empty },
  };
  assert.equal(shellActionBinding(input, "⌘R"), reload);
  assert.equal(shellActionBinding(input, "Esc"), pause);
  assert.equal(shellActionBinding(input, "␣."), hold);
  assert.equal(shellActionBinding({ ...input, fenced: true }, "␣."), undefined);
  assert.equal(shellActionBinding(input, "␣TA"), verify);
  assert.equal(shellActionBinding(input, "␣TR"), manage);
  assert.equal(shellActionBinding(input, "␣TU"), refresh);
  assert.equal(shellActionBinding(input, "␣NS"), empty);
  assert.equal(shellActionBinding(input, "␣K"), empty);
  assert.equal(shellActionBinding(input, "␣,"), empty);
  for (const kind of ["parked", "uncertain"] as const) {
    const recovery = { kind, account: "a", detail: "d", manage, acknowledge };
    assert.equal(shellActionBinding({ account: { recovery } }, "␣,"), manage);
    assert.equal(
      shellActionBinding({ account: { recovery } }, "␣A"),
      kind === "uncertain" ? acknowledge : undefined,
    );
    assert.equal(shellActionBinding({ account: { recovery } }, "␣TU"), undefined);
  }
  assert.equal(shellActionBinding({ retrySync: retry }, "␣."), retry);
});
test("modal ownership prevents background key effects and stale acknowledgements", () => {
  const priorSend = { rows: [{ id: "m", text: "Message" }], saving: false, retry, dismiss, ignore };
  assert.equal(shellActionBinding({ priorSend }, "R"), retry);
  assert.equal(shellActionBinding({ priorSend }, "⌘↵"), ignore);
  assert.equal(shellActionBinding({ priorSend }, "Esc"), dismiss);
  assert.equal(shellActionBinding({ priorSend, retrySync: retry }, "␣."), undefined);
  assert.equal(shellActionBinding({ priorSend: { ...priorSend, saving: true } }, "⌘↵"), undefined);
  const effect = { session: "s", method: "m", sequence: "1" };
  let confirmed = false;
  const uncertain = {
    captured: effect,
    current: effect,
    confirm: () => {
      confirmed = true;
    },
    dismiss,
  };
  shellActionBinding({ uncertain }, "⌘↵")?.();
  assert.equal(confirmed, true);
  assert.equal(
    shellActionBinding(
      { uncertain: { ...uncertain, current: { ...effect, sequence: "2" } } },
      "⌘↵",
    ),
    undefined,
  );
  assert.equal(shellActionBinding({ uncertain: { ...uncertain, saving: true } }, "Esc"), undefined);
});

test("disabled exclusive decisions consume their key rather than falling through", () => {
  const priorSend = { rows: [], saving: true, retry, dismiss, ignore };
  assert.deepEqual(resolveShellAction({ priorSend }, "⌘↵"), { owned: true, action: undefined });
  assert.deepEqual(resolveShellAction({}, "⌘R"), { owned: false, action: undefined });
  assert.deepEqual(resolveShellAction({ fenced: true }, "␣."), { owned: true, action: undefined });
});

test("a terminal native receipt has no retry key action", () => {
  const message = { id: "m", text: "Held", currentTurn: true, nativeReceipt: "not_delivered" as const };
  assert.equal(shellActionBinding({ hold: { message, reason: "refused", retry, draft: dismiss, discard: dismiss } }, "␣."), undefined);
  const priorSend = { rows: [message], saving: false, retry, dismiss, ignore };
  assert.deepEqual(resolveShellAction({ priorSend }, "R"), { owned: true, action: undefined });
  assert.equal(shellActionBinding({ priorSend }, "⌘↵"), ignore);
});
