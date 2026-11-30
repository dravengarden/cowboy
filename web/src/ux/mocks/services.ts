import type { Clock, Services } from "cowboy-web/services";

/** A clock pinned to one instant, so ages and screenshots never move. */
export function fixedClock(now: number): Clock {
  return { now: () => now };
}

export function fakeServices({ now }: { now: number }): Services {
  return { clock: fixedClock(now) };
}
