import type { SessionPinnedDocs } from "../../api/pinnedDocsApi";
import { activeSessionDocs, pinnedDocKey } from "../../pinnedDocs/model";
import type { ArtifactFileResponse, ArtifactTreeEntry } from "../../api/artifactBrowserApi";
import { artifactTextSnapshot } from "../../api/artifactBrowserApi";
import type { SpecFileSnapshot, SpecReviewIndex, SpecState } from "../../api/specReviewApi";
function specChangeId(path: string): string | undefined {
  return /^specs\/changes\/(chg-[0-9a-hjkmnp-tv-z]{6})-[a-z0-9]+(?:-[a-z0-9]+)*\/spec\.md$/.exec(
    path,
  )?.[1];
}

export interface BrowserEntry extends ArtifactTreeEntry {
  pinnedDocId?: string;
  specId?: string;
  specGroup?: "Pinned" | "Modified" | "Active" | "Living" | "Closed";
  specState?: SpecState;
  missing?: boolean;
}

export interface ArtifactPreviewSnapshot {
  file: ArtifactFileResponse;
  spec?: SpecFileSnapshot;
  closedIn?: string;
}

export function isChangeSpecFile(path: string): boolean {
  return Boolean(specChangeId(path.replace(/\/spec\.ts$/, "/spec.md")));
}

export function isSpecFile(path: string, index?: SpecReviewIndex): boolean {
  return (
    isChangeSpecFile(path) ||
    (path.startsWith("specs/") && path.endsWith(".md")) ||
    Boolean(index?.living_specs.some((spec) => spec.path === path))
  );
}

export function indexSpecEntries(
  index: SpecReviewIndex | undefined,
  rememberedPaths: readonly string[],
): BrowserEntry[] {
  if (!index) return [];
  const entries: BrowserEntry[] = [];
  const seen = new Set<string>();
  const add = (path: string, name: string, extra: Partial<BrowserEntry>) => {
    if (seen.has(path)) return;
    seen.add(path);
    entries.push({
      path,
      name,
      kind: "file",
      size: null,
      mtime_ms: null,
      mime_hint: "text/markdown",
      ...extra,
    });
  };
  const pin = index.pinned_spec_id;
  const closed = index.closed_snapshot;
  if (closed) {
    const known =
      rememberedPaths.find((path) => specChangeId(path) === closed.chg_id) ??
      `specs/changes/${closed.chg_id}/spec.md`;
    add(known, closed.chg_id, { specId: closed.chg_id, specGroup: "Closed" });
  }
  const changes = [...index.active_changes].sort(
    (a, b) => Number(b.id === pin) - Number(a.id === pin) || Number(b.touched) - Number(a.touched),
  );
  for (const change of changes) {
    add(change.path, change.title, {
      specId: change.id,
      specState: change.state,
      specGroup: change.id === pin ? "Pinned" : change.touched ? "Modified" : "Active",
    });
  }
  for (const spec of index.living_specs)
    add(spec.path, spec.title || spec.path, { specGroup: "Living" });
  return entries;
}

export function mergeSpecEntries(
  specs: readonly BrowserEntry[],
  files: readonly ArtifactTreeEntry[],
): BrowserEntry[] {
  const paths = new Set(specs.map((entry) => entry.path));
  return [...specs, ...files.filter((file) => !paths.has(file.path))];
}

export function orphanedArtifactEntries(
  directory: string,
  entries: readonly BrowserEntry[],
  notePaths: readonly string[],
  complete: boolean,
): BrowserEntry[] {
  if (!complete) return [];
  const present = new Set(entries.map((entry) => entry.path));
  return notePaths.flatMap((path) => {
    if (present.has(path) || path.split("/").slice(0, -1).join("/") !== directory) return [];
    return [
      {
        path,
        name: path.split("/").at(-1)!,
        kind: "file",
        size: null,
        mtime_ms: null,
        mime_hint: null,
        missing: true,
      },
    ];
  });
}

export function closedPreview(
  index: SpecReviewIndex | undefined,
  path: string,
): ArtifactPreviewSnapshot | undefined {
  const closed = index?.closed_snapshot;
  if (!closed) return undefined;
  const change =
    specChangeId(path.replace(/\/spec\.ts$/, "/spec.md")) ??
    /^specs\/changes\/(chg-[0-9a-hjkmnp-tv-z]{6})\/spec\.(?:md|ts)$/.exec(path)?.[1];
  if (change !== closed.chg_id) return undefined;
  if (!/\/spec\.(md|ts)$/.test(path)) return undefined;
  return {
    file: artifactTextSnapshot(path, path.endsWith(".ts") ? closed.spec_ts : closed.spec_md, false),
    closedIn: closed.commit_sha,
  };
}

export function resolveSpecReference(
  index: SpecReviewIndex | undefined,
  reference: string,
): string | undefined {
  if (reference.includes(":")) return undefined; // Cross-repository refs are not local paths.
  const change = index?.active_changes.find((c) => c.id === reference);
  if (change) return change.path;
  const living = index?.living_specs.find((s) => s.path.split("/").at(-1)?.startsWith(reference));
  if (living) return living.path;
  return index?.living_specs.some((s) => s.path === reference) ? reference : undefined;
}

export function pinnedArtifactEntries(pins: SessionPinnedDocs): BrowserEntry[] {
  return activeSessionDocs(pins).sort((a, b) =>
    Number(b.source_kind === "vasco_spec" && b.change_id === pins.active_spec_id) -
    Number(a.source_kind === "vasco_spec" && a.change_id === pins.active_spec_id)
  ).map((doc) => ({
    path: pinnedDocKey(doc.id),
    name: doc.title,
    kind: "file",
    size: null,
    mtime_ms: doc.updated_at_ms,
    mime_hint: "text/markdown",
    pinnedDocId: doc.id,
    specGroup: "Pinned",
    ...(doc.change_id ? { specId: doc.change_id } : {}),
  }));
}
