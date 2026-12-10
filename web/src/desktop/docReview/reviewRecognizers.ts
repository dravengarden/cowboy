import type {
  DeclarativeRecognizer,
  MatcherSegment,
  VarClass,
} from "../../api/pinnedDocsApi";

const DEFAULT_SCAN_CAP_BYTES = 64 * 1024;
const MAX_VAR_LEN = 128;
const PINNED_DOC_RE = /\b(doc-[0-9a-hjkmnp-tv-z]{8})\b/g;
const SHA256_TOKEN_RE = /\b(sha256:[0-9a-f]{64})\b/g;
const CANDIDATE_TOKEN_RE = /(?:[a-z][a-z0-9-]*:\/\/[^\s`"'<>()]+|(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+)/g;

function matchesVarClass(kind: VarClass, value: string): boolean {
  if (!value || value.length > MAX_VAR_LEN) return false;
  switch (kind) {
    case "alnum_dash":
      return /^[a-z0-9-]+$/.test(value);
    case "hex64":
      return /^[0-9a-f]{64}$/.test(value);
    case "uint":
      return /^[0-9]+$/.test(value);
    case "repo_segment":
      return value.length <= 100 && value !== "." && value !== ".." && /^[A-Za-z0-9._-]+$/.test(value);
    case "host_label":
      return !value.startsWith(".") && !value.endsWith(".") && !value.includes("..") && /^[a-z0-9.-]+$/.test(value);
    case "slug":
      return !value.startsWith("-") && !value.endsWith("-") && !value.includes("--") && /^[a-z0-9-]+$/.test(value);
  }
}

function matchesSegment(segment: MatcherSegment, raw: string): boolean {
  if (segment.type === "literal") return raw === segment.value;
  let rest = raw;
  if (segment.prefix) {
    if (!rest.startsWith(segment.prefix)) return false;
    rest = rest.slice(segment.prefix.length);
  }
  if (segment.suffix) {
    if (!rest.endsWith(segment.suffix)) return false;
    rest = rest.slice(0, -segment.suffix.length);
  }
  return matchesVarClass(segment.class, rest);
}

function cleanRelativePath(input: string): boolean {
  if (!input || input.startsWith("/") || input.includes("\\") || input.includes("\0")) return false;
  const parts = input.split("/");
  return parts.length > 0 && parts.every((part) => part.length > 0 && part !== "." && part !== "..");
}

export function matchesDeclarativeRecognizer(
  recognizer: DeclarativeRecognizer,
  raw: string,
): boolean {
  if (recognizer.kind === "workspace_path") {
    if (!cleanRelativePath(raw)) return false;
    const parts = raw.split("/");
    return (
      parts.length === recognizer.segments.length &&
      parts.every((part, i) => matchesSegment(recognizer.segments[i]!, part))
    );
  }
  if (!recognizer.scheme) return false;
  const prefix = `${recognizer.scheme}://`;
  if (!raw.startsWith(prefix)) return false;
  const rest = raw.slice(prefix.length).split(/[?#]/, 1)[0]?.replace(/\/+$/, "") ?? "";
  const parts = rest.split("/");
  return (
    parts.length === recognizer.segments.length &&
    parts.every((part, i) => matchesSegment(recognizer.segments[i]!, part))
  );
}

export type RecognizerResolution =
  | { kind: "plugin"; recognizer: DeclarativeRecognizer }
  | { kind: "core_workspace" }
  | { kind: "conflict"; pluginIds: string[] }
  | { kind: "none" };

/** Specific active Plugin matchers take precedence over Core workspace_file
 * fallback; overlapping distinct Plugins fail closed to explicit disambiguation. */
export function resolveAdvertisedRecognizers(
  recognizers: readonly DeclarativeRecognizer[],
  raw: string,
): RecognizerResolution {
  const matched: DeclarativeRecognizer[] = [];
  const pluginIds: string[] = [];
  for (const recognizer of recognizers) {
    if (matchesDeclarativeRecognizer(recognizer, raw)) {
      matched.push(recognizer);
      if (!pluginIds.includes(recognizer.plugin_id)) pluginIds.push(recognizer.plugin_id);
    }
  }
  if (pluginIds.length > 1) return { kind: "conflict", pluginIds: [...pluginIds].sort() };
  if (matched.length > 0) return { kind: "plugin", recognizer: matched[0]! };
  return cleanRelativePath(raw) ? { kind: "core_workspace" } : { kind: "none" };
}

export interface TranscriptReviewReference {
  kind: "pinned_doc" | "plugin_resource" | "conflict";
  value: string;
  label: string;
  pluginId?: string;
  pluginIds?: string[];
  quotedDigest?: string;
}

function stripTrailingPunctuation(token: string): string {
  return token.replace(/[.,;:!?)\]]+$/, "");
}

/** Extract bounded reviewable references (Core `doc-<8>` plus advertised Plugin
 * recognizers) and companion verification digests from an assistant message. */
export function scanTranscriptReviewReferences(
  text: string,
  recognizers: readonly DeclarativeRecognizer[],
  scanCapBytes = DEFAULT_SCAN_CAP_BYTES,
): TranscriptReviewReference[] {
  const cap = Math.max(0, Math.min(DEFAULT_SCAN_CAP_BYTES, scanCapBytes));
  const bytes = new TextEncoder().encode(text.slice(0, cap + 1));
  const bounded = new TextDecoder().decode(bytes.subarray(0, cap));
  const digests = [...bounded.matchAll(SHA256_TOKEN_RE)].map((m) => m[1]!);
  const singleDigest = digests.length === 1 ? digests[0] : undefined;
  const seen = new Set<string>();
  const results: TranscriptReviewReference[] = [];

  for (const match of bounded.matchAll(PINNED_DOC_RE)) {
    const id = match[1]!;
    if (seen.has(`doc:${id}`)) continue;
    seen.add(`doc:${id}`);
    results.push({
      kind: "pinned_doc",
      value: id,
      label: `Review ${id}`,
      ...(singleDigest ? { quotedDigest: singleDigest } : {}),
    });
  }

  if (recognizers.length === 0) return results;

  for (const match of bounded.matchAll(CANDIDATE_TOKEN_RE)) {
    if (bytes.length > cap && match.index + match[0].length === bounded.length) continue;
    const token = stripTrailingPunctuation(match[0]!);
    if (!token || seen.has(`ref:${token}`)) continue;
    const resolution = resolveAdvertisedRecognizers(recognizers, token);
    if (resolution.kind === "plugin") {
      seen.add(`ref:${token}`);
      results.push({
        kind: "plugin_resource",
        value: token,
        label: `Review ${resolution.recognizer.label}`,
        pluginId: resolution.recognizer.plugin_id,
        ...(resolution.recognizer.companion_token === "sha256_hex64" && singleDigest
          ? { quotedDigest: singleDigest }
          : {}),
      });
    } else if (resolution.kind === "conflict") {
      seen.add(`ref:${token}`);
      results.push({
        kind: "conflict",
        value: token,
        label: `Choose review plugin (${resolution.pluginIds.join(", ")})`,
        pluginIds: resolution.pluginIds,
      });
    }
  }
  return results;
}

/** Verbatim cross-check between a transcript-quoted digest and the authoritative
 * Controller-derived canonical digest. */
export function quotedDigestMatchesCanonical(
  quotedDigest: string | undefined,
  canonicalDigest: string | null | undefined,
): boolean {
  if (!quotedDigest) return true;
  return Boolean(canonicalDigest && quotedDigest === canonicalDigest);
}
