import { type ReactNode, useEffect } from "react";
import { installDesktopNativeEscapeGuard } from "./desktopNativeEscapeGuard";

/** Browser fixtures: install DesktopApp's capture-phase Escape guard the way
 *  DesktopApp does, from a parent effect that runs after the command
 *  provider's own capture listener. Every plain Escape then reaches React
 *  already default-prevented, exactly as in production. */
export function DesktopEscapeGuardFixture({ children }: { children: ReactNode }) {
  useEffect(() => installDesktopNativeEscapeGuard(), []);
  return <>{children}</>;
}
