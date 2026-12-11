import type { ReactNode } from "react";
import type { RenameSurface } from "./renameController";

// The live editor is portalled into the item's original title slot.
// Sidebar slots lend their unused row space to the editor; tabs retain
// their original title geometry.
export const renameSlotSx = {
  position: "relative",
  "&:has(> [data-rename-input], > [data-rename-frame]) > [data-rename-label]": {
    visibility: "hidden",
  },
  "&:has(> [data-rename-pending]) > [data-rename-label]": { opacity: 0.65 },
} as const;

export function renameSlot(key: string, surface: RenameSurface) {
  return { "data-rename-key": key, "data-rename-surface": surface };
}

/** Desktop Navigator rows have a whole title lane to lend, unlike tabs
 * and the standalone title cells. */
export function sidebarRenameSlot(key: string) {
  return { ...renameSlot(key, "sidebar"), "data-rename-row-slot": "" };
}

export function RenameLabel({ children }: { children: ReactNode }) {
  return <span data-rename-label="">{children}</span>;
}
