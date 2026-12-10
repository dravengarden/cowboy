import { isStallActivityBusy } from "./stallContext";
// WebKit may not expose requestIdleCallback. Its fallback is deliberately
// stricter: a quiet, on-time timer and at most one sample per turn. It is
// not a browser-provided idle deadline; callers recheck interaction state.
export function hasNativePerformanceIdle(): boolean {
  return typeof requestIdleCallback === "function" && typeof cancelIdleCallback === "function";
}

export function schedulePerformanceIdle(callback: (budget: number) => void): () => void {
  if (hasNativePerformanceIdle()) {
    const id = requestIdleCallback((deadline) => callback(deadline.timeRemaining()));
    return () => cancelIdleCallback(id);
  }
  const due = performance.now() + 1000;
  const id = setTimeout(
    () => callback(performance.now() - due <= 10 && !isStallActivityBusy() ? 8 : 0),
    1000,
  );
  return () => clearTimeout(id);
}

export function performanceIdleSampleLimit(): number {
  return hasNativePerformanceIdle() ? 16 : 1;
}
