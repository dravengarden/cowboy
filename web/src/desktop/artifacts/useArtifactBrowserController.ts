import { useEffect, useRef, useState } from "react";
import { fetchArtifactTree } from "../../api/artifactBrowserApi";
import { fetchSpecIndex, pinSpec } from "../../api/specReviewApi";
import { useReviewTarget } from "../docReview/useDocReviewController";
import { lowPriorityInterval } from "../../network/bandwidth";
import { orderEntries } from "./artifactModel";
import {
  indexSpecEntries,
  mergeSpecEntries,
  orphanedArtifactEntries,
  resolveSpecReference,
} from "./specArtifactModel";
import { useArtifactNotes } from "./useArtifactNotes";
import { useArtifactPreview, useArtifactRead } from "./useArtifactRead";

export function useArtifactBrowserController(sessionId: string, root: string) {
  const [directory, setDirectory] = useState(root);
  const [path, setPath] = useState("");
  const [epoch, refresh] = useState(0);
  const [pinPending, setPinPending] = useState(false);
  const [pinError, setPinError] = useState<string>();
  const remembered = useRef(new Set<string>());
  const indexRead = useArtifactRead(
    sessionId,
    (signal) => fetchSpecIndex(sessionId, signal),
    epoch,
  );
  const index = indexRead?.value;
  const tree = useArtifactRead(
    JSON.stringify([sessionId, directory]),
    (signal) => fetchArtifactTree(sessionId, directory, signal),
    epoch,
  );
  const preview = useArtifactPreview(sessionId, path, index, epoch);
  const target = useReviewTarget(sessionId);
  for (const change of index?.active_changes ?? []) remembered.current.add(change.path);
  const notesModel = useArtifactNotes(sessionId, root, [
    path,
    ...remembered.current,
    ...(index?.living_specs.map((s) => s.path) ?? []),
  ]);
  const specEntries = indexSpecEntries(index, [
    ...remembered.current,
    ...Object.keys(notesModel.notes),
  ]);
  const localEntries = orderEntries(tree?.value?.entries ?? []);
  const present = mergeSpecEntries(specEntries, localEntries);
  const missing = orphanedArtifactEntries(
    directory,
    present,
    Object.keys(notesModel.notes),
    Boolean(tree?.value && !tree.value.truncated && !tree.error),
  );
  const entries = [...present, ...missing];
  const initial = useRef(true);
  useEffect(() => lowPriorityInterval(() => refresh((n) => n + 1), 5000), []);
  useEffect(() => {
    initial.current = true;
    setDirectory(root);
    setPath("");
  }, [root, sessionId]);
  function selectFile(next: string) {
    initial.current = false;
    setPath(next);
    const parent = next.split("/").slice(0, -1).join("/");
    if (directory !== parent) setDirectory(parent);
  }
  useEffect(() => {
    if (path) return;
    // The session-pinned or worktree-active spec wins first opening. Do not
    // switch away from a file the reviewer already opened when a poll lands.
    if (initial.current && !indexRead) return;
    const active =
      initial.current && (!root || root.startsWith("specs"))
        ? specEntries.find((e) => e.specId === index?.active_spec_id)
        : undefined;
    const next = active ?? localEntries.find((e) => e.kind === "file");
    if (next) selectFile(next.path);
  }, [path, indexRead, tree]);
  const activeSpec =
    specEntries.find((entry) => entry.path === path) ??
    specEntries.find((entry) => entry.path.replace(/\/spec\.md$/, "/spec.ts") === path);
  const togglePin = async () => {
    if (!activeSpec?.specId || pinPending) return;
    setPinPending(true);
    setPinError(undefined);
    try {
      await pinSpec(
        sessionId,
        index?.pinned_spec_id === activeSpec.specId ? null : activeSpec.specId,
      );
      refresh((n) => n + 1);
    } catch (error) {
      setPinError(String(error));
    } finally {
      setPinPending(false);
    }
  };
  return {
    sessionId,
    directory,
    path,
    tree,
    preview,
    entries,
    localEntries,
    index,
    indexError: indexRead?.error,
    notes: notesModel.notes,
    target,
    activeSpec,
    pinPending,
    pinError,
    togglePin,
    resolveRef: (ref: string) => resolveSpecReference(index, ref),
    selectFile,
    selectDirectory: (next: string) => {
      initial.current = false;
      setDirectory(next);
      setPath("");
    },
    parent: () => {
      initial.current = false;
      if (directory) {
        setDirectory(directory.split("/").slice(0, -1).join("/"));
        setPath("");
      }
    },
    retry: () => refresh((n) => n + 1),
    addNote: (file: NonNullable<typeof preview>["value"], comment: string) =>
      file ? notesModel.add(file.file, comment) : Promise.resolve(),
  };
}
