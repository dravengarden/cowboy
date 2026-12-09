import type { SessionPinnedDoc } from "../api/pinnedDocsApi";
import { updatePinnedDoc } from "./library";

/** Like Drafts, a promoted pin inherits its containing folder's Trash state.
 * Kept pins must move before the containing folder is trashed. */
export async function moveFolderPinsForTrash(
  docs: readonly { doc: SessionPinnedDoc }[],
  kept: ReadonlySet<string>,
  destination: string | null,
) {
  for (const { doc } of docs) {
    if (kept.has(doc.id)) await updatePinnedDoc(doc.id, { sidebar_folder_id: destination ?? "" });
  }
}
