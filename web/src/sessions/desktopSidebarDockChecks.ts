function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

export function rowDock(row: HTMLElement) {
  const id = row.querySelector<HTMLElement>("[data-ui-context-dock-anchor]")?.dataset
    .uiContextDockId;
  return id
    ? document.querySelector<HTMLElement>(`[data-ui-context-dock][data-ui-context-dock-id="${id}"]`)
    : null;
}

export function visibleActions(row: HTMLElement) {
  const scope = rowDock(row) ?? row;
  return [
    ...scope.querySelectorAll<HTMLButtonElement>(
      "[data-ui-context-dock-action], [data-ui-chrome-action]",
    ),
  ].filter(
    (button) =>
      button.getBoundingClientRect().width > 0 && getComputedStyle(button).visibility !== "hidden",
  );
}

export function checkBounds(host: HTMLElement) {
  const list = host.querySelector<HTMLElement>("ul.MuiList-root");
  check(list, "missing sidebar list");
  check(
    list.scrollWidth <= list.clientWidth + 1,
    `sidebar horizontal overflow: ${list.scrollWidth} > ${list.clientWidth}`,
  );
  for (const row of host.querySelectorAll<HTMLElement>("[data-desktop-item]")) {
    const bounds = row.getBoundingClientRect();
    const actions = visibleActions(row);
    const title = row.querySelector("[data-desktop-row-title], [data-desktop-folder-count]");
    const dock = rowDock(row);
    if (dock && getComputedStyle(dock).visibility !== "hidden") {
      const d = dock.getBoundingClientRect();
      const pane = host.getBoundingClientRect();
      check(
        d.bottom <= bounds.top ||
          d.top >= bounds.bottom ||
          d.right <= bounds.left ||
          d.left >= bounds.right,
        "Exterior dock overlaps its host",
      );
      const sideRail =
        dock.dataset.uiContextDockPlacement?.startsWith("right") ||
        dock.dataset.uiContextDockPlacement?.startsWith("left");
      if (sideRail) {
        check(
          d.left >= 0 && d.right <= window.innerWidth + 1 && d.top >= pane.top - 1 && d.bottom <= pane.bottom + 1,
          "side-rail dock escaped viewport or sidebar vertical bounds",
        );
      } else {
        check(d.left >= pane.left && d.right <= pane.right + 1, "dock escaped sidebar column");
      }
      check(
        actions.every((button) => button.tabIndex === -1 && !button.hasAttribute("title")),
        "dock commands stole Tab stops or emitted native tooltips",
      );
      continue;
    }
    if (title && actions.length > 0) {
      check(
        title.getBoundingClientRect().right <= actions[0]!.getBoundingClientRect().left + 1,
        `actions cover title/count in ${row.dataset.desktopItem}`,
      );
    }
    for (const button of actions) {
      const b = button.getBoundingClientRect();
      check(
        b.left >= bounds.left - 1 && b.right <= bounds.right + 1,
        `action overflows ${row.dataset.desktopItem}: ${button.getAttribute("aria-label")}`,
      );
    }
  }
}
