import { setActiveSessionId } from "../controlPlane";
import { Box, Link, Typography } from "@mui/material";
import type { PeerWatch } from "../api/peerWatchesApi";
import type { DelegatedInput } from "../delegation/delegatedInputsModel";
import { openDelegatedTask, useDelegatedInputs } from "../delegation/useDelegatedInputs";
import { useInputFocusFragment } from "../delegation/useInputFocusFragment";
import { usePeerWatches } from "../usePeerWatches";
import { type RefObject, useEffect, useRef, useState } from "react";
import { DelegatedInputRows } from "./DelegatedInputRows";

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

function LiveDelegationWaitLine({
  watches,
  inputs,
  focusedKey,
  container,
}: {
  watches: readonly PeerWatch[];
  inputs: readonly DelegatedInput[];
  focusedKey: string | null;
  container: RefObject<HTMLDivElement | null>;
}): React.JSX.Element {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Box ref={container} data-delegation-wait>
      <DelegationWaitLineView watches={watches} now={now} onSelectSession={setActiveSessionId} />
      {/* Each executor's pending owner inputs, answered here (design D11.3). */}
      <Box sx={{ maxWidth: 720, pb: inputs.length > 0 ? 1 : 0 }}>
        <DelegatedInputRows inputs={inputs} focusedKey={focusedKey} onOpenTask={openDelegatedTask} />
      </Box>
    </Box>
  );
}

export function DelegationWaitLine({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const watches = usePeerWatches(sessionId);
  const inputs = useDelegatedInputs(sessionId);
  const container = useRef<HTMLDivElement>(null);
  // Mounted with the transcript so a notification's `#input=` waits for the
  // watch list and is cleared even when the request was answered elsewhere.
  const focusedKey = useInputFocusFragment(sessionId, inputs, container);
  return watches.length > 0
    ? (
      <LiveDelegationWaitLine
        watches={watches}
        inputs={inputs}
        focusedKey={focusedKey}
        container={container}
      />
    )
    : null;
}
