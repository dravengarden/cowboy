import type { SpecFileSnapshot } from "../../api/specReviewApi";
import type { ReadingMode } from "./annotations";

export interface ReviewSnapshot {
  text: string;
  revision: string;
  truncated?: boolean;
  spec?: SpecFileSnapshot;
  closedIn?: string;
}

export function sameReviewSnapshot(a: ReviewSnapshot, b: ReviewSnapshot): boolean {
  return (
    a.revision === b.revision &&
    a.text === b.text &&
    Boolean(a.truncated) === Boolean(b.truncated) &&
    a.spec?.digest === b.spec?.digest &&
    a.closedIn === b.closedIn
  );
}

export function specChangeId(path: string): string | undefined {
  return /^specs\/changes\/(chg-[0-9a-hjkmnp-tv-z]{6})-[a-z0-9]+(?:-[a-z0-9]+)*\/spec\.md$/.exec(
    path,
  )?.[1];
}

/** Only the Controller's complete, currently reviewed package digest can
 * authorize a Vasco approval. Annotation hashes are never used for this. */
export function approvalDisabledReason(args: {
  path: string;
  snapshot: ReviewSnapshot;
  stale: boolean;
  error?: string;
  mode: ReadingMode;
  translationsVerified: boolean;
}): string | undefined {
  const { snapshot, path } = args;
  if (snapshot.closedIn) return "Closed snapshot (read-only)";
  if (snapshot.truncated || snapshot.spec?.truncated) return "Preview truncated";
  if (args.stale) return "Reload the changed document before approving";
  if (args.error) return "Current disk snapshot unavailable";
  if (args.mode === "zh" && !args.translationsVerified)
    return "ZH review requires every translatable block to be verified";
  if (specChangeId(path) || snapshot.spec) {
    const id = specChangeId(path);
    if (
      !id ||
      snapshot.spec?.path !== path ||
      snapshot.spec.spec_meta?.id !== id ||
      !/^sha256:[0-9a-f]{64}$/.test(snapshot.spec.digest ?? "")
    ) {
      return "No complete Vasco approval digest for this change";
    }
  }
  return undefined;
}

export function approvalPrompt(path: string, snapshot: ReviewSnapshot, mode: ReadingMode): string {
  const id = specChangeId(path);
  if (id) {
    const digest = snapshot.spec?.digest;
    if (
      !digest ||
      !/^sha256:[0-9a-f]{64}$/.test(digest) ||
      snapshot.spec?.path !== path ||
      snapshot.spec.spec_meta?.id !== id
    )
      return "";
    return [
      `Approved ${path} (digest: ${digest}).`,
      `Run \`vasco spec approve ${id} --digest=${digest}\`, commit the approval checkpoint, and proceed with implementation.`,
      ...(mode === "zh"
        ? [`Reviewed via verified Chinese machine translation of canonical EN digest ${digest}.`]
        : []),
    ].join("\n");
  }
  return `Approved ${path} @ ${snapshot.revision}`;
}
