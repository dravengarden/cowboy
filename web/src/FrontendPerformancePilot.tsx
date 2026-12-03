import { type ReactNode, useEffect, useMemo, useSyncExternalStore } from "react";
import { useProductAuth } from "./auth/ProductAuthGate";
import {
  disableFrontendPerformancePilot,
  frontendPerformancePilotUser,
  subscribeFrontendPerformancePilot,
} from "./frontendPerformancePolicy";
import { startPerformanceCapture } from "./performanceCapture";
import { ServicesProvider } from "./services/context";
import { createPerformanceMonitor } from "./services/performanceMonitor";
import type { PerformanceSurface } from "./services/performanceMonitor";

function platform(): "ios" | "macos" | "web" {
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  return /Macintosh/.test(ua) ? "macos" : "web";
}

export function FrontendPerformancePilot({
  surface,
  children,
}: {
  surface: PerformanceSurface;
  children: ReactNode;
}): React.JSX.Element {
  const { me } = useProductAuth();
  const pilotUser = useSyncExternalStore(subscribeFrontendPerformancePilot, frontendPerformancePilotUser);
  const enabled = pilotUser !== null && pilotUser === me.user_id &&
    typeof requestIdleCallback === "function" && typeof cancelIdleCallback === "function";
  const monitor = useMemo(() => enabled ? createPerformanceMonitor() : null, [enabled, surface, pilotUser]);
  useEffect(() => {
    if (!monitor) return undefined;
    const capture = startPerformanceCapture({
      monitor,
      surface,
      platform: platform(),
      onRefused: disableFrontendPerformancePilot,
    });
    globalThis.addEventListener("cowboy:product-sign-out", disableFrontendPerformancePilot);
    return () => {
      capture.stop();
      globalThis.removeEventListener("cowboy:product-sign-out", disableFrontendPerformancePilot);
    };
  }, [monitor, surface]);
  // Keep the provider mounted across live flag changes so the app does not
  // remount or lose focused editor state during a policy refresh.
  return <ServicesProvider services={monitor ? { performanceMonitor: monitor } : {}}>{children}</ServicesProvider>;
}
