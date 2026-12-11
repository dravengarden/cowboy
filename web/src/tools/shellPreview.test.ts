import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import {
  extractRawShellCommand,
  flattenShellCommandText,
  getCachedShellPreview,
  tokenizeShellPreview,
  unwrapShellLauncher,
} from "./shellPreview.ts";

test("extractRawShellCommand handles strings, launcher argv, ordinary argv, and non-command inputs", () => {
  assertEquals(extractRawShellCommand({ command: "set -e\ngit status" }), "set -e\ngit status");
  assertEquals(extractRawShellCommand({ cmd: "ls -la" }), "ls -la");
  assertEquals(
    extractRawShellCommand({
      command: ["/nix/store/hash-bash-interactive-5.3p9/bin/bash", "-lc", "set -e\ncargo test"],
    }),
    "set -e\ncargo test",
  );
  assertEquals(
    extractRawShellCommand({
      command: ["env", "-u", "FOO", "bash", "-c", "rg pattern src"],
    }),
    "rg pattern src",
  );
  assertEquals(
    extractRawShellCommand({ command: ["git", "log", "-n", "2", "--stat"] }),
    "git log -n 2 --stat",
  );
  // Continuing or stopping a background command has no raw command string.
  assertEquals(extractRawShellCommand({ command_id: "cowboy-agy-1234", wait_seconds: 60 }), null);
  assertEquals(extractRawShellCommand({ command: "   \n  " }), null);
  assertEquals(extractRawShellCommand(undefined), null);
});

test("unwrapShellLauncher synchronously unwraps transparent bash/sh wrappers only", () => {
  assertEquals(
    unwrapShellLauncher(
      `/nix/store/hash-bash-interactive-5.3p9/bin/bash -lc 'set -e\ngit status -sb'`,
    ),
    "set -e\ngit status -sb",
  );
  assertEquals(
    unwrapShellLauncher(String.raw`bash -lc 'rg '\''foo bar'\'' src'`),
    `rg 'foo bar' src`,
  );
  assertEquals(unwrapShellLauncher(`sh -c "echo \\"hi\\" && pwd"`), `echo "hi" && pwd`);
  assertEquals(unwrapShellLauncher(`bash -lc "sh -c 'git diff --stat'"`), "git diff --stat");
  // Chained commands or unclosed quotes stay intact.
  const chained = `bash -lc 'echo a' && echo b`;
  assertEquals(unwrapShellLauncher(chained), chained);
  const unclosed = `bash -lc 'echo a`;
  assertEquals(unwrapShellLauncher(unclosed), unclosed);
});

test("tokenizeShellPreview flattens multiline boilerplate while preserving command highlighting", () => {
  const cmd = [
    "set -e",
    "cd /srv/storage/nvme0/blackpearl/development/worktrees/fix-pwa-signout",
    "git status -sb",
  ].join("\n");
  const preview = tokenizeShellPreview(cmd);
  assertEquals(preview.truncated, false);
  assertEquals(
    preview.tokens.filter((t) => t.kind === "command").map((t) => t.text),
    ["set", "cd", "git"],
  );
  assertEquals(
    preview.tokens.filter((t) => t.kind === "flag").map((t) => t.text),
    ["-e", "-sb"],
  );
  assertEquals(
    preview.tokens.filter((t) => t.kind === "path").map((t) => t.text),
    ["/srv/storage/nvme0/blackpearl/development/worktrees/fix-pwa-signout"],
  );
  assertEquals(preview.tokens.filter((t) => t.kind === "newline").length, 2);
  assertEquals(
    flattenShellCommandText(cmd),
    "set -e ↵ cd /srv/storage/nvme0/blackpearl/development/worktrees/fix-pwa-signout ↵ git status -sb",
  );
});

test("tokenizeShellPreview keeps comments bounded to their original line and ignores flake # refs", () => {
  const withComment = "# Verify working tree\ngit status";
  const commentPreview = tokenizeShellPreview(withComment);
  assertEquals(
    commentPreview.tokens.filter((t) => t.kind === "comment").map((t) => t.text),
    ["# Verify working tree"],
  );
  assertEquals(
    commentPreview.tokens.filter((t) => t.kind === "command").map((t) => t.text),
    ["git"],
  );

  const flake = "nix build .#cowboy-web-release";
  const flakePreview = tokenizeShellPreview(flake);
  assertEquals(
    flakePreview.tokens.some((t) => t.kind === "comment"),
    false,
  );
  assertEquals(
    flakePreview.tokens.filter((t) => t.kind === "command").map((t) => t.text),
    ["nix"],
  );
});

test("tokenizeShellPreview keeps heredoc bodies out of bash command highlighting", () => {
  const cmd = [
    "python3 - <<'PY'",
    "import json, pathlib",
    "# python comment",
    "print(json.dumps({'ok': True}))",
    "PY",
    "echo done",
  ].join("\n");
  const preview = tokenizeShellPreview(cmd);
  // Bare `-` (stdin) is plain, not a flag; python3 and post-heredoc echo are commands.
  assertEquals(
    preview.tokens.filter((t) => t.kind === "command").map((t) => t.text),
    ["python3", "echo"],
  );
  assertEquals(
    preview.tokens.some((t) => t.kind === "flag"),
    false,
  );
  assertEquals(
    preview.tokens.filter((t) => t.kind === "heredoc").map((t) => t.text),
    ["import json, pathlib", "# python comment", "print(json.dumps({'ok': True}))"],
  );
  assertEquals(
    flattenShellCommandText(cmd),
    "python3 - <<'PY' ↵ import json, pathlib ↵ # python comment ↵ print(json.dumps({'ok': True})) ↵ PY ↵ echo done",
  );
});

test("tokenizeShellPreview handles pipelines, redirections, env assignments, and subshells", () => {
  const pipe = `rg -n "CLOUDFLARE|wrangler|profile|draven" /home/draven/columbus/projects/stormbird/scripts/control-cloudflare.sh | head -n 30`;
  const pipePreview = tokenizeShellPreview(pipe);
  assertEquals(
    pipePreview.tokens.filter((t) => t.kind === "command").map((t) => t.text),
    ["rg", "head"],
  );
  assertEquals(
    pipePreview.tokens.filter((t) => t.kind === "string").map((t) => t.text),
    [`"CLOUDFLARE|wrangler|profile|draven"`],
  );
  assertEquals(
    pipePreview.tokens.filter((t) => t.kind === "path").map((t) => t.text),
    ["/home/draven/columbus/projects/stormbird/scripts/control-cloudflare.sh"],
  );

  const redir = "which cf-wrangler wrangler 2>/dev/null || true";
  const redirPreview = tokenizeShellPreview(redir);
  assertEquals(
    redirPreview.tokens.filter((t) => t.kind === "operator").map((t) => t.text),
    ["2>", "||"],
  );
  assertEquals(
    redirPreview.tokens.filter((t) => t.kind === "path").map((t) => t.text),
    ["/dev/null"],
  );
  assertEquals(
    redirPreview.tokens.filter((t) => t.kind === "command").map((t) => t.text),
    ["which", "true"],
  );

  const envAndSubshell = "FOO=1 DIR=/tmp/work bun run $(git rev-parse --short HEAD)";
  const envPreview = tokenizeShellPreview(envAndSubshell);
  assertEquals(
    envPreview.tokens.filter((t) => t.kind === "variable").map((t) => t.text),
    ["FOO=", "DIR="],
  );
  assertEquals(
    envPreview.tokens.filter((t) => t.kind === "path").map((t) => t.text),
    ["/tmp/work"],
  );
  assertEquals(
    envPreview.tokens.filter((t) => t.kind === "command").map((t) => t.text),
    ["bun", "git"],
  );
});

test("tokenizeShellPreview collapses backslash continuations and operator breaks without redundant ↵", () => {
  const continued = "cargo test \\\n  --workspace \\\n  --locked";
  assertEquals(flattenShellCommandText(continued), "cargo test --workspace --locked");

  const chained = "bun run typecheck &&\n  bun run lint |\n  head -n 20";
  assertEquals(flattenShellCommandText(chained), "bun run typecheck && bun run lint | head -n 20");

  const block = "if test -f Cargo.toml\nthen\n  cargo check\nfi";
  assertEquals(flattenShellCommandText(block), "if test -f Cargo.toml then cargo check fi");
});

test("tokenizeShellPreview bounds oversized commands and caches results", () => {
  const huge = `set -e\n${"echo hello-world && ".repeat(200)}true`;
  const preview = tokenizeShellPreview(huge, 120);
  assertEquals(preview.truncated, true);
  const text = flattenShellCommandText(huge, 120);
  assertEquals(text.endsWith("…"), true);
  assertEquals(text.length <= 140, true);

  const first = getCachedShellPreview("git status -sb");
  const second = getCachedShellPreview("git status -sb");
  assertEquals(first, second);
});

test("a wide collapsed command is not cut at the old 560-character boundary", () => {
  const command = `printf '%s' ${"argument ".repeat(140)}last-argument`;
  const preview = getCachedShellPreview(command);
  assertEquals(preview.truncated, false);
  assertEquals(flattenShellCommandText(command).endsWith("last-argument"), true);
  assertEquals(getCachedShellPreview("x".repeat(3_000)).truncated, true);
});

test("collapsed shell previews do not retain an oversized source as a cache key", () => {
  const raw = "echo fixture-" + "a".repeat(128 * 1024);
  const first = getCachedShellPreview(raw);
  const second = getCachedShellPreview(raw);
  assertEquals(first, second);
  assertEquals(first.truncated, true);
  if (first === second) throw new Error("oversized command retained by the preview cache");
  const ordinary = getCachedShellPreview("echo fixture-normal");
  if (getCachedShellPreview("echo fixture-normal") !== ordinary) throw new Error("ordinary preview lost its cache");
});

test("collapsed shell preview memo releases cold text under a byte budget before the entry cap", () => {
  const cold = "echo cold-" + "a".repeat(63 * 1024);
  const original = getCachedShellPreview(cold);
  for (let index = 0; index < 40; index++) {
    getCachedShellPreview(`echo ${index}-` + "b".repeat(63 * 1024));
  }
  if (getCachedShellPreview(cold) === original) throw new Error("preview source-text byte budget was not enforced");
});
