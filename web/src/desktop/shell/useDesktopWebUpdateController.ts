import { useAutoUpdate, type AutoUpdateState, type ConnectionStore } from "@cowboy/app-shell";
import { useEffect, useState } from "react";
import { canApplyUpdateNow } from "../../store";
import { controlPlaneConnection } from "../../controlPlane";
import { type ShellUpdate } from "./resilienceModel";

/** Translate the existing app-shell update policy, never start another download
 * or countdown engine. Mount in place of the legacy Desktop ConnectionBanner. */
export function desktopWebUpdate(
  state: AutoUpdateState,
  version: string,
  automatic: boolean,
  paused: boolean,
  pause: () => void,
): ShellUpdate | undefined {
  if (!state.pending || state.phase === "abandoned" || state.phase === "reloading")
    return undefined;
  const phase =
    state.phase === "ready"
      ? !automatic
        ? "manual"
        : paused
          ? "countdown"
          : state.held
            ? "held"
            : "countdown"
      : state.phase;
  return {
    phase,
    version,
    seconds: state.secs,
    requested: state.requested,
    paused,
    ...(state.progress !== undefined && state.streamed
      ? { progress: Math.min(99, Math.round(state.progress * 100)) }
      : {}),
    reload: state.requestUpdate,
    ...(automatic && phase === "countdown" ? { pause } : {}),
  };
}

export function useDesktopWebUpdateController({
  automatic,
  countdownSecs,
  beforeReload,
  store = controlPlaneConnection,
}: {
  automatic: boolean;
  countdownSecs: number;
  beforeReload: () => void;
  store?: ConnectionStore;
}) {
  const banner = store.useConnectionBanner();
  const version = banner?.kind === "update" ? banner.version : undefined;
  const [pausedVersion, setPausedVersion] = useState<string | undefined>();
  const paused = version !== undefined && pausedVersion === version;
  useEffect(() => {
    if (banner?.kind !== "update") setPausedVersion(undefined);
  }, [banner?.kind]);
  const state = useAutoUpdate(store, {
    automatic: automatic && !paused,
    countdownSecs,
    canApplyUpdate: canApplyUpdateNow,
    beforeReload,
  });
  return desktopWebUpdate(state, version ?? "", automatic, paused, () =>
    setPausedVersion(paused ? undefined : version),
  );
}
