import { isManagedChild } from "../managedCalls";
import { isTriggerSession } from "../triggerModel";
import type { SessionMeta, SessionChildRelation } from "../protocol";

export function childRelation(session: SessionMeta): SessionChildRelation {
  return session.parent_session_id ? session.parent_relation ?? "spawned" : "forked";
}

function eligible(session: SessionMeta): boolean {
  return !isManagedChild(session) && !isTriggerSession(session) &&
    session.trashed_at_ms === undefined && !session.closing;
}

export function childBucket(session: SessionMeta, calls: ReadonlySet<string>): number {
  const attention = session.attention;
  if ((attention?.approvals ?? 0) + (attention?.questions ?? 0) + (attention?.other ?? 0) > 0 ||
    calls.has(session.id) || session.status === "crashed" || session.status === "interrupted") return 0;
  return session.status === "busy" || session.status === "starting" ||
    (session.awaiting?.delegations ?? 0) > 0 || (session.background_tasks ?? 0) > 0 ? 1 : 2;
}

export function groupSessionChildren(
  sessions: readonly SessionMeta[],
  folderOf: ReadonlyMap<string, string | null>,
  calls: ReadonlySet<string> = new Set(),
) {
  const byId = new Map(sessions.filter(eligible).map((session) => [session.id, session]));
  const parentOf = new Map<string, string>();
  const childrenByParent = new Map<string, SessionMeta[]>();
  for (const child of byId.values()) {
    let root = child;
    const seen = new Set([child.id]);
    while (!root.sidebar_detached) {
      const parent = byId.get(root.parent_session_id ?? root.forked_from ?? "");
      if (!parent) break;
      if (seen.has(parent.id)) {
        root = child;
        break;
      }
      seen.add(parent.id);
      root = parent;
    }
    if (root === child || folderOf.get(root.id) !== folderOf.get(child.id)) continue;
    parentOf.set(child.id, root.id);
    const children = childrenByParent.get(root.id) ?? [];
    children.push(child);
    childrenByParent.set(root.id, children);
  }
  for (const children of childrenByParent.values()) {
    children.sort((a, b) => childBucket(a, calls) - childBucket(b, calls));
  }
  return { parentOf, childrenByParent };
}

export function summarizeSessionChildren(children: readonly SessionMeta[], calls: ReadonlySet<string>) {
  const forks = children.filter((child) => childRelation(child) === "forked").length;
  return {
    tasks: children.length - forks,
    forks,
    active: children.filter((child) => childBucket(child, calls) === 1).length,
    attention: children.filter((child) => childBucket(child, calls) === 0).length,
  };
}

export function visibleSessionChildren(
  children: readonly SessionMeta[],
  calls: ReadonlySet<string>,
  showAll: boolean,
  activeId?: string | null,
) {
  const cap = Math.max(5, children.filter((child) => childBucket(child, calls) < 2).length);
  const visible = showAll ? [...children] : children.slice(0, cap);
  const active = children.find((child) => child.id === activeId);
  if (active && !visible.includes(active)) visible.push(active);
  return { visible, hiddenCount: children.length - visible.length, canCollapse: children.length > cap };
}
