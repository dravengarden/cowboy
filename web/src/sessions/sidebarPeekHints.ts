/** The status line owns the row verbs only while no visible card footer
 * owns them. This is a small DOM projection of the focused row, not a
 * second command registry or a subscription on each session. */
const CHANGE = "cowboy:sidebar-peek-hints";

export function notifySidebarPeekHints() {
  document.dispatchEvent(new Event(CHANGE));
}

export function subscribeSidebarPeekHints(listener: () => void) {
  for (const event of [CHANGE, "focusin", "focusout"]) document.addEventListener(event, listener);
  return () => {
    for (const event of [CHANGE, "focusin", "focusout"])
      document.removeEventListener(event, listener);
  };
}

export function sidebarPeekHintsSnapshot(): string {
  const row = document.activeElement?.closest<HTMLElement>("[data-desktop-item]");
  if (!row?.closest("[data-desktop-region='sessions.list']")) return "";
  const keys = row.querySelector<HTMLElement>("[data-sidebar-peek-host]")?.dataset
    .uiContextDockKeys;
  const fold =
    row.dataset.sessionHasChildren === "true" && !row.closest("[data-desktop-pinned='true']")
      ? "za"
      : "";
  return `${keys ?? ""}|${row.dataset.sidebarPeekFooterKeys ?? ""} ${fold}`;
}
