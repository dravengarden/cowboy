import { useEffect, useMemo, useState } from "react";
import { fetchSpecBlob } from "../../api/specReviewApi";
import { hashDocument, parseDocument, type SegmentedDocument } from "./blockSegmenter";
import type { DocReviewProps } from "./DesktopDocReview";
import { sameReviewSnapshot, type ReviewSnapshot } from "./reviewSnapshot";

export function useReviewedDocument(props: DocReviewProps) {
  const [pinned, setPinned] = useState<{ snapshot: ReviewSnapshot; previous?: string }>(() => ({
    snapshot: props,
  }));
  const reviewed = pinned.snapshot;
  const stale = !sameReviewSnapshot(reviewed, props);
  function reload() {
    if (props.error) {
      props.onRefresh?.();
      return;
    }
    // Never overwrite the reviewed bytes as part of a poll.
    if (stale) setPinned({ snapshot: props, previous: reviewed.text });
    props.onRefresh?.();
  }
  return { reviewed, stale, reload, previousText: pinned.previous ?? props.previousText };
}

export function useSegmentedDocument(text: string, frontmatter: boolean) {
  const parsed = useMemo(() => parseDocument(text, frontmatter), [text, frontmatter]);
  const [result, setResult] = useState<{
    parsed: typeof parsed;
    document?: SegmentedDocument;
    error?: string;
  }>();
  useEffect(() => {
    let active = true;
    void hashDocument(parsed)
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
