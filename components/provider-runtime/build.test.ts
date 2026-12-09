import { test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type RuntimeCache, resolveRuntimeCache } from "./cache.ts";

async function command(cmd: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) {
  const child = Bun.spawn({ cmd, cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  assert.equal(code, 0, `${cmd.join(" ")}\n${stdout}\n${stderr}`);
  return stdout;
}

const platforms = [
  { os: "linux", architecture: "aarch64" },
  { os: "macos", architecture: "aarch64" },
];
const native = {
  kind: "provider_cli",
  slot: "fixture",
  dependency: "fixture-native",
  command: "fixture-cli",
};
const adapter = {
  kind: "provider_adapter",
  slot: "fixture",
  dependency: "fixture-adapter",
  command: "fixture-adapter",
};

async function buildFixture(
  repository: string,
  cache: RuntimeCache,
  nativeUrl: string,
  npmUrl: string,
  registry: string,
  integrity: string,
  offline: boolean,
) {
  const runtimeRoot = join(repository, "components/provider-runtime");
  const packageRoot = join(runtimeRoot, "packages/fixture");
  const pluginRoot = join(repository, "plugins/fixture");
  await mkdir(packageRoot, { recursive: true });
  await mkdir(pluginRoot, { recursive: true });
  for (const file of ["build.ts", "build-helpers.ts", "cache.ts", "owned-sources.ts"]) {
    await copyFile(join(import.meta.dir, file), join(runtimeRoot, file));
  }
  const packageJson = {
    name: "fixture-app",
    version: "1.0.0",
    dependencies: { "fixture-lib": "1.0.0" },
  };
  const packageLock = JSON.stringify({
    name: "fixture-app",
    version: "1.0.0",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": packageJson,
      "node_modules/fixture-lib": { version: "1.0.0", resolved: npmUrl, integrity },
    },
  });
  await writeFile(join(packageRoot, "package.json"), JSON.stringify(packageJson));
  await writeFile(join(packageRoot, "package-lock.json"), packageLock);
  await writeFile(
    join(runtimeRoot, "lock.json"),
    JSON.stringify({
      schema_version: 1,
      node: { version: "24.23.0", targets: {} },
      components: {
        "fixture-native": {
          kind: "npm_archive",
          version: "1.0.0",
          probe: ["--version"],
          targets: Object.fromEntries(
            platforms.map(({ os, architecture }) => [
              `${os}-${architecture}`,
              { url: nativeUrl, integrity, entrypoint: "package/index.js" },
            ]),
          ),
        },
        "fixture-adapter": {
          kind: "node_npm",
          version: "1.0.0",
          probe: ["--version"],
          package_dir: "packages/fixture",
          bundle_node: false,
          script: "node_modules/fixture-lib/index.js",
        },
      },
    }),
  );
  await writeFile(
    join(pluginRoot, "provider.json"),
    JSON.stringify({
      id: "fixture",
      version: "1.0.0",
      runtime: {
        dependencies: [native, adapter].map(({ dependency }) => ({
          id: dependency,
          version: "1.0.0",
          source: npmUrl,
          integrity,
        })),
        // Both targets consume the exact same upstream digest.
        platforms: platforms.map((platform) => ({
          ...platform,
          private_components: [native, adapter],
        })),
      },
    }),
  );
  // Exercise the actual shared builder with the same invocation style as the
  // Codex/Claude parent, using a cache outside this worktree.
  await command(
    [
      process.execPath,
      "run",
      "--allow-read",
      "--allow-write=dist",
      "--allow-net",
      "--allow-run",
      "components/provider-runtime/build.ts",
      "plugins/fixture",
      "https://immutable.invalid/artifacts",
    ],
    repository,
    {
      ...process.env,
      COWBOY_PROVIDER_RUNTIME_CACHE_DIR: cache.root,
      COWBOY_PLUGIN_CATALOG_ARTIFACTS_DIR: "none",
      COWBOY_RUNTIME_NPM_OFFLINE: offline ? "1" : "0",
      NPM_CONFIG_REGISTRY: registry,
    },
  );
  assert.equal(await readFile(join(packageRoot, "package-lock.json"), "utf8"), packageLock);
  const output = join(repository, "dist/plugins/fixture/runtime");
  // npm's disposable home, logs, source tree, temp dirs and the persistent
  // cache are not shipped in the deterministic candidate archives.
  for (const { os, architecture } of platforms) {
    const archive = join(output, `${os}-${architecture}`, "fixture-adapter.tar.gz");
    const contents = (await command(["tar", "-tzf", archive], repository)).trim().split("\n");
    assert.ok(contents.includes("app/node_modules/fixture-lib/index.js"));
    assert.ok(
      contents.every((name) => /^(app|bin|cowboy-runtime\.json)(\/|$)/.test(name)),
      contents.join("\n"),
    );
  }
  assert.deepEqual(await readdir(join(repository, "dist/plugins")), ["fixture"]);
  return await readFile(join(output, "runtime-artifacts.json"), "utf8");
}

test("shared builder assembles identical worktree-local candidates from a shared verified cache", async () => {
  const root = await mkdtemp(join(tmpdir(), "runtime-build-test-"));
  let server: ReturnType<typeof Bun.serve> | undefined;
  try {
    const packageDir = join(root, "package");
    await mkdir(packageDir);
    await writeFile(
      join(packageDir, "package.json"),
      JSON.stringify({ name: "fixture-lib", version: "1.0.0" }),
    );
    await writeFile(join(packageDir, "index.js"), "export const version = 1;\n");
    const nativeArchive = join(root, "fixture.tgz");
    await command(["tar", "-czf", nativeArchive, "-C", root, "package"], root);
    const bytes = await readFile(nativeArchive);
    const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
    const requests: string[] = [];
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        requests.push(new URL(request.url).pathname);
        return new Response(bytes);
      },
    });
    const origin = `http://127.0.0.1:${server.port}`;
    const cache = await resolveRuntimeCache(root, {
      COWBOY_PROVIDER_RUNTIME_CACHE_DIR: join(root, "cache"),
      COWBOY_PLUGIN_CATALOG_ARTIFACTS_DIR: "none",
    });
    const one = await buildFixture(
      join(root, "one"),
      cache,
      `${origin}/native.tgz`,
      `${origin}/npm/fixture-lib.tgz`,
      `${origin}/npm/`,
      integrity,
      false,
    );
    assert.equal(requests.filter((path) => path === "/native.tgz").length, 1);
    const count = requests.length;
    assert.ok(count > 1, "the cold build must fetch npm bytes too");
    const two = await buildFixture(
      join(root, "two"),
      cache,
      `${origin}/native.tgz`,
      `${origin}/npm/fixture-lib.tgz`,
      `${origin}/npm/`,
      integrity,
      true,
    );
    assert.equal(requests.length, count, "the second build must need zero network requests");
    assert.equal(one, two, "all target bindings and archive digests must be identical");
    assert.equal((await readdir(cache.archivesDir)).length, 1);
    assert.deepEqual((await readdir(cache.root)).sort(), ["archives", "locks", "npm"]);
  } finally {
    server?.stop(true);
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
