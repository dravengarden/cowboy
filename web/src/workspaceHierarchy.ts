export interface WorkspaceEntry {
  value: string;
  label: string;
  help: string;
  hidden?: boolean;
  machineId?: string;
  /** Explicit display segments keep Machine names containing '/' intact. */
  hierarchyPath?: readonly string[];
}

function entryPath(entry: WorkspaceEntry): string[] {
  return (entry.hierarchyPath ?? entry.label.split("/")).filter(Boolean);
}

/** Remove concealed registered levels while retaining ordinary label groups. */
export function visibleWorkspaceEntries(
  entries: readonly WorkspaceEntry[],
  selected: string,
  showHidden: boolean,
): readonly WorkspaceEntry[] {
  if (showHidden || !entries.some((entry) => entry.hidden)) return entries;
  const pathKey = (entry: WorkspaceEntry, path: readonly string[]) =>
    JSON.stringify([entry.machineId, path]);
  const concealedPaths = new Set<string>();
  const visible = entries.filter((entry) => {
    if (!entry.hidden || entry.value === selected) return true;
    concealedPaths.add(pathKey(entry, entryPath(entry)));
    return false;
  });
  // Several registered IDs may share a display path.
  for (const entry of visible) concealedPaths.delete(pathKey(entry, entryPath(entry)));
  return visible.map((entry) => {
    const path = entryPath(entry);
    const hierarchyPath = path.filter(
      (_, index) =>
        index === path.length - 1 || !concealedPaths.has(pathKey(entry, path.slice(0, index + 1))),
    );
    return hierarchyPath.length === path.length ? entry : { ...entry, hierarchyPath };
  });
}

export interface WorkspaceBranch {
  label: string;
  path: string[];
  entries: WorkspaceEntry[];
  children: Map<string, WorkspaceBranch>;
}

/** Labels are presentation only: never derive a workspace identity from them. */
export function workspaceTree(entries: readonly WorkspaceEntry[]): WorkspaceBranch {
  const root: WorkspaceBranch = {
    label: "",
    path: [],
    entries: [],
    children: new Map(),
  };
  for (const entry of entries) {
    let node = root;
    for (const label of entryPath(entry)) {
      let child = node.children.get(label);
      if (!child) {
        child = {
          label,
          path: [...node.path, label],
          entries: [],
          children: new Map(),
        };
        node.children.set(label, child);
      }
      node = child;
    }
    node.entries.push(entry);
  }
  return root;
}

export function workspaceBranch(root: WorkspaceBranch, path: readonly string[]): WorkspaceBranch {
  let node = root;
  for (const part of path) {
    const child = node.children.get(part);
    if (!child) return root;
    node = child;
  }
  return node;
}
