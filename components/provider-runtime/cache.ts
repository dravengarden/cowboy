// Shared build inputs only. Resolve this before assigning a disposable HOME;
// builders must never put source trees, probes or release outputs in here.
import { constants } from "node:fs";
import { access, chmod, lstat, mkdir, open, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export interface RuntimeCache {
  root: string;
  archivesDir: string;
  npmDir: string;
  locksDir: string;
  catalogDir?: string;
}

const CACHE_VARIABLE = "COWBOY_PROVIDER_RUNTIME_CACHE_DIR";
const CATALOG_VARIABLE = "COWBOY_PLUGIN_CATALOG_ARTIFACTS_DIR";
const DEFAULT_CATALOG = "/var/lib/cowboy/plugins/catalog/artifacts";

async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const metadata = await lstat(path);
  const uid = process.getuid?.();
  if (!metadata.isDirectory() || (uid !== undefined && metadata.uid !== uid)) {
    throw new Error(`runtime cache directory must be private to the build user: ${path}`);
  }
  if ((metadata.mode & 0o7777) !== 0o700) await chmod(path, 0o700);
}

async function catalogDirectory(env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const path = env[CATALOG_VARIABLE] ?? DEFAULT_CATALOG;
  if (!path || path === "none") return undefined;
  try {
    await access(path, constants.R_OK | constants.X_OK);
    if ((await stat(path)).isDirectory()) return await realpath(path);
  } catch {
    // The Catalog is an optional, read-only seed, not a build prerequisite.
  }
  return undefined;
}

// Resolve even a not-yet-created cache through any existing symlinked parent,
// so we can refuse an accidentally overlapping Catalog path *before* mkdir.
async function futureRealpath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return join(await futureRealpath(dirname(path)), basename(path));
  }
}

function within(parent: string, path: string): boolean {
  const rel = relative(parent, path);
  return !rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

async function initializeCache(path: string, env: NodeJS.ProcessEnv): Promise<RuntimeCache> {
  const root = await futureRealpath(resolve(path));
  if (root === dirname(root)) throw new Error("runtime cache must be a dedicated directory");
  const catalogDir = await catalogDirectory(env);
  const cache = {
    root,
    archivesDir: join(root, "archives"),
    npmDir: join(root, "npm"),
    locksDir: join(root, "locks"),
    catalogDir,
  };
  const directories = [cache.archivesDir, cache.npmDir, cache.locksDir];
  if (
    catalogDir !== undefined &&
    (within(catalogDir, root) || directories.some((directory) => within(directory, catalogDir)))
  ) {
    throw new Error("runtime cache must be outside the read-only Plugin Catalog");
  }
  await privateDirectory(root);
  for (const directory of directories) {
    await privateDirectory(directory);
  }
  return cache;
}

export async function resolveRuntimeCache(
  repository: string,
  env: NodeJS.ProcessEnv = process.env,
  userHome = homedir,
): Promise<RuntimeCache> {
  if (env[CACHE_VARIABLE]) return initializeCache(env[CACHE_VARIABLE], env);
  if (env.XDG_CACHE_HOME) {
    return initializeCache(join(env.XDG_CACHE_HOME, "cowboy/provider-runtime/v1"), env);
  }
  // Do not create a synthetic home when the account has none (e.g. a build
  // sandbox). An explicit override, on the other hand, must work or fail.
  let home: string | undefined;
  try {
    home = userHome();
  } catch {
    // No home is available.
  }
  if (home && isAbsolute(home)) {
    try {
      if ((await stat(home)).isDirectory()) {
        return await initializeCache(join(home, ".cache/cowboy/provider-runtime/v1"), env);
      }
    } catch (error) {
      if (
        !["ENOENT", "ENOTDIR", "EACCES", "EPERM", "EROFS"].includes(
          (error as NodeJS.ErrnoException).code ?? "",
        )
      )
        throw error;
    }
  }
  return initializeCache(join(repository, "dist/plugins/.runtime-cache"), env);
}

/** Accept only the explicit loopback HTTP fixture registries, not a URL whose
 * userinfo, alternate host spelling or backslash is normalized by the parser. */
export function loopbackNpmRegistry(value: string | undefined): string | undefined {
  if (
    !value ||
    /[\s\\]/.test(value) ||
    [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  )
    return undefined;
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)(?:\/[^\s\\]*)?$/.exec(value);
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 65_535) return undefined;
  return value;
}

/** A closed environment for npm/build/probe subprocesses. The cache override
 * travels with it so a nested builder does not resolve against its new HOME. */
export async function isolatedBuildEnvironment(
  stage: string,
  cache: RuntimeCache,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Record<string, string>> {
  const home = join(resolve(stage), "home");
  const tmp = join(resolve(stage), "tmp");
  await mkdir(home, { recursive: true, mode: 0o700 });
  await mkdir(tmp, { recursive: true, mode: 0o700 });
  const buildEnvironment: Record<string, string> = {
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    [CACHE_VARIABLE]: cache.root,
    [CATALOG_VARIABLE]: cache.catalogDir ?? "none",
    npm_config_cache: cache.npmDir,
    npm_config_logs_dir: join(home, ".npm-logs"),
    npm_config_userconfig: join(home, ".npmrc"),
    npm_config_globalconfig: join(home, ".npmrc-global"),
  };
  for (const key of [
    "PATH",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NIX_SSL_CERT_FILE",
    "COWBOY_RUNTIME_NPM_OFFLINE",
    "COWBOY_RUNTIME_FETCH_CONCURRENCY",
  ]) {
    const value = env[key];
    if (value !== undefined) buildEnvironment[key] = value;
  }
  const registry = loopbackNpmRegistry(env.NPM_CONFIG_REGISTRY);
  if (registry !== undefined) buildEnvironment.NPM_CONFIG_REGISTRY = registry;
  return buildEnvironment;
}

export function npmCiArgs(env: NodeJS.ProcessEnv = process.env): string[] {
  return [
    "ci",
    env.COWBOY_RUNTIME_NPM_OFFLINE === "1" ? "--offline" : "--prefer-offline",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
  ];
}

export function fetchConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.COWBOY_RUNTIME_FETCH_CONCURRENCY);
  return env.COWBOY_RUNTIME_FETCH_CONCURRENCY && Number.isInteger(value)
    ? Math.max(1, Math.min(4, value))
    : 3;
}

async function openLockFile(path: string) {
  try {
    return await open(path, "wx+", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return open(path, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  }
}

function ownerIsAlive(record: string): boolean {
  if (record === "") return false; // released or not yet claimed
  const { pid } = JSON.parse(record) as { pid: number };
  if (!Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff) {
    throw new Error("invalid runtime archive lock owner");
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    if ((error as NodeJS.ErrnoException).code === "EPERM") return true;
    throw error;
  }
}

/**
 * Create the per-key lock file exclusively and retain its inode for all
 * subsequent owners (empty on release). The kernel flock, from the pinned
 * util-linux toolchain, serializes inspection/reclamation of the PID record:
 * two contenders can never unlink each other's newly acquired lock. We only
 * reclaim a recorded owner when its PID is dead, never based on lock age.
 *
 * Pass the locked descriptor to curl as stdin so even an orphaned download
 * retains the lock until it stops writing the partial.
 */
export async function withArchiveLock<T>(
  cache: RuntimeCache,
  key: string,
  action: (lockFd: number) => Promise<T>,
): Promise<T> {
  const path = join(cache.locksDir, `${key}.lock`);
  for (;;) {
    const file = await openLockFile(path);
    try {
      const metadata = await file.stat();
      if (!metadata.isFile() || metadata.nlink !== 1) {
        throw new Error(`invalid runtime archive lock: ${path}`);
      }
      const code = await Bun.spawn({
        cmd: ["flock", "--exclusive", "0"],
        stdin: file.fd,
        stdout: "ignore",
        stderr: "inherit",
      }).exited;
      if (code !== 0) throw new Error(`could not acquire runtime archive lock: ${path}`);
      if (!ownerIsAlive(await file.readFile("utf8"))) {
        await file.chmod(0o600);
        await file.truncate(0);
        await file.write(JSON.stringify({ pid: process.pid, timestamp: Date.now() }), 0, "utf8");
        try {
          return await action(file.fd);
        } finally {
          await file.truncate(0);
        }
      }
    } finally {
      await file.close();
    }
    // A live PID record from an earlier process must not be stolen, even if
    // that process is not currently holding the kernel lock.
    await Bun.sleep(100);
  }
}

if (import.meta.main && process.argv[2] === "--resolve-env") {
  const [repository, stage] = process.argv.slice(3);
  if (!repository || !stage) {
    throw new Error("usage: cache.ts --resolve-env <repository> <stage>");
  }
  const cache = await resolveRuntimeCache(repository);
  const env = await isolatedBuildEnvironment(stage, cache);
  process.stdout.write(JSON.stringify({ cacheRoot: cache.root, env, npmCi: npmCiArgs(env) }));
}
