import type { FolderDefaults } from "./folderDefaults";
import type { FolderSessionHints } from "./folderSessionHints";
import type { MachineSummary } from "./protocol";
import type { ProjectChoice } from "./projectPlacement";

/** A directory's latest session fills only fields it leaves unset. */
export function hintedNewSessionProject(
  projects: readonly ProjectChoice[],
  defaults: FolderDefaults,
  hints: FolderSessionHints | undefined,
): ProjectChoice | undefined {
  if (!hints?.project || Object.hasOwn(defaults, "project") || Object.hasOwn(defaults, "machine")) {
    return undefined;
  }
  return projects.find(
    (project) =>
      project.projectId === hints.project &&
      (!hints.machine || project.machineId === hints.machine),
  );
}

/** A configured identity never silently redirects to a different directory. */
export function defaultNewSessionProject(
  projects: readonly ProjectChoice[],
  machines: readonly MachineSummary[],
  preferred: string,
  defaults: FolderDefaults = {},
  hiddenOnOpen?: ReadonlyMap<string, boolean>,
): ProjectChoice | undefined {
  if (defaults.project === null) return undefined;
  if (preferred && !defaults.project && !defaults.machine) {
    return projects.find((project) => project.value === preferred);
  }
  const eligible = projects.filter(
    (project) =>
      (!defaults.machine || project.machineId === defaults.machine) &&
      (defaults.project
        ? project.projectId === defaults.project || project.name === defaults.project
        : !(hiddenOnOpen?.get(project.value) ?? project.hidden)),
  );
  const local = eligible.filter((project) =>
    machines.some(
      (machine) => machine.id === project.machineId && machine.local && machine.connected,
    ),
  );
  const connected = eligible.filter((project) =>
    machines.some((machine) => machine.id === project.machineId && machine.connected),
  );
  for (const candidates of [local, connected, eligible]) {
    if (candidates.length) {
      return candidates.find((project) => project.name === "columbus") ?? candidates[0];
    }
  }
  return undefined;
}
