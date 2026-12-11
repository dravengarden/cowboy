import { apiFetch, apiFetchJson } from "./httpClient";

/** Paths are normalized, workspace-relative, and use "/" on every Machine. */
export interface ArtifactTreeEntry {
  path: string;
  name: string;
  kind: "dir" | "file";
  /** Protocol-70 remote directory pages do not provide size or mtime. */
  size: number | null;
  mtime_ms: number | null;
  mime_hint: string | null;
}

/** One directory level. Expand a directory by requesting its path as root. */
export interface ArtifactTreeResponse {
  root: string;
  entries: ArtifactTreeEntry[];
  truncated: boolean;
  /** Null when the Machine cannot report the total. */
  total_count: number | null;
}

interface ArtifactFileMetadata extends ArtifactTreeEntry {
  kind: "file";
  mime_hint: string;
  /** True when the preview exceeded the byte cap. Metadata remains available. */
  truncated: boolean;
}

export type ArtifactFileResponse = ArtifactFileMetadata &
  (
    | { encoding: "utf8"; text: string }
    | { encoding: "base64"; base64: string }
    | { encoding: "binary" }
  );

/** A missing/deleted file is a 404, not a successful empty or binary preview. */
export class ArtifactBrowserError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
    this.name = "ArtifactBrowserError";
  }
}

async function artifactJson<T>(
  sessionId: string,
  endpoint: "tree" | "file",
  query: URLSearchParams,
  signal?: AbortSignal,
): Promise<T> {
  const response = await apiFetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/artifacts/${endpoint}?${query}`,
    { cache: "no-store", ...(signal === undefined ? {} : { signal }) },
  );
  if (!response.ok) {
    // Scope/credential guards can return a plain HTTP error instead of JSON.
    const detail = (await apiFetchJson(response).catch(() => null)) as {
      code?: unknown;
      error?: unknown;
    } | null;
    throw new ArtifactBrowserError(
      response.status,
      typeof detail?.code === "string" ? detail.code : null,
      typeof detail?.error === "string"
        ? detail.error
        : `Artifact ${endpoint} unavailable (${response.status})`,
    );
  }
  return apiFetchJson(response) as Promise<T>;
}

export function fetchArtifactTree(
  sessionId: string,
  root = "",
  signal?: AbortSignal,
): Promise<ArtifactTreeResponse> {
  return artifactJson(sessionId, "tree", new URLSearchParams({ root }), signal);
}

export function fetchArtifactFile(
  sessionId: string,
  path: string,
  maxBytes?: number,
  signal?: AbortSignal,
): Promise<ArtifactFileResponse> {
  const query = new URLSearchParams({ path });
  if (maxBytes !== undefined) query.set("max_bytes", String(maxBytes));
  return artifactJson(sessionId, "file", query, signal);
}

/** Render a Controller-provided Markdown or metadata snapshot through the
 * existing artifact viewers without a second, potentially different file read. */
export function artifactTextSnapshot(
  path: string,
  text: string,
  truncated: boolean,
): ArtifactFileResponse {
  const name = path.split("/").at(-1) ?? path;
  return {
    kind: "file",
    path,
    name,
    encoding: "utf8",
    text,
    truncated,
    size: null,
    mtime_ms: null,
    mime_hint: name.endsWith(".md") ? "text/markdown" : "text/typescript",
  };
}
