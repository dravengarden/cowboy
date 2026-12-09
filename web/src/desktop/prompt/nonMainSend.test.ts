import { test } from "bun:test";
import assert from "node:assert/strict";
import type { SessionMeta } from "../../protocol";
import {
  destinationUnavailable,
  requestPromptDelivery,
  type PromptSendIntent,
} from "./nonMainSend";

const main: SessionMeta = {
  id: "main",
  title: "Main work",
  provider: "codex",
  cwd: "/",
  status: "running",
};
const target: SessionMeta = { ...main, id: "worker", title: "T1" };

test("Main delivers immediately but every worker delivery choice requests confirmation", () => {
  let sent = 0;
  let pending: PromptSendIntent | undefined;
  const destination = {
    main,
    target,
    request: (intent: PromptSendIntent) => {
      pending = intent;
      return true;
    },
  };
  for (const mode of [
    "send",
    "front",
    "steer",
    "tool_boundary",
    "wrap_up",
    "send_and_pause",
    "back",
    "pause",
    "retry",
    "step",
  ]) {
    const intent = {
      sessionId: target.id,
      text: "one\ntwo",
      attachmentCount: 1,
      mode,
      send: () => sent++,
    };
    const before = sent;
    assert.equal(requestPromptDelivery(destination, intent), true);
    assert.equal(pending, intent);
    assert.equal(sent, before);
    pending?.send();
    assert.equal(sent, before + 1);
    requestPromptDelivery(destination, { ...intent, sessionId: main.id });
    assert.equal(sent, before + 2);
  }
});

test("lost write authority and ended sessions disable confirmation", () => {
  assert.equal(destinationUnavailable(target, true), undefined);
  assert.ok(destinationUnavailable(target, false));
  assert.ok(destinationUnavailable(undefined, true));
  for (const status of ["exited", "crashed", "interrupted"] as const)
    assert.ok(destinationUnavailable({ ...target, status }, true));
});
