import { createNetworkRecovery, type RecoveryClock } from "../networkRecovery";

export function recoveryFixture() {
  let now = 1_700_000_000_000;
  let visible = true;
  let online = true;
  let nextId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const page = new EventTarget();
  const doc = new EventTarget();
  const clock: RecoveryClock = {
    now: () => now,
    visible: () => visible,
    online: () => online,
    schedule(callback, delay) {
      const id = ++nextId;
      timers.set(id, { at: now + delay, callback });
      return () => {
        timers.delete(id);
      };
    },
  };
  const recovery = createNetworkRecovery({ clock, page: () => page, document: () => doc });
  const settle = async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
  };
  async function advance(ms: number) {
    const target = now + ms;
    await settle();
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      now = next[1].at;
      timers.delete(next[0]);
      next[1].callback();
      await settle();
    }
    now = target;
    await settle();
  }
  return {
    clock,
    recovery,
    page,
    doc,
    timers,
    settle,
    advance,
    visibility(value: boolean) {
      visible = value;
      doc.dispatchEvent(new Event("visibilitychange"));
    },
    online(value: boolean) {
      online = value;
      page.dispatchEvent(new Event(value ? "online" : "offline"));
    },
  };
}
