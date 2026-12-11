function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

export function rowPeekToggle(row: HTMLElement) {
  return row.querySelector<HTMLButtonElement>("[data-sidebar-peek-toggle]");
}

export function rowPeekCard(row: HTMLElement) {
  const id = row.querySelector<HTMLElement>("[data-sidebar-peek-host]")?.dataset.uiContextDockId;
  const card = id
    ? document.querySelector<HTMLElement>(
        `[data-sidebar-peek-card][data-ui-context-dock-id="${id}"]`,
      )
    : null;
  return card && getComputedStyle(card).visibility === "visible" ? card : null;
}

export function visibleActions(row: HTMLElement) {
  const scope = rowPeekCard(row) ?? row;
  return [
    ...scope.querySelectorAll<HTMLButtonElement>(
      "[data-ui-context-dock-action], [data-ui-chrome-action]",
    ),
  ].filter(
    (button) =>
      button.getBoundingClientRect().width > 0 && getComputedStyle(button).visibility !== "hidden",
  );
}

const close = (a: number, b: number) => Math.abs(a - b) <= 1;

export function checkJoinedCard(row: HTMLElement, card: HTMLElement, list: HTMLElement) {
  const bounds = row.getBoundingClientRect();
  const outer = card.getBoundingClientRect();
  const extension = card.querySelector<HTMLElement>("[data-sidebar-peek-extension]")!;
  const body = extension.getBoundingClientRect();
  const scrollport = list.getBoundingClientRect();
  const above = card.dataset.sidebarPeekPlacement === "top";
  check(
    close(outer.left, bounds.left) &&
      close(outer.right, bounds.right) &&
      close(body.left, bounds.left) &&
      close(body.right, bounds.right),
    `Peek must extend the exact row width (${row.dataset.desktopItem} row=${JSON.stringify(bounds.toJSON())} outer=${JSON.stringify(outer.toJSON())} body=${JSON.stringify(body.toJSON())})`,
  );
  check(
    above
      ? close(body.bottom, bounds.top) &&
          close(outer.bottom, bounds.bottom) &&
          close(outer.top, body.top)
      : close(body.top, bounds.bottom) &&
          close(outer.top, bounds.top) &&
          close(outer.bottom, body.bottom),
    "Peek has a seam/gap or overlaps its header",
  );
  check(
    outer.left >= scrollport.left - 1 &&
      outer.right <= scrollport.left + list.clientWidth + 1 &&
      outer.top >= scrollport.top - 1 &&
      outer.bottom <= scrollport.top + list.clientHeight + 1,
    "joined card escaped the scrollport",
  );
  const rowStyle = getComputedStyle(row);
  const extensionStyle = getComputedStyle(extension);
  check(
    rowStyle.boxShadow === "none" &&
      getComputedStyle(card, "::after").boxShadow !== "none" &&
      (above ? rowStyle.borderTopLeftRadius : rowStyle.borderBottomLeftRadius) === "0px" &&
      rowStyle.backgroundColor === extensionStyle.backgroundColor &&
      rowStyle.backgroundImage === extensionStyle.backgroundImage,
    `the expanded card must have one perimeter and one continuous surface: ${JSON.stringify({
      row: row.dataset.desktopItem,
      side: card.dataset.sidebarPeekPlacement,
      rowShadow: rowStyle.boxShadow,
      frame: getComputedStyle(card, "::after").boxShadow,
      radius: above ? rowStyle.borderTopLeftRadius : rowStyle.borderBottomLeftRadius,
      rowColor: rowStyle.backgroundColor,
      extensionColor: extensionStyle.backgroundColor,
      rowImage: rowStyle.backgroundImage,
      extensionImage: extensionStyle.backgroundImage,
    })}`,
  );
  check(getComputedStyle(card).pointerEvents === "none", "frame intercepts pointer input");
  const details = card.querySelector<HTMLElement>("[data-ui-context-dock-info]");
  const footer = card.querySelector<HTMLElement>("[data-sidebar-peek-footer]");
  if (details && getComputedStyle(details).visibility === "visible") {
    check(getComputedStyle(details).pointerEvents === "none", "details intercept pointer input");
    if (footer)
      check(
        details.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top + 1,
        "details must precede the action footer",
      );
  }
  for (const button of visibleActions(row)) {
    const box = button.getBoundingClientRect();
    check(
      button.tabIndex === -1 &&
        !button.hasAttribute("title") &&
        box.left >= outer.left - 1 &&
        box.right <= outer.right + 1 &&
        box.top >= outer.top - 1 &&
        box.bottom <= outer.bottom + 1,
      "footer command escaped its joined card, stole Tab, or emitted a native tooltip",
    );
  }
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
    const card = rowPeekCard(row);
    const toggle = rowPeekToggle(row);
    if (toggle) {
      const b = toggle.getBoundingClientRect();
      check(
        b.left >= bounds.left - 1 && b.right <= bounds.right + 1 && toggle.tabIndex === -1,
        "gh escaped its owning row or added a Tab stop",
      );
      if (title) {
        const t = title.getBoundingClientRect();
        check(
          t.bottom <= b.top + 1 || t.top >= b.bottom - 1 || t.right <= b.left + 1,
          "gh covers the title",
        );
      }
    }
    if (card) {
      checkJoinedCard(row, card, list);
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
