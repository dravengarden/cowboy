// The packaged evaluator runs outside the reviewed root. Repository contents
// are data: Git is limited to object/index enumeration, and source bytes are
// read through a retained directory descriptor without following links.
import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { Command } from "./lib/command.ts";

const MAX_FILE = 2 * 1024 * 1024;
const MAX_GIT_BYTES = 16 * 1024 * 1024;
const MAX_SCAN_BYTES = 128 * 1024 * 1024;
const MAX_SCAN_FILES = 8192;
const MAX_CHANGED_BYTES = 16 * 1024 * 1024;
const MAX_CHANGED_FILES = 256;
const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
const decoder = () => new TextDecoder("utf-8", { fatal: true });

function pathParts(path: string): string[] {
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.includes("\0")))
    throw new Error("routing_invalid_path");
  return parts;
}

async function openRoot(root: string): Promise<FileHandle> {
  if (!isAbsolute(root) || root === "/") throw new Error("routing_invalid_root");
  const parts = pathParts(root.slice(1));
  let dir = await open("/", directoryFlags);
  try {
    for (const part of parts) {
      const child = await open(`/proc/self/fd/${dir.fd}/${part}`, directoryFlags);
      await dir.close();
      dir = child;
    }
    return dir;
  } catch (error) {
    await dir.close();
    throw error;
  }
}

type BlobEntry = { mode: string; object: string };

export class RoutedTree {
  #gitBytes = 0;
  #scanBytes = 0;
  #changedBytes = 0;
  #base = new Map<string, BlobEntry>();
  #changes = new Map<string, Uint8Array | null>();
  readonly #root: FileHandle;
  readonly #gitRoot: string;
  readonly #git: string;

  private constructor(root: FileHandle, git: string) {
    this.#root = root;
    // A child uses the evaluator's retained descriptor, not its own /proc/self.
    this.#gitRoot = `/proc/${process.pid}/fd/${root.fd}`;
    this.#git = git;
  }

  static async open(root: string): Promise<RoutedTree> {
    // PATH is supplied only by the immutable launcher. Never search the
    // reviewed directory or inherit the Controller's process environment.
    const git = Bun.which("git", { PATH: process.env.PATH ?? "" });
    if (!git || !isAbsolute(git)) throw new Error("routing_git_unavailable");
    return new RoutedTree(await openRoot(root), git);
  }

  close(): Promise<void> {
    return this.#root.close();
  }

  async git(args: string[]): Promise<string> {
    // Do not render a worktree diff: Git's conversion layer can run filters.
    // These commands only enumerate refs, trees, the index and file names.
    if (!["merge-base", "ls-tree", "ls-files", "cat-file"].includes(args[0]!))
      throw new Error("routing_git_command");
    const child = new Command(this.#git, {
      args: [
        "-C",
        this.#gitRoot,
        "--work-tree",
        this.#gitRoot,
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.pager=cat",
        "-c",
        "log.showSignature=false",
        ...args,
      ],
      clearEnv: true,
      env: {
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        GIT_NO_LAZY_FETCH: "1",
        GIT_ALLOW_PROTOCOL: "",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_NO_REPLACE_OBJECTS: "1",
      },
      stdin: "null",
      stdout: "piped",
      stderr: "null",
      signal: AbortSignal.timeout(1500),
    }).spawn();
    const reader = child.stdout.getReader();
    const utf8 = decoder();
    let output = "";
    let bytes = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        this.#gitBytes += part.value.byteLength;
        if (bytes > MAX_FILE || this.#gitBytes > MAX_GIT_BYTES)
          throw new Error("routing_read_limit");
        output += utf8.decode(part.value, { stream: true });
      }
      output += utf8.decode();
      if (!(await child.status).success) throw new Error("routing_git_failed");
      return output;
    } catch (error) {
      child.kill();
      throw error;
    } finally {
      reader.releaseLock();
    }
  }

  async #read(path: string): Promise<Uint8Array | null> {
    const parts = pathParts(path);
    let dir = this.#root;
    try {
      for (const part of parts.slice(0, -1)) {
        const child = await open(`/proc/self/fd/${dir.fd}/${part}`, directoryFlags);
        if (dir !== this.#root) await dir.close();
        dir = child;
      }
      const file = await open(
        `/proc/self/fd/${dir.fd}/${parts.at(-1)}`,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > MAX_FILE || this.#scanBytes + stat.size > MAX_SCAN_BYTES)
          throw new Error("routing_scan_limit");
        this.#scanBytes += stat.size;
        const data = Buffer.alloc(stat.size + 1);
        const { bytesRead } = await file.read(data, 0, data.length, 0);
        if (bytesRead !== stat.size) throw new Error("routing_file_changed");
        return data.subarray(0, bytesRead);
      } finally {
        await file.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    } finally {
      if (dir !== this.#root) await dir.close();
    }
  }

  async inventory(base: string, relevant: (path: string) => boolean): Promise<Set<string>> {
    const tree = await this.git(["ls-tree", "-r", "-z", "--full-tree", base]);
    for (const row of tree.split("\0").filter(Boolean)) {
      const match = /^(\d{6}) (?:blob|commit) ([0-9a-f]+)\t(.+)$/s.exec(row);
      if (!match) throw new Error("routing_invalid_tree");
      const [, mode, object, path] = match;
      if (relevant(path!)) {
        if (!/^100(?:644|755)$/.test(mode!)) throw new Error("routing_nonregular_file");
        this.#base.set(path!, { mode: mode!, object: object! });
      }
    }
    const files = new Set(this.#base.keys());
    for (const args of [
      ["ls-files", "--cached", "-z"],
      ["ls-files", "--others", "--exclude-standard", "-z"],
    ]) {
      for (const path of (await this.git(args)).split("\0").filter(Boolean))
        if (relevant(path)) files.add(path);
    }
    if (files.size > MAX_SCAN_FILES) throw new Error("routing_scan_file_limit");
    const algorithm = base.length === 40 ? "sha1" : "sha256";
    for (const path of [...files].sort()) {
      const content = await this.#read(path);
      const prior = this.#base.get(path)?.object;
      const object =
        content === null
          ? undefined
          : createHash(algorithm)
              .update(`blob ${content.byteLength}\0`)
              .update(content)
              .digest("hex");
      if (object === prior) continue;
      this.#changedBytes += content?.byteLength ?? 0;
      if (this.#changes.size >= MAX_CHANGED_FILES || this.#changedBytes > MAX_CHANGED_BYTES)
        throw new Error("routing_change_limit");
      this.#changes.set(path, content);
    }
    return new Set(this.#changes.keys());
  }

  async before(path: string): Promise<string> {
    const object = this.#base.get(path)?.object;
    return object ? this.git(["cat-file", "blob", object]) : "";
  }

  async after(path: string): Promise<string> {
    if (!this.#changes.has(path)) return this.before(path);
    const bytes = this.#changes.get(path);
    return bytes === null || bytes === undefined ? "" : decoder().decode(bytes);
  }
}
