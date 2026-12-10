import type { RenameTarget } from "./renameController";

export const REVEAL_RENAME_ROW = "cowboy:reveal-rename-row";

function visible(element: HTMLElement | null): element is HTMLElement {
  return Boolean(
    element?.isConnected &&
      element.getClientRects().length &&
      !element.closest("[hidden], [inert], [aria-hidden='true']"),
  );
}
export function visibleRenameSlot(target: RenameTarget, surface = target.surface) {
  const slots = document.querySelectorAll<HTMLElement>(
    `[data-rename-key="${CSS.escape(target.key)}"][data-rename-surface="${surface}"]`,
  );
  const origin = target.anchor;
  // A split workspace can render the same identity more than once. Prefer
  // the exact item that initiated the edit over another copy.
  if (origin)
    for (const slot of slots)
      if (visible(slot) && (origin === slot || origin.contains(slot))) return slot;
  return [...slots].find(visible) ?? null;
}

export function renameFallbackAnchor(target: RenameTarget): HTMLElement {
  if (visible(target.anchor ?? null)) return target.anchor!;
  return (
    [
      ...document.querySelectorAll<HTMLElement>(
        "[data-cockpit-topbar], [data-desktop-pane='sessions'], [data-desktop-workspace-root]",
      ),
    ].find(visible) ?? document.body
  );
}
