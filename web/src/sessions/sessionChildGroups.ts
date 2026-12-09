import { waitingBackgroundTasks } from "../backgroundActivity";
import { isManagedChild } from "../managedCalls";
import { isTriggerSession } from "../triggerModel";
import type { SessionMeta, SessionChildRelation } from "../protocol";

export function childRelation(session: SessionMeta): SessionChildRelation {
  return session.parent_session_id ? (session.parent_relation ?? "spawned") : "forked";
}

function eligible(session: SessionMeta): boolean {
  return (
    !isManagedChild(session) &&
    !isTriggerSession(session) &&
    session.trashed_at_ms === undefined &&
    !session.closing
  );
}

export function childBucket(session: SessionMeta, calls: ReadonlySet<string>): number {
  // No turn was interrupted and there is no result or input to act on.
  // Keep the shell inspectable behind completed work, even if it is newer.
  if (session.startup_failed) return 3;
  const attention = session.attention;
  if (
    session.status === "busy" ||
    session.status === "starting" ||
    (session.awaiting?.delegations ?? 0) > 0 ||
    waitingBackgroundTasks(session.background_tasks, session.passive_background_tasks) > 0 ||
    (attention?.approvals ?? 0) + (attention?.questions ?? 0) > 0
  )
    return 0;
  if (
    session.status === "crashed" ||
    session.status === "interrupted" ||
    calls.has(session.id) ||
    (attention?.other ?? 0) > 0
  )
    return 1;
  return 2;
}

function orderedChildren(children: readonly SessionMeta[], calls: ReadonlySet<string>) {
  // SessionMeta exposes creation time, not an update timestamp.
  return [...children].sort(
    (a, b) =>
      childBucket(a, calls) - childBucket(b, calls) ||
      (b.created_at_ms ?? 0) - (a.created_at_ms ?? 0),
  );
}

export function groupSessionChildren(
  sessions: readonly SessionMeta[],
  folderOf: ReadonlyMap<string, string | null>,
  calls: ReadonlySet<string> = new Set(),
  explicitPlacements?: Readonly<Record<string, string>>,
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
    if (root === child) continue;
    // Only split a child out of its parent when the user explicitly placed it
    // into a different folder. Cross-project spawns (e.g. columbus -> cowboy)
    // or moving a parent into a folder keep unplaced children folded under
    // their parent instead of spilling them into the outer sidebar.
    const respectFolderMismatch =
      explicitPlacements === undefined || Object.hasOwn(explicitPlacements, child.id);
    if (respectFolderMismatch && folderOf.get(root.id) !== folderOf.get(child.id)) continue;
    parentOf.set(child.id, root.id);
    const children = childrenByParent.get(root.id) ?? [];
    children.push(child);
    childrenByParent.set(root.id, children);
  }
  for (const [parent, children] of childrenByParent) {
    childrenByParent.set(parent, orderedChildren(children, calls));
  }
  return { parentOf, childrenByParent };
}

export function summarizeSessionChildren(
  children: readonly SessionMeta[],
  calls: ReadonlySet<string>,
) {
  const forks = children.filter((child) => childRelation(child) === "forked").length;
  return {
    tasks: children.length - forks,
    forks,
    active: children.filter((child) => childBucket(child, calls) === 0).length,
    attention: children.filter((child) => childBucket(child, calls) === 1).length,
  };
}

export function visibleSessionChildren(
  children: readonly SessionMeta[],
  calls: ReadonlySet<string>,
  showAll: boolean,
  activeId?: string | null,
) {
  const cap = Math.max(5, children.filter((child) => childBucket(child, calls) < 2).length);
  const ordered = orderedChildren(children, calls);
  const visible = showAll ? ordered : ordered.slice(0, cap);
  const active = children.find((child) => child.id === activeId);
  if (active && !visible.includes(active)) visible.push(active);
  return {
    visible,
    hiddenCount: children.length - visible.length,
    canCollapse: children.length > cap,
  };
}
