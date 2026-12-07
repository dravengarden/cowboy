import { useEffect, useState } from "react";
import { retrySyncNow, useSyncStatus } from "./useDesktopStoreControllers";
import { presentedSyncPhase, SYNC_PRESENTATION_DEBOUNCE_MS } from "../syncStatus";
import { shellConnectionNotice } from "./shell/resilienceModel";
import { ConnectionNoticeStrip } from "./ConnectionNoticeStrip";

/** Persistent sync problems earn a floating notice over the stage.
 * Connecting/recovered are intentionally confined to the always-present
 * status line's LIVE slot, so a reconnect blip cannot pop a banner. */
export function DesktopConnectionNotice(): React.JSX.Element | null {
  const status = useSyncStatus();
  const [now, setNow] = useState(() => Date.now());
  const persistent =
    status.phase === "offline" ||
    status.phase === "unreachable" ||
    status.phase === "degraded" ||
    status.phase === "waiting" ||
    status.phase === "fenced";

  useEffect(() => {
    if (!persistent) return undefined;
    const tick = () => setNow(Date.now());
    tick();
    const debounce = globalThis.setTimeout(
      tick,
      Math.max(0, status.since + SYNC_PRESENTATION_DEBOUNCE_MS - Date.now()) + 16,
    );
    const countdown = globalThis.setInterval(tick, 1000);
    return () => {
      globalThis.clearTimeout(debounce);
      globalThis.clearInterval(countdown);
    };
  }, [persistent, status.since]);

  if (!persistent) return null;
  const presented = presentedSyncPhase(status, null, undefined, now);
  const notice = shellConnectionNotice(status, presented, now);
  if (notice === null) return null;
  return (
    <ConnectionNoticeStrip notice={notice} fenced={presented === "fenced"} onRetry={retrySyncNow} />
  );
}
