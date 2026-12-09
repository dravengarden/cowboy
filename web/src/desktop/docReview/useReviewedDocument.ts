import { useEffect, useMemo, useState } from "react";
import { fetchSpecBlob } from "../../api/specReviewApi";
import { hashDocument, parseDocument, type SegmentedDocument } from "./blockSegmenter";
import type { DocReviewProps } from "./DesktopDocReview";
import {
  reviewDocumentKey,
  reviewStatus,
  reviewTruncated,
  sameReviewSnapshot,
  type ReviewSnapshot,
} from "./reviewSnapshot";

// Read-only, bounded per-device view history for D on Drafts and ordinary
// Markdown. Never a source of approval digests, never persisted to storage.
const previousViews = new Map<string, ReviewSnapshot>();
const MAX_PREVIOUS_VIEWS = 12;

function rememberView(key: string, snapshot: ReviewSnapshot) {
  previousViews.delete(key);
  // Retain text/revision only; package metadata/digest is always from the
  // currently fetched response.
  previousViews.set(key, {
    text: snapshot.text,
    revision: snapshot.revision,
    truncated: reviewTruncated(snapshot),
  });
  while (previousViews.size > MAX_PREVIOUS_VIEWS) {
    const oldest = previousViews.keys().next().value;
    if (oldest === undefined) break;
    previousViews.delete(oldest);
  }
}

export function useReviewedDocument(props: DocReviewProps) {
  const key = reviewDocumentKey(props.docId, props.sessionId, props.docPath);
  const [pinned, setPinned] = useState<{ snapshot: ReviewSnapshot; previous?: string; generation?: number }>(() => {
    const prior = previousViews.get(key);
    return {
      snapshot: props,
      ...(props.refreshGeneration !== undefined ? { generation: props.refreshGeneration } : {}),
      ...(prior && !reviewTruncated(prior) && prior.text !== props.text
        ? { previous: prior.text }
        : {}),
    };
  });
  // Only a completed explicit reload replaces displayed bytes. The
  // asynchronous response may differ from the last passive observation.
  if (props.refreshGeneration !== undefined && pinned.generation !== props.refreshGeneration) {
    setPinned({
      snapshot: props,
      generation: props.refreshGeneration,
      ...(props.previousText !== undefined ? { previous: props.previousText } :
        !reviewTruncated(pinned.snapshot) ? { previous: pinned.snapshot.text } : {}),
    });
  }
  const reviewed = pinned.snapshot;
  const status = reviewStatus(props);
  const stale = !!props.diskChanged || !sameReviewSnapshot(reviewed, props);
  const canReload = !props.refreshPending && (
    status === "live"
      ? stale || Boolean(props.onRefresh)
      : status === "unavailable" && Boolean(props.onRefresh));
  const canDiff = !reviewTruncated(reviewed) && !reviewTruncated(props);
  useEffect(() => rememberView(key, reviewed), [key, reviewed]);
  function reload() {
    if (!canReload) return;
    // Never overwrite the reviewed bytes as part of a poll.
    if (props.refreshGeneration === undefined && status === "live" && stale)
      setPinned({
        snapshot: props,
        ...(!reviewTruncated(reviewed) ? { previous: reviewed.text } : {}),
      });
    props.onRefresh?.();
  }
  return {
    reviewed,
    status,
    stale,
    canReload,
    canDiff,
    reload,
    previousText: pinned.previous ?? props.previousText,
  };
}

export function useSegmentedDocument(text: string, frontmatter: boolean) {
  const parsed = useMemo(() => {
    try {
      return { source: parseDocument(text, frontmatter) };
    } catch (error) {
      return { error: String(error) };
    }
  }, [text, frontmatter]);
  const [result, setResult] = useState<{
    parsed: typeof parsed;
    document?: SegmentedDocument;
    error?: string;
  }>();
  useEffect(() => {
    let active = true;
    if (!parsed.source) return;
    void hashDocument(parsed.source)
      .then((document) => {
        if (active) setResult({ parsed, document });
      })
      .catch((error: unknown) => {
        if (active) setResult({ parsed, error: String(error) });
      });
    return () => {
      active = false;
    };
  }, [parsed]);
  if (parsed.error) return { parsed, error: parsed.error, document: undefined };
  return result?.parsed === parsed ? result : undefined;
}

export function useApprovedDiff(
  sessionId: string | undefined,
  snapshot: ReviewSnapshot,
  enabled: boolean,
) {
  const oid =
    snapshot.spec?.derived_state === "Amended"
      ? (snapshot.spec.approved_blob ?? snapshot.spec.spec_meta?.approved?.blob)
      : undefined;
  const key = enabled && sessionId && oid ? JSON.stringify([sessionId, oid]) : "";
  const [result, setResult] = useState<{ key: string; text?: string; error?: string }>();
  useEffect(() => {
    if (!key || !sessionId || !oid) return;
    const abort = new AbortController();
    void fetchSpecBlob(sessionId, oid, abort.signal)
      .then((blob) => {
        if (abort.signal.aborted) return;
        if (blob.oid !== oid || blob.truncated)
          setResult({ key, error: "Approved blob is unavailable or truncated" });
        else setResult({ key, text: blob.text });
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setResult({ key, error: String(error) });
      });
    return () => abort.abort();
  }, [key, sessionId, oid]);
  return {
    required: snapshot.spec?.derived_state === "Amended",
    oid,
    result: result?.key === key ? result : undefined,
  };
}
