import { createHash } from "node:crypto";
import { constants, type Dirent } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  opendir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
} from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { fetchConcurrency, type RuntimeCache, withArchiveLock } from "./cache.ts";

export interface PrivateComponentRef {
  kind: string;
  slot: string;
  dependency: string;
  command: string;
}

const SDK_IDENTIFIER = /^[a-z0-9._-]{1,128}$/;
const ALLOWED_KINDS = new Set([
  "provider_cli",
  "provider_adapter",
  "provider_gateway",
  "acp_runtime",
]);
const ALLOWED_PROBE_ENV = [
  "PATH",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NIX_SSL_CERT_FILE",
  "LANG",
  "LC_ALL",
];

function isSdkIdentifier(value: unknown): value is string {
  return typeof value === "string" && value !== "." && value !== ".." && SDK_IDENTIFIER.test(value);
}

export function validateComponentRef(requirement: PrivateComponentRef): void {
  if (typeof requirement.kind !== "string" || !ALLOWED_KINDS.has(requirement.kind)) {
    throw new Error(`unsupported private component kind ${String(requirement.kind)}`);
  }
  if (!isSdkIdentifier(requirement.slot)) {
    throw new Error(`invalid private component slot ${String(requirement.slot)}`);
  }
  if (!isSdkIdentifier(requirement.dependency)) {
    throw new Error(`invalid private component dependency ${String(requirement.dependency)}`);
  }
  if (!isSdkIdentifier(requirement.command)) {
    throw new Error(`invalid private component command ${String(requirement.command)}`);
  }
}

function ensureWithinDir(parent: string, child: string, label: string): void {
  const rel = relative(parent, child);
  if (rel === "" || rel.startsWith("..") || rel.startsWith("/")) {
    throw new Error(`${label} escapes probe root`);
  }
}

function closedProbeEnv(probeRoot: string, home: string, tmp: string): Record<string, string> {
  const env: Record<string, string> = {
    HOME: home,
    XDG_CONFIG_HOME: `${home}/.config`,
    GROK_HOME: `${home}/.grok`,
    CODEX_HOME: `${home}/.codex`,
    CLAUDE_CONFIG_DIR: `${home}/.claude`,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
  };
  for (const key of ALLOWED_PROBE_ENV) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  // Ensure cwd-relative tools never inherit ambient credentials or profiles.
  void probeRoot;
  return env;
}

export async function probePlatformArtifacts(
  temporary: string,
  items: Array<{
    requirement: PrivateComponentRef;
    path: string;
    digest: string;
    format: "raw" | "tar_gz";
    entrypoint?: string;
    probe: string[];
  }>,
): Promise<void> {
  const nodeItem = items.find(
    (candidate) =>
      candidate.requirement.kind === "acp_runtime" &&
      candidate.requirement.slot === "node" &&
      candidate.format === "raw",
  );
  // Probe each component in its own fresh isolated tree and closed environment
  // while re-verifying every artifact against its recorded digest so an earlier
  // probe can never mutate bytes validated or published for another component.
  for (const item of items) {
    validateComponentRef(item.requirement);
    if ((await sha256(item.path)) !== item.digest) {
      throw new Error(`runtime artifact digest drifted before probe: ${item.path}`);
    }
    const probeRoot = await mkdtemp(join(temporary, "probe-"));
    try {
      const runtimeDir = await realpath(
        await mkdir(`${probeRoot}/runtime`, { recursive: true }).then(() => `${probeRoot}/runtime`),
      );
      if (nodeItem && nodeItem !== item) {
        if ((await sha256(nodeItem.path)) !== nodeItem.digest) {
          throw new Error(`Node runtime digest drifted before probe: ${nodeItem.path}`);
        }
        const nodeDir = join(runtimeDir, "acp_runtime-node");
        ensureWithinDir(runtimeDir, nodeDir, "acp_runtime-node");
        await mkdir(nodeDir, { recursive: true });
        const stagedNode = join(nodeDir, "bin");
        await copyFile(nodeItem.path, stagedNode);
        if ((await sha256(stagedNode)) !== nodeItem.digest) {
          throw new Error("staged Node runtime digest mismatch");
        }
        await chmod(stagedNode, 0o500);
      }
      const componentDir = join(runtimeDir, `${item.requirement.kind}-${item.requirement.slot}`);
      ensureWithinDir(runtimeDir, componentDir, "component dir");
      await mkdir(componentDir, { recursive: true });
      let executable: string;
      if (item.format === "raw") {
        const stagedBin = join(componentDir, "bin");
        await copyFile(item.path, stagedBin);
        if ((await sha256(stagedBin)) !== item.digest) {
          throw new Error(`staged raw artifact digest mismatch: ${item.path}`);
        }
        executable = await realpath(stagedBin);
        ensureWithinDir(componentDir, executable, "resolved raw executable");
        await chmod(executable, 0o500);
      } else {
        const stagedArchive = join(probeRoot, "archive.tar.gz");
        await copyFile(item.path, stagedArchive);
        if ((await sha256(stagedArchive)) !== item.digest) {
          throw new Error(`staged archive digest mismatch: ${item.path}`);
        }
        const contentDir = await realpath(
          await mkdir(join(componentDir, "content"), { recursive: true }).then(() =>
            join(componentDir, "content"),
          ),
        );
        await run("tar", ["-xzf", stagedArchive, "-C", contentDir]);
        await rejectLinks(contentDir);
        const entry = required(item.entrypoint, "archive entrypoint");
        if (entry.startsWith("/") || entry.split("/").some((s) => s === "" || s === "..")) {
          throw new Error(`unsafe archive entrypoint ${entry}`);
        }
        const candidate = join(contentDir, entry);
        ensureWithinDir(contentDir, candidate, "archive entrypoint");
        const entryStat = await lstat(candidate);
        if (!entryStat.isFile()) {
          throw new Error(`archive entrypoint is not a regular file: ${entry}`);
        }
        executable = await realpath(candidate);
        ensureWithinDir(contentDir, executable, "resolved archive entrypoint");
        await chmod(executable, 0o500);
      }
      const home = join(probeRoot, "home");
      const probeTmp = join(probeRoot, "tmp");
      await mkdir(home, { recursive: true });
      await mkdir(probeTmp, { recursive: true });
      const child = Bun.spawn({
        cmd: [executable, ...item.probe],
        cwd: probeRoot,
        env: closedProbeEnv(probeRoot, home, probeTmp),
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      });
      const timeout = setTimeout(() => child.kill("SIGKILL"), 30_000);
      const code = await child.exited;
      clearTimeout(timeout);
      if (code !== 0) throw new Error(`runtime probe failed for ${item.path}`);
    } finally {
      await rm(probeRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  // Confirm no probe altered any built artifact in the output directory.
  for (const item of items) {
    if ((await sha256(item.path)) !== item.digest) {
      throw new Error(`runtime artifact digest changed after probing: ${item.path}`);
    }
  }
}

export async function deterministicTarGz(
  stage: string,
  output: string,
  excludeSourceMaps = false,
): Promise<void> {
  const names = [];
  for (const entry of await readdir(stage, { withFileTypes: true })) {
    names.push(entry.name);
  }
  names.sort();
  const tarPath = `${output}.tar`;
  await run("tar", [
    "--sort=name",
    "--mtime=@0",
    "--owner=0",
    "--group=0",
    "--numeric-owner",
    "--format=gnu",
    ...(excludeSourceMaps
      ? ["*.js.map", "*.mjs.map", "*.cjs.map", "*.css.map", "*.d.ts.map"].map(
          (pattern) => `--exclude=${pattern}`,
        )
      : []),
    "-cf",
    tarPath,
    "-C",
    stage,
    ...names,
  ]);
  await run("gzip", ["-n", "-9", "-f", tarPath]);
  await rename(`${tarPath}.gz`, output);
}

export async function rejectLinks(root: string): Promise<void> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = `${root}/${entry.name}`;
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink()) {
      throw new Error(`runtime archive contains symlink ${path}`);
    }
    if (metadata.isFile() && metadata.nlink > 1) {
      throw new Error(`runtime archive contains hardlink ${path}`);
    }
    if (metadata.isDirectory()) await rejectLinks(path);
  }
}

type DigestAlgorithm = "sha256" | "sha512";

export interface ArchiveSpec {
  url: string;
  algorithm: DigestAlgorithm;
  expected: string;
  /** Vendor archives also pin their SHA-256 (and Catalog directories use it). */
  sha256?: string;
  /** Preferred Catalog filename, e.g. codex.tar.gz rather than the npm URL. */
  catalogName?: string;
  /** Third-party pinned source archive name. */
  thirdParty?: string;
}

export function sriArchiveSpec(url: string, integrity: string, catalogName?: string): ArchiveSpec {
  const match = /^sha512-([A-Za-z0-9+/]+={0,2})$/.exec(integrity);
  if (!match) throw new Error(`unsupported npm integrity for ${url}`);
  const expected = Buffer.from(atob(match[1]), "latin1").toString("hex");
  return { url, algorithm: "sha512", expected, catalogName };
}

function archiveCacheKey(spec: ArchiveSpec): string {
  const pattern = spec.algorithm === "sha256" ? /^[a-f0-9]{64}$/ : /^[a-f0-9]{128}$/;
  if (
    (spec.algorithm !== "sha256" && spec.algorithm !== "sha512") ||
    spec.expected.length !== (spec.algorithm === "sha256" ? 64 : 128) ||
    !pattern.test(spec.expected) ||
    (spec.sha256 !== undefined &&
      (spec.sha256.length !== 64 || !/^[a-f0-9]{64}$/.test(spec.sha256)))
  ) {
    throw new Error(`invalid archive digest for ${spec.url}`);
  }
  if (spec.thirdParty !== undefined) {
    if (spec.algorithm !== "sha256" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(spec.thirdParty)) {
      throw new Error("invalid third-party archive key");
    }
    return `${spec.thirdParty}-${spec.expected}.tar.gz`;
  }
  return `${spec.algorithm}-${spec.expected}`;
}

async function digestFile(path: string, algorithms: DigestAlgorithm[]): Promise<string[]> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error(`not a regular archive: ${path}`);
    const hashes = algorithms.map((algorithm) => createHash(algorithm));
    // Hash all pinned digests in one streaming pass, even for large binaries.
    const buffer = Buffer.allocUnsafe(256 * 1024);
    for (;;) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      for (const hash of hashes) hash.update(buffer.subarray(0, bytesRead));
    }
    return hashes.map((hash) => hash.digest("hex"));
  } finally {
    await file.close();
  }
}

export async function sha256(path: string): Promise<string> {
  return (await digestFile(path, ["sha256"]))[0];
}

async function matchesArchive(path: string, spec: ArchiveSpec): Promise<boolean> {
  const algorithms: DigestAlgorithm[] = [spec.algorithm];
  if (spec.sha256 !== undefined) algorithms.push("sha256");
  const [digest, secondary] = await digestFile(path, algorithms);
  return digest === spec.expected && (spec.sha256 === undefined || secondary === spec.sha256);
}

async function fileMetadata(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function removeInvalidFile(path: string): Promise<void> {
  const metadata = await fileMetadata(path);
  if (metadata && (!metadata.isFile() || metadata.nlink !== 1)) {
    // Do not follow links or recursively delete unexpected directories.
    await unlink(path);
  }
}

const CATALOG_ARCHIVE_NAME = /\.(?:tar\.gz|tgz)$/;
const CATALOG_DIGEST_DIR = /^[a-f0-9]{64}$/;
const MAX_CATALOG_ENTRIES = 4096;
const MAX_CATALOG_HASHES = 64;

async function catalogEntries(directory: string, limit: number): Promise<Dirent[]> {
  const entries: Dirent[] = [];
  try {
    for await (const entry of await opendir(directory)) {
      entries.push(entry);
      if (entries.length >= limit) break;
    }
  } catch {
    // An unreadable or concurrently removed Catalog entry is only a cache miss.
  }
  return entries;
}

async function* catalogCandidates(directory: string, spec: ArchiveSpec): AsyncGenerator<string> {
  let remaining = MAX_CATALOG_HASHES;
  const knownSha256 = spec.algorithm === "sha256" ? spec.expected : spec.sha256;
  if (knownSha256 !== undefined) {
    // The Catalog layout is artifacts/<sha256>/<name>. Never trust the
    // directory name as proof: seedFromCatalog verifies the bytes below.
    const digestDirectory = join(directory, knownSha256);
    if ((await fileMetadata(digestDirectory).catch(() => undefined))?.isDirectory()) {
      for (const entry of await catalogEntries(digestDirectory, MAX_CATALOG_HASHES)) {
        if (entry.isFile()) {
          yield join(digestDirectory, entry.name);
          if (--remaining === 0) return;
        }
      }
    }
  }
  const archiveName = basename(new URL(spec.url).pathname);
  const preferred = new Set([archiveName, spec.catalogName]);
  const preferredPaths: string[] = [];
  const otherPaths: string[] = [];
  const consider = (parent: string, entry: Dirent) => {
    if (!entry.isFile() || !CATALOG_ARCHIVE_NAME.test(entry.name)) return;
    (preferred.has(entry.name) ? preferredPaths : otherPaths).push(join(parent, entry.name));
  };
  for (const entry of await catalogEntries(directory, MAX_CATALOG_ENTRIES)) {
    consider(directory, entry);
    // For SHA-512-only pins, find the Catalog's SHA-256 directory by hashing
    // a bounded set of archive candidates, preferring the exact command name.
    if (knownSha256 === undefined && entry.isDirectory() && CATALOG_DIGEST_DIR.test(entry.name)) {
      const subdir = join(directory, entry.name);
      for (const file of await catalogEntries(subdir, 32)) consider(subdir, file);
    }
  }
  yield* [...preferredPaths, ...otherPaths].slice(0, remaining);
}

async function seedFromCatalog(
  cache: RuntimeCache,
  spec: ArchiveSpec,
  partial: string,
): Promise<boolean> {
  if (cache.catalogDir === undefined) return false;
  for await (const candidate of catalogCandidates(cache.catalogDir, spec)) {
    if (!(await matchesArchive(candidate, spec).catch(() => false))) continue;
    await rm(partial, { force: true });
    try {
      await copyFile(candidate, partial, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      // Verify the copy as well: the Catalog may change between reading and
      // copying. No hardlinks or writes into the Catalog.
      if (await matchesArchive(partial, spec)) return true;
    } catch (error) {
      if (!["ENOENT", "EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) {
        throw error;
      }
    }
    await rm(partial, { force: true });
  }
  return false;
}

async function curlArchive(spec: ArchiveSpec, partial: string, lockFd: number, resume: boolean) {
  const file = await open(partial, resume ? "r+" : "wx", 0o600);
  await file.close();
  await chmod(partial, 0o600);
  const code = await Bun.spawn({
    cmd: [
      "curl",
      "--disable", // Never load the invoking user's .curlrc.
      "--fail",
      "--location",
      "--silent",
      "--show-error",
      "--retry",
      "3",
      "--retry-delay",
      "2",
      "--retry-all-errors",
      "--connect-timeout",
      "30",
      "--speed-limit",
      "1",
      "--speed-time",
      "120",
      ...(resume ? ["-C", "-"] : []),
      "--output",
      partial,
      "--",
      spec.url,
    ],
    stdin: lockFd,
    stdout: "inherit",
    stderr: "inherit",
  }).exited;
  if (code !== 0) throw new Error(`archive download failed (${code}) for ${spec.url}`);
}

async function fillPartial(
  cache: RuntimeCache,
  spec: ArchiveSpec,
  partial: string,
  lockFd: number,
) {
  await removeInvalidFile(partial);
  const existing = await fileMetadata(partial);
  if (existing && (await matchesArchive(partial, spec).catch(() => false))) return;
  if (await seedFromCatalog(cache, spec, partial)) return;
  if ((await fileMetadata(partial))?.size) {
    try {
      await curlArchive(spec, partial, lockFd, true);
      if (await matchesArchive(partial, spec)) return;
    } catch {
      // Unsupported ranges, interrupted or corrupt partials: retry once from
      // byte zero, never append unverified bytes to a published archive.
    }
  }
  await rm(partial, { force: true });
  await curlArchive(spec, partial, lockFd, false);
  if (!(await matchesArchive(partial, spec))) {
    throw new Error(`download digest mismatch for ${spec.url}`);
  }
}

/** Single-flight, content-addressed and verified on every read. */
export async function downloadVerified(cache: RuntimeCache, spec: ArchiveSpec): Promise<string> {
  const key = archiveCacheKey(spec);
  const path = join(cache.archivesDir, key);
  // One stable partial per key can be resumed after the previous owner dies.
  // No other writer can touch it until our lock (including curl's fd) is released.
  const partial = `${path}.partial`;
  return withArchiveLock(cache, key, async (lockFd) => {
    await removeInvalidFile(path);
    if (await fileMetadata(path)) {
      if (await matchesArchive(path, spec).catch(() => false)) {
        await rm(partial, { force: true });
        return path;
      }
      await unlink(path);
    }
    try {
      await fillPartial(cache, spec, partial, lockFd);
      await chmod(partial, 0o400);
      await rename(partial, path);
      return path;
    } finally {
      await rm(partial, { force: true });
    }
  });
}

/** Deduplicate the full target matrix before assembly and wait for every
 * started fetch (also on failure), without fanning out an unbounded queue. */
export async function prefetchArchives(
  cache: RuntimeCache,
  specs: ArchiveSpec[],
  concurrency = fetchConcurrency(),
): Promise<void> {
  const byKey = new Map<string, ArchiveSpec>();
  for (const spec of specs) {
    const key = archiveCacheKey(spec);
    const previous = byKey.get(key);
    if (!previous) byKey.set(key, spec);
    else if (spec.sha256 !== undefined) {
      if (previous.sha256 !== undefined && previous.sha256 !== spec.sha256) {
        throw new Error(`conflicting SHA-256 pins for ${key}`);
      }
      byKey.set(key, { ...previous, sha256: spec.sha256 });
    }
  }
  const unique = [...byKey.values()];
  const slots = Number.isFinite(concurrency)
    ? Math.max(1, Math.min(4, Math.trunc(concurrency)))
    : 3;
  let next = 0;
  let failed = false;
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(unique.length, slots) }, async () => {
      try {
        while (!failed && next < unique.length) await downloadVerified(cache, unique[next++]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }),
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}

export async function run(
  command: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
): Promise<void> {
  const code = await Bun.spawn({
    cmd: [command, ...args],
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.env === undefined ? {} : { env: options.env }),
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
  }).exited;
  if (code !== 0) throw new Error(`${command} exited ${code}`);
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

export function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`missing ${label}`);
  return value;
}

export function requiredTarget<T>(
  targets: Partial<Record<string, T>>,
  target: string,
  label: string,
): T {
  return required(targets[target], `${label} runtime lock for ${target}`);
}

if (import.meta.main && process.argv[2] === "--probe") {
  const specPath = process.argv[3];
  if (!specPath) throw new Error("missing probe spec path");
  const spec = await readJson<{
    temporary: string;
    items: Array<{
      requirement: PrivateComponentRef;
      path: string;
      digest: string;
      format: "raw" | "tar_gz";
      entrypoint?: string;
      probe: string[];
    }>;
  }>(specPath);
  await probePlatformArtifacts(spec.temporary, spec.items);
}
