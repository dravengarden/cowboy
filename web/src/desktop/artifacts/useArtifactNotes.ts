import { useEffect, useState } from "react";
import type { ArtifactFileResponse } from "../../api/artifactBrowserApi";
import {
  ANNOTATIONS_CHANGED,
  annotationKey,
  legacyNote,
  readDocumentNotes,
  readSessionNotes,
  writeAnnotations,
  type ReviewNote,
} from "../docReview/annotations";
import { blockDigest } from "../docReview/blockSegmenter";
import { artifactRevision, type ArtifactNotes } from "./artifactModel";

function migrateArtifactNotes(sessionId: string, root: string) {
  try {
    const key = "cowboy:artifact-notes:v1:" + JSON.stringify([sessionId, root]);
    const old = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<
      string,
      { revision: string; notes: unknown[] }
    >;
    for (const [path, value] of Object.entries(old)) {
      const target = annotationKey(sessionId, path);
      if (localStorage.getItem(target) !== null || !Array.isArray(value.notes)) continue;
      const notes = value.notes.flatMap((value2) => {
        const note = legacyNote(value2, value.revision);
        return note ? [note] : [];
      });
      writeAnnotations(target, [...readDocumentNotes(sessionId, path), ...notes]);
    }
  } catch {
    /* Legacy or unavailable storage. */
  }
}

export function useArtifactNotes(
  sessionId: string,
  root: string,
  includedPaths: readonly string[],
) {
  const [state, setState] = useState(() => ({ sessionId, notes: readSessionNotes(sessionId) }));
  useEffect(() => {
    const sync = () => setState({ sessionId, notes: readSessionNotes(sessionId) });
    migrateArtifactNotes(sessionId, root);
    sync();
    window.addEventListener(ANNOTATIONS_CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ANNOTATIONS_CHANGED, sync);
      window.removeEventListener("storage", sync);
    };
  }, [sessionId, root]);
  const all = state.sessionId === sessionId ? state.notes : readSessionNotes(sessionId);
  const included = new Set(includedPaths);
  const notes: ArtifactNotes = Object.fromEntries(
    Object.entries(all).flatMap(([path, notes]) =>
      !path.startsWith("reply:") &&
      !path.startsWith("draft:") &&
      !path.startsWith("session:") &&
      (!root || path === root || path.startsWith(root + "/") || included.has(path))
        ? [[path, { revision: notes.at(-1)?.revision ?? "", notes }]]
        : [],
    ),
  );
  async function add(file: ArtifactFileResponse, comment: string) {
    if (!comment.trim()) return;
    const revision = artifactRevision(file);
    const quote = file.encoding === "utf8" ? file.text.slice(0, 1000) : file.name;
    const note: ReviewNote = {
      id: crypto.randomUUID(),
      revision,
      section: file.name,
      quote,
      blockHash: await blockDigest(quote),
      occurrence: 0,
      readingMode: "en",
      comment,
      resolved: false,
    };
    const key = annotationKey(sessionId, file.path);
    writeAnnotations(key, [...readDocumentNotes(sessionId, file.path), note]);
  }
  return { notes, add };
}
