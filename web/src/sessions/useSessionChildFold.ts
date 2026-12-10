import { useCallback, useEffect, useState } from "react";
import { setSessionSidebarDetached } from "../api/sessionDetachApi";

const KEY = "cowboy:session-children:expanded";

function initialExpanded(): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function toggle(ids: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ids);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function useSessionChildFold(parentOf: ReadonlyMap<string, string>, activeId?: string | null) {
  const [expandedParentIds, setExpanded] = useState(initialExpanded);
  const [showAllParentIds, setShowAll] = useState<Set<string>>(() => new Set());
  const activeParent = activeId ? parentOf.get(activeId) : undefined;
  useEffect(() => {
    if (activeParent) setExpanded((ids) => ids.has(activeParent) ? ids : new Set([...ids, activeParent]));
  }, [activeParent]);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify([...expandedParentIds]));
    } catch {
      // Storage can be unavailable in private browsing.
    }
  }, [expandedParentIds]);
  const toggleExpanded = useCallback((id: string) => setExpanded((ids) => toggle(ids, id)), []);
  const toggleShowAll = useCallback((id: string) => setShowAll((ids) => toggle(ids, id)), []);
  const revealChildren = useCallback((id: string) => {
    setExpanded((ids) => ids.has(id) ? ids : new Set([...ids, id]));
    setShowAll((ids) => ids.has(id) ? ids : new Set([...ids, id]));
  }, []);
  return { expandedParentIds, showAllParentIds, toggleExpanded, toggleShowAll, revealChildren, detach: setSessionSidebarDetached };
}
