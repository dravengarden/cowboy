import { test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ArchiveSpec,
  downloadVerified,
  prefetchArchives,
  sriArchiveSpec,
} from "./build-helpers.ts";
import { resolveRuntimeCache, type RuntimeCache } from "./cache.ts";

const payload = Buffer.from("pinned archive bytes\n".repeat(40_000)); // more than one hash buffer
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const sri = (data: Uint8Array) => `sha512-${createHash("sha512").update(data).digest("base64")}`;

async function fixture<T>(use: (root: string, cache: RuntimeCache) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "verified-archive-test-"));
  try {
    const cache = await resolveRuntimeCache(root, {
      COWBOY_PROVIDER_RUNTIME_CACHE_DIR: join(root, "cache"),
      COWBOY_PLUGIN_CATALOG_ARTIFACTS_DIR: "none",
    });
    return await use(root, cache);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function archivePath(cache: RuntimeCache, spec: ArchiveSpec) {
  return join(cache.archivesDir, `${spec.algorithm}-${spec.expected}`);
}

function lockPath(cache: RuntimeCache, spec: ArchiveSpec) {
  return join(cache.locksDir, `${spec.algorithm}-${spec.expected}.lock`);
}

function rangedResponse(request: Request, bytes = payload): Response {
  const match = /^bytes=(\d+)-$/.exec(request.headers.get("range") ?? "");
  if (!match) return new Response(bytes);
  const offset = Number(match[1]);
  if (offset >= bytes.length) {
    return new Response(null, {
      status: 416,
      headers: { "content-range": `bytes */${bytes.length}` },
    });
  }
  return new Response(bytes.subarray(offset), {
    status: 206,
    headers: {
      "accept-ranges": "bytes",
      "content-range": `bytes ${offset}-${bytes.length - 1}/${bytes.length}`,
      "content-length": String(bytes.length - offset),
    },
  });
}

async function archiveServer<T>(
  use: (url: string, ranges: Array<string | null>) => Promise<T>,
  respond: (request: Request) => Response | Promise<Response> = rangedResponse,
): Promise<T> {
  const ranges: Array<string | null> = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      ranges.push(request.headers.get("range"));
      return respond(request);
    },
  });
  try {
    return await use(`http://127.0.0.1:${server.port}/upstream.tgz`, ranges);
  } finally {
    server.stop(true);
  }
}

test("warm archive reads verify all bytes; a corrupt immutable input is replaced", () =>
  fixture((_root, cache) =>
    archiveServer(async (url, ranges) => {
      const spec = sriArchiveSpec(url, sri(payload));
      const path = await downloadVerified(cache, spec);
      assert.equal(path, archivePath(cache, spec));
      assert.deepEqual(await readFile(path), payload);
      assert.equal((await stat(path)).mode & 0o777, 0o400);
      assert.deepEqual(ranges, [null]);
      assert.equal(await downloadVerified(cache, spec), path);
      assert.deepEqual(ranges, [null]);

      // Same size corruption is not mistaken for a hit. Every read hashes it.
      await chmod(path, 0o600);
      const corrupt = Buffer.from(payload);
      corrupt[corrupt.length - 1] ^= 1;
      await writeFile(path, corrupt);
      assert.equal(await downloadVerified(cache, spec), path);
      assert.deepEqual(await readFile(path), payload);
      assert.deepEqual(ranges, [null, null]);
      assert.deepEqual(await readdir(cache.archivesDir), [`${spec.algorithm}-${spec.expected}`]);
    }),
  ));

function builderChild(cwd: string, cache: RuntimeCache, spec: ArchiveSpec) {
  return Bun.spawn({
    cmd: [
      process.execPath,
      "-e",
      `
      import { resolveRuntimeCache } from ${JSON.stringify(join(import.meta.dir, "cache.ts"))};
      import { downloadVerified } from ${JSON.stringify(join(import.meta.dir, "build-helpers.ts"))};
      console.log(await downloadVerified(await resolveRuntimeCache(process.cwd()), ${JSON.stringify(spec)}));
    `,
    ],
    cwd,
    env: {
      ...process.env,
      COWBOY_PROVIDER_RUNTIME_CACHE_DIR: cache.root,
      COWBOY_PLUGIN_CATALOG_ARTIFACTS_DIR: "none",
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
  });
}

test(
  "independent builders contending on a dead PID lock download only once",
  async () =>
    fixture((root, cache) =>
      archiveServer(
        async (url, ranges) => {
          const spec: ArchiveSpec = { url, algorithm: "sha256", expected: sha256(payload) };
          const dead = Bun.spawn({ cmd: [process.execPath, "-e", ""] });
          await dead.exited;
          await writeFile(lockPath(cache, spec), JSON.stringify({ pid: dead.pid, timestamp: 0 }));
          const worktrees = await Promise.all(
            Array.from({ length: 4 }, async (_, i) => {
              const path = join(root, `worktree-${i}`);
              await mkdir(path);
              return path;
            }),
          );
          const children = worktrees.map((cwd) => builderChild(cwd, cache, spec));
          try {
            const results = await Promise.all(
              children.map(async (child) => ({
                path: (await new Response(child.stdout).text()).trim(),
                code: await child.exited,
              })),
            );
            for (const result of results) {
              assert.equal(result.code, 0);
              assert.equal(result.path, archivePath(cache, spec));
            }
            assert.deepEqual(ranges, [null]);
            assert.deepEqual(await readFile(archivePath(cache, spec)), payload);
            assert.equal(await readFile(lockPath(cache, spec), "utf8"), "");
          } finally {
            for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
            await Promise.all(children.map((child) => child.exited));
          }
        },
        async (request) => {
          await Bun.sleep(150);
          return rangedResponse(request);
        },
      ),
    ),
  30_000,
);

test(
  "the age of a live PID record never authorizes lock recovery",
  async () =>
    fixture((root, cache) =>
      archiveServer(async (url, ranges) => {
        const spec: ArchiveSpec = { url, algorithm: "sha256", expected: sha256(payload) };
        const owner = Bun.spawn({ cmd: [process.execPath, "-e", "await Bun.sleep(30_000)"] });
        const record = JSON.stringify({ pid: owner.pid, timestamp: 0 });
        await writeFile(lockPath(cache, spec), record);
        const child = builderChild(root, cache, spec);
        try {
          await Bun.sleep(300);
          assert.deepEqual(ranges, []);
          assert.equal(await readFile(lockPath(cache, spec), "utf8"), record);
          owner.kill("SIGKILL");
          await owner.exited;
          assert.equal(await child.exited, 0);
          assert.equal((await new Response(child.stdout).text()).trim(), archivePath(cache, spec));
          assert.deepEqual(ranges, [null]);
        } finally {
          for (const process of [owner, child]) {
            if (process.exitCode === null) process.kill("SIGKILL");
            await process.exited;
          }
        }
      }),
    ),
  30_000,
);

test(
  "a killed builder's curl retains ownership until its partial stops changing",
  async () =>
    fixture(async (root, cache) => {
      const requested = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      await archiveServer(
        async (url, ranges) => {
          const spec: ArchiveSpec = { url, algorithm: "sha256", expected: sha256(payload) };
          const dying = builderChild(root, cache, spec);
          let waiting: ReturnType<typeof builderChild> | undefined;
          try {
            await Promise.race([
              requested.promise,
              dying.exited.then((code) => {
                throw new Error(`builder exited before requesting the archive (${code})`);
              }),
            ]);
            const owner = JSON.parse(await readFile(lockPath(cache, spec), "utf8"));
            assert.equal(owner.pid, dying.pid);
            assert.ok(owner.timestamp > 0);
            dying.kill("SIGKILL");
            await dying.exited;
            waiting = builderChild(root, cache, spec);
            await Bun.sleep(250);
            assert.deepEqual(ranges, [null]);
            release.resolve();
            assert.equal(await waiting.exited, 0);
            assert.equal(
              (await new Response(waiting.stdout).text()).trim(),
              archivePath(cache, spec),
            );
            assert.deepEqual(ranges, [null]);
            assert.deepEqual(await readFile(archivePath(cache, spec)), payload);
          } finally {
            release.resolve();
            for (const child of [dying, waiting]) {
              if (!child) continue;
              if (child.exitCode === null) child.kill("SIGKILL");
              await child.exited;
            }
          }
        },
        async (request) => {
          requested.resolve();
          await release.promise;
          return rangedResponse(request);
        },
      );
    }),
  30_000,
);

for (const corrupt of [false, true]) {
  test(
    corrupt
      ? "corrupt resumed bytes force a fresh verified transfer"
      : "partial download resumes using HTTP Range",
    () =>
      fixture((_root, cache) =>
        archiveServer(async (url, ranges) => {
          const spec = sriArchiveSpec(url, sri(payload));
          const path = archivePath(cache, spec);
          const prefix = Buffer.from(payload.subarray(0, 32_000));
          if (corrupt) prefix[0] ^= 1;
          await writeFile(`${path}.partial`, prefix);
          assert.equal(await downloadVerified(cache, spec), path);
          assert.deepEqual(await readFile(path), payload);
          assert.deepEqual(ranges, corrupt ? ["bytes=32000-", null] : ["bytes=32000-"]);
          assert.ok(!(await readdir(cache.archivesDir)).some((file) => file.endsWith(".partial")));
        }),
      ),
  );
}

test(
  "a range-unsupported server is retried and then fetched fresh",
  async () =>
    fixture((_root, cache) =>
      archiveServer(
        async (url, ranges) => {
          const spec = sriArchiveSpec(url, sri(payload));
          const path = archivePath(cache, spec);
          await writeFile(`${path}.partial`, payload.subarray(0, 1234));
          assert.equal(await downloadVerified(cache, spec), path);
          assert.deepEqual(await readFile(path), payload);
          assert.deepEqual(ranges, [
            "bytes=1234-",
            "bytes=1234-",
            "bytes=1234-",
            "bytes=1234-",
            null,
          ]);
        },
        () => new Response(payload),
      ),
    ),
  30_000,
);

test("a fully downloaded orphan partial is verified and promoted without HTTP", () =>
  fixture((_root, cache) =>
    archiveServer(async (url, ranges) => {
      const spec = sriArchiveSpec(url, sri(payload));
      const path = archivePath(cache, spec);
      await writeFile(`${path}.partial`, payload);
      assert.equal(await downloadVerified(cache, spec), path);
      assert.deepEqual(ranges, []);
      assert.deepEqual(await readFile(path), payload);
    }),
  ));

test("wrong archive bytes or a wrong secondary pin never become cache entries", () =>
  fixture((_root, cache) =>
    archiveServer(async (url, ranges) => {
      const wrong = sriArchiveSpec(url, sri(Buffer.from("different")));
      await assert.rejects(downloadVerified(cache, wrong), /download digest mismatch/);
      assert.deepEqual(await readdir(cache.archivesDir), []);
      const vendor = { ...sriArchiveSpec(url, sri(payload)), sha256: "0".repeat(64) };
      await assert.rejects(downloadVerified(cache, vendor), /download digest mismatch/);
      assert.deepEqual(await readdir(cache.archivesDir), []);
      assert.equal(await readFile(lockPath(cache, vendor), "utf8"), "");
      assert.deepEqual(ranges, [null, null]);
      const path = await downloadVerified(cache, { ...vendor, sha256: sha256(payload) });
      assert.deepEqual(await readFile(path), payload);
    }),
  ));

test("read-only Catalog SHA-512 seeding verifies bytes and copies independently", () =>
  fixture((root, cache) =>
    archiveServer(async (url, ranges) => {
      const catalog = join(root, "catalog");
      const correct = join(catalog, sha256(payload));
      const wrong = join(catalog, "a".repeat(64));
      await mkdir(correct, { recursive: true });
      await mkdir(wrong);
      const seed = join(correct, "codex.tar.gz");
      await writeFile(seed, payload, { mode: 0o444 });
      await writeFile(join(wrong, "codex.tar.gz"), "wrong", { mode: 0o444 });
      for (const dir of [correct, wrong, catalog]) await chmod(dir, 0o555);
      try {
        const seededCache = await resolveRuntimeCache(root, {
          COWBOY_PROVIDER_RUNTIME_CACHE_DIR: cache.root,
          COWBOY_PLUGIN_CATALOG_ARTIFACTS_DIR: catalog,
        });
        const spec = sriArchiveSpec(url, sri(payload), "codex.tar.gz");
        const path = await downloadVerified(seededCache, spec);
        assert.deepEqual(ranges, []);
        assert.deepEqual(await readFile(path), payload);
        assert.deepEqual(await readFile(seed), payload);
        assert.notEqual((await stat(path)).ino, (await stat(seed)).ino);
        assert.equal((await stat(seed)).mode & 0o777, 0o444);
        assert.equal((await stat(catalog)).mode & 0o777, 0o555);
        assert.deepEqual((await readdir(catalog)).sort(), [sha256(payload), "a".repeat(64)].sort());
      } finally {
        for (const dir of [catalog, correct, wrong]) await chmod(dir, 0o700);
      }
    }),
  ));

test("Catalog digest directories are fast hints, not integrity authority", () =>
  fixture((root, cache) =>
    archiveServer(async (url, ranges) => {
      const folder = join(root, "catalog", sha256(payload));
      const source = join(folder, "source.tar.gz");
      await mkdir(folder, { recursive: true });
      await writeFile(source, "the directory name lies");
      const seeded = { ...cache, catalogDir: join(root, "catalog") };
      const spec: ArchiveSpec = { url, algorithm: "sha256", expected: sha256(payload) };
      const path = await downloadVerified(seeded, spec);
      assert.deepEqual(ranges, [null]);
      assert.deepEqual(await readFile(path), payload);
      assert.equal(await readFile(source, "utf8"), "the directory name lies");
      // A correct copy in that exact digest directory can seed a SHA-256-only pin.
      await rm(path);
      await writeFile(source, payload);
      assert.equal(await downloadVerified(seeded, spec), path);
      assert.deepEqual(ranges, [null]);

      // A SHA-512-only pin won't use a non-matching archive just because its
      // Catalog filename looks like the requested CLI.
      await writeFile(source, "mismatch");
      assert.equal(
        await downloadVerified(seeded, sriArchiveSpec(url, sri(payload), "source.tar.gz")),
        archivePath(cache, sriArchiveSpec(url, sri(payload))),
      );
      assert.deepEqual(ranges, [null, null]);
    }),
  ));

test("prefetch deduplicates target digests and bounds simultaneous transfers", () =>
  fixture(async (_root, cache) => {
    let active = 0;
    let peak = 0;
    const requests: string[] = [];
    const contents = Array.from({ length: 6 }, (_, index) => Buffer.from(`archive ${index}`));
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        requests.push(pathname);
        peak = Math.max(++active, peak);
        try {
          await Bun.sleep(120);
          return new Response(contents[Number(pathname.slice(1))]);
        } finally {
          active--;
        }
      },
    });
    try {
      const specs = contents.map((data, index) =>
        sriArchiveSpec(`http://127.0.0.1:${server.port}/${index}`, sri(data)),
      );
      const matrix = [specs[0], specs[0], specs[0], ...specs.slice(1), specs[3]];
      await prefetchArchives(cache, matrix, 3);
      assert.equal(peak, 3);
      assert.equal(requests.length, specs.length);
      assert.equal(new Set(requests).size, specs.length);
      assert.equal((await readdir(cache.archivesDir)).length, specs.length);
      await prefetchArchives(cache, matrix, 2);
      assert.equal(requests.length, specs.length);
    } finally {
      server.stop(true);
    }
  }));

test("prefetch joins active transfers on failure without starting the rest of the queue", () =>
  fixture(async (_root, cache) => {
    const started = Promise.withResolvers<void>();
    const requests: string[] = [];
    const good = Buffer.from("good archive");
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        requests.push(path);
        if (path === "/bad") {
          await started.promise;
          return new Response("wrong bytes");
        }
        started.resolve();
        await Bun.sleep(150);
        return new Response(good);
      },
    });
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const bad = sriArchiveSpec(`${base}/bad`, sri(Buffer.from("expected")));
      const slow = sriArchiveSpec(`${base}/slow`, sri(good));
      const never = sriArchiveSpec(`${base}/never`, sri(Buffer.from("another archive")));
      await assert.rejects(
        prefetchArchives(cache, [bad, slow, never], 2),
        /download digest mismatch/,
      );
      assert.deepEqual(requests.sort(), ["/bad", "/slow"]);
      assert.deepEqual(await readFile(archivePath(cache, slow)), good);
      assert.deepEqual(await readdir(cache.archivesDir), [`${slow.algorithm}-${slow.expected}`]);
    } finally {
      started.resolve();
      server.stop(true);
    }
  }));
