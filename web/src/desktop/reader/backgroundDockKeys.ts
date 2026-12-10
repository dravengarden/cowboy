import { consumeDesktopCount } from "../commands/desktopCountBuffer";
import { shortcutKey } from "../commands/imeShortcut";

const DOCK_FOCUS = "[data-background-work-row], [data-background-dock-summary]";

/** The Conversation reader's existing list motions switch to the dock only
 * for an actual focused dock entry. Detail/approval inputs and ordinary
 * transcript motion remain with their existing owners. */
export function handleBackgroundDockMotion(event: KeyboardEvent, region: HTMLElement): boolean {
  if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return false;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const list = target?.closest<HTMLElement>("[data-background-dock-rows=table]");
  if (!list || !region.contains(list)) return false;
  const row =
    target
      ?.closest<HTMLElement>("[data-background-dock-entry]")
      ?.querySelector<HTMLElement>(DOCK_FOCUS) ?? target?.closest<HTMLElement>(DOCK_FOCUS);
  if (!row) return false;
  const key = shortcutKey(event);
  const delta = key === "j" || key === "ArrowDown" ? 1 : key === "k" || key === "ArrowUp" ? -1 : 0;
  if (delta) {
    const rows = [...list.querySelectorAll<HTMLElement>(DOCK_FOCUS)];
    const index = rows.indexOf(row);
    if (index < 0) return false;
    const next =
      rows[Math.max(0, Math.min(rows.length - 1, index + delta * consumeDesktopCount()))];
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: "nearest", inline: "nearest" });
  } else if (key === "l" || (key === "h" && row.getAttribute("aria-expanded") === "true")) {
    if (!event.repeat && (key === "h" || row.getAttribute("aria-expanded") !== "true")) row.click();
  } else if (key === "h") {
    const group = row.closest<HTMLElement>("[data-background-command-group]");
    const summary = group?.querySelector<HTMLElement>(
      '[data-background-dock-summary="commands"][aria-expanded="true"]',
    );
    if (!summary) return false;
    if (!event.repeat) {
      summary.focus({ preventScroll: true });
      summary.click();
    }
  } else return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}
