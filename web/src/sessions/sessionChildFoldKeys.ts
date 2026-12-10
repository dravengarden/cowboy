export type ChildFoldAction = "expand" | "collapse" | "toggle";

export function sessionChildFoldAction(key: string): ChildFoldAction | undefined {
  return key === "a" ? "toggle" : key === "o" ? "expand" : key === "c" ? "collapse" : undefined;
}

/** Route the Vim folds through the visible row's real chevron. They never
 * activate the session or move the cursor, and repeated open/close is safe. */
export function applySessionChildFold(
  row: HTMLElement | undefined,
  action: ChildFoldAction | undefined,
): boolean {
  if (!action || row?.dataset.sessionHasChildren !== "true") return false;
  const fold = row.querySelector<HTMLElement>("[data-session-child-fold]");
  if (!fold) return false;
  const expanded = fold.getAttribute("aria-expanded") === "true";
  if (action === "toggle" || expanded !== (action === "expand")) fold.click();
  return true;
}

const localPrefixes = new WeakMap<HTMLElement, { row: HTMLElement; until: number }>();

/** Standalone lists without the window command owner use the same fold
 * semantics, not the former conflicting bare Z shortcut. */
export function handleLocalSessionFoldKey(
  list: HTMLElement,
  row: HTMLElement,
  key: string,
  runFoldersAction: (action: string, rowKey: string | null) => void,
): boolean {
  const pending = localPrefixes.get(list);
  localPrefixes.delete(list);
  if (pending?.row === row && pending.until >= performance.now()) {
    if (!applySessionChildFold(row, sessionChildFoldAction(key))) {
      if (key === "a") runFoldersAction("fold", null);
      else if (key === "M") runFoldersAction("collapseAll", null);
      else if (key === "R") runFoldersAction("expandAll", null);
    }
    return true;
  }
  if (key === "z") {
    localPrefixes.set(list, { row, until: performance.now() + 1200 });
    return true;
  }
  return applySessionChildFold(row, key === "l" ? "expand" : key === "h" ? "collapse" : undefined);
}
