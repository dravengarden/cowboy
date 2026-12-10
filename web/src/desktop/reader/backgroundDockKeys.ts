import { consumeDesktopCount } from "../commands/desktopCountBuffer";
import { shortcutKey } from "../commands/imeShortcut";

const foldChord = new WeakMap<HTMLElement, number>();

const DOCK_FOCUS = "[data-background-work-row], [data-background-dock-summary]";

/** The Conversation reader's existing list motions switch to the dock only
 * for an actual focused dock entry. Detail/approval inputs and ordinary
 * transcript motion remain with their existing owners. */
export function handleBackgroundDockMotion(event: KeyboardEvent, region: HTMLElement): boolean {
  if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return false;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const list = target?.closest<HTMLElement>("[data-background-work-dock]");
  if (!list || !region.contains(list)) return false;
  const row =
    target
      ?.closest<HTMLElement>("[data-background-dock-entry]")
      ?.querySelector<HTMLElement>(DOCK_FOCUS) ?? target?.closest<HTMLElement>(DOCK_FOCUS);
  if (!row) return false;
  const key = shortcutKey(event);
  if (key === "z") {
    foldChord.set(list, Date.now());
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  const prefix = foldChord.get(list);
  foldChord.delete(list);
  if (key === "a" && prefix !== undefined && Date.now() - prefix < 900) {
    list
      .querySelector<HTMLElement>(
        '[aria-label="Fold background work"], [aria-label="Expand background work"]',
      )
      ?.click();
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  if (key === "o" || key === "L") {
    const verb = key === "o" ? "conversation" : "locate";
    const action = row
      .closest("[data-background-dock-item]")
      ?.querySelector<HTMLElement>(`[data-background-dock-verb="${verb}"]`);
    if (!action) return false;
    action.click();
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  const delta = key === "j" || key === "ArrowDown" ? 1 : key === "k" || key === "ArrowUp" ? -1 : 0;
  if (key === "a" || key === "A" || key === "x") {
    const action =
      key === "A"
        ? list.querySelector<HTMLElement>("[data-background-dock-ack-all]")
        : row
            .closest("[data-background-dock-entry]")
            ?.querySelector<HTMLElement>(
              key === "a" ? "[data-background-dock-ack]" : "[data-background-dock-stop] button",
            );
    if (!action) return false;
    if (!event.repeat) {
      action.click();
      if (key === "a" || key === "A")
        requestAnimationFrame(() => {
          if (!list.contains(document.activeElement))
            (
              list.querySelector<HTMLElement>('[data-work-status="needs_you"]') ??
              list.querySelector<HTMLElement>('[data-work-status="running"]') ??
              list.querySelector<HTMLElement>(DOCK_FOCUS)
            )?.focus({ preventScroll: true });
        });
    }
  } else if (delta) {
    const rows = [...list.querySelectorAll<HTMLElement>(DOCK_FOCUS)];
    const index = rows.indexOf(row);
    if (index < 0) return false;
    const next =
      rows[Math.max(0, Math.min(rows.length - 1, index + delta * consumeDesktopCount()))];
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: "nearest", inline: "nearest" });
  } else if (
    key === "l" ||
    key === "Enter" ||
    (key === "h" && row.getAttribute("aria-expanded") === "true")
  ) {
    if (!event.repeat && (key === "h" || row.getAttribute("aria-expanded") !== "true")) row.click();
  } else if (key === "h") {
    const group = list;
    const summary = group?.querySelector<HTMLElement>(
      '[data-background-dock-summary][aria-expanded="true"]',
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
