// Public services entrypoint (`cowboy-web/services`, design/app/pack.yaml):
// pure object service ports and the provider scenes and tests use to inject fakes.
export type {
  ClipboardService,
  Clock,
  HapticsService,
  NotificationService,
  Services,
} from "./types";
export {
  browserClipboard,
  browserHaptics,
  createNoopServices,
  defaultNotifications,
  defaultServices,
  registerNotificationSink,
  ServicesProvider,
  systemClock,
  useServices,
} from "./context";
export { SurfaceScope } from "../surface/SurfaceProfile";
export type { SurfaceProfile } from "../surface/SurfaceProfile";
export { createPerformanceMonitor } from "./performanceMonitor";
export type { PerformanceMonitor, PerformanceSample } from "./performanceMonitor";
