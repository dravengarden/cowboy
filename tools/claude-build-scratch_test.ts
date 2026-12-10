import { test } from "bun:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Command } from "./lib/command.ts";
import { createClaudeBuildScratch } from "../plugins/claude-code/runtime/build-scratch.ts";

test("Claude scratch escapes inherited TMPDIR in the checkout or a linked worktree", async () => {
  const root = await mkdtemp("/tmp/claude-scratch-test-");
  const repo = join(root, "repo");
  const linked = join(root, "linked");
  const original = process.env.TMPDIR;
  const gitEnvironment = { PATH: process.env.PATH ?? "", HOME: root, GIT_CONFIG_NOSYSTEM: "1" };
  const git = async (...args: string[]) => {
    const result = await new Command("git", {
      args: ["-C", repo, ...args],
      clearEnv: true,
      env: gitEnvironment,
    }).output();
    assert.ok(result.success, new TextDecoder().decode(result.stderr));
  };
  try {
    await mkdir(repo);
    await git("init", "--quiet");
    await git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--allow-empty",
      "-m",
      "fixture",
    );
    await git("worktree", "add", "--detach", linked);
    const alias = join(root, "tmp-alias");
    await symlink(join(linked, "tmp"), alias);
    for (const worktree of [repo, linked]) await mkdir(join(worktree, "tmp"));
    for (const candidate of [join(repo, "tmp"), join(linked, "tmp"), alias, root]) {
      process.env.TMPDIR = candidate;
      const scratch = await createClaudeBuildScratch(repo);
      try {
        const canonical = await realpath(scratch);
        assert.ok(!canonical.startsWith((await realpath(repo)) + "/"));
        assert.ok(!canonical.startsWith((await realpath(linked)) + "/"));
        assert.equal((await stat(scratch)).mode & 0o777, 0o700);
        const inside = await new Command("git", {
          args: ["-C", scratch, "rev-parse", "--is-inside-work-tree"],
          clearEnv: true,
          env: gitEnvironment,
        }).output();
        assert.equal(inside.success, false);
        const expectedParent = candidate === root ? await realpath(root) : await realpath("/tmp");
        assert.ok(canonical.startsWith(expectedParent + "/"));
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    }
  } finally {
    if (original === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = original;
    await rm(root, { recursive: true, force: true });
  }
});
