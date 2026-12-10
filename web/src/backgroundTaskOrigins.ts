import type { TaskRow } from "./api/sessionTasks";
import type { TaskSummary } from "./backgroundTaskSummaries";
import type { RenderItem } from "./derive";

export type TaskToolOrigin = Extract<RenderItem, { kind: "tool" }>;

/** Direct-native observations wrap ACP tool IDs in a cmd: namespace. Match
 * exact identities only, never command text, and refuse ambiguous matches. */
function aliases(row: TaskRow): string[] {
  return row.source === "direct_native_observed"
    ? row.aliases.flatMap((id) => (id.startsWith("cmd:") ? [id, id.slice(4)] : [id]))
    : row.aliases;
}

export function createTaskToolLookup(items: readonly RenderItem[]) {
  const byKey = new Map<string, TaskToolOrigin[]>();
  const byId = new Map<string, TaskToolOrigin[]>();
  const add = (map: Map<string, TaskToolOrigin[]>, key: string, tool: TaskToolOrigin) => {
    const entries = map.get(key);
    if (entries) entries.push(tool);
    else map.set(key, [tool]);
  };
  for (const item of items) {
    if (item.kind !== "tool") continue;
    add(byKey, item.key, item);
    add(byId, item.id, item);
  }
  return (row: TaskRow, anchor: number | null = row.anchor_seq): TaskToolOrigin | undefined => {
    const matches = new Set(byKey.get(String(anchor)) ?? []);
    for (const alias of aliases(row)) {
      for (const candidate of byId.get(alias) ?? []) matches.add(candidate);
    }
    return matches.size === 1 ? matches.values().next().value : undefined;
  };
}

export function createToolOriginLookup(items: readonly RenderItem[]) {
  const lookup = createTaskToolLookup(items);
  return (task: TaskSummary) => (task.unified ? lookup(task.unified, task.anchorSeq) : undefined);
}

export function toolOrigin(task: TaskSummary, items: readonly RenderItem[]) {
  return createToolOriginLookup(items)(task);
}
