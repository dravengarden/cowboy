import { test } from "bun:test";
import { strict as assert } from "node:assert";
import {
  armAutoReturn,
  cancelAutoReturn,
  completeAutoReturn,
  createJumplistStore,
  EMPTY_JUMPLIST,
  JUMPLIST_LIMIT,
  jumplistDirection,
  jumpBack,
  jumpForward,
  type JumpLocation,
  pushJump,
} from "./jumplistStore";

const a: JumpLocation = { sessionId: "a", paneId: 1, scrollTop: -134, itemId: "message-1" };
const b: JumpLocation = { sessionId: "b", paneId: 2, scrollTop: 120, itemId: null };
const c: JumpLocation = { sessionId: null, paneId: null, scrollTop: 0, itemId: "draft:c" };

test("back and forward preserve exact locations including negative scroll and standalone item ids", () => {
  const state = pushJump(pushJump(EMPTY_JUMPLIST, a), b);
  const first = jumpBack(state, c);
  assert.deepEqual(first.location, b);
  const second = jumpBack(first.state, b);
  assert.deepEqual(second.location, a);
  const forward = jumpForward(second.state, a);
  assert.deepEqual(forward.location, b);
  assert.deepEqual(jumpForward(forward.state, b).location, c);
  assert.deepEqual(pushJump(second.state, a).forward, []);
  assert.equal(jumpBack(EMPTY_JUMPLIST, a).location, null);
});

test("auto-return is exact and one-shot, cancelled by any manual navigation", () => {
  const armed = armAutoReturn(EMPTY_JUMPLIST, a, "request-1", "b");
  assert.equal(completeAutoReturn(armed, b, "request-2").location, null);
  const wrongSession = completeAutoReturn(armed, c, "request-1");
  assert.equal(wrongSession.location, null);
  assert.equal(wrongSession.state.autoReturn, null);
  assert.equal(completeAutoReturn(armed, b, "request-1", true).location, null);
  const returned = completeAutoReturn(armed, b, "request-1");
  assert.deepEqual(returned.location, a);
  assert.equal(returned.state.autoReturn, null);
  assert.deepEqual(jumpForward(returned.state, a).location, b);
  assert.equal(completeAutoReturn(returned.state, a, "request-1").location, null);
  for (const manual of [
    cancelAutoReturn(armed),
    pushJump(armed, b),
    jumpBack(armed, b).state,
    jumpForward(armed, b).state,
  ]) {
    assert.equal(manual.autoReturn, null);
    assert.equal(completeAutoReturn(manual, b, "request-1").location, null);
  }
  const samePlace = armAutoReturn(pushJump(EMPTY_JUMPLIST, c), a, "local", "a");
  assert.equal(completeAutoReturn(samePlace, a, "local").location, null);
});

test("history is bounded, reload keeps navigation but not an armed return", () => {
  let raw: string | null = null;
  const storage = {
    getItem: () => raw,
    setItem: (_: string, next: string) => {
      raw = next;
    },
  };
  const store = createJumplistStore(storage);
  for (let i = 0; i < JUMPLIST_LIMIT + 20; i++)
    store.update((state) => pushJump(state, { ...a, scrollTop: i }));
  assert.equal(store.get().back.length, JUMPLIST_LIMIT);
  store.update((state) => armAutoReturn(state, b, "request", "a"));
  const reloaded = createJumplistStore(storage).get();
  assert.deepEqual(reloaded.back, store.get().back);
  assert.equal(reloaded.autoReturn, null);
});

test("platform jumplist chords never take browser zoom or unrelated modifiers", () => {
  const key = (patch: Partial<KeyboardEvent> = {}) => ({
    code: "Minus",
    key: "-",
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    ...patch,
  });
  assert.equal(jumplistDirection(key({ ctrlKey: true }), true), -1);
  assert.equal(jumplistDirection(key({ ctrlKey: true, shiftKey: true, key: "_" }), true), 1);
  assert.equal(jumplistDirection(key({ ctrlKey: true }), false), null);
  assert.equal(jumplistDirection(key({ altKey: true, key: "Process" }), false), -1);
  assert.equal(jumplistDirection(key({ altKey: true, shiftKey: true }), false), 1);
  assert.equal(jumplistDirection(key({ altKey: true, ctrlKey: true }), false), null);
  assert.equal(jumplistDirection(key({ metaKey: true }), true), null);
  assert.equal(jumplistDirection(key({ ctrlKey: true, code: "Equal", key: "=" }), true), null);
});

test("skipping a deleted history entry never loses the opposite stack", () => {
  const before = { ...pushJump(pushJump(EMPTY_JUMPLIST, a), b), forward: [c] };
  const result = jumpBack(before, c, (location) => location.sessionId !== "b");
  assert.deepEqual(result.location, a);
  assert.deepEqual(result.state.forward, [c]);
  assert.deepEqual(result.state.back, []);
});
