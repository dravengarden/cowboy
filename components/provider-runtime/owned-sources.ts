import { createHash } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * A `node_npm` recipe whose program is Cowboy-owned source rather than one
 * registry package: its dependency source is
 * `cowboy:components/provider-runtime/<package_dir>`, every npm input stays
 * exactly pinned in its own lock, and the owned files below are copied into
 * the archive's `app/` beside the launcher.
 */
export interface OwnedNodeRecipe {
  package_dir: string;
  launcher?: string;
  /** Plain file names in `package_dir`, shipped as `app/<name>`. */
  files?: string[];
  /** Plain file names in `components/provider-runtime`, shipped as `app/<name>`. */
  shared_files?: string[];
  /**
   * Published Cowboy component modules the package imports by name, shipped
   * as `app/<file>`: `{ "@cowboy/memory-client": "memory-client/index.mjs" }`
   * (a path below `components/`) becomes `app/memory-client.mjs`.
   */
  component_modules?: Record<string, string>;
}

const COMPONENT_MODULE = /^@cowboy\/([a-z0-9-]+)$/;
const COMPONENT_PATH = /^([a-z0-9-]+)\/[a-z0-9._-]+\.mjs$/;

/** `[specifier, runtime-root-relative source, archive file]` per component module. */
export function componentModules(recipe: OwnedNodeRecipe): Array<[string, string, string]> {
  return Object.entries(recipe.component_modules ?? {}).map(([specifier, path]) => {
    const name = COMPONENT_MODULE.exec(specifier)?.[1];
    const owner = COMPONENT_PATH.exec(path)?.[1];
    if (!name || owner !== name) {
      throw new Error(`owned node package ${recipe.package_dir} has an unsafe component module`);
    }
    return [specifier, `../${path}`, `${name}.mjs`];
  });
}

const PLAIN = /^[a-z0-9][a-z0-9._-]*$/;

export function ownedNodeSource(recipe: OwnedNodeRecipe): string {
  return `cowboy:components/provider-runtime/${recipe.package_dir}`;
}

/** Runtime-root-relative sources in integrity order, validated. */
export function ownedNodeInputs(recipe: OwnedNodeRecipe): string[] {
  const files = recipe.files ?? [];
  const shared = recipe.shared_files ?? [];
  const names = [...files, ...shared];
  if (
    !/^packages\/[a-z0-9-]+$/.test(recipe.package_dir) ||
    recipe.launcher !== `${recipe.package_dir}/launch.mjs` ||
    !names.every((name) => PLAIN.test(name) && name !== "launch.mjs") ||
    new Set(names).size !== names.length
  ) {
    throw new Error(`owned node package ${recipe.package_dir} has unsafe files`);
  }
  const modules = componentModules(recipe);
  // Every archive destination is unique, the launcher's included.
  if (modules.some(([, , file]) => names.includes(file) || file === "cowboy-launch.mjs")) {
    throw new Error(`owned node package ${recipe.package_dir} has unsafe files`);
  }
  return [
    `${recipe.package_dir}/package.json`,
    `${recipe.package_dir}/package-lock.json`,
    recipe.launcher,
    ...files.map((name) => `${recipe.package_dir}/${name}`),
    ...shared,
    ...modules.map(([, source]) => source),
  ];
}

/** SHA-256 over each owned input's relative path and SHA-256, in order. */
export async function ownedNodeIntegrity(
  runtimeRoot: string,
  recipe: OwnedNodeRecipe,
): Promise<string> {
  let lines = "";
  for (const input of ownedNodeInputs(recipe)) {
    const path = join(runtimeRoot, input);
    if (!(await lstat(path)).isFile()) {
      throw new Error(`owned node input ${input} is not a regular file`);
    }
    const digest = createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
    lines += `${input} ${digest}\n`;
  }
  return `sha256:${createHash("sha256").update(lines).digest("hex")}`;
}

/**
 * Owned modules import the shared provider-runtime modules by their source
 * path (`../../<name>`); in the archive they sit beside them in `app/`.
 */
export function rewriteSharedImports(
  source: string,
  shared: string[],
  modules: Array<[string, string, string]> = [],
): string {
  let rewritten = source;
  for (const name of shared) {
    rewritten = rewritten.replaceAll(`"../../${name}"`, `"./${name}"`);
  }
  for (const [specifier, , file] of modules) {
    rewritten = rewritten.replaceAll(`"${specifier}"`, `"./${file}"`);
  }
  if (PARENT_IMPORT.test(rewritten)) {
    throw new Error("owned node module imports outside its archive");
  }
  return rewritten;
}

/**
 * A static, side-effect, dynamic or CommonJS import of a parent path. A
 * string such as `rel.startsWith("../")` in a path check is not an import.
 */
const PARENT_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']\.\.\//;

/**
 * Copy a `node_npm` launcher into `app/cowboy-launch.mjs`, and for a
 * Cowboy-owned package (verified against its integrity) its files and the
 * shared modules it imports.
 */
export async function copyOwnedNode(
  runtimeRoot: string,
  recipe: OwnedNodeRecipe,
  dependency: { id: string; source: string; integrity: string },
  app: string,
): Promise<void> {
  const owned = dependency.source === ownedNodeSource(recipe);
  if (owned && dependency.integrity !== (await ownedNodeIntegrity(runtimeRoot, recipe))) {
    throw new Error(`owned node source mismatch for ${dependency.id}`);
  }
  const shared = owned ? (recipe.shared_files ?? []) : [];
  const modules = owned ? componentModules(recipe) : [];
  const copies: Array<[string, string]> = [
    [recipe.launcher ?? "", "cowboy-launch.mjs"],
    ...(owned ? (recipe.files ?? []) : []).map((name): [string, string] => [
      `${recipe.package_dir}/${name}`,
      name,
    ]),
    ...shared.map((name): [string, string] => [name, name]),
    ...modules.map(([, source, file]): [string, string] => [source, file]),
  ];
  for (const [source, name] of copies) {
    const text = await readFile(join(runtimeRoot, source), "utf8");
    await writeFile(
      join(app, name),
      owned && name.endsWith(".mjs") ? rewriteSharedImports(text, shared, modules) : text,
    );
  }
}

/** SHA-256 over each owned archive file's name and SHA-256, in order. */
export async function ownedArchiveIntegrity(
  sourceDir: string,
  launcher: string,
  files: string[],
): Promise<string> {
  const names = [launcher, ...files];
  if (!names.every((name) => PLAIN.test(name)) || new Set(names).size !== names.length) {
    throw new Error("owned archive files must be distinct plain names");
  }
  let lines = "";
  for (const name of names) {
    const path = join(sourceDir, name);
    if (!(await lstat(path)).isFile()) {
      throw new Error(`owned archive file ${name} is not a regular file`);
    }
    const digest = createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
    lines += `${name} ${digest}\n`;
  }
  return `sha256:${createHash("sha256").update(lines).digest("hex")}`;
}

/** SHA-256 over the sorted pinned Node.js targets from `lock.json`. */
export function nodeRuntimeIntegrity(node: {
  version: string;
  targets: Partial<Record<string, { url: string; sha256?: string; entrypoint: string }>>;
}): string {
  const lines = Object.entries(node.targets)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([target, locked]) => `${target} ${locked?.url} ${locked?.sha256} ${locked?.entrypoint}\n`)
    .join("");
  return `sha256:${createHash("sha256").update(lines).digest("hex")}`;
}
