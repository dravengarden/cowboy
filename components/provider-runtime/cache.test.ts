import { test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fetchConcurrency,
  isolatedBuildEnvironment,
  loopbackNpmRegistry,
  npmCiArgs,
  resolveRuntimeCache,
} from "./cache.ts";

async function fixture<T>(use: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "runtime-cache-test-"));
  try {
    return await use(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const noCatalog = { COWBOY_PLUGIN_CATALOG_ARTIFACTS_DIR: "none" };

test("cache resolution prefers override, XDG, home, and finally the repository fallback", () =>
  fixture(async (root) => {
    const home = join(root, "home");
    const xdg = join(root, "xdg");
    const override = join(root, "override");
    const repository = join(root, "worktree");
    await mkdir(home);
    const env = { ...noCatalog, XDG_CACHE_HOME: xdg, COWBOY_PROVIDER_RUNTIME_CACHE_DIR: override };
    const cache = await resolveRuntimeCache(repository, env, () => home);
    assert.equal(cache.root, override);
    assert.deepEqual((await readdir(cache.root)).sort(), ["archives", "locks", "npm"]);
    for (const directory of [cache.root, cache.archivesDir, cache.npmDir, cache.locksDir]) {
      assert.equal((await stat(directory)).mode & 0o777, 0o700);
    }
    await chmod(cache.npmDir, 0o755);
    await resolveRuntimeCache(repository, env, () => home);
    assert.equal((await stat(cache.npmDir)).mode & 0o777, 0o700);
    assert.equal(
      (
        await resolveRuntimeCache(
          repository,
          { ...env, COWBOY_PROVIDER_RUNTIME_CACHE_DIR: "" },
          () => home,
        )
      ).root,
      join(xdg, "cowboy/provider-runtime/v1"),
    );
    assert.equal(
      (await resolveRuntimeCache(repository, noCatalog, () => home)).root,
      join(home, ".cache/cowboy/provider-runtime/v1"),
    );
    const fallback = join(repository, "dist/plugins/.runtime-cache");
    assert.equal((await resolveRuntimeCache(repository, noCatalog, () => "")).root, fallback);
    assert.equal(
      (await resolveRuntimeCache(repository, noCatalog, () => join(root, "missing"))).root,
      fallback,
    );
    assert.equal(
      (
        await resolveRuntimeCache(repository, noCatalog, () => {
          throw new Error("no home");
        })
      ).root,
      fallback,
    );
    assert.equal(
      (await resolveRuntimeCache(repository, { ...noCatalog, XDG_CACHE_HOME: xdg }, () => "")).root,
      join(xdg, "cowboy/provider-runtime/v1"),
    );
  }));

test("a child with a disposable HOME resolves the exact same cache and no ambient credentials", () =>
  fixture(async (root) => {
    const home = join(root, "user");
    await mkdir(home);
    const cache = await resolveRuntimeCache(root, noCatalog, () => home);
    const stage = join(root, "worktree", "dist", "stage");
    const environment = await isolatedBuildEnvironment(stage, cache, {
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_CACHE_HOME: join(home, "another-cache"),
      NPM_CONFIG_USERCONFIG: join(home, ".npmrc"),
      npm_config_cache: join(home, "ambient-npm"),
      NODE_AUTH_TOKEN: "fixture",
      OPENAI_API_KEY: "fixture",
      CODEX_HOME: join(home, ".codex"),
      ANTHROPIC_API_KEY: "fixture",
      NPM_CONFIG_REGISTRY: "http://127.0.0.1:4874/npm/",
      COWBOY_RUNTIME_NPM_OFFLINE: "1",
      COWBOY_RUNTIME_FETCH_CONCURRENCY: "4",
      PATH: process.env.PATH,
    });
    const disposableHome = join(stage, "home");
    assert.equal(environment.HOME, disposableHome);
    assert.equal(environment.XDG_CONFIG_HOME, join(disposableHome, ".config"));
    assert.equal(environment.npm_config_userconfig, join(disposableHome, ".npmrc"));
    assert.equal(environment.npm_config_globalconfig, join(disposableHome, ".npmrc-global"));
    assert.equal(environment.npm_config_cache, cache.npmDir);
    assert.equal(environment.npm_config_logs_dir, join(disposableHome, ".npm-logs"));
    assert.equal(environment.NPM_CONFIG_REGISTRY, "http://127.0.0.1:4874/npm/");
    assert.equal(environment.COWBOY_PROVIDER_RUNTIME_CACHE_DIR, cache.root);
    assert.equal(environment.COWBOY_RUNTIME_FETCH_CONCURRENCY, "4");
    for (const key of [
      "XDG_CACHE_HOME",
      "NODE_AUTH_TOKEN",
      "NPM_CONFIG_USERCONFIG",
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "CODEX_HOME",
    ]) {
      assert.equal(environment[key], undefined);
    }
    const child = Bun.spawn({
      cmd: [
        process.execPath,
        "-e",
        `import { resolveRuntimeCache } from ${JSON.stringify(join(import.meta.dir, "cache.ts"))};
         console.log(JSON.stringify(await resolveRuntimeCache(process.cwd())));`,
      ],
      cwd: stage,
      env: environment,
      stdout: "pipe",
      stderr: "inherit",
    });
    const resolved = JSON.parse(await new Response(child.stdout).text());
    assert.equal(await child.exited, 0);
    assert.deepEqual(resolved, {
      root: cache.root,
      archivesDir: cache.archivesDir,
      npmDir: cache.npmDir,
      locksDir: cache.locksDir,
    });
    assert.deepEqual(npmCiArgs(environment), [
      "ci",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
    ]);
  }));

test("npm registry forwarding accepts only explicit unauthenticated loopback HTTP", () => {
  for (const registry of [
    "http://127.0.0.1:4874/npm/",
    "http://localhost:4874/npm/",
    "http://[::1]:4874/npm/",
    "http://localhost:80/",
  ]) {
    assert.equal(loopbackNpmRegistry(registry), registry);
  }
  for (const registry of [
    undefined,
    "",
    "https://evil.example/npm/",
    "http://evil.example:4874/npm/",
    "http://user:pass@127.0.0.1:4874/npm/",
    "http://@localhost:4874/npm/",
    "https://127.0.0.1:4874/npm/",
    "ftp://localhost:4874/npm/",
    "http://127.0.0.1.evil.example:4874/npm/",
    "http://localhost:4874@evil.example/",
    "http://127.1:4874/npm/",
    "http://2130706433:4874/npm/",
    "http://localhost/npm/",
    "http://localhost:65536/npm/",
    "http://localhost:0/npm/",
    "http://localhost:4874/npm/\n",
    "http://local\thost:4874/npm/",
    "http://localhost:4874\\@evil.example/npm/",
  ]) {
    assert.equal(loopbackNpmRegistry(registry), undefined, registry);
  }
  assert.deepEqual(npmCiArgs({}), [
    "ci",
    "--prefer-offline",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
  ]);
  for (const [value, expected] of [
    ["", 3],
    ["bad", 3],
    ["0", 1],
    ["-1", 1],
    ["1", 1],
    ["2", 2],
    ["4", 4],
    ["99", 4],
  ] as const) {
    assert.equal(fetchConcurrency({ COWBOY_RUNTIME_FETCH_CONCURRENCY: value }), expected);
  }
});

test("Catalog overrides are opt-in read-only seeds, never the cache destination", () =>
  fixture(async (root) => {
    const catalog = join(root, "catalog");
    await mkdir(catalog);
    const override = join(root, "override");
    for (const value of ["", "none", join(root, "missing")]) {
      const cache = await resolveRuntimeCache(root, {
        COWBOY_PROVIDER_RUNTIME_CACHE_DIR: override,
        COWBOY_PLUGIN_CATALOG_ARTIFACTS_DIR: value,
      });
      assert.equal(cache.catalogDir, undefined);
    }
    const env = {
      COWBOY_PROVIDER_RUNTIME_CACHE_DIR: override,
      COWBOY_PLUGIN_CATALOG_ARTIFACTS_DIR: catalog,
    };
    assert.equal((await resolveRuntimeCache(root, env)).catalogDir, catalog);
    await symlink(catalog, join(root, "alias"));
    await assert.rejects(
      resolveRuntimeCache(root, {
        ...env,
        COWBOY_PROVIDER_RUNTIME_CACHE_DIR: join(root, "alias", "cache"),
      }),
      /outside the read-only Plugin Catalog/,
    );
    assert.deepEqual(await readdir(catalog), []);
  }));

test(
  "real npm ci reuses locked SRI bytes across disposable homes, without scripts or user auth",
  async () =>
    fixture(async (root) => {
      const pkg = join(root, "tar", "package");
      await mkdir(pkg, { recursive: true });
      await writeFile(
        join(pkg, "package.json"),
        JSON.stringify({
          name: "runtime-cache-fixture",
          version: "1.0.0",
          scripts: { install: "node -e \"require('fs').writeFileSync('ran-install', 'yes')\"" },
        }),
      );
      await writeFile(join(pkg, "index.js"), "export default 42;\n");
      const archive = join(root, "package.tgz");
      assert.equal(
        await Bun.spawn({
          cmd: ["tar", "-czf", archive, "-C", join(root, "tar"), "package"],
          stderr: "inherit",
        }).exited,
        0,
      );
      const bytes = await readFile(archive);
      let requests = 0;
      const authHeaders: Array<string | null> = [];
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
          requests++;
          authHeaders.push(request.headers.get("authorization"));
          return new Response(bytes, { headers: { "content-type": "application/octet-stream" } });
        },
      });
      try {
        const registry = `http://127.0.0.1:${server.port}/npm/`;
        const ambientHome = join(root, "user");
        await mkdir(ambientHome);
        await writeFile(
          join(ambientHome, ".npmrc"),
          `//127.0.0.1:${server.port}/npm/:_authToken=not-for-builds\n`,
        );
        const cache = await resolveRuntimeCache(root, noCatalog, () => ambientHome);
        const packageJson = JSON.stringify({
          name: "consumer",
          version: "1.0.0",
          dependencies: { "runtime-cache-fixture": "1.0.0" },
        });
        const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
        let coldRequests = 0;
        for (const [name, offline, pin, succeed] of [
          ["one", false, integrity, true],
          ["prefer-offline-warm", false, integrity, true],
          ["two", true, integrity, true],
          [
            "bad-pin",
            true,
            `sha512-${createHash("sha512").update("wrong").digest("base64")}`,
            false,
          ],
        ] as const) {
          const stage = join(root, name, "dist", "stage");
          const app = join(stage, "app");
          await mkdir(app, { recursive: true });
          const lock = JSON.stringify({
            name: "consumer",
            version: "1.0.0",
            lockfileVersion: 3,
            requires: true,
            packages: {
              "": JSON.parse(packageJson),
              "node_modules/runtime-cache-fixture": {
                version: "1.0.0",
                resolved:
                  "https://registry.npmjs.org/runtime-cache-fixture/-/runtime-cache-fixture-1.0.0.tgz",
                integrity: pin,
                hasInstallScript: true,
              },
            },
          });
          await writeFile(join(app, "package.json"), packageJson);
          await writeFile(join(app, "package-lock.json"), lock);
          const env = await isolatedBuildEnvironment(stage, cache, {
            ...process.env,
            HOME: ambientHome,
            NPM_CONFIG_REGISTRY: registry,
            NPM_CONFIG_USERCONFIG: join(ambientHome, ".npmrc"),
            COWBOY_RUNTIME_NPM_OFFLINE: offline ? "1" : "0",
          });
          const child = Bun.spawn({
            cmd: ["npm", ...npmCiArgs(env)],
            cwd: app,
            env,
            stdout: "pipe",
            stderr: "pipe",
          });
          const [stdout, stderr, code] = await Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
          ]);
          assert.equal(code === 0, succeed, stdout + stderr);
          assert.equal(await readFile(join(app, "package-lock.json"), "utf8"), lock);
          if (succeed) {
            const installed = join(app, "node_modules", "runtime-cache-fixture");
            assert.equal(
              await readFile(join(installed, "index.js"), "utf8"),
              "export default 42;\n",
            );
            assert.ok(!(await readdir(installed)).includes("ran-install"));
          }
          if (name === "one") {
            coldRequests = requests;
            assert.ok(coldRequests > 0, "the cold install must fetch the fixture");
          } else {
            assert.equal(requests, coldRequests, "only the cold cache install may request bytes");
          }
        }
        assert.deepEqual(authHeaders, Array(coldRequests).fill(null));
        assert.deepEqual((await readdir(cache.root)).sort(), ["archives", "locks", "npm"]);
      } finally {
        server.stop(true);
      }
    }),
  30_000,
);
