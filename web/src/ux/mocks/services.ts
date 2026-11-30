import type { Clock, Services } from "cowboy-web/services";

/**
 * The application clock read from the scene clock (window.uxScene.clock),
 * pinned at `now`: screenshots freeze it at `parameters.ux.clock` (declare
 * the same instant), live review freezes it here, so ages never move. Outside
 * a built scene (unit tests) it is a plain fixed clock.
 */
export function sceneClock(now: number): Clock {
  const clock = window.uxScene?.clock;
  if (!clock) return { now: () => now };
  if (!clock.frozen) clock.freeze(now);
  return { now: () => clock.now() };
}

export function fakeServices({ now }: { now: number }): Services {
  return { clock: sceneClock(now) };
}
