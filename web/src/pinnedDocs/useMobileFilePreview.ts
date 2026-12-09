import { useEffect, useState } from "react";
import { fetchArtifactFile, type ArtifactFileResponse } from "../api/artifactBrowserApi";

export function useMobileFilePreview(sessionId: string, path: string) {
  const [result, setResult] = useState<{ value?: ArtifactFileResponse; error?: string }>();
  useEffect(() => {
    const abort = new AbortController();
    void fetchArtifactFile(sessionId, path, 512 * 1024, abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setResult({ value });
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setResult({ error: String(error) });
      });
    return () => abort.abort();
  }, [sessionId, path]);
  return result;
}
