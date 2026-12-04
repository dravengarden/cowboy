import { setActiveSessionId } from "../controlPlane";
import { Link, Typography } from "@mui/material";
import type { PeerWatch } from "../api/peerWatchesApi";
import { usePeerWatches } from "../usePeerWatches";
import { useState, useEffect } from "react";

function watchLabel(watch: PeerWatch, now: number): string {
  const task = watch.task_id ?? watch.target;
  if (watch.attention === "approval") return task + " waiting for your approval";
  if (watch.attention === "question") return task + " waiting for your answer";
  if (watch.attention === "offline") return task + " offline";
  const minutes = Math.max(0, Math.floor((now - watch.started_at_ms) / 60_000));
  return task + " " + watch.state + (minutes ? " " + minutes + "m" : "");
}

export function DelegationWaitLineView({
  watches,
  now,
  onSelectSession,
}: {
  watches: readonly PeerWatch[];
  now: number;
  onSelectSession?: (sessionId: string) => void;
}): React.JSX.Element | null {
  if (watches.length === 0) return null;
  return (
    <Typography
      component="div"
      variant="caption"
      color="text.secondary"
      role="status"
      data-delegation-wait-line
      sx={{ py: 0.5, overflowWrap: "anywhere" }}
    >
      Waiting for {watches.length} delegated {watches.length === 1 ? "task" : "tasks"}
      {watches.map((watch) => (
        <span key={JSON.stringify([watch.target, watch.prompt])}>
          {" · "}
          <Link
            href={"/?session=" + encodeURIComponent(watch.target)}
            onClick={(event): void => {
              if (
                !onSelectSession ||
                event.defaultPrevented ||
                event.button !== 0 ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey
              )
                return;
              event.preventDefault();
              onSelectSession(watch.target);
            }}
            color={watch.attention ? "warning.main" : "inherit"}
          >
            {watchLabel(watch, now)}
          </Link>
        </span>
      ))}
    </Typography>
  );
}

function LiveDelegationWaitLine({ watches }: { watches: readonly PeerWatch[] }): React.JSX.Element {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <DelegationWaitLineView watches={watches} now={now} onSelectSession={setActiveSessionId} />
  );
}

export function DelegationWaitLine({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const watches = usePeerWatches(sessionId);
  return watches.length > 0 ? <LiveDelegationWaitLine watches={watches} /> : null;
}
