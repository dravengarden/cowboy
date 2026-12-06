import { useEffect, useState } from "react";
import {
  fetchArtifactFile,
  fetchArtifactTree,
  type ArtifactFileResponse,
  type ArtifactTreeResponse,
} from "../../api/artifactBrowserApi";
import { useReviewTarget } from "../docReview/useDocReviewController";
import { lowPriorityInterval } from "../../network/bandwidth";
import { artifactRevision, orderEntries, type ArtifactNotes } from "./artifactModel";

function useArtifactRead<T>(key: string, read: (signal: AbortSignal) => Promise<T>, epoch: number) {
  const [result, setResult] = useState<{ key: string; value?: T; error?: string }>();
  useEffect(() => {
    if (!key) return;
    const abort = new AbortController();
    void read(abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setResult({ key, value });
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setResult({ key, error: String(error) });
      });
    return () => abort.abort();
  }, [key, epoch]);
  return result?.key === key ? result : undefined;
}
export function useArtifactBrowserController(sessionId: string, root: string) {
  const [directory, setDirectory] = useState(root);
  const [path, setPath] = useState("");
  const [epoch, refresh] = useState(0);
  const tree = useArtifactRead<ArtifactTreeResponse>(
    JSON.stringify([sessionId, directory]),
    (s) => fetchArtifactTree(sessionId, directory, s),
    epoch,
  );
  const preview = useArtifactRead<ArtifactFileResponse>(
    path ? JSON.stringify([sessionId, path]) : "",
    (s) => fetchArtifactFile(sessionId, path, 512 * 1024, s),
    epoch,
  );
  const target = useReviewTarget(sessionId);
  const key = "cowboy:artifact-notes:v1:" + JSON.stringify([sessionId, root]);
  const [notesState, setNotes] = useState<{ key: string; notes: ArtifactNotes }>(() => ({
    key,
    notes: readNotes(key),
  }));
  const notes = notesState.key === key ? notesState.notes : readNotes(key);
  const entries = orderEntries(tree?.value?.entries ?? []);
  useEffect(() => {
    return lowPriorityInterval(() => refresh((n) => n + 1), 5000);
  }, []);
  useEffect(() => {
    setDirectory(root);
    setPath("");
  }, [root, sessionId]);
  useEffect(() => {
    if (!path && entries.some((e) => e.kind === "file"))
      setPath(entries.find((e) => e.kind === "file")!.path);
  }, [tree, path]);
  function updateNotes(next: ArtifactNotes) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Storage denied. */
    }
    setNotes({ key, notes: next });
  }
  return {
    directory,
    path,
    tree,
    preview,
    entries,
    notes,
    target,
    selectFile: setPath,
    selectDirectory: (next: string) => {
      setDirectory(next);
      setPath("");
    },
    parent: () => {
      if (directory !== root) {
        setDirectory(directory.split("/").slice(0, -1).join("/"));
        setPath("");
      }
    },
    retry: () => refresh((n) => n + 1),
    addNote: (section: string, quote: string, comment: string) => {
      const file = preview?.value;
      if (!file || !comment.trim()) return;
      const revision = artifactRevision(file);
      const old = notes[file.path];
      updateNotes({
        ...notes,
        [file.path]: {
          revision,
          notes: [
            ...(old?.notes ?? []),
            { id: crypto.randomUUID(), section, quote, comment, resolved: false },
          ],
        },
      });
    },
    removeNote: (file: string, id: string) => {
      const old = notes[file];
      if (old)
        updateNotes({ ...notes, [file]: { ...old, notes: old.notes.filter((n) => n.id !== id) } });
    },
  };
}
function readNotes(key: string): ArtifactNotes {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as ArtifactNotes;
  } catch {
    return {};
  }
}
