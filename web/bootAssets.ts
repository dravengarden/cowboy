/** Vite's static closure of the modules required to bring up either surface.
 * Match module ids rather than output filenames: query-qualified recovery
 * imports can get differently named facades or share a generated chunk. */
interface BootChunk {
  fileName: string;
  facadeModuleId: string | null;
  modules: Record<string, unknown>;
  imports: readonly string[];
  viteMetadata?: { importedCss: ReadonlySet<string> };
}

const bootRoot = /(?:^|\/)(?:MobileApp|DesktopApp|DesktopCockpitShell)\.tsx(?:\?.*)?$/;

export function bootAssetPaths(chunks: readonly BootChunk[]): string[] {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const pending = chunks.filter((chunk) =>
    [chunk.facadeModuleId ?? "", ...Object.keys(chunk.modules)].some((id) => bootRoot.test(id))
  ).map((chunk) => chunk.fileName);
  const visited = new Set<string>();
  const assets = new Set<string>();
  while (pending.length > 0) {
    const name = pending.pop()!;
    const chunk = byName.get(name);
    if (!chunk || visited.has(name)) continue;
    visited.add(name);
    assets.add(name);
    for (const css of chunk.viteMetadata?.importedCss ?? []) assets.add(css);
    pending.push(...chunk.imports);
  }
  return [...assets].map((name) => `/${name}`).sort();
}
