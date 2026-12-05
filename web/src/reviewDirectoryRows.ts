import { directoryProjects, visibleDirectoryProjects } from "./directoryProjects";
import type { MachineSummary, SessionMeta } from "./protocol";
import {
  registeredReviewWorkspace,
  reviewRegisteredWorkspaces,
  sessionReviewLocation,
  workspaceCodeContextId,
} from "./review/reviewContextModel";
import { sessionExecution } from "./sessionExecution";

interface DirectoryEntry {
  id: string;
  name: string;
  path: string;
  kind?: string;
  hidden: boolean;
  parent: string | null;
}

interface ReviewDirectoryRow {
  entry: DirectoryEntry;
  depth: number;
  branch: boolean;
}

export function reviewDirectoryRows(
  machine: MachineSummary,
  sessions: readonly SessionMeta[],
  collapsed: ReadonlySet<string>,
  query: string,
  selected: string | null | undefined,
  showHidden: boolean,
): { rows: ReviewDirectoryRow[]; hiddenCount: number } {
  const search = query.trim().toLocaleLowerCase();
  const contextId = (id: string) => workspaceCodeContextId(machine.id, id);
  const projects = directoryProjects([machine]);
  const selectedProject = projects.find((project) => contextId(project.value) === selected);
  const visibleProjects = visibleDirectoryProjects(
    projects,
    selectedProject?.value,
    showHidden || Boolean(search),
  );
  const visibleIds = new Set(visibleProjects.map((project) => project.value));
  const paths = new Map(
    machine.workspaces.map((workspace) => [workspace.id, workspace.canonical_path]),
  );
  const projectEntries = visibleProjects.map(
    (project): DirectoryEntry => ({
      id: contextId(project.value),
      name: project.label,
      path: paths.get(project.value)!,
      hidden: project.hidden,
      parent: project.parent ? contextId(project.parent) : null,
    }),
  );
  const workspaces = reviewRegisteredWorkspaces(machine.workspaces);
  const sessionEntries = sessions.flatMap((session): DirectoryEntry[] => {
    const execution = sessionExecution(session);
    if (
      (execution.state !== "ready" && execution.state !== "local") ||
      !execution.cwd ||
      (execution.machineId ? execution.machineId !== machine.id : !machine.local)
    ) {
      return [];
    }
    const registered = registeredReviewWorkspace(session, workspaces);
    return [
      {
        id: `session::${session.id}`,
        name: session.title,
        path: execution.cwd,
        kind: sessionReviewLocation(session, registered).kind,
        hidden: false,
        // A session remains a valid choice when its registered project is concealed.
        parent: registered && visibleIds.has(registered.id) ? contextId(registered.id) : null,
      },
    ];
  });
  const entries = [
    ...sessionEntries.filter((entry) => entry.parent !== null),
    ...projectEntries,
    ...sessionEntries.filter((entry) => entry.parent === null),
  ];
  const children = new Map<string | null, DirectoryEntry[]>();
  for (const entry of entries) {
    const siblings = children.get(entry.parent);
    if (siblings) siblings.push(entry);
    else children.set(entry.parent, [entry]);
  }
  const rows: ReviewDirectoryRow[] = [];
  const append = (parent: string | null, depth: number) => {
    for (const entry of children.get(parent) ?? []) {
      const branch = children.has(entry.id);
      if (
        !search ||
        entry.id === selected ||
        `${entry.name} ${entry.path} ${machine.display_name}`.toLocaleLowerCase().includes(search)
      ) {
        rows.push({ entry, depth: search ? 0 : depth, branch: branch && !search });
      }
      if (branch && (search || !collapsed.has(entry.id))) append(entry.id, depth + 1);
    }
  };
  append(null, 0);
  const current = entries.find((entry) => entry.id === selected);
  if (current && !rows.some((row) => row.entry === current)) {
    rows.unshift({ entry: current, depth: 0, branch: false });
  }
  return {
    rows,
    hiddenCount: projects.filter((project) => project.hidden && project !== selectedProject).length,
  };
}
