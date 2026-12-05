import { useEffect, useRef } from "react";
import { registerReviewRuntime } from "@columbus/storybook-addon-apple-device/review";
import {
  DESKTOP_RUNTIME_SCHEMA,
  reduceDesktopSettings,
  type DesktopReviewSettings,
  type DesktopReviewAction,
} from "./desktopMockModel";
export * from "./desktopMockModel";

/** Register via the same Canvas bridge as the full-app review runtime.
 * Keep one registration while the board renders and reads current state. */
export function useDesktopReviewRuntime(controls: {
  current: DesktopReviewSettings;
  onSettings: (next: DesktopReviewSettings) => void;
  onAction: (action: DesktopReviewAction) => void;
}): void {
  const ref = useRef(controls);
  ref.current = controls;
  useEffect(
    () =>
      registerReviewRuntime({
        describe: () => DESKTOP_RUNTIME_SCHEMA,
        currentSettings: () => ({ ...ref.current.current }),
        applySettings(patch) {
          const next = reduceDesktopSettings(ref.current.current, patch);
          ref.current.current = next;
          ref.current.onSettings(next);
          return { ...next };
        },
        runAction(action) {
          if (!DESKTOP_RUNTIME_SCHEMA.actions.some((a) => a.key === action))
            throw new Error(`Unknown cockpit action: ${action}`);
          ref.current.onAction(action as DesktopReviewAction);
        },
      }),
    [],
  );
}
