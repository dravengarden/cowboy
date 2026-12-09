import { useEffect, useRef, useState } from "react";
import { artifactTextSnapshot, fetchArtifactFile } from "../../api/artifactBrowserApi";
import { fetchSpecFile, fetchSpecIndex, type SpecReviewIndex } from "../../api/specReviewApi";
import { lowPriorityInterval } from "../../network/bandwidth";
import { closedPreview, isSpecFile, type ArtifactPreviewSnapshot } from "./specArtifactModel";

interface ReadResult<T> {
  key: string;
  value?: T;
  error?: string;
}

/** A poll is a new observation, not permission to replace a review. Retain
 * the last good value on errors and never starve slow remote reads by
 * aborting them on every interval. Only a changed key/unmount cancels one. */
export function useArtifactRead<T>(
  key: string,
  read: (signal: AbortSignal) => Promise<T>,
  epoch: number | string,
) {
  const [result, setResult] = useState<ReadResult<T>>();
  const reader = useRef(read);
  reader.current = read;
  const refresh = useRef<() => void>(() => {});
  const requestedEpoch = useRef(epoch);
  useEffect(() => {
    if (!key) return;
    const abort = new AbortController();
    let pending = false;
    let rerun = false;
    const run = () => {
      if (abort.signal.aborted) return;
      if (pending) {
        rerun = true;
        return;
      }
      pending = true;
      void reader
        .current(abort.signal)
        .then((value) => {
          if (!abort.signal.aborted) setResult({ key, value });
        })
        .catch((error: unknown) => {
          if (!abort.signal.aborted)
            setResult((previous) => ({
              key,
              ...(previous?.key === key && previous.value !== undefined
                ? { value: previous.value }
                : {}),
              error: error instanceof Error ? error.message : String(error),
            }));
        })
        .finally(() => {
          pending = false;
          if (rerun) {
            rerun = false;
            run();
          }
        });
    };
    refresh.current = run;
    requestedEpoch.current = epoch;
    run();
    return () => {
      abort.abort();
      refresh.current = () => {};
    };
  }, [key]);
  useEffect(() => {
    if (requestedEpoch.current === epoch) return;
    requestedEpoch.current = epoch;
    refresh.current();
  }, [epoch]);
  return result?.key === key ? result : undefined;
}

export function useArtifactPreview(
  sessionId: string,
  path: string,
  index: SpecReviewIndex | undefined,
  epoch: number,
) {
  const closed = closedPreview(index, path);
  const spec = isSpecFile(path, index);
  const result = useArtifactRead<ArtifactPreviewSnapshot>(
    path && !closed ? JSON.stringify([sessionId, path]) : "",
    async (signal) => {
      if (!spec) return { file: await fetchArtifactFile(sessionId, path, 512 * 1024, signal) };
      const snapshot = await fetchSpecFile(sessionId, path, signal);
      if (snapshot.path !== path) throw new Error("Spec response path changed");
      return {
        file: artifactTextSnapshot(snapshot.path, snapshot.text, snapshot.truncated),
        spec: snapshot,
      };
    },
    // Learning that a docs/ path is a configured Living Spec changes its
    // read endpoint, not the identity of the open reviewed snapshot.
    `${epoch}:${spec}`,
  );
  return closed ? { key: path, value: closed } : result;
}

export function useWorkspaceArtifactReader(sessionId: string, path: string) {
  const [epoch, refresh] = useState(0);
  const index = useArtifactRead(sessionId, (signal) => fetchSpecIndex(sessionId, signal), epoch);
  const read = useArtifactPreview(sessionId, path, index?.value, epoch);
  useEffect(() => lowPriorityInterval(() => refresh((n) => n + 1), 5000), []);
  return { index: index?.value, read, retry: () => refresh((n) => n + 1) };
}
