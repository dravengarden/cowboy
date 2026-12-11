// The approval trailer is a pointer to committed Vasco evidence, not an
// assertion that any syntactically valid change id is sufficient. Validate
// the package checkpoint in the rule edit's ancestry; closed changes require
// a Living Spec sync for a subsequent repair in the same integration.
import { createHash } from "node:crypto";
type Git = (args: string[]) => Promise<string>;
type ReadAt = (revision: string, path: string) => Promise<string>;
type RuleChanged = (path: string, before: string, after: string) => boolean;

const approvalId = /^(chg-[a-z0-9]+)(?:@(sha256:[0-9a-f]{64}))?$/;
const relevantRequirements = /\breq-fs(?:1rpk|2rgm|6dgt|7kck|8gmv)\b/;

function lines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

// Vasco's v1 digest binds the canonical Markdown and governance fields.
// Only the static metadata literals are read; the package is never evaluated.
function declaredList(metadata: string, field: string, optional = false): string[] | null {
  const match = new RegExp(`\\b${field}\\s*:\\s*\\[([^\\]]*)\\]`, "s").exec(metadata);
  if (!match) return optional ? [] : null;
  const content = match[1]!;
  if (!/^(?:\s*["'][^"']*["']\s*,?\s*)*$/.test(content)) return null;
  return [...content.matchAll(/["']([^"']*)["']/g)].map((item) => item[1]!).sort();
}

function checkpointDigest(metadata: string, markdown: string, id: string): string | null {
  const kind = /\bkind\s*:\s*["']([^"']+)["']/.exec(metadata)?.[1];
  const areas = declaredList(metadata, "areas");
  const targets = declaredList(metadata, "targets");
  const refs = declaredList(metadata, "refs", true);
  if (!kind || !areas || !targets || !refs) return null;
  const governance = JSON.stringify({ id, kind, areas, targets, refs });
  const normalized = markdown
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n*$/, "\n");
  return `sha256:${createHash("sha256").update("vasco-spec-v1\0").update(governance).update("\0").update(normalized).digest("hex")}`;
}

async function trailers(git: Git, commit: string, key: string): Promise<string[]> {
  return lines(await git(["show", "-s", `--format=%(trailers:key=${key},valueonly)`, commit]));
}

async function approvedPackage(
  git: Git,
  readAt: ReadAt,
  revision: string,
  id: string,
  digest?: string,
): Promise<boolean> {
  const paths = lines(await git(["ls-tree", "-r", "--name-only", revision, "--", "specs/changes"]));
  const candidates = paths.filter((path) => {
    const segments = path.split("/");
    return (
      segments.length === 4 &&
      segments[3] === "spec.ts" &&
      (segments[2] === id || segments[2]!.startsWith(`${id}-`))
    );
  });
  if (candidates.length !== 1) return false;
  const metadataPath = candidates[0]!;
  const markdownPath = metadataPath.replace(/spec\.ts$/, "spec.md");
  const metadata = await readAt(revision, metadataPath);
  const markdown = await readAt(revision, markdownPath);
  // Vasco packages carry the canonical approval digest together with the
  // exact Markdown Git blob. The rule edit must descend from that checkpoint.
  const identity = /\bid\s*:\s*["'](chg-[a-z0-9]+)["']/.exec(metadata)?.[1];
  const approved = /\bapproved\s*:\s*\{([^}]+)\}/s.exec(metadata)?.[1];
  if (identity !== id || !approved || !relevantRequirements.test(markdown)) return false;
  const recordedDigest = /\bdigest\s*:\s*["'](sha256:[0-9a-f]{64})["']/.exec(approved)?.[1];
  const blob = /\bblob\s*:\s*["']([0-9a-f]{40}|[0-9a-f]{64})["']/.exec(approved)?.[1];
  const by = /\bby\s*:\s*["']([^"']+)["']/.exec(approved)?.[1];
  const at = /\bat\s*:\s*["']([^"']+)["']/.exec(approved)?.[1];
  if (!recordedDigest || !blob || !by || !at || (digest && digest !== recordedDigest)) return false;
  if (checkpointDigest(metadata, markdown, id) !== recordedDigest) return false;
  const amendments = /\bamendments\s*:\s*\[([^\]]*)\]/s.exec(metadata)?.[1] ?? "";
  if (
    [...amendments.matchAll(/\bat\s*:\s*["']([^"']+)["']/g)].some(
      (entry) => Date.parse(entry[1]!) >= Date.parse(at),
    )
  )
    return false;
  const entry = await git(["ls-tree", revision, "--", markdownPath]);
  return /^100(?:644|755) blob /.test(entry) && entry.split(/\s+/, 4)[2] === blob;
}

async function approvedRuleEdit(
  git: Git,
  readAt: ReadAt,
  base: string,
  commit: string,
  parent: string,
): Promise<boolean> {
  for (const trailer of await trailers(git, commit, "Signal-Approval")) {
    const match = approvalId.exec(trailer);
    if (!match) continue;
    const [, id, digest] = match;
    if (await approvedPackage(git, readAt, parent, id!, digest)) return true;
    // A closed approval can cover repairs within the same integration. It
    // cannot authorize another change once its closure is part of the base.
    // Require a structured closure introduced in this exact comparison.
    if (
      !(await trailers(git, commit, "Vasco-Sync")).some((value) => relevantRequirements.test(value))
    )
      continue;
    const closures = lines(
      await git(["log", "--format=%H", `--grep=^Vasco-Closed: ${id}$`, `${base}..${parent}`]),
    );
    for (const closing of closures) {
      if (!(await trailers(git, closing, "Vasco-Closed")).includes(id!)) continue;
      const checkpoint = (await git(["rev-parse", `${closing}^1`])).trim();
      if (await approvedPackage(git, readAt, checkpoint, id!, digest)) return true;
    }
  }
  return false;
}

export async function missingRuleApprovals(
  base: string,
  paths: string[],
  git: Git,
  readAt: ReadAt,
  ruleChanged: RuleChanged,
  readWorking: (path: string) => Promise<string>,
): Promise<string[]> {
  const missing: string[] = [];
  const commits = lines(
    await git(["log", "--full-history", "--format=%H", `${base}..HEAD`, "--", ...paths]),
  );
  for (const commit of commits) {
    const [, ...parents] = (await git(["rev-list", "--parents", "-n", "1", commit]))
      .trim()
      .split(/\s+/);
    if (!parents.length) continue;
    const changedPaths = new Set(
      lines(
        await git([
          "diff-tree",
          "--no-commit-id",
          "--name-only",
          "-r",
          "-m",
          commit,
          "--",
          ...paths,
        ]),
      ),
    );
    let introduced = false;
    for (const path of paths.filter((path) => changedPaths.has(path))) {
      const after = await readAt(commit, path);
      let newRule = true;
      for (const parent of parents) {
        if (!ruleChanged(path, await readAt(parent, path), after)) {
          newRule = false;
          break;
        }
      }
      if (newRule) {
        introduced = true;
        break;
      }
    }
    // A normal merge carries a rule from a parent; only a new merge result
    // that differs from every parent introduces an additional rule edit.
    if (introduced && !(await approvedRuleEdit(git, readAt, base, commit, parents[0]!)))
      missing.push(commit);
  }
  for (const path of paths) {
    if (ruleChanged(path, await readAt("HEAD", path), await readWorking(path))) {
      missing.push("uncommitted");
      break;
    }
  }
  return missing;
}
