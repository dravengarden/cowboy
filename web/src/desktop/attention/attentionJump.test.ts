import { expect, test } from "bun:test";
import { createJumplistStore, type JumpLocation } from "../stage/jumplistStore";
import { createAttentionJumpCoordinator } from "./attentionJump";
import type { AttentionReturn } from "./attentionReturn";
import { permission } from "./testFixtures";

function location(
  sessionId: string,
  paneId: 1 | 2,
  scrollTop = 0,
  itemId = sessionId,
): JumpLocation {
  return { sessionId, paneId, itemId, scrollTop };
}

function fixture(preference: AttentionReturn = "return") {
  const origin = location("origin", 1, -123);
  const destination = location("child", 2, -44);
  const history = createJumplistStore(null);
  let current = origin;
  const opened: string[] = [];
  const restored: JumpLocation[] = [];
  const focused: string[] = [];
  const messages: string[] = [];
  const jump = createAttentionJumpCoordinator({
    history,
    preference: () => preference,
    notify: (message) => messages.push(message),
    navigation: () => ({
      location: current,
      captureLocation: () => current,
      openSession: (sessionId) => {
        opened.push(sessionId);
        current = destination;
      },
      restoreLocation: (saved) => {
        restored.push(saved);
        current = saved;
      },
      focusRequest: (key) => focused.push(key),
    }),
  });
  return {
    origin,
    destination,
    history,
    jump,
    opened,
    restored,
    focused,
    messages,
    navigate: (next: JumpLocation) => {
      current = next;
      jump.observeLocation(current);
    },
    observe: () => jump.observeLocation(current),
  };
}

test("Go pushes the exact origin, focuses the request and returns only on its confirmed answer", async () => {
  const f = fixture();
  const request = permission("child");
  f.jump.go(request);
  expect(f.opened).toEqual(["child"]);
  expect(f.history.get().autoReturn?.requestKey).toBe(request.key);
  expect(f.history.get().back).toEqual([f.origin]);
  f.observe();
  expect(f.focused).toEqual([request.key]);
  f.jump.answered(permission("other"));
  expect(f.restored).toEqual([]);
  f.jump.answered(request);
  await Promise.resolve();
  expect(f.restored).toEqual([f.origin]);
  expect(f.history.get().autoReturn).toBeNull();
  expect(f.history.get().forward).toEqual([f.destination]);
  expect(f.messages[0]).toContain("Answered · back in origin");
});

test("Stay clears auto-return but leaves ordinary jump history", () => {
  const f = fixture("stay");
  const request = permission("child");
  f.jump.go(request);
  f.observe();
  f.jump.answered(request);
  expect(f.restored).toEqual([]);
  expect(f.history.get().back).toEqual([f.origin]);
  expect(f.history.get().autoReturn).toBeNull();
});

test("manual navigation, even another pane or work item of the destination, cancels auto-return", () => {
  const f = fixture();
  const request = permission("child");
  f.jump.go(request);
  f.observe();
  f.navigate(location("child", 1, 0, "artifact"));
  f.jump.answered(request);
  expect(f.history.get().autoReturn).toBeNull();
  expect(f.restored).toEqual([]);
  expect(f.history.get().back).toEqual([f.origin]);
});

test("a disappearance without an answer receipt cannot auto-return", () => {
  const f = fixture();
  const request = permission("child");
  f.jump.go(request);
  f.observe();
  f.jump.abandoned(request.key);
  f.jump.answered(request);
  expect(f.restored).toEqual([]);
  expect(f.history.get().autoReturn).toBeNull();
});
