export function hiddenProjectsToggleLabel(count: number, expanded: boolean): string {
  return expanded
    ? "Hide hidden projects"
    : `Show ${count} hidden ${count === 1 ? "project" : "projects"}`;
}
