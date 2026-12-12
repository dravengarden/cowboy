import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals } from "./test-assert.ts";

const runtimeBuilder = await readFile(
  new URL("../components/provider-runtime/build.ts", import.meta.url), "utf8",
);
const runtimeLockChecker = await readFile(
  new URL("../components/provider-runtime/check.ts", import.meta.url), "utf8",
);

for (const provider of ["claude-deepseek", "codex-deepseek"]) {
  test(`${provider} publishes Linux x86_64 and macOS arm64 runtimes`, async () => {
    const manifest = JSON.parse(
      await readFile(
        new URL(`../plugins/${provider}/provider.json`, import.meta.url), "utf8",
      ),
    ) as {
      runtime: {
        platforms: Array<{ os: string; architecture: string }>;
      };
    };
    assertEquals(
      manifest.runtime.platforms.map(({ os, architecture }) =>
        `${os}-${architecture}`
      ),
      ["linux-x86_64", "macos-aarch64"],
    );
  });
}

test("static Go gateways map typed Provider targets to Go targets", () => {
  assertEquals(runtimeBuilder.includes('? "linux"'), true);
  assertEquals(runtimeBuilder.includes('? "darwin"'), true);
  assertEquals(runtimeBuilder.includes("`GOOS=${goOperatingSystem}`"), true);
  assertEquals(
    runtimeLockChecker.includes('target === "macos-aarch64"'),
    true,
  );
});

test("registry Claude executor profile is packaged with a native question restriction", async () => {
  const lock = JSON.parse(await readFile(new URL("../components/provider-runtime/lock.json", import.meta.url), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("../plugins/claude-deepseek/provider.json", import.meta.url), "utf8"));
  assertEquals(lock.components["claude-agent-acp"].launcher, "packages/claude-agent-acp/launch.mjs");
  assertEquals(manifest.runtime.delegation_profiles.executor_v1.arguments, ["--cowboy-delegation-profile=executor-v1"]);
  const launcher = await import("../components/provider-runtime/packages/claude-agent-acp/launch.mjs");
  assertEquals(launcher.executorProfile([]).executor, false);
  assertEquals(launcher.executorNativeArguments(["--print", "--disallowedTools", "Write"]), ["--print", "--disallowedTools", "AskUserQuestion,Write"]);
});
