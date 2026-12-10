import { lstat, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

async function outsideWorktree(parent: string, repository: string): Promise<boolean> {
  // Also exclude an unpacked source tree with no Git metadata.
  const rel = relative(repository, parent);
  if (!rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))) return false;
  // Git discovers the nearest ancestor's .git, including the file installed
  // at each linked worktree root. Check the real path, not the TMPDIR spelling.
  for (let directory = parent; ; directory = dirname(directory)) {
    try {
      await lstat(join(directory, ".git"));
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (directory === dirname(directory)) return true;
  }
}

/** Native session-index tests must not inherit any checkout's Git identity. */
export async function createClaudeBuildScratch(repository: string): Promise<string> {
  const repo = await realpath(repository);
  let lastError: unknown;
  // os.tmpdir() honors TMPDIR/TMP/TEMP; /tmp is the system fallback on the
  // supported Linux and macOS build hosts (realpath resolves macOS's alias).
  for (const candidate of new Set([tmpdir(), "/tmp"])) {
    try {
      const parent = await realpath(candidate);
      if (await outsideWorktree(parent, repo)) {
        return await mkdtemp(join(parent, "claude-build-"));
      }
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error("No private Claude build scratch outside Git worktrees", { cause: lastError });
}
