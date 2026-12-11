import { isStallActivityBusy } from "./stallContext";

export const PERFORMANCE_CHECK_MS = 30_000;
export const PERFORMANCE_TURNS_PER_CHECK = 4;
// Transport age is independent of the idle check cadence.
export const PERFORMANCE_TRANSPORT_MAX_AGE_MS = 15 * 60_000;

export function periodicPerformanceCheck(check: () => void): () => void {
  const timer = setInterval(check, PERFORMANCE_CHECK_MS);
  return () => clearInterval(timer);
}

/** Return the sample allowance for this particular idle opportunity. A
 * WebKit quiet timer is not a browser-provided deadline; a late or busy
 * callback spends a turn without permitting collection. */
export function schedulePerformanceIdle(callback: (sampleLimit: number) => void): () => void {
  if (typeof requestIdleCallback === "function" && typeof cancelIdleCallback === "function") {
    const id = requestIdleCallback((deadline) => callback(deadline.timeRemaining() >= 8 ? 8 : 0));
    return () => cancelIdleCallback(id);
  }
  const due = performance.now() + 1000;
  const id = setTimeout(
    () => callback(performance.now() - due <= 10 && !isStallActivityBusy() ? 4 : 0),
    1000,
  );
  return () => clearTimeout(id);
}
