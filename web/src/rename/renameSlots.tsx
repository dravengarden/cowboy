import type { ReactNode } from "react";
import type { RenameSurface } from "./renameController";

// The title is still the item's original flex child. The live editor is
// portalled into it, over its text, so its intrinsic size never changes.
export const renameSlotSx = {
  position: "relative",
  "&:has(> [data-rename-input]) > [data-rename-label]": { visibility: "hidden" },
  "&:has(> [data-rename-pending]) > [data-rename-label]": { opacity: 0.65 },
} as const;

export function renameSlot(key: string, surface: RenameSurface) {
  return { "data-rename-key": key, "data-rename-surface": surface };
}

export function RenameLabel({ children }: { children: ReactNode }) {
  return <span data-rename-label="">{children}</span>;
}
