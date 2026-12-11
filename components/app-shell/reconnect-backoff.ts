// The banner can recover immediately without declaring the transport stable.
// Retain retry pressure across brief successful handshakes so a flapping
// Service does not receive a new first-attempt burst from every browser.
const STABLE_CONNECTION_MS = 60_000;

export function createReconnectBackoff(
  maxMs: number,
  now: () => number = () => Date.now(),
  random: () => number = () => Math.random(),
) {
  let failures = 0;
  let readySince: number | undefined;
  return {
    ready(): void {
      readySince = now();
    },
    failed(): number {
      if (readySince !== undefined && now() - readySince >= STABLE_CONNECTION_MS) failures = 0;
      readySince = undefined;
      failures = Math.min(failures + 1, 31);
      const nominal = Math.min(maxMs, 1_000 * 2 ** (failures - 1));
      // Positive jitter before the cap; retain a spread even at the cap.
      // The default first attempt still waits at least one second.
      const upper = Math.min(maxMs, nominal * 1.25);
      const lower = Math.min(nominal, upper * 0.8);
      return Math.round(lower + (upper - lower) * random());
    },
  };
}
