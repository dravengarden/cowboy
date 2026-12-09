import { useEffect, useState } from "react";
import { readSessionTaskOutput } from "../api/sessionTasks";
import { send } from "../store";

const MAX_TEXT = 256 * 1024;

export function useTaskOutput(sessionId: string, taskId: string, active: boolean, enabled = true, interval = 0) {
  const [state, setState] = useState<{text: string; error: string | null; loaded: boolean}>({
    text: "", error: null, loaded: false,
  });
  useEffect(() => {
    if (!enabled) return;
    const lifetime = new AbortController();
    let offset = 0;
    let pending = false;
    let desired = 0;
    let reset = false;
    let latest = {text: "", error: null as string | null, loaded: false};
    setState(latest);
    let publishTimer: ReturnType<typeof setTimeout> | undefined;
    const update = (change: (previous: typeof latest) => typeof latest) => {
      latest = change(latest);
      if (!interval) setState(latest);
      else if (publishTimer === undefined) {
        publishTimer = setTimeout(() => {
          publishTimer = undefined;
          setState(latest);
        }, interval);
      }
    };
    lifetime.signal.addEventListener("abort", () => clearTimeout(publishTimer), {once: true});

    const pull = (): void => {
      if (pending || lifetime.signal.aborted) return;
      pending = true;
      const replaced = reset;
      reset = false;
      if (replaced) offset = 0;
      void readSessionTaskOutput(sessionId, taskId, offset, lifetime.signal).then((page) => {
        if (lifetime.signal.aborted) return;
        const previousOffset = offset;
        offset = page.next_offset;
        desired = Math.max(desired, page.total_bytes);
        if (page.output_evicted || offset <= previousOffset) desired = offset;
        update((previous) => ({
          text: ((replaced || page.output_evicted ? "" : previous.text) + page.output).slice(-MAX_TEXT),
          error: null,
          loaded: true,
        }));
      }).catch((error: unknown) => {
        if (lifetime.signal.aborted) return;
        desired = offset;
        update((previous) => ({
          ...previous, error: error instanceof Error ? error.message : "Task output unavailable",
        }));
      }).finally(() => {
        pending = false;
        if (!lifetime.signal.aborted && (reset || desired > offset)) pull();
      });
    };
    const watch = (): void => {
      send({type: "watch_session_task_output", session_id: sessionId, task_id: taskId});
    };
    const onProgress = (event: Event): void => {
      const detail = (event as CustomEvent<{
        sessionId: string; taskId: string; totalBytes: number; outputEvicted: boolean;
      }>).detail;
      if (detail.sessionId !== sessionId || detail.taskId !== taskId) return;
      reset ||= detail.outputEvicted;
      desired = detail.totalBytes;
      if (reset || desired > offset) pull();
    };
    pull();
    if (!active) return () => lifetime.abort();
    watch();
    const timer = globalThis.setInterval(watch, 15_000);
    globalThis.addEventListener("cowboy:session-task-output-available", onProgress);
    return () => {
      lifetime.abort();
      globalThis.clearInterval(timer);
      globalThis.removeEventListener("cowboy:session-task-output-available", onProgress);
    };
  }, [sessionId, taskId, active, enabled, interval]);
  return state;
}
